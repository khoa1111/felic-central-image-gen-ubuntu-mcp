#!/usr/bin/env bash
# Approved one-time Phase 5B.1 isolated staging deployment.
# Zero live provider calls. Never restart or modify Phase 4 or any existing service.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
root="$PWD"
source production/scripts/staging_common.sh
[[ "${1:-}" == --deploy && $# == 1 ]] || die 'Usage: bash production/scripts/deploy_staging.sh --deploy'
initialize_staging
preflight_staging
baseline=$(snapshot_existing)
listeners_before=$(existing_listeners)
uid=$(id -u); gid=$(id -g)
new_private_dir(){
  local path="$1"
  [[ ! -e "$path" && ! -L "$path" && "$(realpath -m -- "$path")" == "$path" ]] || die "Unexpected existing/redirected path: $path"
  if [[ -w "$(dirname -- "$path")" ]]; then
    mkdir -m 0700 -- "$path"
  else
    # mkdir must create a new path atomically; never chmod/chown an existing tree.
    sudo mkdir -m 0700 -- "$path"
    sudo chown "$uid:$gid" -- "$path"
  fi
  [[ -d "$path" && -O "$path" && -w "$path" && "$(realpath -- "$path")" == "$path" ]] || die "Cannot use new directory: $path"
}
for path in "$app" "$out" "$refs" "$app/data" "$app/reports" "$refs/demo" "$refs/other"; do new_private_dir "$path"; done
report=$(mktemp -d "$app/reports/acceptance.XXXXXXXX")
printf '%s\n' "$baseline" > "$report/containers.before.txt"
printf '%s\n' "$listeners_before" > "$report/listeners.before.txt"
printf '{"demo":"demo"}\n' > "$app/projects.json"
cp -- "$root/phase5a.policy.example.json" "$app/policy.json"
python3 - "$refs" <<'PY'
from pathlib import Path
import base64,sys
p=Path(sys.argv[1]); b=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC")
for name in ('demo/fixture.png','outside.png','other/fixture.png'):
    (p/name).write_bytes(b)
(p/'demo/escape.png').symlink_to('../outside.png')
(p/'demo/linkdir').symlink_to('../other',target_is_directory=True)
PY
{
  printf 'FELIC_PHASE5A_UID=%s\nFELIC_PHASE5A_GID=%s\n' "$uid" "$gid"
  printf 'FELIC_PHASE5A_DATA="%s/data"\nFELIC_PHASE5A_OUTPUT="%s"\nFELIC_PHASE5A_REFERENCES="%s"\nFELIC_PHASE5A_REGISTRY="%s/projects.json"\nFELIC_PHASE5A_POLICY="%s/policy.json"\n' "$app" "$out" "$refs" "$app" "$app"
  for key in GEMINI_STAGING_SIGNING_SECRET OPENAI_STAGING_SIGNING_SECRET GEMINI_STAGING_OWNER_CODE OPENAI_STAGING_OWNER_CODE; do
    printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
  done
} > "$envfile"
chmod 600 "$envfile"
# Force Compose to use this freshly generated staging env, never caller's values.
unset FELIC_PHASE5A_UID FELIC_PHASE5A_GID FELIC_PHASE5A_DATA FELIC_PHASE5A_OUTPUT FELIC_PHASE5A_REFERENCES FELIC_PHASE5A_REGISTRY FELIC_PHASE5A_POLICY GEMINI_STAGING_SIGNING_SECRET OPENAI_STAGING_SIGNING_SECRET GEMINI_STAGING_OWNER_CODE OPENAI_STAGING_OWNER_CODE
compose=("${d[@]}" compose --project-name "$project" --project-directory "$root" --env-file "$envfile" -f "$root/compose.phase5a.yaml")
worker_stopped=0
finish(){
  local rc=$?
  trap - EXIT
  # If acceptance failed while deliberately stopped, restore ONLY the new worker.
  if ((worker_stopped)); then
    printf 'Restoring the isolated staging worker after interrupted recovery check.\n'
    "${compose[@]}" start worker || rc=1
  fi
  snapshot_existing > "$report/containers.after.txt" || rc=1
  existing_listeners > "$report/listeners.after.txt" || rc=1
  if cmp -s "$report/containers.before.txt" "$report/containers.after.txt" && cmp -s "$report/listeners.before.txt" "$report/listeners.after.txt"; then
    printf 'Existing containers including Phase 4 and Redis/PostgreSQL/8787/18781/18782 listener baseline unchanged.\n'
  else
    printf 'WARNING: Existing-service baseline changed; inspect reports, no automatic intervention.\n' >&2
    rc=1
  fi
  if ! (phase4_health); then rc=1; fi
  printf 'Safe staging reports: %s\n' "$report"
  if ((rc==0)); then printf 'Phase 5B.1 acceptance PASS. No real API key, paid call, tunnel or connector change.\n'
  else printf 'Phase 5B.1 acceptance incomplete; staging data retained. Do not rerun blindly.\n' >&2; fi
  exit "$rc"
}
trap finish EXIT
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build
verify_staging
"${compose[@]}" ps
python3 "$root/production/scripts/acceptance_staging.py" initial "$envfile" "$report" | tee "$report/initial.txt"
# Stop/restart only newly built staging worker. Existing Phase 4 worker is untouched.
worker_id=$("${d[@]}" inspect -f '{{.Id}}' "$worker")
worker_start=$("${d[@]}" inspect -f '{{.State.StartedAt}}' "$worker")
worker_image=$("${d[@]}" inspect -f '{{.Image}}' "$worker")
[[ "$worker_image" == sha256:* ]] || die 'Cannot identify existing staging image.'
gateways_before=$("${d[@]}" inspect -f '{{.Id}} {{.State.StartedAt}}' felic-gemini-phase5a-staging felic-openai-phase5a-staging)
worker_stopped=1
"${compose[@]}" stop -t 45 worker
[[ "$("${d[@]}" inspect -f '{{.State.Running}}' "$worker")" == false ]] || die 'Staging worker did not stop.'
# Deterministic crash-state simulation: one-off uses the already-built image,
# explicit staging mounts, the same flock, --network none and NO OAuth/provider keys.
# No Compose service rebuild or automatic image pull.
"${d[@]}" run --rm --pull=never --network none --name "$seed_container" \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true --user "$uid:$gid" --memory 2g --cpus 1 \
  -e ROLE=worker -e FELIC_MODE=production-staging -e FELIC_PAID_ENABLED=false -e FELIC_LIVE_NETWORK=false \
  -e FELIC_PHASE5B_RECOVERY_SEED=authorized-fixture-only \
  -e FELIC_PHASE5A_REGISTRY_FILE=/config/projects.json -e FELIC_PHASE5A_POLICY_FILE=/config/policy.json \
  -e FELIC_REFERENCES_ROOT=/references -e "FELIC_HOST_OUTPUT_ROOT=$out" \
  --mount "type=bind,source=$app/data,target=/data" \
  --mount "type=bind,source=$out,target=/outputs" \
  --mount "type=bind,source=$refs,target=/references,readonly" \
  --mount "type=bind,source=$app/projects.json,target=/config/projects.json,readonly" \
  --mount "type=bind,source=$app/policy.json,target=/config/policy.json,readonly" \
  --entrypoint flock "$worker_image" -F -n /data/worker.lock node production/recovery-fixture.mjs | tee "$report/recovery-seed.json"
"${compose[@]}" start worker
worker_stopped=0
[[ "$("${d[@]}" inspect -f '{{.Id}}' "$worker")" == "$worker_id" ]] || die 'Staging worker was unexpectedly recreated.'
[[ "$("${d[@]}" inspect -f '{{.State.StartedAt}}' "$worker")" != "$worker_start" ]] || die 'Staging worker restart not observed.'
[[ "$("${d[@]}" inspect -f '{{.Id}} {{.State.StartedAt}}' felic-gemini-phase5a-staging felic-openai-phase5a-staging)" == "$gateways_before" ]] || die 'Staging gateway identities or start times changed.'
verify_staging
python3 "$root/production/scripts/acceptance_staging.py" restart "$envfile" "$report" | tee "$report/restart.txt"
python3 - "$refs/demo/fixture.png" <<'PY'
import hashlib,pathlib,sys
if hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest()!="7c3c919026a6f27ace0891b608cc0697fec53dedc25562bfd1443285557cdf8f":
    raise SystemExit("BLOCKED: read-only reference changed")
print("Reference fixture checksum unchanged.")
PY
printf 'Staging worker restarted; staging gateway IDs/start times unchanged.\n'
