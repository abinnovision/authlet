/** A value fixed at setup, or derived from each request when the public URL is only known then. */
export type Resolvable<T> = T | ((req: Request) => T);

/** The signed-in browser user who can allow a client. */
export interface AuthletUser {
	id: string;
}

/** The client being authorized, as known from its registration or metadata document. */
export interface AuthletClient {
	/** The `client_id`: a sealed registration (RFC 7591) or an https metadata document URL. */
	id: string;
	name: string;

	/** The redirect URI used for this authorization, one of those the client registered. */
	redirectUri: string;
}

/** Tokens created by the app. authlet passes them through and never inspects them. */
export interface IssuedTokens {
	accessToken: string;
	expiresIn?: number;

	/** Wrapped in a sealed, client-bound value before it reaches the client. */
	refreshToken?: string;
	scope?: string;
}

export interface IssueTokensArgs<TGrant> {
	user: AuthletUser;
	client: AuthletClient;

	/** The app data passed to `approve`, such as the capabilities the user picked on the consent screen. */
	grant: TGrant;

	/** The protected resource (RFC 8707) the tokens are for. */
	resource: string;
}

export interface RefreshTokensArgs {
	refreshToken: string;
	client: Pick<AuthletClient, "id">;

	/**
	 * Seconds a used refresh token stays valid. `0` when redeeming an authorization code, so the
	 * code works once: a second redemption counts as reuse and must be refused (and should revoke
	 * the token family). `undefined` on a refresh grant, where the app applies its own leeway.
	 */
	reuseInterval?: number;
}

/** Token storage and minting, owned by the app. */
export interface TokenHooks<TGrant> {
	/** Called when the user allows a client. The result is sealed into the authorization code. */
	issue: (args: IssueTokensArgs<TGrant>) => Promise<IssuedTokens>;

	/** Rotates a refresh token. `null` refuses it. Without this hook, no refresh tokens are honoured. */
	refresh?: (args: RefreshTokensArgs) => Promise<IssuedTokens | null>;
}

export interface ClientOptions {
	/** Dynamic client registration (RFC 7591) with a sealed `client_id`. Deprecated by MCP, still used by most clients. Default `true`. */
	registration?: boolean;

	/** Client ID Metadata Documents: an https `client_id` URL that authlet fetches. Default `true`. */
	metadataDocuments?: boolean;

	/** The fetch used for metadata documents, for egress restrictions or caching. Default `globalThis.fetch`. */
	fetch?: typeof fetch;
}

/** Why the authorization request can't be shown to the user. Never sent to the client's redirect URI. */
export type AuthorizeError = "invalid_link" | "expired";

export interface AuthletOptions<TGrant = unknown> {
	/** The authorization server URL. Endpoints and metadata are served below it. */
	issuer: Resolvable<string>;

	/** The protected resource, the MCP endpoint URL. */
	resource: Resolvable<string>;

	/**
	 * The user signed in to this browser. Requests carrying an `Authorization` header are never
	 * passed here, so a token can't approve a new client for itself.
	 */
	getUser: (req: Request) => Promise<AuthletUser | null>;

	/** Where to send a signed-out user. `returnTo` is the authorization URL to come back to. */
	loginUrl: (returnTo: string, req: Request) => string;

	/** The app's consent page. It reads the request with `readConsent` and submits to `approve` or `deny`. */
	consentUrl: (consent: string, req: Request) => string;

	/** A page explaining a broken or expired authorization link. Default: a plain 400 response. */
	errorUrl?: (error: AuthorizeError, req: Request) => string;

	/** For the built-in AES-GCM sealer: at least 32 characters, or an AES-GCM `CryptoKey`. */
	secret: string | CryptoKey;

	tokens: TokenHooks<TGrant>;
	clients?: ClientOptions;
}

/** A pending authorization, as shown on the consent page. */
export interface Consent {
	client: AuthletClient;
	user: AuthletUser;
	resource: string;

	/** The scope the client asked for, if any. */
	scope?: string;
}

export interface ApproveArgs<TGrant> {
	/** The sealed consent the consent page was opened with. */
	consent: string;
	grant: TGrant;
}

export interface Authlet<TGrant = unknown> {
	/**
	 * Serves the authorization endpoints (`/authorize`, `/token`, `/register`) and the
	 * authorization server and protected resource metadata. `null` for any other request,
	 * so it can sit in front of the app's own routing.
	 */
	handle: (req: Request) => Promise<Response | null>;

	/** The 401 for an MCP request without a valid token, pointing clients to the resource metadata. */
	challenge: (req: Request) => Response;

	/** The protected resource metadata (RFC 9728), for hosts that route the well-known path themselves. */
	metadata: (req: Request) => Response;

	/** The pending authorization behind a sealed consent, or `null` if it's invalid, expired or for another user. */
	readConsent: (req: Request, consent: string) => Promise<Consent | null>;

	/**
	 * Allows the client: issues tokens with the app's `grant` and redirects to the client with a
	 * code. Call it from the consent form's POST handler. It refuses requests that aren't a
	 * top-level same-origin form submission (`Sec-Fetch-Dest`, `Sec-Fetch-Site`), carry an
	 * `Authorization` header, or come from a different user than the consent was shown to.
	 */
	approve: (req: Request, args: ApproveArgs<TGrant>) => Promise<Response>;

	/** Refuses the client and redirects to it with `access_denied`, under the same checks as `approve`. */
	deny: (
		req: Request,
		args: Pick<ApproveArgs<TGrant>, "consent">,
	) => Promise<Response>;
}

export type CreateAuthlet = <TGrant = unknown>(
	options: AuthletOptions<TGrant>,
) => Authlet<TGrant>;
