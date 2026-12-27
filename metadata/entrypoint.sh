#!/bin/sh
# Root only inside the new probe container's OWN network namespace.
# No host firewall, no Docker socket, no host networking. Drop all caps before
# reading the key or making the one authorized metadata request.
set -eu
umask 077
die(){ printf '%s\n' "BLOCKED: probe network namespace gate" >&2; exit 1; }
[ "$(id -u)" = 0 ] && [ -f /.dockerenv ] && [ ! -S /var/run/docker.sock ] || die
[ "${FELIC_METADATA_MODE:-}" = metadata-probe ] && [ "${FELIC_METADATA_OPERATOR_APPROVED:-}" = true ] && [ "${FELIC_PAID_ENABLED:-}" = false ] && [ "${FELIC_LIVE_NETWORK:-}" = metadata-only ] || die
case "${FELIC_PROBE_UID:-}" in ''|*[!0-9]*) die;; esac
case "${FELIC_PROBE_GID:-}" in ''|*[!0-9]*) die;; esac
[ "$FELIC_PROBE_UID" -gt 0 ] && [ "$FELIC_PROBE_GID" -gt 0 ] || die
case "${FELIC_HOST_NETNS:-}" in net:\[*\]) ;; *) die;; esac
[ "$(readlink /proc/self/ns/net)" != "$FELIC_HOST_NETNS" ] || die
[ "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6)" = 1 ] && [ "$(cat /proc/sys/net/ipv6/conf/default/disable_ipv6)" = 1 ] || die
# Validates exact provider, public IPv4 and timestamp (no secret reads).
ip=$(node /app/metadata/pin-cli.mjs) || die
# Only this container's filter chains. Default DROP *before* loading rules.
# iptables lock needs writable memory, not the read-only image.
export XTABLES_LOCKFILE=/run/felic-fw/xtables.lock
iptables -w 5 -P OUTPUT DROP || die
iptables -w 5 -P INPUT DROP || die
iptables -w 5 -P FORWARD DROP || die
iptables -w 5 -F OUTPUT || die
iptables -w 5 -F INPUT || die
iptables -w 5 -F FORWARD || die
iptables -w 5 -A OUTPUT -p tcp -d "$ip" --dport 443 -m conntrack --ctstate NEW,ESTABLISHED -j ACCEPT || die
iptables -w 5 -A INPUT -p tcp -s "$ip" --sport 443 -m conntrack --ctstate ESTABLISHED -j ACCEPT || die
# No wildcard, DNS, localhost, arbitrary provider or other port rule.
[ "$(iptables -w 5 -S OUTPUT | grep -c '^-A OUTPUT ')" = 1 ] || die
[ "$(iptables -w 5 -S INPUT | grep -c '^-A INPUT ')" = 1 ] || die
[ "$(iptables -w 5 -S FORWARD)" = '-P FORWARD DROP' ] || die
iptables -w 5 -C OUTPUT -p tcp -d "$ip" --dport 443 -m conntrack --ctstate NEW,ESTABLISHED -j ACCEPT || die
iptables -w 5 -C INPUT -p tcp -s "$ip" --sport 443 -m conntrack --ctstate ESTABLISHED -j ACCEPT || die
iptables -w 5 -S OUTPUT | grep -Fx -- '-P OUTPUT DROP' >/dev/null || die
iptables -w 5 -S INPUT | grep -Fx -- '-P INPUT DROP' >/dev/null || die
# IPv6 is disabled in this namespace; verify no alternate outbound IPv6.
[ "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6)" = 1 ] || die
export FELIC_EGRESS_ATTESTED=v1
case "${FELIC_GUARD_ONLY:-}" in true) target=/app/metadata/guard-only.mjs;; false) target=/app/metadata/main.mjs;; *) die;; esac
exec setpriv --reuid="$FELIC_PROBE_UID" --regid="$FELIC_PROBE_GID" --clear-groups --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs node "$target"
