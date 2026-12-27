#!/usr/bin/env python3
"""Owner-side verification of finite manifest and original file (no secret)."""
from pathlib import Path
import hashlib,json,os,stat,sys,re

def fail():
    raise SystemExit('BLOCKED: canary result/asset verification failed; do not retry.')

try:
    provider,report,folder,mode,attempt=sys.argv[1:]
    assert provider in ('gemini','openai')
    expected={'gemini':('gemini-nano-banana-3',4096,4096,250),'openai':('gpt-image-2.6-flare',3840,2160,1000)}[provider]
    model,w,h,milli=expected
    v=json.loads(Path(report).read_text())
    assert v['provider']==provider and v['model']==model and v['request_id']==f'phase5d-canary-{provider}-001' and v['expected_width']==w and v['expected_height']==h
    assert v['reservation_milli_usd']==milli and v['combined_reservation_limit_milli_usd']==1250 and v['hard_billing_cap'] is False and v['upload_calls']==0 and v['actual_cost_usd'] is None
    p=Path(folder);st=p.lstat()
    assert p.resolve(strict=True)==p and stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o700
    if mode=='guard':
        assert v['result']=='egress_guard_ok' and v['simulated'] is True and v['paid_enabled'] is False and v['generation_attempts']==0 and v['credential_configured'] is False
        assert all(v.get(k) is True for k in ('network_namespace_distinct','capabilities_dropped','ipv6_disabled','filter_rules_verified','output_write_verified'))
        assert attempt=='-' and not list(p.iterdir())
    else:
        state=Path(attempt);st=state.lstat()
        assert state.resolve(strict=True)==state and stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o700
        marker=state/'dispatch.marker';s=marker.lstat()
        assert {x.name for x in state.iterdir()}=={'dispatch.marker'} and marker.resolve(strict=True)==marker and stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600 and 0<s.st_size<4096
        assert json.loads(marker.read_text())=={'request_id':v['request_id'],'provider':provider,'reservation_milli_usd':milli,'dispatch_attempt_reserved':True}
        assert mode=='live' and v['result']=='ok' and v['simulated'] is False and v['paid_enabled'] is True and v['generation_attempts']==1 and v['credential_configured'] is True and v['http_status']==200
        a=v['asset'];name=a['file'];assert name in ('original-01.png','original-01.jpg','original-01.webp') and (provider!='openai' or name=='original-01.png')
        assert a['width']==w and a['height']==h and a['native_dimension_match'] is True and re.fullmatch(r'[a-f0-9]{64}',a['sha256'])
        assert {x.name for x in p.iterdir()}=={name,'manifest.json'}
        for file in (p/name,p/'manifest.json'):
            s=file.lstat();assert file.resolve(strict=True)==file and stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600
        manifest=p/'manifest.json';assert manifest.stat().st_size<16384 and json.loads(manifest.read_text())==v
        file=p/name
        assert 0<file.stat().st_size==a['bytes']<=48000000
        assert hashlib.file_digest(file.open('rb'),'sha256').hexdigest()==a['sha256']
        # Only a controlled basename is emitted for decoder argv.
        print(name)
except Exception:
    fail()
