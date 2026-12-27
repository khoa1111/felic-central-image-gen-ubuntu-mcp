#!/usr/bin/env bash
# Owner local interactive use only. No credentials in command args or environment.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
case "${1:-}" in
  --provision) [[ $# == 1 ]] || exit 2 ;;
  --provision-and-probe) [[ $# == 2 && "$2" == --confirm-metadata-only-no-charge ]] || { printf 'BLOCKED: account-specific no-charge confirmation required.\n' >&2; exit 2; } ;;
  *) printf 'Usage: %s --provision | --provision-and-probe --confirm-metadata-only-no-charge\n' "$0" >&2; exit 2 ;;
esac
[[ -t 0 && -t 2 ]] || { printf 'BLOCKED: owner interactive terminal required.\n' >&2; exit 1; }
sha256sum -c CHECKPOINT_SHA256SUMS.txt >/dev/null
bash metadata/scripts/metadata_host.sh --preflight
python3 -I metadata/scripts/local_credentials.py
if [[ "$1" == --provision-and-probe ]]; then
  # Reuse accepted immutable guard image. A failure halts remaining probes.
  bash metadata/scripts/metadata_host.sh --probe openai --confirm-metadata-only-no-charge
  bash metadata/scripts/metadata_host.sh --probe gemini --confirm-metadata-only-no-charge
fi
