/** A value fixed at setup, or derived from each request when the public URL is only known then. */
export type Resolvable<T> = T | ((req: Request) => T);

/**
 * The signed-in browser user who can allow a client. Apps pass their own user type as `TUser`;
 * authlet only reads `id`, which must identify the user across the whole app (for several user
 * collections, prefix it, e.g. `users:42`).
 */
export interface AuthletUser {
	id: string;
}

/**
 * The client being authorized, as known from its registration (`kind: "registered"`) or its
 * metadata document (`kind: "metadata"`).
 */
export type AuthletClient = {
	/** The `client_id`: a sealed registration (RFC 7591) or an https metadata document URL. */
	id: string;

	/** Asserted by the client itself, so unverified. */
	name: string;

	/** The redirect URI used for this authorization, one of those the client registered. */
	redirectUri: string;
} & (
	| { kind: "registered" }
	| {
			kind: "metadata";

			/** The hostname of the metadata document URL: the client's identity to show on the consent page. */
			host: string;
	  }
);

/**
 * What `issue` creates for a new authorization: only the app's refresh token. It is sealed into
 * the code, and redeeming the code rotates it into the client's first token pair, so no access
 * token ever travels through the browser.
 */
export interface IssuedRefreshToken {
	refreshToken: string;
}

/** Tokens created by the app. authlet passes them through and never inspects them. */
export interface IssuedTokens {
	accessToken: string;
	expiresIn?: number;

	/** Required, so the next refresh rotates it. Wrapped in a sealed, client-bound value before it reaches the client. */
	refreshToken: string;
}

export interface IssueTokensArgs<TAuthorization, TUser extends AuthletUser> {
	user: TUser;
	client: AuthletClient;

	/**
	 * What the user allowed, as passed to `decide`, such as the capabilities picked on the consent
	 * screen. RFC 9396 calls this kind of data authorization details.
	 */
	authorization: TAuthorization;

	/** The protected resource (RFC 8707) the tokens are for. */
	resource: string;

	/** The scope the user granted, within the requested scope. `undefined` when scopes are off. */
	scope: string[] | undefined;
}

export interface RefreshTokensArgs {
	refreshToken: string;
	client: Pick<AuthletClient, "id" | "kind">;

	/**
	 * The token request's `grant_type`. On `"authorization_code"` the token must never have been
	 * used, so the code works once: refuse a second redemption (and revoke the token family). On
	 * `"refresh_token"` the app may allow its own reuse leeway.
	 */
	grantType: "authorization_code" | "refresh_token";

	/**
	 * The scope to mint the access token with: the granted scope, or the subset the client asked
	 * for. `undefined` when scopes are off, or for a grant made before they were enabled; the app
	 * then applies its own policy (or returns `null` to force re-authorization).
	 */
	scope: string[] | undefined;
}

export interface RevokeTokenArgs {
	/** The app's own refresh token, or the access token as the client sent it. */
	token: string;
	tokenType: "refresh_token" | "access_token";
	client: Pick<AuthletClient, "id" | "kind">;
}

/** Token storage and minting, owned by the app. */
export interface TokenHooks<TAuthorization, TUser extends AuthletUser> {
	/**
	 * Called when the user allows a client: stores the authorization and returns a refresh token for it,
	 * which is sealed into the authorization code. `null` refuses the user (e.g. lost access since
	 * the consent page was shown), who is sent to `consentPage?error=forbidden`. Give that refresh
	 * token a short lifetime until its first `"authorization_code"` rotation, since a code that is never
	 * redeemed leaves it unused.
	 */
	issue: (
		args: IssueTokensArgs<TAuthorization, TUser>,
	) => Promise<IssuedRefreshToken | null>;

	/**
	 * Rotates a refresh token into a new token pair, invalidating the old refresh token and any
	 * access token issued with it. `null` refuses it. Redeeming a code goes through here too.
	 */
	refresh: (args: RefreshTokensArgs) => Promise<IssuedTokens | null>;

	/**
	 * Revokes a token on the client's request (RFC 7009), and enables the revocation endpoint.
	 * A refresh token is checked to belong to `client` first. An access token is passed as sent,
	 * so ignore one that is unknown or was not issued to `client`. Revoking either should revoke
	 * the whole grant.
	 */
	revoke?: (args: RevokeTokenArgs) => Promise<void>;
}

/** Why the authorization request can't be shown to the user. Never sent to the client's redirect URI. */
export type AuthorizeError = "invalid_link" | "expired" | "forbidden";

export interface AuthletOptions<
	TAuthorization = unknown,
	TUser extends AuthletUser = AuthletUser,
