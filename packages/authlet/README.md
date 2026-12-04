# authlet

A small, stateless OAuth 2.1 authorization server built only on Web `Request` and `Response`,
so it runs on Node, Deno, Bun and edge runtimes. Bring your own users, sessions and tokens.

It serves the authorization code flow with PKCE for public clients, with dynamic client
registration (RFC 7591), optional [Client ID Metadata Documents](#client-id-metadata-documents),
resource indicators (RFC 8707), protected resource metadata (RFC 9728), refresh token rotation,
optional token revocation (RFC 7009),
and optional [scopes](#scopes) with step-up (RFC 6750 `insufficient_scope`). MCP clients use this
profile, so an MCP server is the typical host, but any API can use it. There is no client
credentials or device flow, and no OpenID Connect ID tokens.

## Usage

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
  scopes: ["read", "write"], // optional, advertised as scopes_supported
  tokens: {
    issue: async ({ user, client, authorization, resource, scope }) => ({
      refreshToken,
    }), // or null to refuse
    refresh: async ({ refreshToken, grantType, client, scope }) =>
      rotated ?? null, // grantType: "authorization_code" | "refresh_token"
    revoke: async ({ token, tokenType, client }) => {}, // optional, enables /revoke
  },
});

authlet.handle(req); // Promise<Response | null>: OAuth endpoints, AS and resource metadata
authlet.authenticate(req, verify); // Promise<T | Response>: the app's auth info, or the 401
authlet.challenge(req); // 401 with WWW-Authenticate: Bearer resource_metadata="..."
authlet.challenge(req, { scope: ["write"] }); // 403 insufficient_scope
authlet.readConsent(req, consent); // Promise<Consent<AppUser> | null>, for rendering the consent page
authlet.decide(req, { consent, allow: true, authorization }); // Promise<Response>: redirect with a code
authlet.decide(req, { consent, allow: false }); // Promise<Response>: redirect with access_denied
```

## How it works

authlet stores nothing. Registered client IDs, consents, authorization codes and refresh token
wrappers are encrypted and held by the client or browser. The app's `tokens` hooks own all
persistence.

The app also owns the user, the consent screen and the access tokens:

- `getUser` reads the browser session and returns the app's own user type. authlet only compares
  `id`, so it must be unique across the app. Requests with an `Authorization` header never reach
  `getUser`, so a token can't approve a client for itself.
- authlet redirects to `consentPage?consent=…`, or to `?error=…` for a broken link. The page reads
  the request with `readConsent`, and its POST handler calls `decide`.
- On the protected resource, `authenticate` passes the bearer token to the app's `verify`, which
  checks it, including that it was issued for this resource, and returns the app's auth info or
  `null`. A missing or rejected token gets the `challenge` 401.

```ts
const auth = await authlet.authenticate(req, verifyToken);

if (auth instanceof Response) {
  return auth;
}
```

### Consent

The consent screen can collect data of its own, such as the capabilities a user allows a client.
The POST handler validates it and passes it to `decide`:

```ts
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

`decide` accepts only a top-level same-origin form submission without an `Authorization` header,
from the user the consent was shown to. It calls `tokens.issue({ user, client, authorization,
resource })`, and the app stores the authorization and returns a refresh token for it. authlet
seals that token into an authorization code valid for 60 seconds. No access token exists yet, so
none passes through the browser. `issue` may return `null` to refuse a user who lost access; the
browser then goes to `consentPage?error=forbidden`.

Redeeming the code calls `tokens.refresh` with `grantType: "authorization_code"`, which mints the
client's first token pair. Refusing a refresh token that was already used makes the code
single-use.

With `tokens.revoke`, clients can revoke their tokens on sign-out at `/revoke` (RFC 7009). A
refresh token reaches the hook unwrapped, and only when it was issued to the requesting client.
Anything else arrives as `tokenType: "access_token"`, exactly as the client sent it, so ignore
tokens you don't know or didn't issue to `client`. Revoke the whole grant either way.

A consent stays valid for 20 minutes, so submitting the form twice creates two grants for the
same client.

### Scopes

Scopes are off until the app sets `scopes`. Clients then request a `scope`, and values not in
`scopes` are dropped. `readConsent` returns the requested scope, so the page can pre-check it.
`decide` takes the `scope` the user grants (default: the requested scope). It can only narrow the
request, or pick any configured scope when the client asked for none.

`tokens.issue` gets the granted scope. `tokens.refresh` gets the scope for the new access token:
the grant, or a subset the client asked for on refresh. Anything else is `invalid_scope`, and the
app's refresh token stays unused. The grant itself never changes, and the token response echoes
the access token's scope, except for a grant from before scopes were enabled.

`scope: undefined` in `issue` means scopes are off. In `refresh` it means scopes are off, or the
grant was made before they were enabled. Map it from the stored authorization, grant a default,
or return `null` to force re-authorization, but never read it as "all configured scopes". A grant
from before scopes stays unscoped across refreshes until the client authorizes again.

For step-up, a route whose token lacks a scope answers with every scope the request needs:

```ts
if (!auth.scope.includes("write")) {
  return authlet.challenge(req, { scope: ["read", "write"] }); // 403 insufficient_scope
}
```

