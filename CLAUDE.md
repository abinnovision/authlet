# Service Template - Development Guide

When working with this repository, use the `nestjs-standard` and `react-standard` skills.

## Project Structure

Yarn 4 monorepo with Turbo orchestration. Package names in parentheses are used for `turbo --filter`:

- `apps/backend` (`@internal/app-backend`) - NestJS backend (GraphQL API, Drizzle ORM)
- `apps/web` (`@internal/app-web`) - React + Vite frontend (TanStack Router, Tailwind CSS 4)
- `packages/commons` (`@internal/commons`) - Shared utilities and types
- `packages/ui` (`@internal/ui`) - Shared React UI components and GraphQL base types
- `packages/tsconfig` (`@internal/tsconfig`) - Shared TypeScript configurations

## Common Commands

```bash
yarn build              # Build all packages
yarn start:dev          # Start all apps in watch mode
yarn fix                # Fix linting and formatting
yarn check              # Check linting, formatting, and types (runs typecheck)
yarn turbo typecheck    # Type-check all packages (tsc, each against its own tsconfig)
yarn test-unit          # Run all unit tests
yarn clean              # Clean build artifacts
yarn turbo run generate # Run all code generation (GraphQL schema, types, route tree). Note: must be `turbo run generate`. Plain `turbo generate` is turbo's scaffolding subcommand
make setup-dev          # Full dev setup (deps check, env files, docker, install)
make setup-worktree     # Same, for a linked git worktree (own ports, volumes, compose project)
make teardown-worktree  # Remove this worktree's containers, volumes and node_modules
make ports              # Print this checkout's identity and port allocation
```

Every `make` target runs `tools/<target>.sh`; ordering and flags live in the script, not
the Makefile. Add a target by adding the script and listing its name in the Makefile.

### Per-checkout environment

Every checkout, the main clone included, gets its own compose project, host ports and
volumes, all derived from `PROJECT_SLUG` in the root `.env`. Nothing listens on the
conventional ports, so run `make ports` rather than assuming one. Container-internal ports
(the right-hand side of a compose port mapping, `ENV PORT` / `EXPOSE` in a Dockerfile)
stay literal by design.

Any value in an `.env.example` that contains a `${...}` token must carry exactly one of
`# @derived`, `# @port(n)` or `# @resolve`, or `setup-env.sh` fails. `@derived` is recomputed on every
render (cheap, pure); `@resolve` is computed once and kept (expensive, impure). A
worktree's copied `.env` has its `@resolve` values stripped so they are minted against its
own containers; `@derived` values need no stripping, since the next render rewrites them
anyway.

To scope a new service's port, add `# @port(n)` to its key in the root `.env.example`
using the next free offset, and mark anything computed from it `# @derived`. Do not edit
any shell script.

Which `.env` a key belongs in is decided by who reads it. `apps/web/.env.example` is the
`@import-meta-env` schema, so every key in it becomes part of the client bundle's runtime
contract: the container entrypoint (`apps/web/Dockerfile`) runs `import-meta-env` at
startup and exits non-zero on a key that is undefined in the environment, without falling
back to the value written in the example. Put a key there only if the browser needs it,
like `GRAPHQL_ENDPOINT`. Values the tooling needs stay in the root `.env`, which is why
`apps/web/vite.config.ts` reads `WEB_PORT` with a second `loadEnv` against the repo root
rather than declaring it as a web env var. Moving `WEB_PORT` into `apps/web/.env.example`
would stop the production container from booting.

Conductor is preferred where present but never required: `WORKTREE_SLUG` and
`WORKTREE_BASE_PORT` override it, and a plain `git worktree add` derives both.

## Working with Specific Packages

```bash
yarn turbo build --filter=@internal/app-backend
yarn turbo build --filter=@internal/app-web
yarn turbo start:dev --filter=@internal/app-backend
yarn turbo test-unit --filter=@internal/commons
```

## Backend

