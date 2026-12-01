# authlet

A small, runtime-agnostic OAuth 2.1 authorization server for MCP endpoints, built only on Web
`Request` and `Response`. Bring your own users, sessions and tokens.

> **Status: pre-release.** `createAuthlet` and all endpoints work and pass an end-to-end run with
> `oauth4webapi`; not yet published. See [Planned](#planned) for what is missing.

## Design

- **Stateless.** Client IDs (from dynamic registration), consent forms, authorization codes and
  refresh token wrappers are sealed as encrypted JWTs (jose, `dir` + `A256GCM`) bound to their type
  and issuer, with expiry, and handed to the client. authlet stores nothing; the app's `tokens`
  hooks own all persistence. [`src/seal.ts`](src/seal.ts) lists every sealed value.
- **Works under a base path.** Every URL derives from the issuer, which defaults to
  `${resource}/oauth`. Discovery works without routes at the site root (see below).
- **The app owns the user.** `getUser` reads the browser session and returns the app's own user
  type (`TUser`), which `tokens.issue` and the consent page receive back fully typed. authlet only
  compares `id`, so it must be unique across the app (prefix it for several user collections).
  Requests with an `Authorization` header never reach `getUser`, so a token can't approve a client
  for itself.
- **The app owns the consent screen.** authlet redirects to `consentPage?consent=…` (or
  `?error=…` for a broken link); the page reads the request with `readConsent` and its POST handler
  calls `decide`.
- **Bring-your-own tokens.** authlet never validates access tokens. The MCP endpoint checks them with
  the app's own auth and calls `challenge(req)` when there is none.

### App-specific grant data

The consent screen can collect data of its own, such as the capability matrix a user picks for an
MCP client. The app's consent POST handler parses and validates it, then passes it to `decide`. [`src/types.test-d.ts`](src/types.test-d.ts) writes this out for
mcpx and is compiled by `yarn check`, so the example can't drift from the types:

```ts
const authlet = createAuthlet<Capabilities>({/* ... */});

// The consent form's POST handler, in the app
export const POST = async (req: Request) => {
  const form = await req.formData();
  const consent = String(form.get("consent"));

  return authlet.decide(
    req,
    form.get("decision") === "allow"
      ? { consent, allow: true, grant: parseCapabilities(form) }
      : { consent, allow: false },
  );
};
```

`decide` checks the request (top-level same-origin form submission, no `Authorization` header,
same user the consent was shown to) and calls `tokens.issue({ user, client, grant, resource })`.
The app stores the grant and returns only a refresh token for it, which is sealed into a
60-second authorization code (plus 5 seconds of clock tolerance). No access token exists yet, so none travels through the browser,
and the grant never leaves the server.

`issue` may return `null` to refuse a user who lost access since the consent page was shown; the
browser goes to `consentPage?error=forbidden` and the client gets nothing.

Redeeming the code calls `tokens.refresh` with `kind: "code"`, which mints the client's first
token pair and must refuse a refresh token that was already used. That is what makes a code
single-use even though nothing about it is stored.

A sealed consent stays valid for its 20 minutes, so the same user submitting the consent form
twice creates two grants. That is harmless (same user, same client) but visible in the app's
token store.

## What the host app must do

authlet checks everything it can see. These parts live in the app:

1. **Make `kind: "code"` single-use atomically.** Mark the refresh token used with a
   compare-and-set (a conditional update, not read-then-write), or two parallel redemptions of
   one code both succeed. Never apply a reuse leeway to `kind: "code"`, and revoke the whole
   token family when a used refresh token comes back (RFC 9700 section 4.14).
2. **Treat the consent page as a security boundary.**
   - Show the client name as unverified: anyone can register any name.
   - Show the redirect URI's host (`new URL(client.redirectUri).host`), which is where the code
     goes.
   - Send `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: no-referrer`
     (the URL carries the sealed consent).
   - Never skip the page for a client the user allowed before: every registration gets a new
     `client_id`, so there is no stable client identity to remember.
3. **Only follow a `returnTo` that starts with a single `/`** on the login page. authlet always
   passes a relative path, but the login page itself must not become an open redirect.
4. **Use a session cookie with `SameSite=Lax` or stricter.** `decide` refuses cross-site
   submissions using `Sec-Fetch-*` headers, and the `Origin` header in browsers without them.
5. **Use a random secret** of at least 32 bytes (or a generated `CryptoKey`) and keep it out of
   source control. Anyone with it can forge client IDs and consents. There is no key rotation yet.
6. **Derive a function-valued `resource` or `issuer` only from trusted configuration**, never
   from `Host` or `X-Forwarded-*` headers without an allowlist.

## Interface

```ts
// TGrant: what the consent page collects. TUser: the app's user, default { id }.
const authlet = createAuthlet<Capabilities, McpUser>({
  resource: "https://cms.example.com/api/mcp", // the MCP endpoint, or (req) => string
  issuer: "https://cms.example.com/api/mcp/oauth", // optional, this is the default
  getUser: async (req) => sessionUser(req), // McpUser | null
  loginUrl: (returnTo) =>
    `/admin/login?redirect=${encodeURIComponent(returnTo)}`,
  consentPage: "/admin/mcp/authorize", // gets ?consent=… or ?error=…
  secret: process.env.AUTHLET_SECRET!, // >= 32 chars, or an AES-GCM CryptoKey
  tokens: {
    issue: async ({ user, client, grant, resource }) => ({ refreshToken }), // or null to refuse
    refresh: async ({ refreshToken, kind, client }) => rotated ?? null, // kind: "code" | "refresh"
  },
});

authlet.handle(req); // Promise<Response | null>: OAuth endpoints, AS and resource metadata
authlet.challenge(req); // 401 with WWW-Authenticate: Bearer resource_metadata="..."
authlet.readConsent(req, consent); // Promise<Consent<McpUser> | null>, for rendering the consent page
authlet.decide(req, { consent, allow: true, grant }); // Promise<Response>: redirect with a code
authlet.decide(req, { consent, allow: false }); // Promise<Response>: redirect with access_denied
```

The full types are in [`src/types.ts`](src/types.ts).

## Built

- `src/authlet.ts`: `createAuthlet`, routing requests to the endpoints in `src/endpoints/`:
  - `metadata.ts`: authorization server metadata (RFC 8414, with the OpenID discovery fields),
    protected resource metadata (RFC 9728), an empty JWKS.
  - `register.ts`: dynamic client registration (RFC 7591) for public clients, `client_id` sealed.
  - `authorize.ts`: PKCE S256 only, RFC 8707 `resource` checked, login and consent redirects;
    invalid requests go to `consentPage?error=invalid_link`, never to the client.
  - `consent.ts`: `readConsent` and `decide`, with `Sec-Fetch-*` checks and `iss` (RFC 9207).
  - `token.ts`: authorization code and refresh grants, single-use codes via refresh rotation.
- `src/conformance.spec.ts`: the full flow driven by `oauth4webapi` with both discovery styles.
- `src/types.ts`: the public types; `src/types.test-d.ts`: mcpx's usage, type-checked.
- `src/seal.ts`: the sealer, typed per sealed value (jose JWE, HKDF-derived key, `typ` and `iss`
  checked on unseal, fixed lifetimes: consent 20 min, code 60 s, each plus 5 s clock tolerance).
- `src/urls.ts`: issuer and resource canonicalisation, endpoint URLs, and matching a request to
  an endpoint, including every discovery location.
- `src/redirect-uri.ts`: redirect URI validation (https; http only to loopback; app schemes;
  no browser-handled schemes such as `javascript:`, `data:`, `blob:`, `file:`; no fragments) and
  matching, with loopback URIs on any port (RFC 8252 section 7.3).
- `src/pkce.ts`: S256 verification, tested with the RFC 7636 vector.

## Base URLs

With `resource: "https://cms.example.com/api/mcp"` the issuer is
`https://cms.example.com/api/mcp/oauth`, and `handle` answers:

| Path                                                    | Serves                                        | Root route needed |
| ------------------------------------------------------- | --------------------------------------------- | ----------------- |
| `/api/mcp/oauth/authorize`, `/token`, `/register`       | the endpoints                                 | no                |
| `/api/mcp/oauth/.well-known/openid-configuration`       | AS metadata (OpenID discovery, path appended) | no                |
| `/api/mcp/oauth/.well-known/oauth-protected-resource`   | resource metadata, linked from `challenge`    | no                |
| `/.well-known/oauth-authorization-server/api/mcp/oauth` | AS metadata (RFC 8414)                        | yes, optional     |
| `/.well-known/openid-configuration/api/mcp/oauth`       | AS metadata (OpenID, path inserted)           | yes, optional     |
| `/.well-known/oauth-protected-resource/api/mcp`         | resource metadata (RFC 9728 default)          | yes, optional     |

MCP clients try every AS metadata location and follow `resource_metadata` from the 401, so the
first three rows are enough. Hosts that can serve root paths forward those requests to `handle`
as well. The issuer and resource in the metadata always equal the configured ones exactly, which
clients check, so a value the URL parser would rewrite (trailing slash, credentials, query,
fragment, uppercase host, default port, dot segments) is refused: fixed strings at setup,
functions on each request. Requests are matched on their path only, so `handle` works behind a
TLS-terminating proxy whose request URLs carry an internal scheme or host, as long as the proxy
keeps the public path. An issuer at a host root claims `/authorize`, `/token` and `/register`,
so pass `handle` only that host's requests.

## Planned

- Client ID Metadata Documents (MCP `2026-07-28` prefers them over dynamic registration):
  `client_id_metadata_document_supported` in metadata, fetching and validating https `client_id`
  documents, with a decision on restricting what it may fetch.
- `authlet/node`: a `node:http` / Express bridge.
- A private example app that runs the flow against MCP Inspector over real HTTP.
- Scopes (`scopes_supported`, `scope` in the challenge, `insufficient_scope`), key rotation.