The client then authorizes again. It should request the scopes it holds plus the new ones, since
the new grant replaces the old one. `scope` in client registrations and metadata documents is
ignored.

## What the host app must do

authlet can't check these, because they happen in the app:

1. Make `grantType: "authorization_code"` single-use atomically. Mark the refresh token used with
   a compare-and-set, or two parallel redemptions of one code both succeed. Never apply a reuse
   leeway to `"authorization_code"`, and revoke the whole token family when a used refresh token
   comes back (RFC 9700 section 4.14).
2. Treat the consent page as a security boundary:
   - Show the client name as unverified, since anyone can register any name or put it in a
     metadata document. For `client.kind === "metadata"`, show `client.host` as the client's
     identity instead.
   - Show the redirect URI's host (`new URL(client.redirectUri).host`), which is where the code
     goes. For a metadata client, warn when it is loopback (`127.0.0.1`, `localhost`), since
     anyone can claim a public client's document from their own machine.
   - Send `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: no-referrer`.
   - Never skip the page for a client the user allowed before. Every registration gets a new
     `client_id`, and a metadata client is only as trustworthy as its host.
3. On the login page, only follow a `returnTo` that starts with a single `/`.
4. Use a session cookie with `SameSite=Lax` or stricter.
5. Use a random secret of at least 32 bytes, or a generated `CryptoKey`, and keep it out of source
   control. Anyone with it can forge client IDs and consents. To rotate, pass
   `secret: [newSecret, oldSecret]` and drop the old one later. Refresh tokens move to the new
   secret on their next refresh. Registered client IDs never do, so dropping the old secret makes
   those clients register again. After a leak, drop it right away.
6. Derive a function-valued `resource` or `issuer` from trusted configuration only, never from
   `Host` or `X-Forwarded-*` headers without an allowlist.
7. When `tokens.refresh` gets a `scope` array, mint the access token with exactly that scope and
   check it in `verify` or the route. When it gets `undefined`, apply your own policy.

## Client ID Metadata Documents

MCP clients may use an https URL as their `client_id` instead of registering. The URL serves a
JSON document with the client's name and redirect URIs
([draft-ietf-oauth-client-id-metadata-document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)).
authlet supports this when the app passes `fetchClientMetadata`, a `fetch`-compatible function,
and then advertises `client_id_metadata_document_supported: true`. Without it, nothing is
fetched and URL client IDs are refused at every endpoint, including for codes and consents issued
while it was on.

```ts
fetchClientMetadata: (url, init) => guardedFetch(url, init), // Node: a fetch that blocks private IPs
fetchClientMetadata: (url, init) => fetch(url, init), // Workers: can't reach private ranges, add a rate limit
```

authlet fetches the document at the authorization endpoint, only for signed-in users. It refuses
IP literals, `localhost` names and the issuer's own URL before fetching. It accepts only a 200
JSON response that wasn't redirected and arrives within 5 seconds and 5 KB. The client name is
sealed into the consent, so each authorization fetches the document once. Any failure sends the
browser to `consentPage?error=invalid_link`.

The function is the app's SSRF control, so it must:

- Refuse private and special-use addresses (RFC 6890) after DNS resolution, for example through
  an undici `Agent` with a checking `lookup` or an egress proxy. authlet's own checks see only the
  URL.
- Allowlist hosts or rate-limit fetches. Any site can send a signed-in user's browser to
  `/authorize` with a `client_id` URL of its choosing.
- Cache only by HTTP cache headers, and never cache errors.

The token endpoint never fetches the document again, so a client whose document is withdrawn
keeps its refresh tokens. To cut it off, refuse it in `tokens.refresh`, which gets `client.id`
(the URL) and `client.kind`.

## Base URLs

The issuer defaults to `${resource}/oauth`. With `resource: "https://cms.example.com/api/mcp"`,
`handle` answers:

| Path                                                    | Serves                                        | Root route needed |
| ------------------------------------------------------- | --------------------------------------------- | ----------------- |
| `/api/mcp/oauth/authorize`, `/token`, `/register`       | the endpoints (and `/revoke`, if enabled)     | no                |
| `/api/mcp/oauth/.well-known/openid-configuration`       | AS metadata (OpenID discovery, path appended) | no                |
| `/api/mcp/oauth/.well-known/oauth-protected-resource`   | resource metadata, linked from `challenge`    | no                |
| `/.well-known/oauth-authorization-server/api/mcp/oauth` | AS metadata (RFC 8414)                        | yes, optional     |
| `/.well-known/openid-configuration/api/mcp/oauth`       | AS metadata (OpenID, path inserted)           | yes, optional     |
| `/.well-known/oauth-protected-resource/api/mcp`         | resource metadata (RFC 9728 default)          | yes, optional     |

MCP clients need only the first three rows. Hosts that can serve root paths can forward those
requests to `handle` as well.

`issuer` and `resource` must be canonical URLs: no trailing slash, credentials, query, fragment,
uppercase host, default port or dot segments. `handle` matches on the path only, so it works
behind a TLS-terminating proxy that keeps the public path. An issuer at a host root claims
`/authorize`, `/token` and `/register`, so pass `handle` only that host's requests.