- NestJS 11 with SWC builder
- GraphQL via Yoga (code-first, decorators) with SSE support
- Drizzle ORM with PostgreSQL
- Configuration via `@abinnovision/nestjs-configx` with Zod validation (see `src/app.config.ts`)
- Logging via `nestjs-pino` with `@InjectPinoLogger(ServiceName.name)` for named loggers
- Schema generation: `yarn turbo run generate --filter=@internal/app-backend` exports the GraphQL schema (SDL + introspection JSON) to `gen/schemas/`, exposed to other packages via the `@internal/app-backend/schema` export

### Database conventions

- Import the database namespace from the database module: `import { db } from "../database"`
- Inject the database client as `DbClient` (it is an injectable token itself, no `@Inject` needed)
- Define schemas in `src/database/schemas/` and re-export from `src/database/schemas/index.ts`

## Frontend

- Vite 8 with React 19
- TanStack Router (file-based routing in `src/routes/`); the route tree (`src/routeTree.gen.ts`) is generated by `tsr generate` as part of the `generate` task, so no Vite build or dev server is needed. Router-generator options live in `tsr.config.json`, shared by the CLI and the Vite plugin
- Tailwind CSS 4 with `class-variance-authority` and `tailwind-merge`
- GraphQL codegen from backend schema (near-operation-file preset); shared scalars/enums come from `@internal/ui/graphql/base-types`
- Runtime env injection via `@import-meta-env` for Docker builds; env var types are generated from `.env.example` into `gen/import-meta-env.d.ts`

## Generated Files

Every generated file must be identifiable by one of two patterns:

1. **Extension-tagged**: carries a `.gen.ts` / `.generated.ts` suffix and may live anywhere in `src/` (colocated with consumers). Examples: `apps/web/src/routeTree.gen.ts`, `apps/web/src/**/*.gen.ts` (GraphQL operations), `packages/ui/src/graphql/base-types.gen.ts`.
2. **Folder-tagged**: lives in the package's `gen/` directory, for files whose name the generator doesn't allow controlling, or non-TS artifacts. Examples: `apps/web/gen/import-meta-env.d.ts`, `apps/backend/gen/schemas/backend-schema.{json,gql}`.

Both patterns are covered generically by `.gitignore` (`*.gen.ts`, `*.generated.ts`, `gen/`), the root `clean` script, and the turbo `generate` task's `outputs`. Never add per-file entries for generated artifacts; make new generators conform to one of these patterns instead.

Caveats:

- `apps/web/gen` must stay in the tsconfig `include` globs: `import-meta-env.d.ts` augments `ImportMeta`/`ImportMetaEnv` via global declaration merging, which only applies to files inside the TS program, so excluding it silently reverts `import.meta.env` to Vite's default typing.
- Per-package `turbo.json` overrides exist only where a package genuinely diverges from root defaults (e.g. `apps/web` sets `start:dev` to non-interruptible). Generated files are owned by the `generate` task's `outputs`, so `build` never needs to redeclare them even though `vite build` also rewrites the route tree. Don't add an override that merely restates root config.

## Testing

Three test types, each with its own vitest config and turbo task:

| Type        | File pattern            | Location                    | Environment                         |
| ----------- | ----------------------- | --------------------------- | ----------------------------------- |
| Unit        | `*.spec.ts`             | `src/**` (alongside source) | `node` (backend), `happy-dom` (web) |
| Integration | `*.integration-spec.ts` | `test/integration/`         | `node`, sequential                  |
| E2E         | `*.e2e-spec.ts`         | `test/e2e/`                 | `node`, sequential                  |

```bash
yarn test-unit                    # Run all unit tests (root)
yarn turbo test-unit              # Run unit tests via turbo
yarn turbo test-integration       # Run integration tests
yarn turbo test-e2e               # Run e2e tests
```

Unit tests live alongside the source files they test. Integration and E2E tests live in separate `test/` directories within each app, each with their own `vitest.config.ts`:

