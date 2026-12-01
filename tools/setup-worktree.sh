#!/bin/bash
#
# Give this worktree its own identity, then hand off to the normal dev setup.
# The .env files are copied from the main clone as a starting point; setup-env.sh
# reconciles them afterwards, so the values kept here survive.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh

info "Setting up git worktree..."

if ! is_linked_worktree; then
	fail "Not a linked git worktree. Run 'make setup-dev' instead."
	exit 1
fi

main_dir="$(main_worktree_dir)"
[ -n "$main_dir" ] || { fail "Could not resolve the main clone."; exit 1; }
ok "Main clone: $main_dir"

for example in .env.example apps/*/.env.example packages/*/.env.example; do
	[ -f "$example" ] || continue
	rel="${example%.example}"
	if [ -f "$rel" ]; then
		skip "$rel exists, keeping the worktree copy"
	elif [ -f "$main_dir/$rel" ]; then
		mkdir -p "$(dirname "$rel")"
		cp -p "$main_dir/$rel" "$rel"

		# Identity: everything downstream reads these back to decide who this worktree
		# is, and an inherited value is indistinguishable from a persisted one.
		for k in PROJECT_SLUG PORT_BASE PORT_BLOCK COMPOSE_PROJECT_NAME; do
			drop_env_key "$rel" "$k"
		done

		# Every @resolve key: a token minted against the main clone's container is
		# rejected by this worktree's own. Read from the example, so a new resolver is
		# covered for free.
		while IFS= read -r k; do
			[ -n "$k" ] || continue
			drop_env_key "$rel" "$k"
		done < <(env_example_markers "$example" | awk -F'\t' '$2 ~ /@resolve([[:space:]]|$)/ {print $1}')

		ok "Copied $rel from main clone (identity and resolved values stripped)"
	else
		skip "main clone has no $rel"
	fi
done

# --- Resolve the slug ---
#   WORKTREE_SLUG → .env (persisted) → CONDUCTOR_WORKSPACE_NAME → basename $PWD
persisted_slug="$(get_env_key .env PROJECT_SLUG)"
if [ -n "${WORKTREE_SLUG:-}" ]; then
	slug_raw="$WORKTREE_SLUG";            slug_source="WORKTREE_SLUG"
elif [ -n "$persisted_slug" ]; then
	slug_raw="$persisted_slug";           slug_source="persisted in .env"
elif [ -n "${CONDUCTOR_WORKSPACE_NAME:-}" ]; then
	slug_raw="$CONDUCTOR_WORKSPACE_NAME"; slug_source="CONDUCTOR_WORKSPACE_NAME"
else
	slug_raw="$(basename "$PWD")";        slug_source="worktree directory name"
fi
slug="$(normalize_slug "$slug_raw")"
[ -n "$slug" ] || slug="worktree"

# If slug resolution lands on the main clone's identity, teardown would later run
# `down -v` on the developer's real environment.
main_slug="$(get_env_key "$main_dir/.env" PROJECT_SLUG)"
if [ -n "$main_slug" ] && [ "$slug" = "$(normalize_slug "$main_slug")" ]; then
	fail "Resolved slug '$slug' is the MAIN CLONE's identity ($main_dir)."
	fail "This worktree would share its containers, volumes and database."
	fail "Set WORKTREE_SLUG to something else, or rename the worktree directory."
	exit 1
fi

set_env_key .env PROJECT_SLUG "$slug"
ok "Slug $slug (from $slug_source)"

# --- Establish the port base ---
#   WORKTREE_BASE_PORT → .env (persisted) → CONDUCTOR_PORT → leave absent
# Persisted ranks ABOVE CONDUCTOR_PORT: below it, a second run in a live Conductor
# workspace would re-enter the assigned branch, probe its own postgres and abort.
# Values are read through strip_env_quotes: .env keeps PORT_BASE verbatim as
# the quoted "47440" the @resolve line renders, and a raw read would never
# equal the number a WORKTREE_BASE_PORT/CONDUCTOR_PORT hands us — every re-run
# would take the probe path and abort on this worktree's own postgres.
# PORT_BLOCK feeds arithmetic too.
persisted_base="$(strip_env_quotes "$(get_env_key .env PORT_BASE)")"
block="$(strip_env_quotes "$(get_env_key .env PORT_BLOCK)")"
[ -n "$block" ] || block="$DEFAULT_PORT_BLOCK"

if [ -n "${WORKTREE_BASE_PORT:-}" ]; then
	base_port="$WORKTREE_BASE_PORT"; base_source="WORKTREE_BASE_PORT"
elif [ -n "$persisted_base" ]; then
	base_port="$persisted_base";     base_source="this worktree's recorded allocation"
elif [ -n "${CONDUCTOR_PORT:-}" ]; then
	# Conductor hands out ten ports, NOT twenty. The block size has to follow the base's
	# source or the offset check would validate against a block this workspace does not own.
	base_port="$CONDUCTOR_PORT";     base_source="CONDUCTOR_PORT"; block=10
else
	base_port=""
fi

if [ -n "$base_port" ] && [ "$base_port" = "$persisted_base" ]; then
	# Nothing to probe: after `make setup-dev` the listener on base+0 IS this worktree's
	# postgres, so a probe here would refuse every re-run.
	ok "Port base $base_port, $block-port block (unchanged, $base_source)"
elif [ -n "$base_port" ]; then
	# Verify, never relocate: walking off an assigned block would land inside a
	# neighbouring workspace's allocation. Only a hash-derived base may advance.
	p=0
	while [ "$p" -lt "$block" ]; do
		if port_in_use $((base_port + p)); then
			fail "Port $((base_port + p)) is in use, inside the $block-port block at $base_port."
			fail "That block came from $base_source, so this script will not move off it:"
			fail "the next block belongs to another workspace. Free the port, or set"
			fail "WORKTREE_BASE_PORT to a block you know is free."
			fail "NOTE: .env now has this worktree's slug but no ports. Re-run once the"
			fail "port is free; nothing has been started."
			exit 1
		fi
		p=$((p + 1))
	done
	set_env_key .env PORT_BASE "$base_port"
	set_env_key .env PORT_BLOCK "$block"
	ok "Port base $base_port, $block-port block (from $base_source)"
else
	skip "Port base unset. resolve_PORT_BASE will derive one from slug '$slug'"
fi

# A strict re-render last: it verifies no required key is empty, and gives the resolvers
# a second attempt now that the containers are up.
./tools/setup-dev.sh
./tools/setup-env.sh --strict

ok "Worktree setup complete"
printf "  Next: \033[1myarn start:dev\033[0m\n"
