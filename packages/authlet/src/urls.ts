import { LOOPBACK_HOSTS } from "./redirect-uri.js";

/** Every public URL authlet serves or advertises, derived from the issuer and the resource. */
interface AuthletUrls {
	issuer: string;
	resource: string;
	authorizationEndpoint: string;
	tokenEndpoint: string;
	registrationEndpoint: string;
	revocationEndpoint: string;

	/** An empty key set: OpenID discovery requires `jwks_uri`, though no ID tokens are issued. */
	jwksUri: string;

	/**
	 * The protected resource metadata (RFC 9728) that `challenge` points to. It sits below the
	 * issuer, so a host mounted under a base path needs no route at the site root: clients
	 * following RFC 9728 (MCP clients must) read `resource_metadata` from the challenge.
	 */
	resourceMetadata: string;
}

type AuthletEndpoint =
	| "authorize"
	| "token"
	| "register"
	| "revoke"
	| "jwks"
	| "authorizationServerMetadata"
	| "resourceMetadata";

/**
 * Checks that an issuer or resource URL is already in canonical form: https (or http to a
 * loopback host, for local development), no credentials, query, fragment or trailing slash,
 * lowercase host, no default port, no dot segments. Clients compare the issuer and the
 * resource exactly, so a value the URL parser would change is refused.
 */
const canonicalUrl = (value: string, name: string): string => {
	// URL.canParse rather than URL.parse, which needs Node 22.1.
	const url = URL.canParse(value) ? new URL(value) : null;

	const canonical = url && url.origin + url.pathname.replace(/\/+$/, "");

	if (
		!url ||
		canonical !== value ||
		!(
			url.protocol === "https:" ||
			(url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
		)
	) {
		throw new Error(
			`The authlet ${name} must be a canonical absolute https URL (no credentials, query, fragment or trailing slash; lowercase host; no default port), got "${value}"${canonical && canonical !== value ? `, did you mean "${canonical}"?` : "."}`,
		);
	}

	return canonical;
};

/** Derives all URLs. The issuer defaults to `${resource}/oauth`. */
const deriveUrls = (args: {
	resource: string;
	issuer?: string | undefined;
}): AuthletUrls => {
	const resource = canonicalUrl(args.resource, "resource");
	const issuer = canonicalUrl(args.issuer ?? `${resource}/oauth`, "issuer");

	return {
		issuer,
		resource,
		authorizationEndpoint: `${issuer}/authorize`,
		tokenEndpoint: `${issuer}/token`,
		registrationEndpoint: `${issuer}/register`,
		revocationEndpoint: `${issuer}/revoke`,
		jwksUri: `${issuer}/jwks`,
		resourceMetadata: `${issuer}/.well-known/oauth-protected-resource`,
	};
};

/** Inserts a well-known segment between origin and path, as RFC 8414 and RFC 9728 define. */
const insertWellKnown = (url: string, wellKnown: string): string => {
	const { origin, pathname } = new URL(url);

	return `${origin}/.well-known/${wellKnown}${pathname === "/" ? "" : pathname}`;
};

/**
 * Which endpoint a request URL addresses, or `null`. Only the path is compared, because behind
 * a TLS-terminating proxy the request URL can carry another scheme or host than the public one.
 * Metadata answers at every location clients try: path-appended OpenID discovery below
 * the issuer, which needs no root route, and the root-level well-known paths for hosts that
 * route them here.
 */
const matchEndpoint = (
	requestUrl: string,
	urls: AuthletUrls,
): AuthletEndpoint | null => {
	const { pathname } = new URL(requestUrl);
	const candidates: [string, AuthletEndpoint][] = [
		[urls.authorizationEndpoint, "authorize"],
		[urls.tokenEndpoint, "token"],
		[urls.registrationEndpoint, "register"],
		[urls.revocationEndpoint, "revoke"],
		[urls.jwksUri, "jwks"],
		[
			`${urls.issuer}/.well-known/openid-configuration`,
			"authorizationServerMetadata",
		],
		[
			insertWellKnown(urls.issuer, "oauth-authorization-server"),
			"authorizationServerMetadata",
		],
		[
			insertWellKnown(urls.issuer, "openid-configuration"),
			"authorizationServerMetadata",
		],
		[urls.resourceMetadata, "resourceMetadata"],
		[
			insertWellKnown(urls.resource, "oauth-protected-resource"),
			"resourceMetadata",
		],
	];

	return (
		candidates.find(([url]) => new URL(url).pathname === pathname)?.[1] ?? null
	);
};

export { deriveUrls, matchEndpoint };
export type { AuthletEndpoint, AuthletUrls };
