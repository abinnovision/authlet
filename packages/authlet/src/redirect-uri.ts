const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Schemes that make the browser run or show content instead of handing the code to an app. */
const BLOCKED_PROTOCOLS = new Set(["javascript:", "data:"]);

/**
 * Accepts https, plain http only to the user's own machine (the code would otherwise travel
 * unencrypted), and app schemes such as `cursor://` that desktop clients register. Fragments
 * are rejected, as OAuth requires.
 */
export const isValidRedirectUri = (uri: unknown): uri is string => {
	if (typeof uri !== "string" || uri.includes("#") || !URL.canParse(uri)) {
		return false;
	}

	const { hostname, protocol } = new URL(uri);

	return protocol === "http:"
		? LOOPBACK_HOSTS.has(hostname)
		: !BLOCKED_PROTOCOLS.has(protocol);
};
