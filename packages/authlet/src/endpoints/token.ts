import { json, oauthError, readBody } from "../http.js";
import { verifyCodeChallenge } from "../pkce.js";

import type { Context } from "../context.js";
import type { AuthletUser, IssuedTokens } from "../types.js";

interface Redeemed {
	tokens: IssuedTokens;
	resource: string;
}

/** A parameter the client may leave out, but that must match when sent. */
const matchesIfSent = (form: URLSearchParams, name: string, expected: string) =>
	!form.has(name) || form.get(name) === expected;

/**
 * Trades a code for the first token pair. Redemption rotates the refresh token sealed in the
 * code with `kind: "code"`, which the app refuses once used, so a code works only once.
 */
const redeemCode = async <TGrant, TUser extends AuthletUser>(
	{ urls, sealer, options }: Context<TGrant, TUser>,
	form: URLSearchParams,
	clientId: string,
): Promise<Redeemed | null> => {
	const code = await sealer.unseal({
		issuer: urls.issuer,
		type: "code",
		value: form.get("code"),
	});

	if (
		code?.clientId !== clientId ||
		// OAuth 2.1 clients leave it out, since PKCE does its job; OAuth 2.0 clients send it.
		!matchesIfSent(form, "redirect_uri", code.redirectUri) ||
		!matchesIfSent(form, "resource", code.resource) ||
		!(await verifyCodeChallenge(
			form.get("code_verifier") ?? "",
			code.codeChallenge,
		))
	) {
		return null;
	}

	const tokens = await options.tokens.refresh({
		refreshToken: code.refreshToken,
		client: { id: clientId },
		kind: "code",
	});

	return tokens && { tokens, resource: code.resource };
};

/** Rotates a refresh token, only for the client it was issued to. */
const refresh = async <TGrant, TUser extends AuthletUser>(
	{ urls, sealer, options }: Context<TGrant, TUser>,
	form: URLSearchParams,
	clientId: string,
): Promise<Redeemed | null> => {
	const wrapper = await sealer.unseal({
		issuer: urls.issuer,
		type: "refresh",
		value: form.get("refresh_token"),
	});

	if (
		wrapper?.clientId !== clientId ||
		!matchesIfSent(form, "resource", wrapper.resource)
	) {
		return null;
	}

	const tokens = await options.tokens.refresh({
		refreshToken: wrapper.refreshToken,
		client: { id: clientId },
		kind: "refresh",
	});

	return tokens && { tokens, resource: wrapper.resource };
};

const REQUIRED_PARAMS = {
	authorization_code: ["code", "code_verifier"],
	refresh_token: ["refresh_token"],
} as const;

/** The token endpoint for public clients: authorization code (PKCE) and refresh token grants. */
const token = async <TGrant, TUser extends AuthletUser>(
	ctx: Context<TGrant, TUser>,
): Promise<Response> => {
	const body = await readBody(ctx.req);

	if (body === null) {
		return oauthError("invalid_request");
	}

	const form = new URLSearchParams(body);
	const grantType = form.get("grant_type");
	const clientId = form.get("client_id");

	if (grantType !== "authorization_code" && grantType !== "refresh_token") {
		return oauthError(grantType ? "unsupported_grant_type" : "invalid_request");
	}

	if (!clientId || REQUIRED_PARAMS[grantType].some((name) => !form.get(name))) {
		return oauthError("invalid_request");
	}

	const redeemed =
		grantType === "authorization_code"
			? await redeemCode(ctx, form, clientId)
			: await refresh(ctx, form, clientId);

	if (!redeemed) {
		return oauthError("invalid_grant");
	}

	const { tokens, resource } = redeemed;
	const refreshToken = await ctx.sealer.seal({
		issuer: ctx.urls.issuer,
		type: "refresh",
		data: { clientId, resource, refreshToken: tokens.refreshToken },
	});

	return json({
		access_token: tokens.accessToken,
		token_type: "Bearer",
		refresh_token: refreshToken,
		...(tokens.expiresIn === undefined ? {} : { expires_in: tokens.expiresIn }),
	});
};

export { token };
