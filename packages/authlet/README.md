# authlet

A small, runtime-agnostic OAuth 2.1 authorization server for MCP endpoints, built only on Web
`Request` and `Response`. Bring your own users, sessions and tokens.

> **Status: interface sketch.** The public types and the sealer exist; `createAuthlet` does not
> yet. See [Planned](#planned).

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
same user the consent was shown to), calls `tokens.issue({ user, client, grant, resource })` and
seals the issued tokens into a 60-second authorization code. The grant itself never travels to the
client: the app stores it with the tokens it issues and finds it again on refresh.

`issue` may return `null` to refuse a user who lost access since the consent page was shown; the
browser goes to `consentPage?error=forbidden` and the client gets nothing.

Redeeming the code calls `tokens.refresh` with `kind: "code"`, which must refuse a refresh token
that was already used. That is what makes a code single-use even though nothing about it is
stored, and why `refresh` and `refreshToken` are required.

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
    issue: async ({ user, client, grant, resource }) => ({
      accessToken,
      expiresIn,
      refreshToken,
    }),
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

- `src/types.ts`: the public types, including the `CreateAuthlet` signature.
- `src/types.test-d.ts`: mcpx's usage, type-checked against them.
- `src/seal.ts`: the sealer, typed per sealed value (jose JWE, HKDF-derived key, `typ` and `iss`
  checked on unseal, fixed lifetimes: consent 20 min, code 60 s).
- `src/urls.ts`: issuer and resource canonicalisation, endpoint URLs, and matching a request to
  an endpoint, including every discovery location.
- `src/redirect-uri.ts`: redirect URI validation (https; http only to loopback; app schemes;
  no browser-handled schemes such as `javascript:`, `data:`, `blob:`, `file:`; no fragments).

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
as well. The issuer in the metadata always equals the configured one exactly (canonical form, no
trailing slash), which clients check.

## Planned

- `createAuthlet` and its endpoints: protected resource metadata (RFC 9728), authorization server
  metadata (RFC 8414 and OpenID discovery), `/register` (RFC 7591), `/authorize` (PKCE S256 only,
  `iss` on responses), `/token` (authorization code and refresh grants, refresh rotation with reuse
  detection via the `tokens` hooks).
- Client ID Metadata Documents (MCP `2026-07-28` prefers them over dynamic registration):
  `client_id_metadata_document_supported` in metadata, fetching and validating https `client_id`
  documents, with a decision on restricting what it may fetch.
- RFC 8707 `resource` parameter validation on authorize and token requests, bound into the code.
- Invalid client or redirect URI never redirects to the client; it goes to
  `consentPage?error=invalid_link`.
- `authlet/node`: a `node:http` / Express bridge.
- A private example app that runs the flow against MCP Inspector, and end-to-end tests that drive
  it with `oauth4webapi` as a spec-compliant client.
