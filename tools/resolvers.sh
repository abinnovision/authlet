#!/bin/bash
# Resolvers for setup-env.sh: a resolve_<VAR> function supplies the value of a ${VAR}
# token on an "# @resolve" line when the environment leaves it empty. It prints the
# value on stdout, or nothing on failure; empty means "retry next run", so a resolver
# must be idempotent. Called with </dev/null. CONTAINER_RUNTIME and COMPOSE_CMD come
# from shared.sh; guard on CONTAINER_RUNTIME before using them.

# Hash PROJECT_SLUG into a block of host ports and return the first port of the first
# free one.
resolve_PORT_BASE() {
	local slug="${PROJECT_SLUG:-}" block="${PORT_BLOCK:-$DEFAULT_PORT_BLOCK}" base tries p busy

	[ -n "$slug" ] || return 0
	case "$slug" in *'$PROJECT_NAME$'*) return 0 ;; esac

	# The grid stride IS the block size, so blocks can never overlap. The grid sits at
	# 18000-26999: below Linux's ephemeral floor (portrange 32768-60999) and macOS's
	# (49152-65535), so no kernel-assigned port can ever occupy a block. validate_identity
	# has already rejected a non-numeric or zero PORT_BLOCK, so this division is safe.
	local span=9000 slots
	slots=$((span / block))
	if [ "$slots" -lt 1 ]; then
		fail "PORT_BLOCK=$block does not fit the 18000-26999 allocation range." >&2
		return 0
	fi
	base=$((18000 + ($(printf '%s' "$slug" | cksum | cut -d' ' -f1) % slots) * block))

	# cksum gives 450 slots, so ~10 concurrent checkouts carry a ~9% collision chance.
	# Only a hash-derived base may relocate; setup-worktree.sh verifies an assigned one.
	tries=0
	while [ "$tries" -lt 8 ]; do
		# Wrap rather than advance past the ceiling, so the grid never leaves 18000-26999.
		[ $((base + block)) -gt $((18000 + span)) ] && base=18000
		busy=0
		p=0
		while [ "$p" -lt "$block" ]; do
			if port_in_use $((base + p)); then busy=1; break; fi
			p=$((p + 1))
		done
		if [ "$busy" -eq 0 ]; then printf '%s' "$base"; return 0; fi
		base=$((base + block))
		tries=$((tries + 1))
	done
	return 0
}

# Generate a Hatchet client token. The container has no healthcheck, so setup-docker.sh's
# wait loop does not block on it and an early request fails. Poll rather than ask once.
resolve_HATCHET_CLIENT_TOKEN() {
	[ -n "$CONTAINER_RUNTIME" ] || return 0
	local tries=0 token=""
	while [ "$tries" -lt 15 ]; do
		token="$("${COMPOSE_CMD[@]}" exec -T hatchet /hatchet-admin token create --config /config \
			--tenant-id b5ea4451-07da-447a-ad54-01cae54aeeac 2>/dev/null | head -n 1)"
		[ -n "$token" ] && { printf '%s' "$token"; return 0; }
		tries=$((tries + 1))
		sleep 2
	done
	return 0
}
