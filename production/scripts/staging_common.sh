#!/usr/bin/env bash
# Shared deployment and preflight checks; no credential values are printed.
die(){ printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
initialize_staging(){
  [[ "$(hostname -s)" == felicstudio ]] || die 'Expected audited Ubuntu hostname felicstudio.'
  [[ "$(id -u)" != 0 ]] || die 'Run as the normal Ubuntu user, not root.'
  for c in docker python3 openssl findmnt ss realpath df awk grep sort sed cmp tee mktemp; do
    command -v "$c" >/dev/null || die "Missing $c; no automatic installation."
  done
  d=(docker --host unix:///var/run/docker.sock)
  if ! "${d[@]}" info >/dev/null 2>&1; then
    command -v sudo >/dev/null || die 'Cannot access local Docker socket.'
    d=(sudo docker --host unix:///var/run/docker.sock)
    "${d[@]}" info >/dev/null || die 'Cannot access local Docker socket.'
  fi
  "${d[@]}" compose version
  local version
  version=$("${d[@]}" version --format '{{.Server.Version}}')
  [[ "$version" =~ ^([0-9]+)\. ]] && (( ${BASH_REMATCH[1]} >= 28 )) || die 'Docker Engine 28+ required for localhost binding; no automatic upgrade.'
  printf 'Docker Engine %s: localhost gate PASS.\n' "$version"
  project=felic-ai-phase5a-staging
  worker=felic-ai-worker-phase5a-staging
  seed_container=felic-ai-phase5b1-recovery-fixture
  names=(felic-gemini-phase5a-staging felic-openai-phase5a-staging "$worker")
  app_parent=/SSD-02/Felic-AI-Production
  app="$app_parent/phase5a-staging"
  nas_parent='/mnt/disk1/FS/FS - Shooting/_Felic AI Production'
  out="$nas_parent/phase5a-staging"
  refs="$nas_parent/phase5a-staging-references"
  envfile="$app/staging.env"
}
snapshot_existing(){
  local ids
  ids=$("${d[@]}" ps -aq)
  if [[ -n "$ids" ]]; then
    "${d[@]}" inspect --format '{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}}' $ids |
      awk '$2 !~ /^\/felic-(gemini|openai|ai-worker)-phase5a-staging$/' | LC_ALL=C sort
  fi
}
existing_listeners(){
  ss -H -lnt | awk '$4 ~ /:(6379|5432|8787|18781|18782)$/ {print $4}' | LC_ALL=C sort
}
phase4_health(){
  local n entry p
  for n in felic-gemini-phase3-mock felic-openai-phase3-mock felic-ai-worker-phase3-mock; do
    [[ "$("${d[@]}" inspect -f '{{.State.Running}}' "$n")" == true ]] || die "Accepted Phase 4 container not running: $n"
  done
  for entry in 'felic-gemini-phase3-mock:18781' 'felic-openai-phase3-mock:18782'; do
    n=${entry%:*}; p=${entry#*:}
    [[ "$("${d[@]}" port "$n")" == "8080/tcp -> 127.0.0.1:$p" ]] || die "Accepted Phase 4 port changed for $n."
  done
  python3 - <<'PY'
import http.client,json
for p in (18781,18782):
    try:
        c=http.client.HTTPConnection("127.0.0.1",p,timeout=5)
        c.request("GET","/health"); r=c.getresponse()
        assert r.status==200 and json.loads(r.read(4096))["status"]=="ok"
        c.close()
    except Exception:
        raise SystemExit(f"BLOCKED: Phase 4 health check on {p} failed")
print("Phase 4 read-only gateway/worker health PASS.")
PY
}
preflight_staging(){
  local mount path p n docker_root docker_free mem
  for mount in /SSD-02 /mnt/disk1; do
    [[ "$(findmnt -n -o TARGET --mountpoint "$mount")" == "$mount" ]] || die "Missing mounted filesystem: $mount"
    [[ "$(df -Pk "$mount" | awk 'NR==2{print $4}')" -ge 1048576 ]] || die "Less than 1 GiB free at $mount."
    df -h "$mount"
  done
  docker_root=$("${d[@]}" info --format '{{.DockerRootDir}}')
  [[ "$docker_root" == /* ]] || die 'Cannot identify local Docker backing disk.'
  docker_free=$(df -Pk "$docker_root" 2>/dev/null | awk 'NR==2{print $4}') || docker_free=$(sudo df -Pk "$docker_root" | awk 'NR==2{print $4}')
  [[ "$docker_free" =~ ^[0-9]+$ && "$docker_free" -ge 4194304 ]] || die 'Less than 4 GiB free for image build (or not verifiable).'
  mem=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
  [[ "$mem" =~ ^[0-9]+$ && "$mem" -ge 8388608 ]] || die 'Less than 8 GiB available host RAM.'
  for path in "$app_parent" "$nas_parent"; do
    [[ -d "$path" && "$(realpath -- "$path")" == "$path" ]] || die "Existing Phase 4 parent not present or redirected: $path"
  done
  for path in "$app" "$out" "$refs"; do
    [[ "$(realpath -m -- "$path")" == "$path" && ! -e "$path" && ! -L "$path" ]] || die "Staging path already exists or redirected: $path"
  done
  for p in 18881 18882; do
    if ss -H -lnt | awk '{print $4}' | grep -E ":${p}$" >/dev/null; then die "Port $p in use."; fi
    if "${d[@]}" ps --format '{{.Ports}}' | grep -E ":${p}->" >/dev/null; then die "Docker port $p in use."; fi
  done
  for n in "${names[@]}" "$seed_container"; do
    if "${d[@]}" container inspect "$n" >/dev/null 2>&1; then die "Container exists: $n"; fi
  done
  for n in "${project}_net" "${project}_ingress"; do
    if "${d[@]}" network inspect "$n" >/dev/null 2>&1; then die "Network exists: $n"; fi
  done
  [[ -z "$("${d[@]}" ps -aq --filter "label=com.docker.compose.project=$project")" ]] || die 'Staging Compose project already exists.'
  phase4_health
  printf 'Phase 5B.1 read-only preflight PASS: mounts, RAM, disk, ports and identities.\n'
}
network_members(){
  "${d[@]}" network inspect -f '{{range .Containers}}{{println .Name}}{{end}}' "$1" | sed '/^$/d' | LC_ALL=C sort
}
container_networks(){
  "${d[@]}" inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$1" | sed '/^$/d' | LC_ALL=C sort
}
verify_staging(){
  local n svc labels expected identity entry p
  identity=$("${d[@]}" network inspect -f '{{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.network"}} {{.Driver}} {{.Internal}}' "${project}_net")
  [[ "$identity" == "$project stage_private bridge true" ]] || die 'Unexpected private network identity.'
  identity=$("${d[@]}" network inspect -f '{{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.network"}} {{.Driver}} {{.Internal}} {{index .Options "com.docker.network.bridge.host_binding_ipv4"}} {{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}} {{.EnableIPv6}}' "${project}_ingress")
  [[ "$identity" == "$project stage_ingress bridge false 127.0.0.1 nat false" ]] || die 'Unexpected ingress network identity.'
  expected=$(printf '%s\n' "${names[@]}" | LC_ALL=C sort)
  [[ "$(network_members "${project}_net")" == "$expected" ]] || die 'Unexpected members on staging private network.'
  [[ "$("${d[@]}" ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Names}}' | LC_ALL=C sort)" == "$expected" ]] || die 'Unexpected staging project containers.'
  expected=$(printf '%s\n' felic-gemini-phase5a-staging felic-openai-phase5a-staging | LC_ALL=C sort)
  [[ "$(network_members "${project}_ingress")" == "$expected" ]] || die 'Unexpected ingress members.'
  for entry in "worker:$worker" gemini:felic-gemini-phase5a-staging openai:felic-openai-phase5a-staging; do
    svc=${entry%:*}; n=${entry#*:}
    labels=$("${d[@]}" inspect -f '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Running}}' "$n")
    [[ "$labels" == "$project $svc true" ]] || die "Unexpected container identity/state: $n"
    if [[ "$svc" == worker ]]; then
      [[ "$(container_networks "$n")" == "${project}_net" && -z "$("${d[@]}" port "$n")" ]] || die 'Worker must be internal only and without host ports.'
    else
      expected=$(printf '%s\n' "${project}_net" "${project}_ingress" | LC_ALL=C sort)
      [[ "$(container_networks "$n")" == "$expected" ]] || die "Unexpected gateway networks: $n"
    fi
    # Inspect through a local parser; never print container Env or secret values.
    "${d[@]}" inspect -f '{{json .Config.Env}}' "$n" | python3 -c '
import sys,json
v=dict(x.split("=",1) for x in json.load(sys.stdin))
if any(k in v for k in ("OPENAI_API_KEY","GEMINI_API_KEY","GOOGLE_API_KEY")) or v.get("FELIC_MODE")!="production-staging" or v.get("FELIC_PAID_ENABLED")!="false" or v.get("FELIC_LIVE_NETWORK")!="false":
 raise SystemExit("BLOCKED: offline container environment gate failed")
'
  done
  for entry in 'felic-gemini-phase5a-staging:18881' 'felic-openai-phase5a-staging:18882'; do
    n=${entry%:*}; p=${entry#*:}
    [[ "$("${d[@]}" port "$n")" == "8080/tcp -> 127.0.0.1:$p" ]] || die "Unexpected published ports for $n."
    [[ "$("${d[@]}" inspect -f '{{len .Mounts}}' "$n")" == 0 ]] || die "Unexpected mounts for gateway $n."
  done
  "${d[@]}" inspect -f '{{json .Mounts}}' "$worker" | python3 -c '
import sys,json
app,out,refs=sys.argv[1:]
expected={"/data":(app+"/data",True),"/outputs":(out,True),"/references":(refs,False),"/config/projects.json":(app+"/projects.json",False),"/config/policy.json":(app+"/policy.json",False)}
m=json.load(sys.stdin)
actual={x["Destination"]:(x["Source"],x["RW"]) for x in m if x["Type"]=="bind"}
if actual!=expected or len(m)!=len(expected):raise SystemExit("BLOCKED: unexpected staging worker mounts")
' "$app" "$out" "$refs"
  printf 'Staging network, container identities, mounts and offline gates PASS.\n'
}
