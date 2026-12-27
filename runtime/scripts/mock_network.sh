#!/usr/bin/env bash
# Shared checks. Sourced by deploy_mock.sh and resume_mock.sh; no mutations.
# Both callers define d (local Docker command), project, names and die().
require_safe_docker(){
  local version
  version=$("${d[@]}" version --format '{{.Server.Version}}')
  [[ "$version" =~ ^([0-9]+)\. ]] || die 'Cannot determine Docker Engine version.'
  # Docker <28 may expose even localhost published ports on the same L2 segment.
  (( ${BASH_REMATCH[1]} >= 28 )) || die "Docker Engine $version is older than 28: localhost publishing is not reliably host-only. Do not upgrade Docker automatically; report version."
  printf 'Docker Engine %s: localhost publishing gate PASS.\n' "$version"
}
network_identity(){
  local net="$1" key="$2" internal="$3" label
  label=$("${d[@]}" network inspect -f '{{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.network"}} {{.Driver}} {{.Internal}}' "$net")
  [[ "$label" == "$project $key bridge $internal" ]] || die "Network identity mismatch: $net"
}
network_members(){
  "${d[@]}" network inspect -f '{{range .Containers}}{{println .Name}}{{end}}' "$1" | sed '/^$/d' | LC_ALL=C sort
}
container_networks(){
  "${d[@]}" inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$1" | sed '/^$/d' | LC_ALL=C sort
}
ingress_identity(){
  network_identity "${project}_ingress" ai_ingress false
  local opts
  opts=$("${d[@]}" network inspect -f '{{index .Options "com.docker.network.bridge.host_binding_ipv4"}} {{index .Options "com.docker.network.bridge.gateway_mode_ipv4"}} {{.EnableIPv6}}' "${project}_ingress")
  [[ "$opts" == '127.0.0.1 nat false' ]] || die 'Ingress bridge must use IPv4 localhost NAT binding.'
}
verify_mock_network(){
  network_identity "${project}_net" ai_private true
  ingress_identity
  local n p entry expected
  expected=$(printf '%s\n' "${names[@]}" | LC_ALL=C sort)
  [[ "$(network_members "${project}_net")" == "$expected" ]] || die 'Unexpected internal network member(s).'
  expected=$(printf '%s\n' felic-gemini-phase3-mock felic-openai-phase3-mock | LC_ALL=C sort)
  [[ "$(network_members "${project}_ingress")" == "$expected" ]] || die 'Unexpected ingress network member(s).'
  for n in "${names[@]}"; do
    [[ "$("${d[@]}" inspect -f '{{.State.Running}}' "$n")" == true ]] || die "$n not running."
    if [[ "$n" == felic-ai-worker-phase3-mock ]]; then
      [[ "$(container_networks "$n")" == "${project}_net" ]] || die 'Worker must remain on the internal network only.'
      [[ -z "$("${d[@]}" port "$n")" ]] || die 'Worker must not publish any host ports.'
    else
      expected=$(printf '%s\n' "${project}_net" "${project}_ingress" | LC_ALL=C sort)
      [[ "$(container_networks "$n")" == "$expected" ]] || die "Unexpected networks for $n."
    fi
  done
  for entry in 'felic-gemini-phase3-mock:18781' 'felic-openai-phase3-mock:18782'; do
    n=${entry%:*}; p=${entry#*:}
    # Compare ALL published ports, not just the expected 8080 mapping.
    [[ "$("${d[@]}" port "$n")" == "8080/tcp -> 127.0.0.1:$p" ]] || die "Unexpected published port for $n."
  done
  printf 'Networking PASS: worker internal only, gateway localhost bindings, no extra members/ports.\n'
}
