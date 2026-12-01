# authlet

A small, stateless OAuth 2.1 authorization server built only on Web `Request` and `Response`,
so it runs on Node, Deno, Bun and edge runtimes. Bring your own users, sessions and tokens.

It serves the authorization code flow with PKCE for public clients: dynamic client registration
(RFC 7591), resource indicators (RFC 8707), protected resource metadata (RFC 9728) and refresh
token rotation. That is the profile MCP clients use, so an MCP server is the typical host, but
any API that wants this flow can use it. It has no client credentials or device flow, no OpenID
Connect ID tokens, and no scopes yet.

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

## How it works

authlet stores nothing. Client IDs, consent forms, authorization codes and refresh token wrappers
are encrypted and held by the client or browser. The app's `tokens` hooks own all persistence.

The app owns the user, the consent screen and the access tokens:

- `getUser` reads the browser session and returns the app's own user type. authlet only compares
  `id`, so it must be unique across the app.
- authlet redirects to `consentPage?consent=…`, or to `?error=…` for a broken link. The page reads
  the request with `readConsent`, and its POST handler calls `decide`.
- authlet never validates access tokens. The protected resource checks them with the app's own
  auth and calls `challenge(req)` when there is none.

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

`decide` calls `tokens.issue({ user, client, authorization, resource })`. The app stores the
authorization and returns a refresh token for it, which authlet seals into an authorization code
valid for 60 seconds. `issue` may return `null` to refuse the user; the browser then goes to
`consentPage?error=forbidden`.

Redeeming the code calls `tokens.refresh` with `grantType: "authorization_code"`, which mints the
client's first token pair. Refusing an already used refresh token there makes the code single-use.

## What the host app must do

1. Make `grantType: "authorization_code"` single-use atomically. Mark the refresh token used with a
   compare-and-set, or two parallel redemptions of one code both succeed. Never apply a reuse
   leeway to `"authorization_code"`, and revoke the whole token family when a used refresh token
   comes back (RFC 9700 section 4.14).
2. Treat the consent page as a security boundary:
   - Show the client name as unverified: anyone can register any name.
   - Show the redirect URI's host (`new URL(client.redirectUri).host`), which is where the code
     goes.
   - Send `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: no-referrer`.
   - Never skip the page for a client the user allowed before: every registration gets a new
     `client_id`.
3. On the login page, only follow a `returnTo` that starts with a single `/`.
4. Use a session cookie with `SameSite=Lax` or stricter.
5. Use a random secret of at least 32 bytes, or a generated `CryptoKey`, and keep it out of source
   control. Anyone with it can forge client IDs and consents.
6. Derive a function-valued `resource` or `issuer` from trusted configuration only, never from
   `Host` or `X-Forwarded-*` headers without an allowlist.

## Base URLs

The issuer defaults to `${resource}/oauth`. With `resource: "https://cms.example.com/api/mcp"`,
`handle` answers:

| Path                                                    | Serves                                        | Root route needed |
| ------------------------------------------------------- | --------------------------------------------- | ----------------- |
| `/api/mcp/oauth/authorize`, `/token`, `/register`       | the endpoints                                 | no                |
| `/api/mcp/oauth/.well-known/openid-configuration`       | AS metadata (OpenID discovery, path appended) | no                |
| `/api/mcp/oauth/.well-known/oauth-protected-resource`   | resource metadata, linked from `challenge`    | no                |
| `/.well-known/oauth-authorization-server/api/mcp/oauth` | AS metadata (RFC 8414)                        | yes, optional     |
| `/.well-known/openid-configuration/api/mcp/oauth`       | AS metadata (OpenID, path inserted)           | yes, optional     |
| `/.well-known/oauth-protected-resource/api/mcp`         | resource metadata (RFC 9728 default)          | yes, optional     |

MCP clients need only the first three rows. Hosts that can serve root paths can forward those
requests to `handle` as well.

`issuer` and `resource` must be canonical URLs: no trailing slash, credentials, query, fragment,
uppercase host, default port or dot segments. `handle` matches on the path only, so it works
behind a TLS-terminating proxy that keeps the public path.
