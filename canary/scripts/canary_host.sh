#!/usr/bin/env bash
# One owner-run authorization: two one-shot paid calls MAX. No prior stack
# changes, no arbitrary commands, no provider key in argv/env/context/reports.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
root="$PWD"
die(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
resume=false
if [[ $# == 2 && "$1" == --run-once && "$2" == --approve-reservation-1250-milli ]]; then :
elif [[ $# == 3 && "$1" == --resume-setup && "$2" == run.w2EaxF0E && "$3" == --approve-reservation-1250-milli ]]; then resume=true
else die 'Usage: --run-once --approve-reservation-1250-milli OR --resume-setup run.w2EaxF0E --approve-reservation-1250-milli (local reservation, not hard provider billing cap).'; fi
[[ "$(hostname -s)" == felicstudio && "$(id -u)" != 0 && "$(id -g)" != 0 ]] || die 'Run as normal owner on audited felicstudio.'
app_parent=/SSD-02/Felic-AI-Production
app="$app_parent/phase5d-canary"
meta="$app_parent/phase5b2b-metadata"
nas_parent='/mnt/disk1/FS/FS - Shooting/_Felic AI Production'
out="$nas_parent/phase5d-canary"
network=felic-ai-phase5d-canary-egress
container=felic-ai-phase5d-canary-once
decoder=felic-ai-phase5d-canary-decode
tag=felic-ai-phase5d-canary:one-shot
uid=$(id -u); gid=$(id -g)
for c in docker python3 sha256sum findmnt ss realpath df awk grep sort cmp tee mktemp readlink stat base64 find chmod; do command -v "$c" >/dev/null || die "Missing $c"; done
sha256sum -c CHECKPOINT_SHA256SUMS.txt >/dev/null || die 'Repository checksum mismatch.'
# Exact existing read-only health and disk/network checks. No metadata request.
bash metadata/scripts/metadata_host.sh --preflight
d=(docker --host unix:///var/run/docker.sock)
if ! "${d[@]}" info >/dev/null 2>&1; then d=(sudo docker --host unix:///var/run/docker.sock); "${d[@]}" info >/dev/null || die 'No Docker access.'; fi
base_id=$(python3 -I canary/scripts/verify_metadata.py)
base_tag=''
for t in felic-ai-phase5b2b-metadata:guarded-r1 felic-ai-phase5b2b-metadata:guarded; do
  if [[ "$("${d[@]}" image inspect -f '{{.Id}} {{index .Config.Labels "com.felic.phase"}}' "$t" 2>/dev/null || true)" == "$base_id phase5b2b" ]]; then base_tag="$t"; break; fi
done
[[ -n "$base_tag" ]] || die 'Accepted guard base image/tag not verified.'
decode_id=$("${d[@]}" inspect -f '{{.Image}}' felic-ai-worker-phase5a-staging)
[[ "$decode_id" =~ ^sha256:[a-f0-9]{64}$ && "$("${d[@]}" image inspect -f '{{.Id}}' "$decode_id")" == "$decode_id" ]] || die 'Accepted ImageMagick image unavailable.'
for path in "$app_parent" "$nas_parent"; do [[ -d "$path" && "$(realpath "$path")" == "$path" ]] || die 'Existing parent missing/redirected.'; done
if [[ "$resume" == false ]]; then
 for path in "$app" "$out"; do [[ ! -e "$path" && ! -L "$path" && "$(realpath -m "$path")" == "$path" ]] || die 'Canary path exists; review, do not rerun.'; done
fi
for name in "$container" "$decoder"; do
  if "${d[@]}" container inspect "$name" >/dev/null 2>&1; then die 'Existing canary container name; no intervention.'; fi
done
if "${d[@]}" network inspect "$network" >/dev/null 2>&1; then die 'Canary network exists; review.'; fi
if "${d[@]}" image inspect "$tag" >/dev/null 2>&1; then die 'Canary image tag exists; review.'; fi
# GNU mkdir may inherit SGID from the shared NAS parent even with -m 0700.
# Clear only the just-created directory's special bits, never an ancestor.
private_mode(){
 local p="$1" mode
 [[ -d "$p" && ! -L "$p" && -O "$p" && "$(realpath "$p")" == "$p" ]] || die "Directory ownership/path invalid: $p"
 mode=$(stat -c %a -- "$p")
 case "$mode" in
  700) ;;
  2700) chmod 00700 -- "$p";;
  *) die "Unexpected directory mode $mode: $p";;
 esac
 [[ "$(stat -c %a -- "$p")" == 700 ]] || die "Private directory could not be verified: $p"
}
newdir(){
 local p="$1"
 [[ ! -e "$p" && ! -L "$p" && "$(realpath -m "$p")" == "$p" ]] || die "Directory exists/redirected: $p"
 if [[ -w "$(dirname "$p")" ]]; then mkdir -m 0700 -- "$p"; else sudo mkdir -m 0700 -- "$p"; sudo chown "$uid:$gid" -- "$p"; fi
 private_mode "$p"
}

snapshot(){ local ids; ids=$("${d[@]}" ps -aq); if [[ -n "$ids" ]]; then "${d[@]}" inspect -f '{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}}' $ids | LC_ALL=C sort; fi; }
listeners(){ ss -H -lnt | awk '$4 ~ /:(6379|5432|8787|18781|18782|18881|18882)$/ {print $4}' | LC_ALL=C sort; }
report=''; network_id=''
finish(){
 local rc=$?;trap - EXIT
 if [[ -n "$network_id" ]]; then
   if [[ "$("${d[@]}" network inspect -f '{{.Id}} {{index .Labels "com.felic.phase"}} {{len .Containers}}' "$network" 2>/dev/null || true)" == "$network_id phase5d 0" ]]; then "${d[@]}" network rm "$network_id" >/dev/null || rc=1
   else printf 'Canary network retained for safe review; no other network touched.\n' >&2;rc=1;fi
 fi
 if [[ -n "$report" ]]; then
   snapshot > "$report/containers.after.txt" || rc=1;listeners > "$report/listeners.after.txt" || rc=1
   if cmp -s "$report/containers.before.txt" "$report/containers.after.txt" && cmp -s "$report/listeners.before.txt" "$report/listeners.after.txt"; then printf 'Existing container IDs/states/start times and monitored listener baseline unchanged.\n';else printf 'WARNING: infrastructure baseline changed; no automatic intervention.\n' >&2;rc=1;fi
   bash "$root/metadata/scripts/metadata_host.sh" --preflight || rc=1
   printf 'Safe canary reports: %s\n' "$report"
   printf 'Dedicated native output: %s\n' "$out"
 fi
 if ((rc==0)); then printf 'Phase 5D one-shot live canary PASS. Two verified native originals; no upload, retry, or cutover. Actual billed cost not yet reconciled.\n';else printf 'Phase 5D incomplete; preserve attempt markers, output and safe reports. DO NOT rerun blindly.\n' >&2;fi
 exit "$rc"
}
# A one-time root is itself a persistent operation marker even if setup fails.
if [[ "$resume" == true ]]; then
 # Exact original setup-only state, no extra files/dirs or prior recovery.
 python3 -I canary/scripts/verify_setup_recovery.py
 # Atomic, persistent single-use marker. A competing/repeated recovery stops.
 newdir "$app/recovery-r1"
else
 newdir "$app";newdir "$app/reports"
fi
report=$(mktemp -d "$app/reports/run.XXXXXXXX")
snapshot > "$report/containers.before.txt";listeners > "$report/listeners.before.txt"
trap finish EXIT
if [[ "$resume" == true ]]; then
 # Recheck the only preexisting output directory before its narrow repair.
 [[ -d "$out" && ! -L "$out" && -O "$out" && "$(realpath "$out")" == "$out" ]] || die 'Recovery output directory is not owner-owned/canonical.'
 remaining=$(find "$out" -mindepth 1 -maxdepth 1 -print -quit) || die 'Cannot inspect recovery output.'
 [[ -z "$remaining" ]] || die 'Recovery output is not empty.'
 private_mode "$out"
 printf 'Setup-only R1 recovery accepted; original report preserved. Output mode verified 0700.\n'
else
 newdir "$out"
fi
newdir "$out/gemini";newdir "$out/openai";newdir "$app/decoder-fixture"
# Source-only build context, never includes NAS or credential files.
ctx=$(mktemp -d "$app/build.XXXXXXXX")
mkdir -p "$ctx/canary/test" "$ctx/runtime"
cp -- canary/*.mjs canary/entrypoint.sh "$ctx/canary/"
cp -- canary/test/*.mjs "$ctx/canary/test/"
cp -- runtime/storage.mjs "$ctx/runtime/"
cp -- canary/Dockerfile "$ctx/Dockerfile"
[[ "$("${d[@]}" image inspect -f '{{.Id}}' "$base_tag")" == "$base_id" ]] || die 'Accepted base tag changed.'
"${d[@]}" build --pull=false --network=none --build-arg "BASE=$base_tag" --label com.felic.phase=phase5d -t "$tag" "$ctx"
image_id=$("${d[@]}" image inspect -f '{{.Id}}' "$tag")
[[ "$image_id" =~ ^sha256:[a-f0-9]{64}$ && "$image_id" != "$base_id" && "$("${d[@]}" image inspect -f '{{.Id}} {{index .Config.Labels "com.felic.phase"}}' "$image_id")" == "$image_id phase5d" ]] || die 'New canary image identity invalid.'
printf '%s\n' "$image_id" > "$app/image-id.txt"
# Independent trusted decoder using existing *image*, not existing container.
# Only dedicated image files mounted RO. Full decoding with convert, not
# just identify/header check. Network none, no credentials, no published port.
decode_check(){
 local folder="$1" name="$2" w="$3" h="$4" format="$5" log="$6"
 [[ "$name" == original-01.png || "$name" == original-01.jpg || "$name" == original-01.webp ]] || die 'Decoder basename refused.'
 "${d[@]}" run --rm --pull=never --network none --name "$decoder" --label com.felic.phase=phase5d    --user "$uid:$gid" --read-only --cap-drop ALL --security-opt no-new-privileges:true --memory 2g --cpus 1 --pids-limit 64    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=600m,mode=1777    --mount "type=bind,source=$folder,target=/verify,readonly" --entrypoint /bin/sh "$decode_id"    -ec 'convert -limit memory 256MiB -limit map 512MiB -limit disk 512MiB -regard-warnings "/verify/$1" null:; identify -limit memory 256MiB -limit map 512MiB -limit disk 512MiB -regard-warnings -format "%m %w %h\n" "/verify/$1"' sh "$name" > "$log" 2>"$log.stderr.txt"
 [[ "$(cat "$log")" == "$format $w $h" ]] || die 'Independent full image decode/dimension verification failed.'
}
printf '%s' 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC' | base64 -d > "$app/decoder-fixture/original-01.png"
decode_check "$app/decoder-fixture" original-01.png 2 2 PNG "$report/decoder-fixture.txt"
printf 'Offline full image decoder preflight PASS.\n'
network_id=$("${d[@]}" network create --driver bridge --ipv6=false --label com.felic.phase=phase5d "$network")
network_empty(){ [[ "$("${d[@]}" network inspect -f '{{.Id}} {{.Driver}} {{.Internal}} {{.EnableIPv6}} {{index .Labels "com.felic.phase"}} {{len .Containers}}' "$network")" == "$network_id bridge false false phase5d 0" ]] || die 'Isolated canary network identity/membership invalid.'; }
baseline(){ snapshot | cmp -s "$report/containers.before.txt" - && listeners | cmp -s "$report/listeners.before.txt" - || die 'Existing infrastructure baseline changed. Do not intervene.'; }
run_one(){
 local p="$1" mode="$2" pin hostns paid live result stderr rcfile
 local -a mounts pipe_rc
 network_empty;baseline
 pin=$(mktemp -d "$report/pin.$p.$mode.XXXXXXXX")
 python3 -I "$root/metadata/scripts/resolve_pin.py" "$p" "$pin/pin.json"
 chmod 0755 "$pin";chmod 0444 "$pin/pin.json"
 hostns=$(readlink /proc/self/ns/net)
 [[ "$hostns" =~ ^net:\[[0-9]+\]$ ]] || die 'Host network namespace unknown.'
 result="$report/$mode-$p.json";stderr="$report/$mode-$p.stderr.txt";rcfile="$report/$mode-$p.exit-codes.txt"
 mounts=(--mount "type=bind,source=$pin,target=/run/felic-pin,readonly"
         --mount "type=bind,source=$out/$p,target=/run/felic-output")
 paid=false;live=canary-guard
 if [[ "$mode" == live ]]; then
   # Persistent attempt directory created BEFORE launching any paid container.
   # Exact scoped provider secret directory, read-only, no other key mount.
   newdir "$app/attempt-$p"
   mounts+=(--mount "type=bind,source=$app/attempt-$p,target=/run/felic-attempt"
            --mount "type=bind,source=$meta/provider-secrets/$p,target=/run/felic-provider-secrets,readonly")
   paid=true;live=canary-paid
 fi
 if "${d[@]}" run --rm --pull=never --network "$network" --name "$container"    --label com.felic.phase=phase5d --user 0:0 --read-only --memory 2g --cpus 1 --pids-limit 64    --tmpfs /run/felic-fw:rw,nosuid,nodev,noexec,size=1m,mode=0700    --cap-drop ALL --cap-add NET_ADMIN --cap-add SETPCAP --cap-add SETUID --cap-add SETGID    --security-opt no-new-privileges:true    --sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl net.ipv6.conf.default.disable_ipv6=1    -e FELIC_CANARY_APPROVAL=phase5d-one-shot-1250-milli -e "FELIC_CANARY_MODE=$mode"    -e "FELIC_CANARY_PROVIDER=$p" -e "FELIC_PAID_ENABLED=$paid" -e "FELIC_LIVE_NETWORK=$live"    -e "FELIC_HOST_NETNS=$hostns" -e "FELIC_PROBE_UID=$uid" -e "FELIC_PROBE_GID=$gid"    "${mounts[@]}" "$image_id" 2>"$stderr" | tee "$result"; then pipe_rc=("${PIPESTATUS[@]}");else pipe_rc=("${PIPESTATUS[@]}");fi
 printf 'docker_run=%s\ntee=%s\n' "${pipe_rc[0]}" "${pipe_rc[1]}" > "$rcfile"
 [[ "${pipe_rc[0]}" == 0 && "${pipe_rc[1]}" == 0 ]] || die "$p $mode failed; preserve reports and attempt marker."
 network_empty;baseline
}
for p in gemini openai; do
 run_one "$p" guard
 python3 -I "$root/canary/scripts/verify_result.py" "$p" "$report/guard-$p.json" "$out/$p" guard -
done
printf 'Both canary namespace guards + NAS write checks PASS; zero provider calls and no key mounted yet.\n'
# All prerequisites satisfied. Exactly one paid canary per provider, sequential
# and stop on any uncertainty, wrong dimensions, storage or baseline failure.
printf 'Owner-approved LOCAL reservation $1.25 total (not a hard provider charge cap); at most two generation attempts, no retries/uploads.\n'
for p in gemini openai; do
 run_one "$p" live
 name=$(python3 -I "$root/canary/scripts/verify_result.py" "$p" "$report/live-$p.json" "$out/$p" live "$app/attempt-$p")
 case "$name" in *.png) format=PNG;; *.jpg) format=JPEG;; *.webp) format=WEBP;; *) die 'Invalid image format';; esac
 case "$p" in gemini) w=4096;h=4096;; openai) w=3840;h=2160;; esac
 decode_check "$out/$p" "$name" "$w" "$h" "$format" "$report/decode-$p.txt"
 printf '%s native decode + NAS SHA-256 PASS: %s/%s/%s\n' "$p" "$out" "$p" "$name"
done
printf 'Both images passed. Actual provider billing remains unreconciled.\n'
