import { json, oauthError, readBody } from "../http.js";
import { isValidRedirectUri } from "../redirect-uri.js";

import type { Context } from "../context.js";
import type { AuthletUser } from "../types.js";

const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
};

const DEFAULT_CLIENT_NAME = "An OAuth client";

/** Limits that keep the sealed `client_id` short enough to travel in URLs. */
const MAX_NAME_LENGTH = 100;
const MAX_REDIRECT_URIS = 10;

/** A client's self-asserted name, trimmed and capped, or a neutral default. */
const toClientName = (name: unknown): string =>
	typeof name === "string" && name.trim()
		? name.trim().slice(0, MAX_NAME_LENGTH)
		: DEFAULT_CLIENT_NAME;

/**
 * Dynamic client registration (RFC 7591) for public clients. Nothing is stored: the client's
 * name and redirect URIs are sealed into its `client_id`. Requested auth methods, grant and
 * response types are replaced by the only ones supported, as section 3.2.1 allows.
 */
const register = async ({
	req,
	urls,
	sealer,
}: Pick<
	Context<unknown, AuthletUser>,
	"req" | "urls" | "sealer"
>): Promise<Response> => {
	const text = await readBody(req);
	const body: unknown = text === null ? null : parseJson(text);

	if (typeof body !== "object" || body === null) {
		return oauthError("invalid_client_metadata");
	}

	const { client_name: clientName, redirect_uris: redirectUris } =
		body as Record<string, unknown>;

	if (
		!Array.isArray(redirectUris) ||
		redirectUris.length === 0 ||
		redirectUris.length > MAX_REDIRECT_URIS ||
		!redirectUris.every(isValidRedirectUri)
	) {
		return oauthError("invalid_redirect_uri");
	}

	const name = toClientName(clientName);
	const clientId = await sealer.seal({
		issuer: urls.issuer,
		type: "client",
		data: { name, redirectUris },
	});

	return json(
		{
			client_id: clientId,
			client_id_issued_at: Math.floor(Date.now() / 1000),
			client_name: name,
			redirect_uris: redirectUris,
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		},
		201,
	);
};

export { register, toClientName };
