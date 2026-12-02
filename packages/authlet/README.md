# authlet

A small, stateless OAuth 2.1 authorization server built only on Web `Request` and `Response`,
so it runs on Node, Deno, Bun and edge runtimes. Bring your own users, sessions and tokens.

It serves the authorization code flow with PKCE for public clients: dynamic client registration
(RFC 7591), optional [Client ID Metadata Documents](#client-id-metadata-documents), resource indicators (RFC 8707), protected resource metadata (RFC 9728) and refresh
token rotation. That is the profile MCP clients use, so an MCP server is the typical host, but
any API that wants this flow can use it. It has no client credentials or device flow, and no
OpenID Connect ID tokens.

> Status: pre-release, not yet published. `createAuthlet` and all endpoints work, and an
> end-to-end run with `oauth4webapi` passes. [Planned](#planned) lists what is missing.

## Design

authlet stores nothing. Client IDs from dynamic registration, consent forms, authorization codes
and refresh token wrappers are encrypted JWTs (jose, `dir` + `A256GCM`) bound to their type and
issuer, with an expiry, and the client or browser holds them. The app's `tokens` hooks own all
persistence. [`src/seal.ts`](src/seal.ts) lists every sealed value.

Every URL derives from the issuer, which defaults to `${resource}/oauth`, so discovery works under
a base path without routes at the site root ([Base URLs](#base-urls)).

The app owns the user. `getUser` reads the browser session and returns the app's own user type
(`TUser`), and `tokens.issue` and the consent page get that type back. authlet only compares
`id`, so it must be unique across the app; prefix it when there are several user collections.
Requests with an `Authorization` header never reach `getUser`, so a token can't approve a client
for itself.

The app also owns the consent screen. authlet redirects to `consentPage?consent=…`, or to
`?error=…` for a broken link. The page reads the request with `readConsent`, and its POST handler
calls `decide`.

Access tokens belong to the app too. On the protected resource, `authenticate` reads the bearer
token and hands it to the app's `verify`, which checks it, including that it was issued for this
resource (the audience), and returns the app's auth info or `null`. A missing or rejected token
gets the `challenge` 401.

```ts
const auth = await authlet.authenticate(req, verifyToken);

if (auth instanceof Response) {
  return auth;
}
```

### App-specific authorization data

The consent screen can collect data of its own, such as the capabilities a user allows a client.
The app's consent POST handler parses and validates it, then passes it to `decide`.
[`src/types.test-d.ts`](src/types.test-d.ts) writes this out for an MCP server, and `yarn check`
compiles it, so the example can't drift from the types:

```ts
const authlet = createAuthlet<Capabilities>({/* ... */});

// The consent form's POST handler, in the app
export const POST = async (req: Request) => {
  const form = await req.formData();
  const consent = String(form.get("consent"));

  return authlet.decide(
    req,
    form.get("decision") === "allow"
      ? { consent, allow: true, authorization: parseCapabilities(form) }
      : { consent, allow: false },
  );
};
```

`decide` checks the request (top-level same-origin form submission, no `Authorization` header,
same user the consent was shown to) and calls `tokens.issue({ user, client, authorization, resource })`.
The app stores the authorization and returns only a refresh token for it. authlet seals that token into
an authorization code valid for 60 seconds, plus 5 seconds of clock tolerance. No access token
exists yet, so none travels through the browser, and the authorization never leaves the server.

`issue` may return `null` to refuse a user who lost access since the consent page was shown; the
browser goes to `consentPage?error=forbidden` and the client gets nothing.

Redeeming the code calls `tokens.refresh` with `grantType: "authorization_code"`, which mints the client's first
token pair and must refuse a refresh token that was already used. This makes a code single-use
without authlet storing anything.

A sealed consent stays valid for 20 minutes, so a user who submits the consent form twice creates
two grants for the same client. Both show up in the app's token store.

## What the host app must do

authlet can't check these, because they happen in the app:

1. Make `grantType: "authorization_code"` single-use atomically. Mark the refresh token used with a compare-and-set
   (a conditional update rather than a read followed by a write), or two parallel redemptions of
   one code both succeed. Never apply a reuse leeway to `"authorization_code"`, and revoke the whole token
   family when a used refresh token comes back (RFC 9700 section 4.14).
2. Treat the consent page as a security boundary:
   - Show the client name as unverified: anyone can register any name or write it into a
     metadata document. For `client.kind === "metadata"`, show `client.host` as the client's
     identity instead.
   - Show the redirect URI's host (`new URL(client.redirectUri).host`), which is where the code
     goes. For a metadata client, warn when it is loopback (`127.0.0.1`, `localhost`): anyone can
     claim a public client's document from their own machine.
   - Send `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: no-referrer`
     (the URL carries the sealed consent).
   - Never skip the page for a client the user allowed before: every registration gets a new
     `client_id`, and a metadata client is only as trustworthy as its host, so there is no
     stable client identity to remember.
3. On the login page, only follow a `returnTo` that starts with a single `/`. authlet always
   passes a relative path, but the login page must not become an open redirect.
4. Use a session cookie with `SameSite=Lax` or stricter. `decide` refuses cross-site submissions
   by their `Sec-Fetch-*` headers, or by `Origin` in browsers that don't send those.
5. Use a random secret of at least 32 bytes, or a generated `CryptoKey`, and keep it out of source
   control. Anyone with it can forge client IDs and consents, and there is no key rotation yet.
6. Derive a function-valued `resource` or `issuer` from trusted configuration only. Never take it
   from `Host` or `X-Forwarded-*` headers without an allowlist.

## Client ID Metadata Documents

MCP clients may use an https URL as their `client_id` instead of registering: the URL serves a
JSON document with the client's name and redirect URIs
([draft-ietf-oauth-client-id-metadata-document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)).
authlet supports this when the app passes `fetchClientMetadata`, a `fetch`-compatible function,
and then advertises `client_id_metadata_document_supported: true`. Without it, nothing is
fetched and URL client IDs are refused at every endpoint, including codes and consents issued
before it was turned off.

```ts
fetchClientMetadata: (url, init) => guardedFetch(url, init), // Node: a fetch that blocks private IPs
fetchClientMetadata: (url, init) => fetch(url, init), // Workers: can't reach private ranges, add a rate limit
```

authlet fetches the document at the authorization endpoint, only for signed-in users, with
`Accept: application/json` and `redirect: "manual"`. It refuses IP literals, `localhost` names and
the issuer before fetching, and accepts only a 200 JSON response that wasn't redirected, read
within 5 seconds and 5 KB. The client name is sealed into the consent, so the document is fetched
once per authorization. Any failure sends the browser to `consentPage?error=invalid_link`.

The function is the app's SSRF control, so it must:

- Refuse private and special-use addresses (RFC 6890) after DNS resolution, such as through an
  undici `Agent` with a checking `lookup` or an egress proxy. authlet's own checks see only the
  URL.
- Allowlist hosts or rate-limit fetches. Any site can send a signed-in user's browser to
  `/authorize` with a URL `client_id` of its choosing, so signed-in users can be made to trigger
  fetches of arbitrary URLs.
- Cache by HTTP cache headers if it caches at all, but never cache errors.

The token endpoint never refetches the document, so a client whose document is withdrawn keeps
its refresh tokens. To cut it off, refuse it in `tokens.refresh`, which gets `client.id` (the URL)
and `client.kind`.

## Interface

```ts
// TAuthorization: what the consent page collects. TUser: the app's user, default { id }.
const authlet = createAuthlet<Capabilities, AppUser>({
  resource: "https://cms.example.com/api/mcp", // the protected resource, or (req) => string
  issuer: "https://cms.example.com/api/mcp/oauth", // optional, this is the default
  getUser: async (req) => sessionUser(req), // AppUser | null
  loginUrl: (returnTo) =>
    `/admin/login?redirect=${encodeURIComponent(returnTo)}`,
  consentPage: "/admin/mcp/authorize", // gets ?consent=… or ?error=…
  secret: process.env.AUTHLET_SECRET!, // >= 32 chars, or an AES-GCM CryptoKey
  fetchClientMetadata: guardedFetch, // optional, enables Client ID Metadata Documents
  tokens: {
    issue: async ({ user, client, authorization, resource }) => ({
      refreshToken,
    }), // or null to refuse
    refresh: async ({ refreshToken, grantType, client }) => rotated ?? null, // grantType: "authorization_code" | "refresh_token"
  },
});

authlet.handle(req); // Promise<Response | null>: OAuth endpoints, AS and resource metadata
authlet.challenge(req); // 401 with WWW-Authenticate: Bearer resource_metadata="..."
authlet.readConsent(req, consent); // Promise<Consent<AppUser> | null>, for rendering the consent page
authlet.decide(req, { consent, allow: true, authorization }); // Promise<Response>: redirect with a code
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
- `src/client.ts`: Client ID Metadata Documents: client ID URL checks, the bounded fetch and
  document validation.
- `src/conformance.spec.ts`: the full flow driven by `oauth4webapi` with both discovery styles.
- `src/types.ts`: the public types; `src/types.test-d.ts`: an MCP server's usage, type-checked.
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

Clients that follow `resource_metadata` from the 401 and try the OpenID location below the
issuer, as MCP clients do, need only the first three rows. Hosts that can serve root paths can forward those requests to
`handle` as well.

Clients check that the issuer and resource in the metadata match exactly. authlet therefore
refuses a value the URL parser would change: a trailing slash, credentials, a query or fragment,
an uppercase host, a default port or dot segments. Fixed strings are checked at setup, functions
on each request.

`handle` matches requests on their path only, so it works behind a TLS-terminating proxy whose
request URLs carry an internal scheme or host, as long as the proxy keeps the public path. An
issuer at a host root claims `/authorize`, `/token` and `/register`, so pass `handle` only that
host's requests.

## Planned

- `authlet/node`: a `node:http` / Express bridge.
- A private example app that runs the flow against MCP Inspector over real HTTP.
- Scopes (`scopes_supported`, `scope` in the challenge, `insufficient_scope`), key rotation.
