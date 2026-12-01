import { LOOPBACK_HOSTS } from "./redirect-uri.js";

/** Every public URL authlet serves or advertises, derived from the issuer and the resource. */
interface AuthletUrls {
	issuer: string;
	resource: string;
	authorizationEndpoint: string;
	tokenEndpoint: string;
	registrationEndpoint: string;

	/**
	 * The protected resource metadata (RFC 9728) that `challenge` points to. It sits below the
	 * issuer, so a host mounted under a base path needs no route at the site root: MCP clients
	 * must follow `resource_metadata` from the challenge.
	 */
	resourceMetadata: string;
}

type AuthletEndpoint =
	| "authorize"
	| "token"
	| "register"
	| "authorizationServerMetadata"
	| "resourceMetadata";

/**
 * Parses an issuer or resource URL into its canonical form: https (or http to a loopback host,
 * for local development), no credentials, query, fragment or trailing slash. Clients compare
 * the issuer and the resource exactly, so a value is refused rather than silently rewritten.
 */
const canonicalUrl = (value: string, name: string): string => {
	// URL.canParse rather than URL.parse, which needs Node 22.1.
	const url = URL.canParse(value) ? new URL(value) : null;

	if (
		!url ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		value.endsWith("/") ||
		!(
			url.protocol === "https:" ||
			(url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))
		)
	) {
		throw new Error(
			`The authlet ${name} must be an absolute https URL without credentials, query, fragment or trailing slash, got "${value}".`,
		);
	}

	return url.origin + (url.pathname === "/" ? "" : url.pathname);
};

/** Derives all URLs. The issuer defaults to `${resource}/oauth`. */
const deriveUrls = (args: {
	resource: string;
	issuer?: string;
}): AuthletUrls => {
	const resource = canonicalUrl(args.resource, "resource");
	const issuer = canonicalUrl(args.issuer ?? `${resource}/oauth`, "issuer");

	return {
		issuer,
		resource,
		authorizationEndpoint: `${issuer}/authorize`,
		tokenEndpoint: `${issuer}/token`,
		registrationEndpoint: `${issuer}/register`,
		resourceMetadata: `${issuer}/.well-known/oauth-protected-resource`,
	};
};

/** Inserts a well-known segment between origin and path, as RFC 8414 and RFC 9728 define. */
const insertWellKnown = (url: string, wellKnown: string): string => {
	const { origin, pathname } = new URL(url);

	return `${origin}/.well-known/${wellKnown}${pathname === "/" ? "" : pathname}`;
};

/**
 * Which endpoint a request URL addresses, or `null`. Only the path is compared: behind a
 * TLS-terminating proxy the request URL can carry another scheme or host than the public one. Metadata answers at every location an MCP
 * client tries: path-appended OpenID discovery below the issuer (no root route needed), and
 * the root-level well-known paths for hosts that route them here.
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
