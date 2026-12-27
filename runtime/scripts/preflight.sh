#!/usr/bin/env bash
# Read-only checks; never creates a directory, network, database or container.
set -euo pipefail
printf 'Server: '; hostname
findmnt -T /SSD-02
findmnt -T '/mnt/disk1/FS/FS - Shooting'
df -h /SSD-02 '/mnt/disk1/FS/FS - Shooting'
for p in 18781 18782; do
  if ss -H -lnt | awk '{print $4}' | grep -Eq ":${p}$"; then echo "BLOCKED: port $p occupied"; exit 1; fi
done
docker compose version
for n in felic-gemini-phase3-mock felic-openai-phase3-mock felic-ai-worker-phase3-mock; do
  if docker container inspect "$n" >/dev/null 2>&1; then echo "BLOCKED: existing $n"; exit 1; fi
done
for network in felic-ai-production-phase3-mock_net felic-ai-production-phase3-mock_ingress; do
  if docker network inspect "$network" >/dev/null 2>&1; then echo "BLOCKED: existing $network"; exit 1; fi
done
printf 'Read-only preflight PASS. No changes applied.\n'
