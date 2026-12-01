#!/bin/bash
#
# Generate each `.env` from its `.env.example`. The result is a clean artifact: only
# KEY=value lines, in example order. Existing values win, so manual edits survive.
#
# Markers, trailing on a KEY= line, may combine:
#   @optional  empty is allowed
#   @derived   always recomputed
#   @port(n)   PORT_BASE + n, root .env.example only
#   @resolve   computed by resolve_<VAR> when empty, then kept
#
# An unrecognised "# @…" suffix is an error. CLAUDE.md documents the full vocabulary and
# the rule that a "${…}" value must carry @derived, @port(n) or @resolve.
#
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh
source ./tools/resolvers.sh

# Substitute ${VAR} and ${VAR:-default} tokens without eval, so only braced tokens are
# recognised. With resolve=1, an empty token with no :-default falls back to resolve_<VAR>.
expand_value() {
	local rest="$1" allow_resolve="${2:-0}" out=""
	while [[ "$rest" =~ \$\{([A-Za-z_][A-Za-z0-9_]*)(:-([^}]*))?\} ]]; do
		local m="${BASH_REMATCH[0]}" var="${BASH_REMATCH[1]}" hasdef="${BASH_REMATCH[2]}" def="${BASH_REMATCH[3]}"
		out+="${rest%%"$m"*}"
		local val="${!var-}"
		if [ -z "$val" ]; then
			if [ -n "$hasdef" ]; then
				val="$def"
			elif [ "$allow_resolve" -eq 1 ] && declare -f "resolve_${var}" > /dev/null 2>&1; then
				val="$("resolve_${var}" < /dev/null 2>/dev/null)" || true
				if [ -n "$val" ]; then
					ok "Resolved ${var} via resolve_${var}" >&2
				else
					fail "resolve_${var} returned empty (is ${CONTAINER_RUNTIME:-the container runtime} compose running?)" >&2
				fi
			fi
		fi
		out+="$val"
		rest="${rest#*"$m"}"
	done
	printf '%s' "$out$rest"
}

