const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Schemes the browser handles itself instead of handing the code to an app. */
const BLOCKED_PROTOCOLS = new Set([
	"about:",
	"blob:",
	"data:",
	"file:",
	"filesystem:",
	"javascript:",
	"vbscript:",
	"view-source:",
	"ws:",
	"wss:",
	"intent:",
	"chrome:",
]);

/**
 * Accepts https, plain http only to the user's own machine (the code would otherwise travel
 * unencrypted), and app schemes such as `cursor://` that desktop clients register. Fragments
 * are rejected, as OAuth requires.
 */
const isValidRedirectUri = (uri: unknown): uri is string => {
	if (typeof uri !== "string" || uri.includes("#") || !URL.canParse(uri)) {
		return false;
	}

	const { hostname, protocol } = new URL(uri);

	return protocol === "http:"
		? LOOPBACK_HOSTS.has(hostname)
		: !BLOCKED_PROTOCOLS.has(protocol);
};

/** The URI without its port when it is http to a loopback host, otherwise `null`. */
const loopbackWithoutPort = (uri: string): string | null => {
	if (!URL.canParse(uri)) {
		return null;
	}

	const url = new URL(uri);

	if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
		return null;
	}

	url.port = "";

	return url.href;
};

/**
 * Whether a requested redirect URI is one the client registered: an exact match, or for http
 * to a loopback host a match on everything but the port (RFC 8252 section 7.3), since native
 * clients pick a free port per sign-in.
 */
const isRegisteredRedirectUri = (
	requested: string,
	registered: readonly string[],
): boolean => {
	const loopback = loopbackWithoutPort(requested);

	return registered.some(
		(uri) =>
			uri === requested ||
			(loopback !== null && loopbackWithoutPort(uri) === loopback),
	);
};

export { isRegisteredRedirectUri, isValidRedirectUri, LOOPBACK_HOSTS };
