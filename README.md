# authlet

A small, stateless OAuth 2.1 authorization server built only on Web `Request` and `Response`,
so it runs on Node, Deno, Bun and edge runtimes. The app brings its users, sessions and tokens;
authlet runs the authorization code flow around them. It covers what MCP clients expect, which
was its first use.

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

The repository started from the service template. Its apps (NestJS backend, React web app,
Docker, per-checkout ports, OCI publishing) don't apply to a library, so they were removed. The
workspace and Turbo setup stay for two reasons.

First, a second workspace is planned, though it won't be published: a private `apps/example`
that runs the full flow against MCP Inspector over real HTTP. It needs its own dependencies (a
server, the MCP SDK), which must stay out of the package. `payloadcms-commons` keeps its examples
the same way.

Second, the layout matches the organisation's other package repositories. CI (`app-stack-v2`,
`publish-npm-v2`), tallyrelease and the tooling work unchanged, and a second published package
would need no restructuring.

The candidates for further packages are subpath exports of `authlet` instead:

| Candidate                              | Form                   | Why                                                                                                                       |
| -------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Next.js route handler, Hono, Deno, Bun | none, documented       | They already speak `Request`/`Response`; the integration is one line.                                                     |
| Express / `node:http`                  | `authlet/node`         | A Request/Response bridge of a few dozen lines with no dependency. Becomes its own package only if it ever needs one.     |
| Storage-backed token hooks             | `authlet/tokens`       | Implements `TokenHooks` on a small key-value interface. No runtime dependency, so no reason for a separate version line.  |
| Conformance / test kit                 | `authlet/testing`      | Drives an `Authlet` through the flow with plain `Request`s. A separate package only if it grows a test-runner dependency. |
| Examples / playground                  | private `apps/example` | Not published, see above.                                                                                                 |

A subpath moves into its own package once it needs a dependency, such as an optional peer. Until
then, one version and one changelog are simpler for consumers.
