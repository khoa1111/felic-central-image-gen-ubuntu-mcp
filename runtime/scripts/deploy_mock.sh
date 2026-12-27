#!/usr/bin/env bash
# One-time isolated mock deployment on the audited Ubuntu host. Never edits existing services.
set -euo pipefail
umask 077
die(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
[[ "${1:-}" == --deploy && $# == 1 ]] || die 'Run bash runtime/scripts/deploy_mock.sh --deploy on Ubuntu.'
[[ "$(hostname -s)" == felicstudio ]] || die 'Expected audited Ubuntu hostname felicstudio.'
[[ "$(id -u)" != 0 ]] || die 'Run as your normal Ubuntu user, not root.'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
root="$PWD"
for c in docker python3 openssl findmnt ss realpath df install awk grep sort cmp; do
  command -v "$c" >/dev/null || die "Missing $c; no automatic installation."
done
# Use the local daemon only, irrespective of the current Docker context.
d=(docker --host unix:///var/run/docker.sock)
if ! "${d[@]}" info >/dev/null 2>&1; then
  command -v sudo >/dev/null || die 'Cannot access local Docker socket.'
  d=(sudo docker --host unix:///var/run/docker.sock)
  "${d[@]}" info >/dev/null || die 'Cannot access local Docker socket.'
fi
"${d[@]}" compose version
app_parent=/SSD-02/Felic-AI-Production
app="$app_parent/phase3-mock"
nas_parent='/mnt/disk1/FS/FS - Shooting/_Felic AI Production'
out="$nas_parent/phase3-mock"
refs="$nas_parent/phase3-mock-references"
envfile="$app/mock.env"
project=felic-ai-production-phase3-mock
names=(felic-gemini-phase3-mock felic-openai-phase3-mock felic-ai-worker-phase3-mock)
for mount in /SSD-02 /mnt/disk1; do
  [[ "$(findmnt -n -o TARGET --mountpoint "$mount")" == "$mount" ]] || die "Expected mounted filesystem $mount."
  [[ "$(df -Pk "$mount" | awk 'NR==2 {print $4}')" -ge 1048576 ]] || die "Less than 1 GiB free at $mount."
done
# Image build layers may also consume Docker's existing backing filesystem.
docker_root=$("${d[@]}" info --format '{{.DockerRootDir}}')
[[ -n "$docker_root" && "$docker_root" == /* ]] || die 'Cannot identify Docker data root.'
docker_free=$(df -Pk "$docker_root" 2>/dev/null | awk 'NR==2 {print $4}') || docker_free=$(sudo df -Pk "$docker_root" | awk 'NR==2 {print $4}')
[[ "$docker_free" =~ ^[0-9]+$ && "$docker_free" -ge 4194304 ]] || die 'Less than 4 GiB free for Docker image build (or cannot verify).'
[[ -d '/mnt/disk1/FS/FS - Shooting' ]] || die 'NAS share not found.'
for path in "$app_parent" "$app" "$nas_parent" "$out" "$refs"; do
  [[ "$(realpath -m -- "$path")" == "$path" ]] || die "Unexpected symlink in $path."
done
for path in "$app" "$out" "$refs"; do
  [[ ! -e "$path" && ! -L "$path" ]] || die "Path already exists; refusing to overwrite: $path."
done
for p in 18781 18782; do
  if ss -H -lnt | awk '{print $4}' | grep -E ":${p}$" >/dev/null; then die "Port $p already used."; fi
  if "${d[@]}" ps --format '{{.Ports}}' | grep -E ":${p}->" >/dev/null; then die "Docker port $p already used."; fi
done
for n in "${names[@]}"; do
  if "${d[@]}" container inspect "$n" >/dev/null 2>&1; then die "Container already exists: $n."; fi
done
if "${d[@]}" network inspect "${project}_net" >/dev/null 2>&1; then die 'Mock network already exists.'; fi
[[ -z "$("${d[@]}" ps -aq --filter "label=com.docker.compose.project=$project")" ]] || die 'Compose project already exists.'
printf 'Read-only preflight PASS (host, mounts, ports, Docker identities).\n'
# Record only IDs, names, state and start time; never dump Docker Env.
snapshot(){
  local ids
  ids=$("${d[@]}" ps -aq)
  if [[ -n "$ids" ]]; then
    # Docker IDs are hex and safe for word splitting.
    "${d[@]}" inspect --format '{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}}' $ids |
      awk '$2 !~ /^\/felic-(gemini|openai|ai-worker)-phase3-mock$/' | sort
  fi
}
listeners(){
  ss -H -lnt | awk '$4 ~ /:(6379|5432|8787)$/ {print $4}' | sort
}
before=$(snapshot)
ports_before=$(listeners)
uid=$(id -u); gid=$(id -g)
mkprivate(){
  local path="$1"
  if [[ -d "$path" ]]; then return; fi
  [[ ! -e "$path" && ! -L "$path" ]] || die "Unexpected path: $path."
  if [[ -w "$(dirname -- "$path")" ]]; then
    mkdir -m 0700 -- "$path"
  else
    sudo install -d -m 0700 -o "$uid" -g "$gid" -- "$path"
  fi
}
mkprivate "$app_parent"; mkprivate "$nas_parent"
for path in "$app" "$out" "$refs" "$app/data" "$refs/demo"; do
  [[ ! -e "$path" && ! -L "$path" ]] || die "Directory appeared during preflight: $path."
  mkprivate "$path"
  [[ -O "$path" && -w "$path" ]] || die "User cannot write isolated directory: $path."
done
printf '%s\n' "$before" > "$app/containers.before.txt"
printf '%s\n' "$ports_before" > "$app/listeners.before.txt"
printf '{"demo":"demo"}\n' > "$app/projects.json"
python3 - "$refs/demo/fixture.png" <<'PY'
import base64,sys
from pathlib import Path
Path(sys.argv[1]).write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC"))
PY
{
  printf 'FELIC_UID=%s\nFELIC_GID=%s\n' "$uid" "$gid"
  printf 'FELIC_PHASE3_DATA="%s/data"\nFELIC_PHASE3_OUTPUT="%s"\nFELIC_PHASE3_REFERENCES="%s"\nFELIC_PHASE3_REGISTRY="%s/projects.json"\n' "$app" "$out" "$refs" "$app"
  for key in GEMINI_MOCK_SIGNING_SECRET OPENAI_MOCK_SIGNING_SECRET GEMINI_MOCK_OWNER_CODE OPENAI_MOCK_OWNER_CODE; do
    printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
  done
} > "$envfile"
chmod 600 "$envfile"
# Prevent caller environment from overriding the fixed Compose interpolation values.
unset FELIC_UID FELIC_GID FELIC_PHASE3_DATA FELIC_PHASE3_OUTPUT FELIC_PHASE3_REFERENCES FELIC_PHASE3_REGISTRY GEMINI_MOCK_SIGNING_SECRET OPENAI_MOCK_SIGNING_SECRET GEMINI_MOCK_OWNER_CODE OPENAI_MOCK_OWNER_CODE
compose=("${d[@]}" compose --project-name "$project" --project-directory "$root" --env-file "$envfile" -f "$root/compose.yaml")
# On any failure, capture baseline comparison without dumping runtime credentials.
finish(){
  local rc=$?
  trap - EXIT
  snapshot > "$app/containers.after.txt" || rc=1
  listeners > "$app/listeners.after.txt" || rc=1
  if cmp -s "$app/containers.before.txt" "$app/containers.after.txt" && cmp -s "$app/listeners.before.txt" "$app/listeners.after.txt"; then
    printf 'Existing container states/start times and Redis/PostgreSQL/8787 listener addresses unchanged.\n'
  else
    printf 'WARNING: Existing-service baseline changed; inspect before/after reports (no automatic intervention).\n' >&2
    rc=1
  fi
  if (( rc != 0 )); then printf 'Deployment/acceptance incomplete; isolated data retained. See docs/PHASE4_DEPLOYMENT.md.\n' >&2; fi
  exit "$rc"
}
trap finish EXIT
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build
[[ "$("${d[@]}" network inspect -f '{{.Internal}}' "${project}_net")" == true ]] || die 'Expected internal network.'
for n in "${names[@]}"; do
  [[ "$("${d[@]}" inspect -f '{{.State.Running}}' "$n")" == true ]] || die "$n not running."
  [[ "$("${d[@]}" inspect -f '{{len .NetworkSettings.Networks}}' "$n")" == 1 ]] || die "$n has unexpected network count."
done
for entry in 'felic-gemini-phase3-mock:18781' 'felic-openai-phase3-mock:18782'; do
  n=${entry%:*}; p=${entry#*:}
  [[ "$("${d[@]}" port "$n" 8080/tcp)" == "127.0.0.1:$p" ]] || die "Unexpected published port for $n."
done
"${compose[@]}" ps
python3 "$root/runtime/scripts/acceptance_mock.py" "$envfile" | tee "$app/acceptance.txt"
printf 'Phase 4 mock deployment checks PASS. No Cloudflare routes or paid provider calls.\n'
