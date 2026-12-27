#!/usr/bin/env bash
# Read-only fresh staging check; never creates folders or starts Compose.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.."
source production/scripts/staging_common.sh
initialize_staging
preflight_staging
printf 'No deployment executed.\n'
