#!/usr/bin/env python3
"""Confirm the exact reported interrupted GUARD-ONLY state; read safe metadata only."""
import os
import stat
import re
import sys
from pathlib import Path

def ensure(condition, reason):
    if not condition:
        raise ValueError(reason)

def private_dir(path):
    s=path.lstat()
    ensure(stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700 and path.resolve()==path, 'private directory invalid')

def safe_file(path, *, empty=False):
    s=path.lstat()
    ensure(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and path.resolve()==path, 'report file invalid')
    ensure(s.st_size<=1024*1024 and (not empty or s.st_size==0), 'unexpected report size')
    return path.read_bytes()

def absent(path):
    ensure(not os.path.lexists(path), 'unexpected marker or report exists')

def validate(app, source):
    ensure(re.fullmatch(r'run\.[A-Za-z0-9]{8}',source) is not None, 'invalid original report basename')
    for directory in (app,app/'reports',app/'provider-secrets',app/'provider-secrets'/'openai',app/'provider-secrets'/'gemini'):
        private_dir(directory)
    # Only list entries. Never open, inspect, copy, or print a key or filename.
    ensure(set(os.listdir(app/'provider-secrets'))=={'openai','gemini'},'unexpected provider directory entries')
    for p in ('openai','gemini'):
        ensure(not os.listdir(app/'provider-secrets'/p), 'credentials or unexpected files present')
    for name in ('attempt-openai','attempt-gemini','guard-image-id.txt','guard-report-path.txt','recovery-r1'):
        absent(app/name)
    report=app/'reports'/source
    private_dir(report)
    ensure(safe_file(report/'containers.before.txt')==safe_file(report/'containers.after.txt'),'original container baseline changed')
    ensure(safe_file(report/'listeners.before.txt')==safe_file(report/'listeners.after.txt'),'original listener baseline changed')
    safe_file(report/'guard-openai.json',empty=True)
    absent(report/'guard-gemini.json')
    # Prior pin directory only indicates the DNS stage and must not be reused.
    pins=[p for p in report.iterdir() if re.fullmatch(r'pin\.openai\.[A-Za-z0-9]{8}',p.name)]
    ensure(len(pins)==1 and pins[0].is_dir() and not pins[0].is_symlink(),'prior pin directory missing')
    ensure(re.fullmatch(rb'sha256:[0-9a-f]{64}\n',safe_file(app/'image-id.txt')) is not None,'original image id invalid')
    return report

if __name__=='__main__':
    try:
        ensure(len(sys.argv)==3,'expected app and source report')
        validate(Path(sys.argv[1]),sys.argv[2])
    except (ValueError,OSError):
        print('BLOCKED: original guard-only recovery state not verified; do not remove markers or override gates.',file=sys.stderr)
        raise SystemExit(1)
    print('Original empty OpenAI guard result and unchanged prior baseline verified; no keys or metadata attempts.')