is_assignment() {
	[[ "$1" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]
}

# Keys from the last render_env call that were tagged "# @optional".
OPTIONAL_KEYS=""

# Render <envfile> from <example>. Existing values win; keys only in <envfile> are kept
# at the end. Written atomically.
render_env() {
	local example="$1" envfile="$2"
	local tmp
	tmp="$(mktemp)" || { fail "mktemp failed"; return 1; }

	local rendered_keys="" optional_keys=""
	local line key raw value is_optional is_resolve is_derived port_offset markers cur

	while IFS= read -r line || [ -n "$line" ]; do
		case "$line" in
			'' | \#*) continue ;;
		esac

		# @port is assigned only from the root example, so anywhere else it is a silent
		# no-op. Checked on the raw line, before the markers are stripped.
		if [ "$example" != ".env.example" ] && [[ "$line" =~ @port\( ]]; then
			fail "@port in $example has no effect. Only the root .env.example is scanned."
			fail "Move the key to the root .env.example, or drop the marker."
			exit 1
		fi

		# A "${…}" value is computed, so it must not be inherited by another checkout.
		if [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*=.*\$\{ ]]; then
			# Trailing space anchors the test so "@derived" cannot match a future "@derivedish".
			case "$line " in
				*"@derived "* | *"@port("* | *"@resolve "*) ;;
				*)
					fail "Value contains a \${…} token but carries no marker: $example"
					fail "  $line"
					fail "A templated value must not be inherited by another checkout."
					fail "Add '# @derived' (recomputed every render) or '# @resolve' (kept,"
					fail "but stripped from a worktree's copy). For a secret templated from"
					fail "the ambient shell, leave the value empty and mark '# @optional'."
					exit 1
					;;
			esac
		fi

		is_optional=0
		is_resolve=0
		is_derived=0
		port_offset=-1
		if [[ "$line" =~ [[:space:]]#[[:space:]]*((${ENV_MARKER_RE}[[:space:]]*)+)$ ]]; then
			# Captured into a variable first: the inner [[ =~ ]] below clobbers BASH_REMATCH.
			markers="${BASH_REMATCH[1]}"
			case "$markers" in *optional*) is_optional=1 ;; esac
			case "$markers" in *resolve*) is_resolve=1 ;; esac
			case "$markers" in *derived*) is_derived=1 ;; esac
			# 10# guards against a leading zero being read as octal.
			if [[ "$markers" =~ @port\(([0-9]+)\) ]]; then
				port_offset="$((10#${BASH_REMATCH[1]}))"
			fi
			# @derived, @resolve and @port(n) are three answers to "where does this value
			# come from". Combining them has no meaning, so it is an error rather than a
			# silent precedence rule. @optional pairs with any of them.
			if [ $((is_resolve + is_derived + (port_offset >= 0 ? 1 : 0))) -gt 1 ]; then
				fail "Conflicting markers in $example: $markers"
				fail "  $line"
				fail "Use exactly one of @derived, @resolve, @port(n)."
				exit 1
			fi
			line="$(printf '%s' "$line" | sed -E "s/[[:space:]]+#[[:space:]]*(${ENV_MARKER_RE}[[:space:]]*)+\$//")"
		fi

		# A "# @…" that survived the strip is a typo. No layer below errors on it, so a
		# leaked "# @port(0)" would end up as a comment inside a port number.
		if [[ "$line" =~ [[:space:]]#[[:space:]]*@[A-Za-z] ]]; then
			fail "Unrecognised directive in $example: $line"
			fail "Known directives: @optional @resolve @derived @port(n), n = 0 or 1-9…"
			exit 1
		fi

		is_assignment "$line" || continue

		key="${line%%=*}"
		raw="${line#*=}"

		cur="$(get_env_key "$envfile" "$key")"

		# Precedence: @derived and @port(n) always recompute, everything else keeps a
		# non-empty existing value, which is what makes a manual edit survive.
		if [ "$is_derived" -eq 0 ] && [ "$port_offset" -lt 0 ] && [ -n "$cur" ]; then
			value="$cur"
		else
			value="$(expand_value "$raw" "$is_resolve")"
		fi

		# @port(n) ignores any existing value, so changing PORT_BASE moves every port.
		if [ "$port_offset" -ge 0 ]; then
			if [ -z "${PORT_BASE:-}" ]; then
				case "${PROJECT_SLUG:-}" in
					'' | *'$PROJECT_NAME$'*)
						fail "PROJECT_SLUG is still the template placeholder."
						fail "This template is not runnable until it is initialised:"
						fail "  run /project:template-init, then 'make setup-dev'."
						;;
					*)
						fail "$key is '# @port($port_offset)' but PORT_BASE is empty."
						fail "resolve_PORT_BASE found no free block for slug '${PROJECT_SLUG:-}'."
						fail "Free a block in 18000-26999, or set PORT_BASE explicitly in .env."
						;;
				esac
				exit 1
			fi
			value="$((PORT_BASE + port_offset))"
		fi

		printf '%s=%s\n' "$key" "$value" >> "$tmp"
		rendered_keys="${rendered_keys}${key}"$'\n'
		if [ "$is_optional" -eq 1 ]; then optional_keys="${optional_keys}${key}"$'\n'; fi
	done < "$example"

	# Preserve user-added keys that are not in the example (values only).
	if [ -f "$envfile" ]; then
		while IFS= read -r line || [ -n "$line" ]; do
			is_assignment "$line" || continue
			key="${line%%=*}"
			if ! printf '%s' "$rendered_keys" | grep -qx "$key"; then
				printf '%s\n' "$line" >> "$tmp"
			fi
		done < "$envfile"
	fi

	mv "$tmp" "$envfile"
	OPTIONAL_KEYS="$optional_keys"
}

# Warn about empty required keys. @optional keys stay silent; --strict makes it fatal.
warn_empty_values() {
	local envfile="$1" line key
	while IFS= read -r line || [ -n "$line" ]; do
		if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=[[:space:]]*$ ]]; then
			key="${BASH_REMATCH[1]}"
			if printf '%s' "$OPTIONAL_KEYS" | grep -qx "$key"; then
				continue
			fi
			fail "${key} is empty in $envfile, needs a value"
			# `if`, NOT `[ … ] && exit 1`: as the last command in the loop body an AND-list
			# returns 1, making the bare callers below fatal under `set -e`.
			if [ "$STRICT" = true ]; then exit 1; fi
		fi
	done < "$envfile"
}

validate_identity() {
	local norm
	# PORT_BLOCK is a divisor in resolve_PORT_BASE. Empty or non-numeric is silently 0 in
	# bash arithmetic, and dividing by 0 aborts with no named cause.
	case "${PORT_BLOCK:-}" in
		'' | *[!0-9]* | 0)
			fail "PORT_BLOCK must be a positive integer, got '${PORT_BLOCK:-<empty>}'."
			exit 1
			;;
	esac

	# PROJECT_SLUG becomes COMPOSE_PROJECT_NAME verbatim and teardown-worktree.sh compares
	# it raw, so it must already be normalised here.
	case "${PROJECT_SLUG:-}" in
		'' | *'$PROJECT_NAME$'*) return 0 ;;   # reported with a better message at render time
	esac
	norm="$(normalize_slug "$PROJECT_SLUG")"
	if [ "$PROJECT_SLUG" != "$norm" ]; then
		fail "PROJECT_SLUG='$PROJECT_SLUG' is not a valid compose project name."
		fail "It becomes COMPOSE_PROJECT_NAME verbatim. Use: PROJECT_SLUG=$norm"
		exit 1
	fi
	return 0
}

