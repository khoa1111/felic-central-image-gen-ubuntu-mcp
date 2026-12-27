#!/usr/bin/env bash
# Read-only proposed staging deployment check. Do NOT start Compose or create folders.
set -euo pipefail
die(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
[[ "$(hostname -s)" == felicstudio ]] || die 'Expected audited host felicstudio.'
[[ "$(id -u)" != 0 ]] || die 'Use the normal Ubuntu user.'
for c in docker findmnt df ss awk grep realpath; do command -v "$c" >/dev/null || die "Missing $c"; done
d=(docker --host unix:///var/run/docker.sock)
if ! "${d[@]}" info >/dev/null 2>&1; then d=(sudo docker --host unix:///var/run/docker.sock); "${d[@]}" info >/dev/null || die 'No local Docker access.'; fi
v=$("${d[@]}" version --format '{{.Server.Version}}')
[[ "$v" =~ ^([0-9]+)\. ]] && (( ${BASH_REMATCH[1]} >= 28 )) || die 'Docker Engine 28+ required for localhost binding; no automatic update.'
printf 'Docker Engine %s\n' "$v"
for m in /SSD-02 /mnt/disk1; do
  [[ "$(findmnt -n -o TARGET --mountpoint "$m")" == "$m" ]] || die "Missing mounted filesystem: $m"
  df -h "$m"
done
for path in '/SSD-02/Felic-AI-Production/phase5a-staging' '/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5a-staging' '/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5a-staging-references'; do
  [[ "$(realpath -m -- "$path")" == "$path" && ! -e "$path" && ! -L "$path" ]] || die "Proposed path already exists or is redirected: $path"
done
for p in 18881 18882; do
  if ss -H -lnt | awk '{print $4}' | grep -E ":${p}$" >/dev/null; then die "Port $p in use."; fi
  if "${d[@]}" ps --format '{{.Ports}}' | grep -E ":${p}->" >/dev/null; then die "Docker port $p in use."; fi
done
for n in felic-gemini-phase5a-staging felic-openai-phase5a-staging felic-ai-worker-phase5a-staging; do
  if "${d[@]}" container inspect "$n" >/dev/null 2>&1; then die "Container exists: $n"; fi
done
for n in felic-ai-phase5a-staging_net felic-ai-phase5a-staging_ingress; do
  if "${d[@]}" network inspect "$n" >/dev/null 2>&1; then die "Network exists: $n"; fi
done
[[ -z "$("${d[@]}" ps -aq --filter label=com.docker.compose.project=felic-ai-phase5a-staging)" ]] || die 'Existing staging Compose project.'
# Snapshot only; no credential/Env output and no shared service changes.
"${d[@]}" ps --format '{{.Names}} {{.Status}} {{.Ports}}'
ss -H -lnt | awk '$4 ~ /:(6379|5432|8787|18781|18782)$/ {print $4}'
printf 'Phase 5A read-only preflight PASS. No deployment executed.\n'
