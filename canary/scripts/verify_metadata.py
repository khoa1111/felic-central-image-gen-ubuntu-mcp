#!/usr/bin/env python3
"""Read only known safe metadata reports and readiness markers; never read keys."""
import json, os, re, stat, sys
from pathlib import Path

root=Path('/SSD-02/Felic-AI-Production/phase5b2b-metadata')
reports={'openai':'run.7aBi5mXU','gemini':'run.DklAK15G'}
models={'openai':{'gpt-image-2.6-sunburst','gpt-image-2.6-flare','gpt-image-2.5-sunburst','gpt-image-2.5-flare'},'gemini':{'gemini-nano-banana-3'}}

def directory(p):
    s=p.lstat()
    assert p.resolve(strict=True)==p and stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700

def safe(p):
    s=p.lstat()
    assert p.resolve(strict=True)==p and stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode) in (0o400,0o600) and 0<s.st_size<16384
    return p.read_text(encoding='utf-8').strip()

try:
    assert os.getuid()>0
    for p in (root,root/'reports',root/'provider-secrets'):
        directory(p)
    image=safe(root/'guard-image-id.txt')
    assert re.fullmatch(r'sha256:[0-9a-f]{64}',image)
    guard_dir=Path(safe(root/'guard-report-path.txt'))
    assert guard_dir.parent==root/'reports'
    directory(guard_dir)
    assert safe(guard_dir/'tested-image-id.txt')==image
    for provider,folder in reports.items():
        directory(root/f'attempt-{provider}')
        directory(root/'provider-secrets'/provider)
        key=root/'provider-secrets'/provider/f'{provider}.key'
        # Stat only; do not inspect or hash credential content.
        k=key.lstat()
        assert key.resolve(strict=True)==key and stat.S_ISREG(k.st_mode) and k.st_uid==os.getuid() and k.st_nlink==1 and stat.S_IMODE(k.st_mode) in (0o400,0o600) and 16<=k.st_size<=2049
        v=json.loads(safe(guard_dir/f'guard-{provider}.json'))
        assert v['provider']==provider and v['result']=='egress_guard_ok' and v['simulated'] is True and v['credential_configured'] is False and v['metadata_attempts']==0 and v['generation_calls']==v['upload_calls']==0 and v['paid_enabled'] is False
        assert all(v.get(x) is True for x in ('network_namespace_distinct','capabilities_dropped','ipv6_disabled','filter_rules_verified'))
        report=root/'reports'/folder
        directory(report)
        v=json.loads(safe(report/f'metadata-{provider}.json'))
        assert v['provider']==provider and v['result']=='ok' and v['simulated'] is False and v['credential_configured'] is True and v['metadata_attempts']==1 and v['generation_calls']==v['upload_calls']==0 and v['paid_enabled'] is False and v['price_verified'] is False and v['generation_entitlement_verified'] is False
        assert {m['model'] for m in v['models'] if m['metadata_presence']=='present'}==models[provider]
    print(image)
except Exception:
    print('BLOCKED: metadata acceptance or credential file stat not verified. Do not repeat metadata calls.',file=sys.stderr)
    sys.exit(1)
