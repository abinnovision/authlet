#!/bin/bash
#
# Remove this worktree's dev environment: the compose project's containers and named
# volumes, plus node_modules. Guards are POSITIVE: it acts only on the exact project
# this worktree's own setup would have created, so every unexpected state is a refusal.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh

info "Tearing down the worktree environment..."

# Guard 1 (structural): only a linked worktree, never the developer's real environment.
if ! is_linked_worktree; then
	skip "Not a linked git worktree, leaving containers, volumes and node_modules alone"
	exit 0
fi

# From THIS worktree's .env only: an ambient COMPOSE_PROJECT_NAME must never
# steer a destructive command. strip_env_quotes: COMPOSE_PROJECT_NAME is
# rendered as "${PROJECT_SLUG}", quotes included, so a raw read would compare
# unequal to PROJECT_SLUG and guard 3 would refuse a consistent .env as
# half-edited. Apart from that quoting the two are still compared raw.
project="$(strip_env_quotes "$(get_env_key .env COMPOSE_PROJECT_NAME)")"
slug="$(strip_env_quotes "$(get_env_key .env PROJECT_SLUG)")"

# Guard 2 (structural identity): refuse when this worktree's recorded slug is the MAIN
# CLONE's. Guard 1 sees location only, so without this `down -v` destroys the developer's
# real dev database, unattended, as Conductor's archive script.
main_dir="$(main_worktree_dir)"
main_slug=""
if [ -n "$main_dir" ] && [ -r "$main_dir/.env" ]; then
	# Stripped for the same reason as above: guard 2 must MATCH when the main clone
	# stores its slug quoted, or it silently stops protecting it.
	main_slug="$(strip_env_quotes "$(get_env_key "$main_dir/.env" PROJECT_SLUG)")"
fi
# Fail CLOSED. An empty main_slug would skip the comparison silently: "I cannot tell"
# must be a refusal, not a pass.
if [ -z "$main_slug" ]; then
	fail "Cannot read the main clone's PROJECT_SLUG (${main_dir:-<unresolved>}/.env)."
	fail "Refusing to tear down: this guard cannot confirm the target is not the main"
	fail "clone's project. Tear down by hand if you are sure, naming the project with -p."
	exit 1
fi

# Guard 3 (integrity): COMPOSE_PROJECT_NAME is rendered from PROJECT_SLUG, so in a
# consistent .env the two must agree. Compared RAW: setup-env.sh has already normalised
# PROJECT_SLUG, and normalising twice is how the two representations diverge.
if [ -z "$project" ] || [ -z "$slug" ]; then
	skip "No COMPOSE_PROJECT_NAME/PROJECT_SLUG in .env, nothing this script can identify"
	skip "Leaving containers and volumes alone"
elif [ "$slug" = "$main_slug" ]; then
	fail "This worktree records PROJECT_SLUG='$slug', which is the MAIN CLONE's identity."
	fail "Tearing down would destroy the main clone's containers, volumes and database."
	fail "Refusing. Fix this worktree's .env (see 'make setup-worktree') before retrying."
	exit 1
elif [ "$project" != "$slug" ]; then
	skip "Compose project '$project' does not match PROJECT_SLUG '$slug' in .env"
	skip "The file looks half-edited; run 'make setup-env' first, or tear down by hand:"
	skip "  ${CONTAINER_RUNTIME:-docker} compose -p '$project' down -v --remove-orphans"
	skip "Leaving containers and volumes alone"
elif [ -z "$CONTAINER_RUNTIME" ]; then
	skip "No container runtime found, skipping compose teardown"
else
	# -p rather than the env var: the target is explicit in the command itself.
	"${COMPOSE_CMD[@]}" -p "$project" down -v --remove-orphans
	ok "Removed the $project containers and volumes"
fi

rm -rf node_modules/
ok "Removed node_modules"
