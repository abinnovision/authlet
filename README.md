# authlet

A small, stateless OAuth 2.1 authorization server built only on Web `Request` and `Response`,
so it runs on Node, Deno, Bun and edge runtimes. The app brings its users, sessions and tokens;
authlet runs the authorization code flow around them.

The package and its documentation live in [`packages/authlet`](packages/authlet).

## Development

```bash
mise install && mise run setup-dev
yarn build       # Build all packages
yarn check       # Format, lint, sort and type checks
yarn fix         # Auto-fix formatting and lint issues
yarn test-unit   # Unit tests with coverage
```
