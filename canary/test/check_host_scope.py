"""Static scope review; does not execute Docker, read keys or generate images."""
from pathlib import Path
root=Path(__file__).resolve().parents[2]
s=(root/'canary/scripts/canary_host.sh').read_text()
e=(root/'canary/entrypoint.sh').read_text()
d=(root/'canary/Dockerfile').read_text()
assert '--network host' not in s and '--privileged' not in s and 'docker compose' not in s and '--publish' not in s
assert '--network none --name "$decoder"' in s and '--network "$network" --name "$container"' in s
assert 'if [[ "$mode" == live ]]; then' in s and 'newdir "$app/attempt-$p"' in s and 'source=$meta/provider-secrets/$p,target=/run/felic-provider-secrets,readonly' in s
assert 'FELIC_CANARY_APPROVAL=phase5d-one-shot-1250-milli' in s and '--approve-reservation-1250-milli' in s
assert 'run_one "$p" guard' in s and 'run_one "$p" live' in s and s.index('run_one "$p" guard')<s.index('run_one "$p" live')
assert s.count('run_one "$p" live')==1 and 'for p in gemini openai; do' in s
assert 'docker_run=%s' in s and 'PIPESTATUS' in s and 'DO NOT rerun blindly' in s
assert 'convert -limit memory' in s and 'identify -limit memory' in s and 'target=/verify,readonly' in s
assert '--cap-drop ALL --cap-add NET_ADMIN --cap-add SETPCAP --cap-add SETUID --cap-add SETGID' in s
assert '--sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl net.ipv6.conf.default.disable_ipv6=1' in s
assert 'iptables -w 5 -P OUTPUT DROP' in e and 'iptables -w 5 -A OUTPUT -p tcp -d "$ip" --dport 443' in e and '--bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs' in e
assert 'FELIC_CANARY_MODE' in e and 'target=/app/canary/main.mjs' in e and 'metadata/main.mjs' not in e
assert 'FROM ${BASE}' in d and 'setpriv --reuid=1000 --regid=1000' in d
print('Static canary scope, namespace bootstrap, one-attempt, decoder and baseline checks PASS.')
