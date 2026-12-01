# authlet - Development Guide

Yarn 4 monorepo with Turbo. `packages/authlet` (`authlet`) is the published package;
`packages/tsconfig` (`@internal/tsconfig`) holds the shared TypeScript configuration. The
repository layout decision is in `README.md`.

## Commands

```bash
yarn build       # Build all packages (tsc)
yarn check       # Format, lint, sort and type checks
yarn fix         # Auto-fix formatting and lint issues
yarn test-unit   # Unit tests with coverage
yarn turbo test-unit --filter=authlet
```

## Package rules

- Runtime-agnostic: only Web platform APIs (`Request`, `Response`, `URL`, `crypto.subtle`,
  `TextEncoder`, `btoa`). No `node:*` imports in `src/`, no runtime dependencies.
- ESM only, `nodenext` resolution: relative imports carry explicit `.js` extensions.
- New entry points are subpath exports in `package.json` (`authlet/node`, ...), not new packages,
  until they need a dependency.
- Everything the server hands to a client (client IDs, consent, codes, refresh wrappers) is
  sealed with `src/seal.ts`. Nothing is stored by authlet itself.

## Testing

Unit tests are `*.spec.ts` next to the source, run by `packages/authlet/vitest.config.ts`
(project `authlet#unit`), discovered by the root `vitest.config.ts`.

## Git

Pre-commit runs lint-staged and `yarn dedupe --check`. Commits follow conventional commits
(commitlint). Releases are cut by tallyrelease (`tallyrelease.yaml`), prerelease channel `beta`,
and published to npm by `.github/workflows/ci.yaml`.

## Template Commands

- `/project:template-update` - Pull changes from the upstream service template. The app stack
  (backend, web, Docker, port tooling) was removed on purpose; skip changes that only touch it.
