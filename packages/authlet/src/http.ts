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

/** Larger than any legitimate registration or token request. */
const MAX_BODY_LENGTH = 16_384;

/**
 * The request body as text, or `null` when it is too large.
 * shortcut: a chunked body without `Content-Length` is buffered before the check; stream it with
 * a byte cap if hosts don't limit bodies themselves.
 */
const readBody = async (req: Request): Promise<string | null> => {
	if (Number(req.headers.get("Content-Length")) > MAX_BODY_LENGTH) {
		return null;
	}

	const body = await req.text();

	return body.length > MAX_BODY_LENGTH ? null : body;
};

/** 302 for GET requests; 303 after a form POST, so the browser follows with a GET. */
const redirect = (location: string, status: 302 | 303 = 302): Response =>
	new Response(null, { status, headers: { Location: location } });

/**
 * Adds query parameters to a URL, skipping `undefined` ones. A relative URL stays relative, so
 * a `Location` built from it never carries an internal host from behind a proxy. It must start
 * with a single `/`: `//evil.example` or `/\evil.example` would leave the site.
 */
const withParams = (
	target: string,
	params: Record<string, string | undefined>,
): string => {
	const absolute = URL.canParse(target);

	if (!absolute && !/^\/(?![/\\])/.test(target)) {
		throw new Error(
			`A relative authlet URL must start with a single "/", got "${target}".`,
		);
	}

	const url = new URL(target, "http://relative.invalid");

	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined) {
			url.searchParams.set(key, value);
		}
	}

	return absolute ? url.href : url.pathname + url.search + url.hash;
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

export {
	json,
	methodNotAllowed,
	oauthError,
	preflight,
	readBody,
	redirect,
	withParams,
};
