# authlet

A small, runtime-agnostic OAuth 2.1 authorization server for MCP endpoints, built only on Web
`Request` and `Response`. The app brings its users, sessions and tokens; authlet does the MCP
authorization profile around them.

The package lives in [`packages/authlet`](packages/authlet), which documents the interface and
what is built so far.

## Development

```bash
yarn install
yarn build       # Build all packages
yarn check       # Format, lint, sort and type checks
yarn fix         # Auto-fix formatting and lint issues
yarn test-unit   # Unit tests with coverage
```

Releases are cut by tallyrelease (`tallyrelease.yaml`) and published to npm by CI.

## Repository layout

```
packages/
  authlet/    # the published package, one entry point plus subpath exports
  tsconfig/   # shared TypeScript configuration (internal)
```

### Decision: a Yarn workspace monorepo with one published package

Created from the service template, whose apps (NestJS backend, React web app, Docker, per-checkout
ports, OCI publishing) don't apply to a library and were removed. The workspace and Turbo setup
stays, for two reasons:

- **There is a planned second workspace, it just isn't published.** An example app that runs the
  full flow against a real MCP client (MCP Inspector) is the only honest end-to-end test of an
  authorization server, and it needs its own dependencies (a server, an MCP SDK) that must not leak
  into the package. That is a private `apps/example`, the same shape as the examples in
  `payloadcms-commons`.
- **It matches the organisation's other package repos**, so CI (`app-stack-v2`, `publish-npm-v2`),
  tallyrelease and the tooling work unchanged, and a second published package needs no
  restructuring.

The candidates for further packages are subpath exports of `authlet` instead:

| Candidate                              | Form                   | Why                                                                                                                       |
| -------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Next.js route handler, Hono, Deno, Bun | none, documented       | They already speak `Request`/`Response`; the integration is one line.                                                     |
| Express / `node:http`                  | `authlet/node`         | A Request/Response bridge of a few dozen lines with no dependency. Becomes its own package only if it ever needs one.     |
| Storage-backed token hooks             | `authlet/tokens`       | Implements `TokenHooks` on a small key-value interface. No runtime dependency, so no reason for a separate version line.  |
| Conformance / test kit                 | `authlet/testing`      | Drives an `Authlet` through the flow with plain `Request`s. A separate package only if it grows a test-runner dependency. |
| Examples / playground                  | private `apps/example` | Not published, see above.                                                                                                 |

A subpath that needs a dependency (an optional peer) is the point at which it should move into its
own package; until then one version and one changelog is simpler for consumers.
