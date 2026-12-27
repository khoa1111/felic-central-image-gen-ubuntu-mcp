#!/usr/bin/env python3
"""Owner-local credential provisioning; no API calls, existing keys never read."""
import getpass
import json
import os
from pathlib import Path
import re
import stat
import sys
import warnings

APP = Path('/SSD-02/Felic-AI-Production/phase5b2b-metadata')
PROVIDERS = ('openai', 'gemini')
UID = os.getuid()

class Blocked(Exception):
    pass

def require(ok, message):
    if not ok:
        raise Blocked(message)

def private_dir(path):
    s = path.lstat()
    require(path.resolve(strict=True) == path and stat.S_ISDIR(s.st_mode)
            and s.st_uid == UID and stat.S_IMODE(s.st_mode) == 0o700,
            'Owner-private directory not verified.')

def file_stat(path):
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_uid == UID
            and s.st_nlink == 1 and stat.S_IMODE(s.st_mode) in (0o400, 0o600),
            'Private regular file not verified.')
    return s

def safe_report(path):
    file_stat(path)
    require(path.stat().st_size <= 16384, 'Oversized readiness marker.')
    return path.read_text(encoding='utf-8').strip()

def verify_guard(root):
    for path in (root, root/'reports', root/'provider-secrets',
                 *(root/'provider-secrets'/p for p in PROVIDERS)):
        private_dir(path)
    image_id = safe_report(root/'guard-image-id.txt')
    require(re.fullmatch(r'sha256:[0-9a-f]{64}', image_id), 'Guard image identity invalid.')
    report = Path(safe_report(root/'guard-report-path.txt'))
    require(report.parent == root/'reports' and re.fullmatch(r'run\.[A-Za-z0-9]+', report.name),
            'Invalid guard report path.')
    private_dir(report)
    require(safe_report(report/'tested-image-id.txt') == image_id, 'Guard image ID mismatch.')
    for p in PROVIDERS:
        v = json.loads(safe_report(report/f'guard-{p}.json'))
        require(v.get('provider') == p and v.get('result') == 'egress_guard_ok'
                and v.get('simulated') is True and v.get('credential_configured') is False
                and v.get('metadata_attempts') == v.get('generation_calls') == v.get('upload_calls') == 0
                and v.get('paid_enabled') is False and all(v.get(k) is True for k in
                    ('network_namespace_distinct','capabilities_dropped','ipv6_disabled','filter_rules_verified')),
                'Guard evidence incomplete.')

def existing(path):
    try:
        s = file_stat(path)
        require(16 <= s.st_size <= 2049, 'Existing key file size invalid.')
    except FileNotFoundError:
        return False
    return True

def write_new(directory, provider, value):
    # All writes go via pinned owner-private dir FD and an atomic no-overwrite
    # link. No raw credential in argv, env, shell history, stdout or reports.
    require(provider in PROVIDERS and re.fullmatch(r'[!-~]{16,2048}', value) is not None, 'Credential input format invalid.')
    private_dir(directory)
    parent = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    tmp = None
    try:
        s = os.fstat(parent)
        require(s.st_uid == UID and stat.S_IMODE(s.st_mode) == 0o700, 'Unsafe directory.')
        import secrets
        tmp = '.local-' + secrets.token_hex(16)
        f = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        try:
            with os.fdopen(f, 'wb') as output:
                output.write(value.encode('ascii'))
                output.flush()
                os.fsync(output.fileno())
            os.link(tmp, provider + '.key', src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
        finally:
            os.unlink(tmp, dir_fd=parent)
            tmp = None
            os.fsync(parent)
    finally:
        os.close(parent)

def provision(root, prompt):
    verify_guard(root)
    pending = []
    # Fail closed before asking for ANY secret if there is an attempt marker.
    for p in PROVIDERS:
        require(not os.path.lexists(root/f'attempt-{p}'), 'An attempt marker exists; review safe report, do not repeat.')
        dest = root/'provider-secrets'/p
        if existing(dest/f'{p}.key'):
            print(f'{p}: private file already present (not read or overwritten).')
        else:
            pending.append((p, dest))
    for p, dest in pending:
        value = prompt(f'Paste fresh {p} API key (hidden; Enter to save): ')
        try:
            write_new(dest, p, value)
        finally:
            del value
        print(f'{p}: private key file provisioned; value not printed.')
    print('Local provisioning complete. No provider requests performed.')

def main():
    os.umask(0o077)
    require(sys.argv[1:] == [], 'No arguments accepted.')
    require(UID != 0 and os.getgid() != 0 and os.uname().nodename.split('.')[0] == 'felicstudio',
            'Run on audited Ubuntu felicstudio as normal owner.')
    require(sys.stdin.isatty() and sys.stderr.isatty(), 'Local interactive TTY required (no piped input).')
    with open('/dev/tty', 'r+') as tty:
        require(tty.isatty(), 'No controlling TTY.')
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            provision(APP, lambda message: getpass.getpass(message, stream=tty))

if __name__ == '__main__':
    try:
        main()
    except (Blocked, OSError, ValueError, TypeError, AttributeError, EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        # Do not echo exception data: OS/provider input may contain sensitive data.
        print('BLOCKED: credential provisioning incomplete. No secret is printed. Review local directory/guard/attempt status.', file=sys.stderr)
        sys.exit(1)
