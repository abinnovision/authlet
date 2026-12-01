#!/bin/bash
#
# Print this checkout's identity and port allocation. Nothing listens on the conventional
# ports, so this answers "what port is postgres on?".
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh

if ! grep -E '^(PROJECT_SLUG|PORT_BASE|PORT_BLOCK|COMPOSE_PROJECT_NAME|[A-Z_]+_PORT)=' .env 2>/dev/null; then
	fail "No ports allocated yet. Run 'make setup-env'."
	exit 1
fi
