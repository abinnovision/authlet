#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh

# Install the pinned toolchain when asdf is present (no-op if already installed).
# Guarded and best effort, so setups without asdf fall through to the check below.
if command -v asdf > /dev/null 2>&1; then
	info "Installing toolchain via asdf..."
	# Only nodejs is pinned; bare `asdf install` would also pull global tools.
	if asdf install nodejs; then
		ok "asdf install complete"
	else
		skip "asdf install skipped"
	fi
	# Yarn is corepack-managed rather than pinned, so enable it and reshim to expose it.
	if corepack enable > /dev/null 2>&1; then
		ok "corepack enabled"
		asdf reshim nodejs > /dev/null 2>&1 || true
	else
		skip "corepack enable skipped"
	fi
fi

info "Checking dependencies..."

# Install hints follow the platform: the dev boxes are macOS (Homebrew), while
# a Linux host wants its own package manager — a brew command is a dead end
# there.
if [ "$(uname -s)" = "Darwin" ]; then
	HINT_NODE="brew install node"
	HINT_YARN="brew install yarn"
	HINT_COMPOSE="brew install podman-compose or brew install docker-compose"
	HINT_RUNTIME="brew install podman or brew install docker"
else
	HINT_NODE="install nodejs with your package manager (dnf/apt/pacman)"
	HINT_YARN="enable corepack ('corepack enable')"
	HINT_COMPOSE="install podman-compose or the docker compose plugin (dnf/apt/pacman)"
	HINT_RUNTIME="install podman or docker with your package manager (dnf/apt/pacman)"
fi

missing=0
for tool in node yarn; do
	if command -v "$tool" > /dev/null 2>&1; then
		ok "$tool found"
	else
		case "$tool" in
			node) fail "$tool not found, $HINT_NODE" ;;
			yarn) fail "$tool not found, $HINT_YARN" ;;
		esac
		missing=1
	fi
done

if [ -n "$CONTAINER_RUNTIME" ]; then
	ok "$CONTAINER_RUNTIME found"
	if "${COMPOSE_CMD[@]}" version > /dev/null 2>&1; then
		ok "$CONTAINER_RUNTIME compose found"
	else
		fail "compose plugin not found, $HINT_COMPOSE"
		missing=1
	fi
else
	fail "podman or docker not found, $HINT_RUNTIME"
	missing=1
fi

if [ "$missing" -eq 1 ]; then exit 1; fi
