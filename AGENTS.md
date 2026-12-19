# authlet - Development Guide

Yarn 4 monorepo with Turbo. `packages/authlet` (`authlet`) is the published package;
`packages/tsconfig` (`@internal/tsconfig`) holds the shared TypeScript configuration.

Issues for this repository live in the Linear team **abi software** (`ABIS`).

## Toolchain

`.config/mise.toml` is the only toolchain version pin. Yarn's version comes from `packageManager`
in `package.json`. `mise run setup-dev` installs the dependencies and the git hooks.

## Commands

```bash
yarn build       # Build all packages (tsdown)
yarn check       # Format, lint, sort and type checks
yarn fix         # Auto-fix formatting and lint issues
yarn test-unit   # Unit tests with coverage
yarn turbo test-unit --filter=authlet
mise run setup-dev  # Install dependencies and git hooks
```

## Package rules

- Runtime-agnostic: only Web platform APIs (`Request`, `Response`, `URL`, `crypto.subtle`,
  `TextEncoder`). No `node:*` imports in `src/`. The only runtime dependency is `jose`; prefer
  the panva packages (`jose`, `oauth4webapi` for tests) over hand-written JOSE or OAuth code.
- ESM only, `nodenext` resolution: relative imports carry explicit `.js` extensions.
- New entry points are subpath exports in `package.json` (`authlet/node`, ...), not new packages,
  until they need a dependency.
- Everything the server hands to a client (client IDs, consent, codes, refresh wrappers) is
  sealed with `src/seal.ts`, whose `SealedValues` lists them all. authlet stores nothing itself.
- Every URL comes from `src/urls.ts` (`deriveUrls`, `matchEndpoint`), never built by hand, so the
  issuer stays canonical and base paths keep working.

## Testing

Unit tests are `*.spec.ts` next to the source, run by `packages/authlet/vitest.config.ts`
(project `authlet#unit`), discovered by the root `vitest.config.ts`. `src/conformance.spec.ts`
drives the whole flow through `oauth4webapi`; `src/types.test-d.ts` is only type-checked.

## Git

[hk](https://hk.jdx.dev/) runs the git hooks (`.config/hk.pkl`): formatters and linters, `yarn turbo
boundaries` and `yarn dedupe --check` on pre-commit, the conventional commit format on commit-msg.
When a hook fails, fix the cause instead of skipping it. Commits follow conventional commits.

Releases are cut by tallyrelease (`tallyrelease.yaml`), prerelease channel `beta`, and published
to npm by `.github/workflows/ci.yaml`.

## Template Commands

- `/project:template-update` - Pull changes from the upstream service template. The app stack
  (backend, web, Docker, dev stack, port tooling, `t3.json`) was removed on purpose; skip changes
  that only touch it.