```
apps/backend/
  src/health/health.controller.ts
  src/health/health.controller.spec.ts       # unit test
  test/integration/vitest.config.ts          # integration config
  test/integration/database.integration-spec.ts
  test/e2e/vitest.config.ts                  # e2e config
  test/e2e/app.e2e-spec.ts
```

Each vitest config uses `defineProject` with a naming convention: `@internal/app-backend#unit`, `#integration`, `#e2e`. Integration tests should use `maxConcurrency: 1` and `hooks: "stack"` for sequential execution.

The root `vitest.config.ts` discovers all project configs via glob. Turbo tasks `test-unit`, `test-integration`, and `test-e2e` are pre-configured in `turbo.json`.

## Package Architecture & Module Resolution

The single guiding principle behind every choice below: **a package is type-checked and built for its strictest consumer.** Strictness (and the build shape) flows from _who consumes the package_, not from where it lives in the tree. Everything else is a consequence of that rule.

### The three archetypes

| Archetype                 | Example             | Consumers                      | `module` / `moduleResolution` | Build                                                  |
| ------------------------- | ------------------- | ------------------------------ | ----------------------------- | ------------------------------------------------------ |
| **Leaf app**              | `apps/web`          | none (nothing imports it)      | `esnext` / `bundler`          | `vite build` → `dist/` bundle                          |
| **Leaf app**              | `apps/backend`      | none                           | `nodenext` / `nodenext`       | `nest build` → `dist/` ESM JS                          |
| **Dual-consumer package** | `packages/commons`  | backend (Node) + web (bundler) | `nodenext` / `nodenext`       | `tsc` → `dist/` JS + `.d.ts`                           |
| **Bundler-only package**  | `packages/ui`       | Vite apps only                 | `nodenext` / `nodenext`       | `tsc --emitDeclarationOnly` → `dist/` **`.d.ts` only** |
| **Config-only package**   | `packages/tsconfig` | n/a (ships JSON)               | n/a (compiles no TS)          | none                                                   |

The base tsconfig (`packages/tsconfig/tsconfig.base.json`) defaults to `nodenext`/`nodenext`; only leaf **frontend** apps override to `esnext`/`bundler`. So the strict default is inherited by everything, and the permissive mode is the single deliberate exception.

### Why `nodenext` for _every_ shared package (even bundler-only `ui`)

`nodenext`-valid code (explicit `./foo.js` extensions, respected `exports` maps) is the **intersection** of what all consumers accept: Node _and_ bundlers. The reverse isn't true: `bundler`-resolution code (extensionless imports, ignored export maps) type-checks fine but crashes on Node. So checking a shared package against `nodenext` is checking it against its strictest possible consumer, and the output stays consumable everywhere. This is also why we don't use `esnext`/`bundler` for `ui` even though its only consumer today is a bundler: it would buy nothing and cost the extension strictness that keeps imports consistent. A package's own `module` setting is independent of how apps consume it: `ui` being `nodenext` does not force any app to be.

**Corollary:** each package must be type-checked with its _own_ tsconfig (`turbo run typecheck` runs them independently). Type-checking `ui`'s source from within the web app's `bundler` program would silently accept a missing extension that breaks `ui`'s own `nodenext` build.

### Build shape per archetype

- **Dual-consumer (`commons`)**: full `tsc` build emitting **JS + `.d.ts`**. The backend runs the JS on Node, so the JS artifact is mandatory.
- **Bundler-only (`ui`)**: **declaration-only** build (`emitDeclarationOnly`), so `dist/` holds nothing but `.d.ts`. Vite bundles `ui`'s source directly (see below), so no consumer needs compiled JS; apps import assets/CSS straight from `ui`'s source through Vite.

### Runtime vs. types are resolved on separate axes (via `exports` conditions)

Each shared package's `exports` map splits _runtime_ resolution from _type_ resolution:

