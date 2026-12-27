#!/usr/bin/env bash
# Recovery for the Phase 4 internal-network port-publishing failure.
# Preserve existing mock runtime state, keys, data and worker; recreate ONLY two gateways.
set -euo pipefail
umask 077
die(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
[[ "$#" == 0 ]] || die 'Usage: bash runtime/scripts/resume_mock.sh'
[[ "$(hostname -s)" == felicstudio ]] || die 'Expected audited Ubuntu host felicstudio.'
[[ "$(id -u)" != 0 ]] || die 'Use normal Ubuntu user, not root.'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
root="$PWD"
for c in docker python3 findmnt ss realpath awk grep sort sed cmp tee mktemp; do
  command -v "$c" >/dev/null || die "Missing $c."
done
d=(docker --host unix:///var/run/docker.sock)
if ! "${d[@]}" info >/dev/null 2>&1; then
  d=(sudo docker --host unix:///var/run/docker.sock)
  "${d[@]}" info >/dev/null || die 'Cannot access local Docker socket.'
fi
project=felic-ai-production-phase3-mock
names=(felic-gemini-phase3-mock felic-openai-phase3-mock felic-ai-worker-phase3-mock)
source "$root/runtime/scripts/mock_network.sh"
require_safe_docker
app=/SSD-02/Felic-AI-Production/phase3-mock
nas_parent='/mnt/disk1/FS/FS - Shooting/_Felic AI Production'
out="$nas_parent/phase3-mock"
refs="$nas_parent/phase3-mock-references"
envfile="$app/mock.env"
for mount in /SSD-02 /mnt/disk1; do
  [[ "$(findmnt -n -o TARGET --mountpoint "$mount")" == "$mount" ]] || die "Missing mounted filesystem: $mount."
done
for path in "$app" "$app/data" "$out" "$refs" "$refs/demo" "$app/projects.json" "$envfile"; do
  [[ -e "$path" && "$(realpath -- "$path")" == "$path" ]] || die "Missing or redirected path: $path"
done
# Parse as plain data, never source a file or print the credential values.
python3 - "$envfile" "$app" "$out" "$refs" <<'PY'
import os, pathlib, re, stat, sys
p, app, out, refs = sys.argv[1:]
def check(ok, message):
    if not ok:
        sys.exit("BLOCKED: " + message)
f = pathlib.Path(p)
check(f.is_file() and f.stat().st_uid == os.getuid() and stat.S_IMODE(f.stat().st_mode) == 0o600, "mock.env must belong to current user and be mode 0600")
expected = dict(FELIC_UID=str(os.getuid()), FELIC_GID=str(os.getgid()),
                FELIC_PHASE3_DATA=app+"/data", FELIC_PHASE3_OUTPUT=out,
                FELIC_PHASE3_REFERENCES=refs,FELIC_PHASE3_REGISTRY=app+"/projects.json")
keys = {p+"_"+k for p in ("GEMINI","OPENAI") for k in ("MOCK_SIGNING_SECRET","MOCK_OWNER_CODE")}
vals = {}
for line in f.read_text().splitlines():
    if not line or line.startswith("#"):
        continue
    key, sep, value = line.partition("=")
    check(sep and key not in vals, "unexpected env syntax")
    vals[key] = value.strip('"')
check(set(vals) == set(expected)|keys, "unexpected environment keys")
check(all(vals[k]==v for k,v in expected.items()), "mock mount or user configuration differs")
check(all(re.fullmatch(r"[0-9a-f]{64}", vals[k]) for k in keys), "unexpected mock credential format")
PY
unset FELIC_UID FELIC_GID FELIC_PHASE3_DATA FELIC_PHASE3_OUTPUT FELIC_PHASE3_REFERENCES FELIC_PHASE3_REGISTRY GEMINI_MOCK_SIGNING_SECRET OPENAI_MOCK_SIGNING_SECRET GEMINI_MOCK_OWNER_CODE OPENAI_MOCK_OWNER_CODE
compose=("${d[@]}" compose --project-name "$project" --project-directory "$root" --env-file "$envfile" -f "$root/compose.yaml")

# Verify exact project membership and own Compose labels, never replace an unrelated container.
expected=$(printf '%s\n' "${names[@]}" | LC_ALL=C sort)
actual=$("${d[@]}" ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Names}}' | LC_ALL=C sort)
[[ "$actual" == "$expected" ]] || die 'Existing mock project does not have exactly the three expected containers.'
for entry in 'gemini:felic-gemini-phase3-mock' 'openai:felic-openai-phase3-mock' 'worker:felic-ai-worker-phase3-mock'; do
  svc=${entry%:*}; name=${entry#*:}
  label=$("${d[@]}" inspect -f '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}' "$name")
  [[ "$label" == "$project $svc" ]] || die "Container ownership mismatch: $name"
done
network_identity "${project}_net" ai_private true
[[ "$(network_members "${project}_net")" == "$expected" ]] || die 'Unexpected private network members.'
if "${d[@]}" network inspect "${project}_ingress" >/dev/null 2>&1; then
  ingress_identity
  ingress_members=$(network_members "${project}_ingress")
  if grep -Ev '^felic-(gemini|openai)-phase3-mock$' <<< "$ingress_members" | grep -q '[^[:space:]]'; then die 'Unexpected ingress member.'; fi
fi
worker=felic-ai-worker-phase3-mock
[[ "$("${d[@]}" inspect -f '{{.State.Running}}' "$worker")" == true ]] || die 'Existing mock worker is not running; inspect it first.'
[[ "$(container_networks "$worker")" == "${project}_net" && -z "$("${d[@]}" port "$worker")" ]] || die 'Worker networking is not isolated.'
worker_before=$("${d[@]}" inspect -f '{{.Id}} {{.State.StartedAt}}' "$worker")
# Existing mock ports (if already fixed) are allowed; otherwise require free host ports.
for entry in 'felic-gemini-phase3-mock:18781' 'felic-openai-phase3-mock:18782'; do
  n=${entry%:*}; p=${entry#*:}
  mapping=$("${d[@]}" port "$n" 2>/dev/null)
  [[ -z "$mapping" || "$mapping" == "8080/tcp -> 127.0.0.1:$p" ]] || die "Unexpected existing bound port for $n."
  if [[ -z "$mapping" ]]; then
    if ss -H -lnt | awk '{print $4}' | grep -E ":${p}$" >/dev/null; then die "Port $p is in use by another listener."; fi
    if "${d[@]}" ps --format '{{.Names}} {{.Ports}}' | awk -v n="$n" '$1!=n' | grep -E ":${p}->" >/dev/null; then die "Docker port $p is in use by another container."; fi
  fi
done
"${compose[@]}" config --quiet
snapshot(){
  local ids
  ids=$("${d[@]}" ps -aq)
  if [[ -n "$ids" ]]; then
    "${d[@]}" inspect --format '{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}}' $ids |
      awk '$2 !~ /^\/felic-(gemini|openai|ai-worker)-phase3-mock$/' | LC_ALL=C sort
  fi
}
listeners(){ ss -H -lnt | awk '$4 ~ /:(6379|5432|8787)$/ {print $4}' | LC_ALL=C sort; }
report=$(mktemp -d "$app/network-fix.XXXXXXXX")
snapshot > "$report/containers.before.txt"
listeners > "$report/listeners.before.txt"
finish(){
  local rc=$?
  trap - EXIT
  snapshot > "$report/containers.after.txt" || rc=1
  listeners > "$report/listeners.after.txt" || rc=1
  if cmp -s "$report/containers.before.txt" "$report/containers.after.txt" && cmp -s "$report/listeners.before.txt" "$report/listeners.after.txt"; then
    printf 'Existing containers, Redis/PostgreSQL/8787 listener addresses unchanged.\n'
  else
    printf 'WARNING: Existing service baseline changed; inspect reports.\n' >&2; rc=1
  fi
  if [[ "$("${d[@]}" inspect -f '{{.Id}} {{.State.StartedAt}}' "$worker")" == "$worker_before" ]]; then
    printf 'Original mock worker container and start time unchanged.\n'
  else
    printf 'WARNING: Mock worker identity/start time changed.\n' >&2; rc=1
  fi
  printf 'Safe reports: %s\n' "$report"
  if ((rc != 0)); then printf 'Recovery incomplete. Data retained, no automatic destructive cleanup.\n' >&2; fi
  exit "$rc"
}
trap finish EXIT
printf 'Recovery preflight PASS. Recreating only Gemini/OpenAI mock gateways; no build, pull or worker restart.\n'
"${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate gemini openai
verify_mock_network
"${compose[@]}" ps
python3 "$root/runtime/scripts/acceptance_mock.py" "$envfile" | tee "$report/acceptance.txt"
printf 'Phase 4 network repair and mock acceptance PASS.\n'
