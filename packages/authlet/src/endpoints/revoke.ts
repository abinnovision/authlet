import { isClientIdUrl } from "../client.js";
import { json, oauthError, readBody } from "../http.js";

import type { Context } from "../context.js";
import type { AuthletUser } from "../types.js";

/**
 * Token revocation (RFC 7009) for public clients. A refresh token is unwrapped and passed on
 * only when it was issued to the requesting client; anything else is passed on as an access
 * token. Unknown tokens succeed too, as section 2.2 requires.
 */
const revoke = async <TAuthorization, TUser extends AuthletUser>(
	ctx: Context<TAuthorization, TUser>,
): Promise<Response> => {
	const body = await readBody(ctx.req);
	const form = new URLSearchParams(body ?? "");
	const token = form.get("token");
	const clientId = form.get("client_id");

	if (body === null || !token || !clientId) {
		return oauthError("invalid_request");
	}

	const kind = isClientIdUrl(clientId) ? "metadata" : "registered";

	if (kind === "metadata" && !ctx.options.fetchClientMetadata) {
		return oauthError("invalid_client");
	}

	const wrapper = await ctx.sealer.unseal({
		issuer: ctx.urls.issuer,
		type: "refresh",
		value: token,
	});
	const client = { id: clientId, kind } as const;

	if (!wrapper) {
		await ctx.options.tokens.revoke?.({
			token,
			tokenType: "access_token",
			client,
		});
	} else if (wrapper.clientId === clientId) {
		await ctx.options.tokens.revoke?.({
			token: wrapper.refreshToken,
			tokenType: "refresh_token",
			client,
		});
	}

	return json({});
};

export { revoke };