- **`types` → `./dist/*.d.ts`**: what `tsc` reads. Apps always type-check against the **compiled `.d.ts` contract**, never a neighbor's raw source. The `typecheck`/`lint` tasks declare `dependsOn: ["^build", "generate"]`, so the `.d.ts` is always freshly built before any app consumes it. (If `dist` is missing, `ui`'s `default` condition lets `tsc` fall back to source, a safety net rather than the normal path.)
- **`ui` (bundler-only): `default` → `./src`**: runtime resolution lands on **source in dev _and_ prod**. Vite/esbuild transforms the `.tsx` directly; no JS artifact needed.
- **`commons` (dual-consumer): `development` → `./src`, `import`/`default` → `./dist/*.js`**: Vite activates `development` in dev (→ source, for HMR), but falls to `import`/`default` in prod and for Node (→ built JS). `default` **cannot** point to source here: the backend would receive `.ts` it can't run. This asymmetry (`ui` prod uses source, `commons` prod uses built JS) is forced by the consumer set, and is the whole reason the two archetypes exist.

### HMR without coupling packages into apps

Source resolution lives entirely in the **package's `exports`**, never in per-app config. Apps declare the workspace dependency and nothing else. Two things make this work:

1. **No `resolve.alias` for `@internal/*` in app Vite configs.** An alias hardcodes another package's internal source path into every app and only maps the root entry (not subpaths), which is the coupling to avoid. The `exports` conditions do the job instead, uniformly, for any number of apps.
2. **No `resolve.preserveSymlinks` in app Vite configs.** With `preserveSymlinks: true`, Vite treats a symlinked workspace package as a `node_modules` dependency and **pre-bundles** it (`.vite/deps/`), which breaks HMR: an edit triggers a full re-optimize + reload. Without it, Vite resolves the symlink to its real path (`packages/ui/src/…`), sees it as source, and puts it in the app's module graph → **true HMR**. (Safe to omit because React is a single hoisted copy and shared UI declares it as a `peerDependency`, so there's no duplicate-React risk.)

**Consuming a shared package from a new app therefore requires zero resolution wiring.** Add the `workspace:^` dependency and import it. Dev gets HMR from source, prod and `tsc` get the right artifacts, automatically.

### Module-resolution gotchas

- **Backend ESM:** `apps/backend` is `"type": "module"`, so relative imports need explicit `.js` extensions (directory imports use `/index.js`) and config files there (e.g. `eslint.config.ts`) use `import.meta.dirname` instead of `__dirname`.
- **Tailwind 4 content scanning:** an app rendering shared `ui` components must add `@source "../../packages/ui/src";` to its CSS entry. Tailwind ignores `node_modules` (where the workspace package is symlinked), so otherwise classes used only inside `ui` get purged with no error.
- **CSS imported inside a component** (`import "./x.css"` in `ui`) needs an ambient `declare module "*.css";` in `ui` so its `nodenext` declaration build doesn't error, and permanently commits `ui` to bundler-only consumers (its emitted references become un-Node-loadable). The current setup avoids this by exposing CSS as a `./styles/*` subpath export instead.

## Git Hooks

Pre-commit hooks run automatically via husky:

- **lint-staged**: ESLint + Prettier on staged files
- **yarn dedupe --check**: ensures no duplicate dependencies

Commits must follow conventional commit format (enforced by commitlint via commit-msg hook).

## CI/CD

- `.github/workflows/ci.yaml` calls the app stack (`abinnovision/actions`, `app-stack-v2`) and publishes images via `publish-oci-v2`
- Releases are cut by tallyrelease, configured in `tallyrelease.yaml` (units, tag format, branch channels)
- Prerelease channel: `beta`
- Docker image builds for both apps via GCP Artifact Registry
- GitOps deployment integration (`gitops-routes`)
- Required checks `CI / Status` and `Lint commits`, enforced by the foundry `stack` profile (repository custom property `foundry-profile=stack`)

## Template Commands

- `/project:template-init` - Initialize a new project from this template (replace placeholders, configure git)
- `/project:template-update` - Update from upstream template (merge latest changes with conflict resolution)
