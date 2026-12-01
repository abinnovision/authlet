/** Public clients without cookies, so any origin may call the CORS-enabled endpoints. */
const CORS_HEADERS = { "Access-Control-Allow-Origin": "*" };

/** A JSON response for the CORS-enabled endpoints; never cached, since URLs may come from the request. */
const json = (body: unknown, status = 200): Response =>
	Response.json(body, {
		status,
		headers: { "Cache-Control": "no-store", ...CORS_HEADERS },
	});

/** An OAuth error response (RFC 6749 section 5.2). */
const oauthError = (error: string, status = 400): Response =>
	json({ error }, status);

/** 302 for GET requests; 303 after a form POST, so the browser follows with a GET. */
const redirect = (location: string, status: 302 | 303 = 302): Response =>
	new Response(null, { status, headers: { Location: location } });

/**
 * Adds query parameters to a URL, skipping `undefined` ones. A relative URL stays relative, so
 * a `Location` built from it never carries an internal host from behind a proxy.
 */
const withParams = (
	target: string,
	params: Record<string, string | undefined>,
): string => {
	const url = new URL(target, "http://relative.invalid");

	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined) {
			url.searchParams.set(key, value);
		}
	}

	return URL.canParse(target) ? url.href : url.pathname + url.search + url.hash;
};

const preflight = (method: string): Response =>
	new Response(null, {
		status: 204,
		headers: {
			...CORS_HEADERS,
			"Access-Control-Allow-Methods": `${method}, OPTIONS`,
			"Access-Control-Allow-Headers": "Authorization, Content-Type",
			"Access-Control-Max-Age": "86400",
		},
	});

const methodNotAllowed = (method: string): Response =>
	new Response(null, {
		status: 405,
		headers: { ...CORS_HEADERS, Allow: `${method}, OPTIONS` },
	});

export { json, methodNotAllowed, oauthError, preflight, redirect, withParams };