> {
	/**
	 * The protected resource (an API or MCP endpoint URL) in canonical form: absolute https (http only
	 * to loopback), no credentials, query, fragment or trailing slash, lowercase host, no default
	 * port. Clients compare it exactly, so any other form is refused. Fixed
	 * strings are checked at setup, functions on each request. A function must not derive it
	 * from an untrusted `Host` header.
	 */
	resource: Resolvable<string>;

	/**
	 * The authorization server URL, under the same rules. Every endpoint and metadata document is
	 * served below it, so a base path such as `/api/mcp/oauth` needs no route at the site root.
	 * Default `${resource}/oauth`. Requests are matched on their path only (to work behind
	 * TLS-terminating proxies), so an issuer at a host root (`https://auth.example.com`) claims
	 * `/authorize`, `/token` and `/register`: only pass `handle` requests for that host then.
	 * Proxies must keep the public path; one that strips a prefix breaks matching.
	 */
	issuer?: Resolvable<string>;

	/**
	 * The user signed in to this browser. Requests carrying an `Authorization` header are never
	 * passed here, so a token can't approve a new client for itself.
	 */
	getUser: (req: Request) => Promise<TUser | null>;

	/**
	 * Where to send a signed-out user. `returnTo` is the path and query of the authorization
	 * request to come back to; it is relative, so it stays correct behind a proxy. A relative
	 * result is sent as a relative `Location`.
	 */
	loginUrl: (returnTo: string, req: Request) => string;

	/**
	 * The app's consent page. authlet sends the browser there with `?consent=<sealed>`, which the
	 * page reads with `readConsent` and submits to `decide`, or with `?error=<AuthorizeError>`.
	 * A relative URL stays relative in the `Location` header, so a proxy can't leak its own host.
	 */
	consentPage: Resolvable<string>;

	/**
	 * For the built-in AES-GCM sealer: at least 32 characters, or an AES-GCM `CryptoKey`. To
	 * rotate, pass `[newSecret, oldSecret]`: new values are sealed with the first, and any of
	 * them unseals. Refresh tokens move to the new secret on their next refresh, but registered
	 * client IDs never do, so dropping the old secret makes those clients register again.
	 */
	secret: string | CryptoKey | readonly (string | CryptoKey)[];

	tokens: TokenHooks<TAuthorization, TUser>;

	/**
	 * Enables Client ID Metadata Documents: an https `client_id` names a JSON document describing
	 * the client, fetched with this function at the authorization endpoint for signed-in users.
	 * authlet passes `Accept: application/json`, `redirect: "manual"` and an abort signal, and bounds
	 * the fetch and body read itself (5 seconds, 5 KB). It must refuse private and special-use
	 * addresses and allowlist or rate-limit hosts, since any site can make a signed-in user's
	 * browser trigger a fetch. It may cache by HTTP cache headers, but never errors.
	 */
	fetchClientMetadata?: (url: string, init: RequestInit) => Promise<Response>;

	/**
	 * Scopes clients may request (RFC 6749 section 3.3), advertised as `scopes_supported`.
	 * Others are dropped at the authorization endpoint. Unset or empty turns scopes off, and
	 * `scope` parameters are ignored.
	 */
	scopes?: readonly string[];
}

/** A pending authorization, as shown on the consent page. */
export interface Consent<TUser extends AuthletUser = AuthletUser> {
	client: AuthletClient;
	user: TUser;
	resource: string;

	/** The scope the client requested, within `scopes`, for pre-checking the consent form. */
	scope: string[];
}

/**
 * The user's answer on the consent page. `consent` is the sealed consent the page was opened
 * with; `authorization` is what the user allowed, passed to `tokens.issue`.
 */
export type DecideArgs<TAuthorization> =
	| {
			consent: string;
			allow: true;
			authorization: TAuthorization;

			/**
			 * The scope the user grants. Default: the requested scope. Kept within the requested
			 * scope, or within `scopes` when the client requested none.
			 */
			scope?: readonly string[];
	  }
	| { consent: string; allow: false };

export interface Authlet<
	TAuthorization = unknown,
	TUser extends AuthletUser = AuthletUser,
> {
	/**
	 * Serves the authorization endpoints (`/authorize`, `/token`, `/register`) and the
	 * authorization server and protected resource (RFC 9728) metadata. Hosts that route the
	 * well-known paths themselves pass those requests here too. `null` for any other request,
	 * so it can sit in front of the app's own routing.
	 */
	handle: (req: Request) => Promise<Response | null>;

	/**
	 * Without `scope`: the 401 for a request to the resource without a valid token. Its
	 * `resource_metadata` points below the issuer, which RFC 9728 clients follow, so discovery
	 * works under a base path. With `scope`: the 403 `insufficient_scope` (RFC 6750 section 3.1)
	 * naming every scope the request needs. Throws on a value that isn't a scope token.
	 */
	challenge: (req: Request, options?: { scope: readonly string[] }) => Response;

	/**
	 * The app's auth info for a request bearing `Authorization: Bearer <token>` that `verify`
	 * accepts, else the `challenge` 401 (with `error="invalid_token"` when a bearer token was sent).
	 */
	authenticate: <T extends object>(
		req: Request,
		verify: (token: string) => Promise<T | null>,
	) => Promise<T | Response>;

	/** The pending authorization behind a sealed consent, or `null` if it's invalid, expired or for another user. */
	readConsent: (
		req: Request,
		consent: string,
	) => Promise<Consent<TUser> | null>;

	/**
	 * Answers the consent form, from its POST handler. `allow: true` calls `tokens.issue` and
	 * redirects to the client with a code carrying the issued refresh token; `allow: false`
	 * redirects with `access_denied`. It refuses requests that aren't a top-level same-origin form
	 * submission (`Sec-Fetch-Dest`, `Sec-Fetch-Site`, or `Origin` in older browsers), carry an
	 * `Authorization` header, or come from another user than the one the consent was shown to.
	 */
	decide: (req: Request, args: DecideArgs<TAuthorization>) => Promise<Response>;
}

export type CreateAuthlet = <
	TAuthorization = unknown,
	TUser extends AuthletUser = AuthletUser,
>(
	options: AuthletOptions<TAuthorization, TUser>,
) => Authlet<TAuthorization, TUser>;
