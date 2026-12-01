#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh

[ -n "$CONTAINER_RUNTIME" ] || { fail "No container runtime found. Install podman or docker."; exit 1; }

info "Starting Docker services..."

"${COMPOSE_CMD[@]}" up -d

printf "Waiting for containers to be healthy...\n"

# Poll compose status. Fail fast on unhealthy/exited containers instead of
# reporting success; keep waiting only while a healthcheck is still "starting".
# grep runs against the raw JSON so it copes with both docker (one JSON object
# per line) and podman (a JSON array) output shapes.
retries=30
while [ "$retries" -gt 0 ]; do
	status="$("${COMPOSE_CMD[@]}" ps --format json 2>/dev/null || true)"

	# Empty output (transient query error) is not a healthy state: keep waiting.
	if [ -z "$status" ]; then
		retries=$((retries - 1))
		sleep 2
		continue
	fi

	if printf '%s' "$status" | grep -qiE '"health"[[:space:]]*:[[:space:]]*"unhealthy"'; then
		fail "A container is unhealthy. Inspect with: $CONTAINER_RUNTIME compose ps && $CONTAINER_RUNTIME compose logs"
		exit 1
	fi

	if printf '%s' "$status" | grep -qiE '"(state|status)"[[:space:]]*:[[:space:]]*"exited"'; then
		fail "A container exited unexpectedly. Inspect with: $CONTAINER_RUNTIME compose logs"
		exit 1
	fi

	if printf '%s' "$status" | grep -qiE '"health"[[:space:]]*:[[:space:]]*"starting"'; then
		retries=$((retries - 1))
		sleep 2
		continue
	fi

	break
done

if [ "$retries" -eq 0 ]; then
	fail "Containers did not become healthy in time. Check with: $CONTAINER_RUNTIME compose ps"
	exit 1
fi

ok "Containers are up"