validate_port_offsets() {
	local example="$1" spec offsets dupes max_offset
	spec="$(env_example_markers "$example" |
		awk -F'\t' '$2 ~ /@port\(/ { o = $2; sub(/.*@port\(/, "", o); sub(/\).*/, "", o); print $1, o }')"

	if [ -z "$spec" ]; then
		fail "No '# @port(n)' keys found in $example. Every service would fall back"
		fail "to whatever is already listening. Restore the markers (see the header)."
		exit 1
	fi

	offsets="$(printf '%s\n' "$spec" | awk 'NF{print $2}' | sort -n)"
	dupes="$(printf '%s\n' "$offsets" | uniq -d)"
	if [ -n "$dupes" ]; then
		fail "Duplicate @port offsets in $example: $(printf '%s' "$dupes" | tr '\n' ' ')"
		exit 1
	fi

	max_offset="$(printf '%s\n' "$offsets" | tail -n1)"
	if [ "$max_offset" -ge "$PORT_BLOCK" ]; then
		fail "@port offset $max_offset does not fit this checkout's $PORT_BLOCK-port block."
		fail "Raise PORT_BLOCK, or drop '# @port(n)' from services needing no isolation."
		exit 1
	fi
	return 0
}

ONLY_ROOT=false
STRICT=false
for arg in "$@"; do
	case "$arg" in
		--only-root) ONLY_ROOT=true ;;
		--strict)    STRICT=true ;;
	esac
done

info "Setting up environment files..."

# The only keys any .env.example line reads from the environment, resolved once here so
# render_env stays a pure line-by-line transform.
#
# Falling through to .env.example is safe for these two and these two only: both are
# written there as plain literals. A marked line would come back with its "# @…" suffix.
identity_value() {
	# Split declarations: bash expands every argument of a `local` command BEFORE the
	# builtin assigns any of them, so a same-line `local key="$1" v="${!key-}"` reads
	# `key` unassigned and dies with "invalid indirect expansion".
	local key="$1"
	local v="${!key-}"
	[ -n "$v" ] || v="$(get_env_key .env "$key")"
	[ -n "$v" ] || v="$(get_env_key .env.example "$key")"
	# Every caller treats the result as a shell value: comparisons, and
	# PORT_BLOCK as a divisor. .env stores values verbatim so compose can read
	# them; a quoted key must still work here, which is what strip_env_quotes
	# is for.
	strip_env_quotes "$v"
}

if [ -f .env.example ]; then
	PROJECT_SLUG="$(identity_value PROJECT_SLUG)"
	PORT_BLOCK="$(identity_value PORT_BLOCK)"
	PORT_BASE="$(strip_env_quotes "${PORT_BASE:-$(get_env_key .env PORT_BASE)}")"
	export PROJECT_SLUG PORT_BLOCK PORT_BASE

	validate_identity

	# An existing value wins, which keeps the allocation stable and the probe off our own
	# containers.
	if [ -z "$PORT_BASE" ]; then
		PORT_BASE="$(resolve_PORT_BASE)"
		export PORT_BASE
	fi
fi

# Step 1: root .env.
if [ -f ".env.example" ]; then
	[ -f ".env" ] && skip ".env exists, reconciling with .env.example"
	render_env .env.example .env
	ok "Rendered .env from .env.example"
	validate_port_offsets .env.example
	warn_empty_values .env
fi

if [ "$ONLY_ROOT" = true ]; then
	exit 0
fi

# Step 2: load root .env into the environment (no eval) so app examples can read it.
if [ -f ".env" ]; then
	while IFS= read -r line || [ -n "$line" ]; do
		is_assignment "$line" && export "${line%%=*}=$(strip_env_quotes "${line#*=}")"
	done < ".env"
fi

# Step 3: app and package .env files.
for example in apps/*/.env.example packages/*/.env.example; do
	[ -f "$example" ] || continue
	envfile="${example%.example}"
	[ -f "$envfile" ] && skip "$envfile exists, reconciling with $example"
	render_env "$example" "$envfile"
	ok "Rendered $envfile from $example"
	warn_empty_values "$envfile"
done
