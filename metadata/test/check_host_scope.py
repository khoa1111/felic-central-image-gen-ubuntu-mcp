#!/usr/bin/env python3
"""Static review of host script and namespace bootstrap; no host actions."""
from pathlib import Path
root=Path(__file__).resolve().parents[2]
s=(root/'metadata/scripts/metadata_host.sh').read_text()
e=(root/'metadata/entrypoint.sh').read_text()
d=(root/'Dockerfile.phase5b2b').read_text()
assert '--network "$network"' in s and '--pull=never' in s and '--read-only' in s and '--cap-drop ALL' in s
assert '--network host' not in s and '--privileged' not in s and 'docker compose' not in s and '--publish ' not in s
assert 'if [[ "$guard" == false ]]; then\n    mounts+=(--mount "type=bind,source=$app/provider-secrets/$provider,target=/run/felic-provider-secrets,readonly")\n  fi' in s
assert 'run_one "$p" true' in s and 'run_one "$p" false' in s
assert '"${d[@]}" network rm "$network_id"' in s and 'com.felic.phase=phase5b2b' in s
assert 'new_dir "$app/attempt-$p"' in s
assert 'guard-image-id.txt' in s and 'Metadata preflight PASS' in s
assert '--cap-add NET_ADMIN --cap-add SETPCAP --cap-add SETUID --cap-add SETGID' in s
assert '--sysctl net.ipv6.conf.all.disable_ipv6=1' in s and '--sysctl net.ipv6.conf.default.disable_ipv6=1' in s
assert '--tmpfs /run/felic-fw:rw,nosuid,nodev,noexec,size=1m,mode=0700' in s
assert '/.dockerenv' in e and '/proc/self/ns/net' in e and 'FELIC_HOST_NETNS' in e
assert 'iptables -w 5 -P OUTPUT DROP' in e and 'iptables -w 5 -P INPUT DROP' in e and 'iptables -w 5 -P FORWARD DROP' in e
assert 'iptables -w 5 -A OUTPUT -p tcp -d "$ip" --dport 443' in e
assert 'iptables -w 5 -A INPUT -p tcp -s "$ip" --sport 443' in e
assert '--bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs' in e
assert 'FELIC_GUARD_ONLY' in e and 'guard-only.mjs' in e
assert 'COPY --chmod=644 metadata/*.mjs' in d and 'COPY --chmod=644 connectivity/*.mjs' in d and 'COPY --chmod=755 metadata/entrypoint.sh' in d and 'ENTRYPOINT ["/app/metadata/entrypoint.sh"]' in d
assert '--recover-guard-r1' in s and 'validate_recovery.py' in s
assert 'new_dir "$app/recovery-r1"' in s and 'guarded-r1' in s
assert '2>"$stderr" | tee "$result"' in s and 'PIPESTATUS' in s
assert 'original-image-id.txt' in s and 'tested-image-id.txt' in s
assert 'GUARD_STEP:' in e and 'default_deny_policies' in e
assert 'chmod 755 /app /app/connectivity /app/metadata' in d
assert 'setpriv --reuid=1000 --regid=1000 --clear-groups' in d
print('Static one-shot/recovery scope/namespace bootstrap and image source-mode checks PASS (not actual Docker/firewall validation).')
