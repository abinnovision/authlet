# $PROJECT_NAME$

> Fullstack service template for the [@abinnovision](https://github.com/abinnovision) organization.

## Prerequisites

- Node.js 24+
- Yarn 4
- Docker & Docker Compose

If [asdf](https://asdf-vm.com/) is installed, `make check-deps` (run by `setup-dev`)
sets up the pinned toolchain for you: it runs `asdf install` for the Node version in
`.tool-versions`, enables corepack for Yarn, and reshims.

**Run `/project:template-init` before anything else.** A fresh copy of the template is
not runnable: `PROJECT_SLUG` still holds the `$PROJECT_NAME$` placeholder, which Compose
rejects as a project name and which the port allocator refuses to hash (otherwise every
un-initialised clone on a machine would claim the same ports). `make setup-dev` fails
with a pointer back to `template-init` until the placeholder has been replaced.

## Quick Start

```bash
# Full setup: check deps, create .env files, start Docker, install dependencies
make setup-dev

# Run database migrations
yarn --cwd apps/backend drizzle-kit push

# Generate code (GraphQL schema, types, etc.)
yarn turbo generate

# Start development servers
yarn start:dev
```

In a git worktree (a separate branch checkout), run `make setup-worktree` instead of
`make setup-dev`. The worktree gets its own Compose project, containers, volumes and
port block, so it shares no state with the main clone. Inheritable values are copied
from the main clone's `.env` files; everything scoped to a checkout (ports, project
name, the Hatchet token) is re-derived. `make teardown-worktree` removes that worktree's
containers, volumes and `node_modules` again, and refuses to run anywhere but in a
linked worktree.

Worktrees created before ports were per-checkout still run under the old shared Compose
project. Run `docker compose down` once in the main clone, then `make setup-worktree` in
each worktree.

## Services

| Service      | Port                                         | Description                                       |
| ------------ | -------------------------------------------- | ------------------------------------------------- |
| Backend      | `PORT_BASE + 4`                              | NestJS GraphQL API                                |
| Web          | `PORT_BASE + 5`                              | Vite + React frontend                             |
| PostgreSQL   | `PORT_BASE + 0`                              | Database                                          |
| Hatchet      | `PORT_BASE + 1` (UI), `PORT_BASE + 2` (gRPC) | Workflow engine                                   |
| Valkey/Redis | `PORT_BASE + 3`                              | Optional cache for the `redis-integration` module |

Run `make ports` for this checkout's actual values.

Hatchet login: `admin@example.com` / `Admin123!!`

### Ports are per checkout

Every checkout of this repository, the main clone included, owns a block of `PORT_BLOCK`
consecutive host ports starting at `PORT_BASE`, derived from `PROJECT_SLUG`. Nothing
listens on the conventional ports. Postgres is not on 5432; Redis (6379) and the Hatchet
UI (8888) have moved too. That is what lets two projects generated from this template run
side by side.

So host tools need an explicit port, and saved GUI connections or bookmarks pointing at
a conventional port are stale:

```bash
make ports                    # this checkout's identity and port allocation
source .env
psql -h localhost -p "$POSTGRES_PORT" -U postgres
```

Ports inside containers are unaffected and stay conventional: they live in the container
network namespace, where nothing collides.

## Development

```bash
yarn start:dev     # Start all apps in watch mode
yarn build         # Build all packages
yarn check         # Run all checks (format, lint, sort)
yarn fix           # Auto-fix issues
yarn test-unit     # Run unit tests
```

## Project Structure

```
apps/
  backend/    # NestJS GraphQL API (Apollo, Drizzle ORM)
  web/        # React 19 SPA (Vite, TanStack Router, Tailwind CSS 4)
packages/
  commons/    # Shared utilities and types
  tsconfig/   # Shared TypeScript configurations
tools/                 # every make target runs tools/<target>.sh
  check-deps.sh        # Dependency checker
  setup-env.sh         # Environment file setup with variable substitution
  setup-docker.sh      # Docker service startup
  setup-dev.sh         # Full dev setup: the four above, in order, then yarn install
  setup-worktree.sh    # Give a worktree its own identity, then run setup-dev
  teardown-worktree.sh # Remove a worktree's containers, volumes and node_modules
  ports.sh             # Print this checkout's identity and port allocation
  shared.sh            # Shared helpers (sourced)
  resolvers.sh         # resolve_<KEY> functions backing "# @resolve" values (sourced)
```

Each `make` target runs the script of the same name, so the Makefile holds no logic:
ordering and flags live in the scripts. `make setup-dev` and `make setup-worktree` are
the two pipelines; the rest are their steps, runnable on their own.

## Environment Setup

`make setup-env` handles the environment files:

1. Root `.env.example` defines this checkout's identity and its host ports
2. App `.env.example` files reference root values with `${VAR}` syntax
3. `make setup-env` creates the `.env` files and warns about empty values
4. It also appends any key that exists in `.env.example` but is missing from an existing `.env`

### Identity and port allocation

Three keys in the root `.env.example` define the checkout:

- **`PROJECT_SLUG`** is its name. It becomes the Compose project name, so containers,
  network and volumes are all scoped by it, and it is the input the port block is
  derived from.
- **`PORT_BLOCK`** is how many consecutive host ports the checkout owns. It is also the
  stride of the allocation grid, so changing it moves every checkout's block. Pick it
  once, at `template-init` time.
- **`PORT_BASE`** is the first port of the block. It is resolved once by hashing
  `PROJECT_SLUG` into a candidate block and probing that the block is free, then
  recorded in `.env`. An existing non-empty value always wins, which is what keeps the
  allocation stable.

The grid is 18000-26999, below Linux's default ephemeral range (32768-60999) and macOS's
(49152-65535), so the kernel's automatic port assignment can never collide with a
checkout's block.

Pin a block with `PORT_BASE=19000 make setup-dev` (any free block inside that grid). That
applies on a first run only, or after `PORT_BASE` has been cleared from `.env`. To
reallocate, delete the `PORT_BASE` line from `.env` and re-run `make setup-env`.

### Markers

A trailing `# @...` comment on an `.env.example` line tells `setup-env.sh` how to treat
the key:

| Marker        | Meaning                                                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `# @port(n)`  | Host port, rendered as `PORT_BASE + n`. The example value stays empty and is recomputed on every run. Offsets must be unique and below `PORT_BLOCK`.                                                   |
| `# @derived`  | Recomputed from the root `.env` on every render (cheap and pure), so an edit in `.env` has no effect. A worktree gets its own value for free.                                                          |
| `# @resolve`  | Computed once and kept, for values that are expensive or impure to produce such as the Hatchet token. Stripped from a worktree's copied `.env` so it is minted against that worktree's own containers. |
| `# @optional` | Empty is allowed, no warning.                                                                                                                                                                          |

The rule that ties them together: **any example value containing a `${...}` token must
carry `@derived`, `@port(n)` or `@resolve`**, or setup fails. A token means the value is
computed from the root `.env`, so copying it verbatim into another checkout would be
wrong; the marker states explicitly how it is recomputed instead.

The three answer the same question, so a line carries **exactly one** of them; combining
them is an error rather than a silent precedence rule. `@optional` pairs with any.

To add a service with a host port, add its key to the root `.env.example` with
`# @port(n)` using the next free offset and an empty value, and mark anything computed
from it `# @derived`. No shell script needs to change.
