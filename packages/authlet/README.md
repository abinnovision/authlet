# authlet

A small, runtime-agnostic OAuth 2.1 authorization server for MCP endpoints, built only on Web
`Request` and `Response`. Bring your own users, sessions and tokens.

> **Status: interface sketch.** The public types and the sealer exist; `createAuthlet` does not
> yet. See [Planned](#planned).

## Design

- **Stateless.** Client IDs (from dynamic registration), consent forms, authorization codes and
  refresh token wrappers are sealed (AES-256-GCM, type-bound, with expiry) and handed to the client.
  authlet stores nothing; the app's `tokens` hooks own all persistence.
- **The app owns the user.** `getUser` reads the browser session; requests with an `Authorization`
  header never reach it, so a token can't approve a client for itself.
- **The app owns the consent screen.** authlet redirects to `consentUrl(consent)`; the page reads
  the request with `readConsent` and its POST handler calls `approve` or `deny`.
- **Bring-your-own tokens.** authlet never validates access tokens. The MCP endpoint checks them with
  the app's own auth and calls `challenge(req)` when there is none.

### App-specific grant data

The consent screen can collect data of its own, such as the capability matrix a user picks for an
MCP client. The app's consent POST handler parses and validates it, then passes it to `approve`:

```ts
const authlet = createAuthlet<Capabilities>({/* ... */});

// The consent form's POST handler, in the app
export const POST = async (req: Request) => {
  const form = await req.formData();
  const consent = String(form.get("consent"));

  if (form.get("decision") !== "allow") {
    return authlet.deny(req, { consent });
  }

  return authlet.approve(req, { consent, grant: parseCapabilities(form) });
};
```

`approve` checks the request (top-level same-origin form submission, no `Authorization` header,
same user the consent was shown to), calls `tokens.issue({ user, client, grant, resource })` and
seals the issued tokens into a 60-second authorization code. The grant itself never travels to the
client: the app stores it with the tokens it issues and finds it again on refresh.

Redeeming the code calls `tokens.refresh` with `reuseInterval: 0`, so a code works only once even
though nothing about it is stored.

## Interface

```ts
import type { CreateAuthlet } from "authlet";

declare const createAuthlet: CreateAuthlet;

const authlet = createAuthlet<Capabilities>({
  issuer: "https://cms.example.com/api/mcp/oauth", // or (req) => string
  resource: "https://cms.example.com/api/mcp", // the MCP endpoint, or (req) => string
  getUser: async (req) => sessionUser(req), // { id } | null
  loginUrl: (returnTo) =>
    `/admin/login?redirect=${encodeURIComponent(returnTo)}`,
  consentUrl: (consent) =>
    `/admin/mcp/authorize?consent=${encodeURIComponent(consent)}`,
  errorUrl: (error) => `/admin/mcp/authorize?error=${error}`, // optional
  secret: process.env.AUTHLET_SECRET!, // >= 32 chars, or an AES-GCM CryptoKey
  tokens: {
    issue: async ({ user, client, grant, resource }) => ({
      accessToken,
      expiresIn,
      refreshToken,
    }),
    refresh: async ({ refreshToken, reuseInterval, client }) => rotated ?? null,
  },
  clients: { registration: true, metadataDocuments: true }, // defaults
});

authlet.handle(req); // Promise<Response | null>: OAuth endpoints + metadata
authlet.challenge(req); // 401 with WWW-Authenticate: Bearer resource_metadata="..."
authlet.metadata(req); // RFC 9728 protected resource metadata
authlet.readConsent(req, consent); // Promise<Consent | null>, for rendering the consent page
authlet.approve(req, { consent, grant }); // Promise<Response>: redirect to the client with a code
authlet.deny(req, { consent }); // Promise<Response>: redirect with access_denied
```

The full types are in [`src/types.ts`](src/types.ts).

## Built

- `src/types.ts`: the public types, including the `CreateAuthlet` signature.
- `src/seal.ts`: the AES-256-GCM sealer (WebCrypto, HKDF-derived key, type as associated data).
- `src/redirect-uri.ts`: redirect URI validation (https; http only to loopback; app schemes;
  no `javascript:`, `data:` or fragments).

## Planned

- `createAuthlet` and its endpoints: protected resource metadata (RFC 9728), authorization server
  metadata (RFC 8414 and OpenID discovery), `/register` (RFC 7591), `/authorize` (PKCE S256 only,
  `iss` on responses), `/token` (authorization code and refresh grants, refresh rotation with reuse
  detection via the `tokens` hooks).
- Client ID Metadata Documents (MCP `2026-07-28` prefers them over dynamic registration):
  `client_id_metadata_document_supported` in metadata, fetching and validating https `client_id`
  documents.
- RFC 8707 `resource` parameter validation on authorize and token requests, bound into the code.
- Invalid client or redirect URI never redirects to the client; it goes to `errorUrl` or a plain
  400 response.
- `authlet/node`: a `node:http` / Express bridge.
- A private example app that runs the flow against MCP Inspector.
