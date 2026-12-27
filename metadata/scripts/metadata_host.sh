#!/usr/bin/env bash
# One-shot owner-run Phase 5B.2B. Never use Docker host networking, root shell,
# or the accepted Compose projects. No secret values are read or printed here.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
root="$PWD"
die(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
[[ "$(hostname -s)" == felicstudio && "$(id -u)" != 0 && "$(id -g)" != 0 ]] || die 'Run as the normal user on audited Ubuntu host felicstudio.'
app_parent=/SSD-02/Felic-AI-Production
app="$app_parent/phase5b2b-metadata"
image_tag=felic-ai-phase5b2b-metadata:guarded
recovery_tag=felic-ai-phase5b2b-metadata:guarded-r1
network=felic-ai-phase5b2b-metadata-egress
container=felic-ai-phase5b2b-metadata-probe
uid=$(id -u); gid=$(id -g)
for c in docker python3 sha256sum findmnt ss realpath df awk grep sort sed cmp tee mktemp readlink stat tail; do command -v "$c" >/dev/null || die "Missing $c"; done
d=(docker --host unix:///var/run/docker.sock)
if ! "${d[@]}" info >/dev/null 2>&1; then d=(sudo docker --host unix:///var/run/docker.sock); "${d[@]}" info >/dev/null || die 'No local Docker access.'; fi
snapshot(){ local ids; ids=$("${d[@]}" ps -aq); if [[ -n "$ids" ]]; then "${d[@]}" inspect -f '{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}}' $ids | LC_ALL=C sort; fi; }
listeners(){ ss -H -lnt | awk '$4 ~ /:(6379|5432|8787|18781|18782|18881|18882)$/ {print $4}' | LC_ALL=C sort; }
accepted_health(){
  local n e p
  for n in felic-ai-worker-phase3-mock felic-ai-worker-phase5a-staging felic-gemini-phase3-mock felic-openai-phase3-mock felic-gemini-phase5a-staging felic-openai-phase5a-staging; do
    [[ "$("${d[@]}" inspect -f '{{.State.Running}}' "$n")" == true ]] || die "Accepted container not running: $n"
  done
  for e in felic-gemini-phase3-mock:18781 felic-openai-phase3-mock:18782 felic-gemini-phase5a-staging:18881 felic-openai-phase5a-staging:18882; do
    n=${e%:*}; p=${e#*:}
    [[ "$("${d[@]}" port "$n")" == "8080/tcp -> 127.0.0.1:$p" ]] || die "Accepted port changed: $n"
  done
  python3 -I - <<'PY'
import http.client,json
for port in (18781,18782,18881,18882):
    try:
        c=http.client.HTTPConnection('127.0.0.1',port,timeout=5)
        c.request('GET','/health')
        r=c.getresponse();b=json.loads(r.read(4096));c.close()
        if r.status!=200 or b.get('status')!='ok':raise ValueError()
        if port in (18881,18882) and (b.get('paid_enabled') is not False or b.get('live_network_enabled') is not False):raise ValueError()
    except Exception:raise SystemExit(f'BLOCKED: accepted gateway health {port}')
print('Both accepted stacks: read-only health PASS.')
PY
}
preflight(){
  local m disk free ver
  ver=$("${d[@]}" version --format '{{.Server.Version}}')
  [[ "$ver" =~ ^([0-9]+)\. ]] && (( BASH_REMATCH[1]>=28 )) || die 'Docker Engine >=28 required.'
  for m in /SSD-02 /mnt/disk1; do [[ "$(findmnt -n -o TARGET --mountpoint "$m")" == "$m" ]] || die "Mount absent: $m"; [[ "$(df -Pk "$m" | awk 'NR==2{print $4}')" -ge 1048576 ]] || die "Disk space low: $m"; done
  disk=$("${d[@]}" info -f '{{.DockerRootDir}}')
  free=$(df -Pk "$disk" 2>/dev/null | awk 'NR==2{print $4}') || free=$(sudo df -Pk "$disk" | awk 'NR==2{print $4}')
  [[ "$free" =~ ^[0-9]+$ && "$free" -ge 4194304 ]] || die 'Docker disk free space <4GiB/unverified.'
  [[ "$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)" -ge 4194304 ]] || die 'Available RAM <4GiB.'
  [[ -d "$app_parent" && "$(realpath "$app_parent")" == "$app_parent" ]] || die 'Unexpected app parent.'
  if "${d[@]}" container inspect "$container" >/dev/null 2>&1; then die 'Probe container name exists; review before cleanup.'; fi
  if "${d[@]}" network inspect "$network" >/dev/null 2>&1; then die 'Probe network name exists; review before cleanup.'; fi
  accepted_health
  printf 'Metadata preflight PASS (no new ports required; Docker %s).\n' "$ver"
}
new_dir(){
  local x="$1"
  [[ ! -e "$x" && ! -L "$x" && "$(realpath -m "$x")" == "$x" ]] || die "Path exists/redirected: $x"
  if [[ -w "$(dirname "$x")" ]]; then mkdir -m 0700 -- "$x"; else sudo mkdir -m 0700 -- "$x"; sudo chown "$uid:$gid" -- "$x"; fi
  [[ -O "$x" && "$(realpath "$x")" == "$x" ]] || die "Ownership not verified: $x"
}
assert_dir(){
  local x="$1"
  [[ -d "$x" && ! -L "$x" && -O "$x" && "$(realpath "$x")" == "$x" && "$(stat -c %a "$x")" == 700 ]] || die "Private directory not verified: $x"
}
# Baseline snapshots and cleanup target only the network that THIS execution created.
network_id=''
report=''
prepared=0
probed=''
finish(){
  local rc=$?
  trap - EXIT
  if [[ -n "$network_id" ]]; then
    if [[ "$("${d[@]}" network inspect -f '{{.Id}} {{index .Labels "com.felic.phase"}}' "$network" 2>/dev/null || true)" == "$network_id phase5b2b" ]]; then
      "${d[@]}" network rm "$network_id" >/dev/null || { printf 'Probe network retained; inspect manually.\n' >&2; rc=1; }
    else printf 'Probe network identity changed; no cleanup attempted.\n' >&2; rc=1; fi
  fi
  if [[ -n "$report" ]]; then
    snapshot > "$report/containers.after.txt" || rc=1
    listeners > "$report/listeners.after.txt" || rc=1
    if cmp -s "$report/containers.before.txt" "$report/containers.after.txt" && cmp -s "$report/listeners.before.txt" "$report/listeners.after.txt"; then
      printf 'Existing container IDs/states/start times and listener baseline unchanged.\n'
    else printf 'WARNING: baseline changed; no intervention on existing services.\n' >&2; rc=1; fi
    (accepted_health) || rc=1
    printf 'Safe reports: %s\n' "$report"
  fi
  if ((rc==0)); then
    if ((prepared)); then
      [[ -f "$report/tested-image-id.txt" && "$(cat "$report/tested-image-id.txt")" == "$image_id" ]] || rc=1
      if ((rc==0)); then printf '%s\n' "$image_id" > "$app/guard-image-id.txt" || rc=1; fi
      if ((rc==0)); then printf '%s\n' "$report" > "$app/guard-report-path.txt" || rc=1; fi
      if ((rc==0)); then printf 'Phase 5B.2B guarded metadata preparation PASS (zero provider API requests; NO provider key mounted).\n'; fi
    elif [[ -n "$probed" ]]; then printf 'Metadata-only catalog probe PASS for %s; generation/price entitlement still unverified.\n' "$probed"; fi
  else printf 'Phase 5B.2B operation incomplete; retain safe reports, do not retry blindly.\n' >&2; fi
  exit "$rc"
}
begin_report(){
  report=$(mktemp -d "$app/reports/run.XXXXXXXX")
  snapshot > "$report/containers.before.txt"
  listeners > "$report/listeners.before.txt"
  trap finish EXIT
}
new_network(){
  network_id=$("${d[@]}" network create --driver bridge --ipv6=false --label com.felic.phase=phase5b2b "$network")
  [[ "$("${d[@]}" network inspect -f '{{.Id}} {{.Driver}} {{.Internal}} {{.EnableIPv6}} {{index .Labels "com.felic.phase"}} {{len .Containers}}' "$network")" == "$network_id bridge false false phase5b2b 0" ]] || die 'Probe network identity invalid.'
}
run_one(){
  local provider="$1" guard="$2" result="$3" pincfg hostns stderr rcfile
  local -a pipe_rc
  stderr="${result%.json}.stderr.txt"
  rcfile="${result%.json}.exit-codes.txt"
  [[ ! -e "$stderr" && ! -L "$stderr" && ! -e "$rcfile" && ! -L "$rcfile" ]] || die "Existing diagnostic file."
  pincfg=$(mktemp -d "$report/pin.$provider.XXXXXXXX")
  python3 -I "$root/metadata/scripts/resolve_pin.py" "$provider" "$pincfg/pin.json"
  # Pin contains only public IP, provider, timestamp. Root init and dropped UID
  # both need read access; parent report directory remains mode 0700.
  chmod 0755 "$pincfg"; chmod 0444 "$pincfg/pin.json"
  hostns=$(readlink /proc/self/ns/net)
  [[ "$hostns" =~ ^net:\[[0-9]+\]$ ]] || die 'Cannot identify host netns.'
  [[ ! -e "$result" && ! -L "$result" ]] || die 'Existing result file.'
  local -a mounts=(--mount "type=bind,source=$pincfg,target=/run/felic-pin,readonly")
  if [[ "$guard" == false ]]; then
    mounts+=(--mount "type=bind,source=$app/provider-secrets/$provider,target=/run/felic-provider-secrets,readonly")
  fi
  # New one-shot container only. Scoped NET_ADMIN in its own namespace at
  # bootstrap; SETPCAP/SETUID/SETGID only to drop ALL caps and become normal UID.
  # No host networking/pid/privileged/Docker socket/etc. No provider key env.
  if "${d[@]}" run --rm --pull=never --network "$network" --name "$container" \
    --label com.felic.phase=phase5b2b --user 0:0 --read-only --memory 256m --cpus 0.5 \
    --tmpfs /run/felic-fw:rw,nosuid,nodev,noexec,size=1m,mode=0700 \
    --cap-drop ALL --cap-add NET_ADMIN --cap-add SETPCAP --cap-add SETUID --cap-add SETGID \
    --security-opt no-new-privileges:true --pids-limit 64 \
    --sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl net.ipv6.conf.default.disable_ipv6=1 \
    -e FELIC_METADATA_MODE=metadata-probe -e FELIC_METADATA_OPERATOR_APPROVED=true \
    -e FELIC_PAID_ENABLED=false -e FELIC_LIVE_NETWORK=metadata-only \
    -e "FELIC_METADATA_PROVIDER=$provider" -e "FELIC_GUARD_ONLY=$guard" \
    -e "FELIC_HOST_NETNS=$hostns" -e "FELIC_PROBE_UID=$uid" -e "FELIC_PROBE_GID=$gid" \
    "${mounts[@]}" "$image_id" 2>"$stderr" | tee "$result"; then
    pipe_rc=("${PIPESTATUS[@]}")
  else
    pipe_rc=("${PIPESTATUS[@]}")
  fi
  printf 'docker_run=%s\ntee=%s\n' "${pipe_rc[0]}" "${pipe_rc[1]}" > "$rcfile"
  if [[ "$guard" == true ]]; then
    # Guard does not mount a key directory or call a provider. Diagnostic only.
    printf 'Guard %s Docker exit=%s; stderr tail:\n' "$provider" "${pipe_rc[0]}"
    tail -n 40 "$stderr"
  fi
  [[ "${pipe_rc[0]}" == 0 && "${pipe_rc[1]}" == 0 ]] || die "Guard/probe command failed for $provider; safe diagnostic exit file: $rcfile"
}
check_guard(){
  python3 -I - "$1" "$2" <<'PY'
import json,sys
try:
    v=json.load(open(sys.argv[1]))
    assert v.get('provider')==sys.argv[2] and v.get('result')=='egress_guard_ok' and v.get('simulated') is True and v.get('metadata_attempts')==0 and v.get('credential_configured') is False
    assert all(v.get(k) is True for k in ('network_namespace_distinct','capabilities_dropped','ipv6_disabled','filter_rules_verified'))
    assert v.get('generation_calls')==v.get('upload_calls')==0 and v.get('paid_enabled') is False
except Exception:raise SystemExit('BLOCKED: namespace guard result could not be verified')
PY
}
check_image(){
  local id_file="${1:-$app/image-id.txt}"
  [[ -f "$id_file" && -O "$id_file" && ! -L "$id_file" && "$(realpath "$id_file")" == "$id_file" ]] || die 'Missing prepared image identity.'
  image_id=$(cat "$id_file")
  [[ "$image_id" =~ ^sha256:[a-f0-9]{64}$ && "$("${d[@]}" image inspect -f '{{.Id}} {{index .Config.Labels "com.felic.phase"}}' "$image_id")" == "$image_id phase5b2b" ]] || die 'Image identity mismatch.'
}
case "${1:-}" in
  --preflight)
    [[ $# == 1 ]] || die 'Usage: --preflight'
    preflight; printf 'No changes made.\n';;
  --prepare-and-verify)
    [[ $# == 2 && "$2" == --approve-isolated-netadmin-init ]] || die 'Explicit owner scope required: --prepare-and-verify --approve-isolated-netadmin-init'
    preflight
    [[ ! -e "$app" && ! -L "$app" ]] || die 'New app path already exists; do not blindly rerun.'
    if "${d[@]}" image inspect "$image_tag" >/dev/null 2>&1; then die 'Probe image tag already exists.'; fi
    sha256sum -c CHECKPOINT_SHA256SUMS.txt >/dev/null || die 'Repository checksum mismatch.'
    for x in "$app" "$app/reports" "$app/provider-secrets" "$app/provider-secrets/openai" "$app/provider-secrets/gemini"; do new_dir "$x"; done
    begin_report
    # Build a minimal source-only context; never send the user checkout/NAS or key dirs.
    ctx=$(mktemp -d "$app/build.XXXXXXXX")
    mkdir "$ctx/connectivity" "$ctx/metadata"
    cp -- connectivity/*.mjs "$ctx/connectivity/"
    cp -- metadata/*.mjs metadata/entrypoint.sh "$ctx/metadata/"
    cp -- Dockerfile.phase5b2b "$ctx/Dockerfile"
    "${d[@]}" build --pull=false --label com.felic.phase=phase5b2b -t "$image_tag" "$ctx"
    "${d[@]}" image inspect -f '{{.Id}}' "$image_tag" > "$app/image-id.txt"
    check_image
    printf '%s\n' "$image_id" > "$report/tested-image-id.txt"
    new_network
    for p in openai gemini; do
      run_one "$p" true "$report/guard-$p.json"
      check_guard "$report/guard-$p.json" "$p"
    done
    # EXIT hook writes readiness marker only after cleanup and unchanged baseline.
    prepared=1
    ;;
  --recover-guard-r1)
    [[ $# == 3 && "$3" == --approve-isolated-netadmin-init ]] || die 'Usage: --recover-guard-r1 run.XXXXXXXX --approve-isolated-netadmin-init'
    prior="$2"
    preflight
    python3 -I "$root/metadata/scripts/validate_recovery.py" "$app" "$prior"
    check_image
    initial_image_id="$image_id"
    [[ "$("${d[@]}" image inspect -f '{{.Id}}' "$image_tag")" == "$initial_image_id" ]] || die 'Original image tag/ID mismatch.'
    if "${d[@]}" image inspect "$recovery_tag" >/dev/null 2>&1; then die 'Recovery image tag exists; review, do not rerun.'; fi
    sha256sum -c CHECKPOINT_SHA256SUMS.txt >/dev/null || die 'Repository checksum mismatch.'
    # One bounded diagnostic recovery. Prior image, image-id.txt, report and
    # data retained. No credentials, provider calls, attempt files or paid calls.
    new_dir "$app/recovery-r1"
    begin_report
    printf '%s\n' "$prior" > "$report/original-report-basename.txt"
    printf '%s\n' "$initial_image_id" > "$report/original-image-id.txt"
    ctx=$(mktemp -d "$app/recovery-r1/build.XXXXXXXX")
    mkdir "$ctx/connectivity" "$ctx/metadata"
    cp -- connectivity/*.mjs "$ctx/connectivity/"
    cp -- metadata/*.mjs metadata/entrypoint.sh "$ctx/metadata/"
    cp -- Dockerfile.phase5b2b "$ctx/Dockerfile"
    "${d[@]}" build --pull=false --label com.felic.phase=phase5b2b -t "$recovery_tag" "$ctx"
    "${d[@]}" image inspect -f '{{.Id}}' "$recovery_tag" > "$report/tested-image-id.txt"
    check_image "$report/tested-image-id.txt"
    [[ "$image_id" != "$initial_image_id" ]] || die 'Recovery diagnostic image was not distinct.'
    new_network
    for p in openai gemini; do
      run_one "$p" true "$report/guard-$p.json"
      check_guard "$report/guard-$p.json" "$p"
    done
    # Marker written only after both guards, cleanup and unchanged baseline.
    prepared=1
    ;;
  --probe)
    [[ $# == 3 && ( "$2" == openai || "$2" == gemini ) && "$3" == --confirm-metadata-only-no-charge ]] || die 'Explicit separate metadata/account billing confirmation required: --probe openai|gemini --confirm-metadata-only-no-charge'
    p="$2"; preflight; assert_dir "$app"; assert_dir "$app/reports"; assert_dir "$app/provider-secrets"; assert_dir "$app/provider-secrets/$p"
    check_image "$app/guard-image-id.txt"
    [[ -f "$app/guard-report-path.txt" && ! -L "$app/guard-report-path.txt" && -O "$app/guard-report-path.txt" ]] || die 'No guard acceptance marker.'
    old_report=$(cat "$app/guard-report-path.txt")
    [[ "$old_report" == "$app/reports/run."* && "$(realpath "$old_report")" == "$old_report" ]] || die 'Invalid guard report path.'
    assert_dir "$old_report"; check_guard "$old_report/guard-$p.json" "$p"
    if [[ -f "$old_report/tested-image-id.txt" && ! -L "$old_report/tested-image-id.txt" && -O "$old_report/tested-image-id.txt" ]]; then
      [[ "$(cat "$old_report/tested-image-id.txt")" == "$image_id" ]] || die "Guard image identity mismatch."
    else
      # Compatibility for previously accepted initial release only.
      [[ -f "$app/image-id.txt" && ! -L "$app/image-id.txt" && -O "$app/image-id.txt" && "$(cat "$app/image-id.txt")" == "$image_id" ]] || die "Original guard image identity mismatch."
    fi
    key="$app/provider-secrets/$p/$p.key"
    [[ -f "$key" && ! -L "$key" && -O "$key" && "$(stat -c %h "$key")" == 1 && "$(stat -c %a "$key")" =~ ^(400|600)$ ]] || die 'Local key file absent or permissions invalid; never paste key into chat.'
    # Persistent one-attempt gate, even on timeout/uncertain result. No rerun.
    new_dir "$app/attempt-$p"
    begin_report
    new_network
    run_one "$p" false "$report/metadata-$p.json"
    python3 -I - "$report/metadata-$p.json" "$p" <<'PY'
import json,sys
try:
    v=json.load(open(sys.argv[1]))
    assert v['provider']==sys.argv[2] and v['result']=='ok' and v['simulated'] is False and v['metadata_attempts']==1 and v['credential_configured'] is True
    assert v['generation_calls']==v['upload_calls']==0 and v['paid_enabled'] is False and v['price_verified'] is False and v['generation_entitlement_verified'] is False
except Exception:raise SystemExit('BLOCKED: metadata result incomplete; do not retry blindly')
PY
    probed="$p";;
  *) die 'Usage: --preflight | --prepare-and-verify --approve-isolated-netadmin-init | --recover-guard-r1 run.XXXXXXXX --approve-isolated-netadmin-init | --probe provider --confirm-metadata-only-no-charge';;
esac
