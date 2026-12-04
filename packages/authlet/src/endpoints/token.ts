import { isClientIdUrl } from "../client.js";
import { json, oauthError, readBody } from "../http.js";
import { verifyCodeChallenge } from "../pkce.js";
import { parseScope, splitScope } from "../scope.js";

import type { Context } from "../context.js";
import type { AuthletUser } from "../types.js";

/** The app refresh token to rotate, and the resource and scope it was issued for. */
interface Grant {
	refreshToken: string;
	resource: string;

	/** The sealed scope as is. Absent for a grant made without scopes. */
	rawScope?: string[] | undefined;
}

/** A parameter the client may leave out, but that must match when sent. */
const matchesIfSent = (form: URLSearchParams, name: string, expected: string) =>
	!form.has(name) || form.get(name) === expected;

/** The grant behind a code, if the code is valid for this client and its PKCE verifier. */
const unsealCode = async <TAuthorization, TUser extends AuthletUser>(
	{ urls, sealer }: Context<TAuthorization, TUser>,
	form: URLSearchParams,
	clientId: string,
): Promise<Grant | null> => {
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

	return {
		refreshToken: code.refreshToken,
		resource: code.resource,
		rawScope: code.scope,
	};
};

/** The grant behind a refresh token, if it was issued to this client. */
const unsealRefreshToken = async <TAuthorization, TUser extends AuthletUser>(
	{ urls, sealer }: Context<TAuthorization, TUser>,
	form: URLSearchParams,
	clientId: string,
): Promise<Grant | null> => {
	const wrapper = await sealer.unseal({
		issuer: urls.issuer,
		type: "refresh",
		value: form.get("refresh_token"),
	});

	return wrapper?.clientId === clientId &&
		matchesIfSent(form, "resource", wrapper.resource)
		? {
				refreshToken: wrapper.refreshToken,
				resource: wrapper.resource,
				rawScope: wrapper.scope,
			}
		: null;
};

const REQUIRED_PARAMS = {
	authorization_code: ["code", "code_verifier"],
	refresh_token: ["refresh_token"],
} as const;

/** The token endpoint for public clients: authorization code (PKCE) and refresh token grants. */
const token = async <TAuthorization, TUser extends AuthletUser>(
	ctx: Context<TAuthorization, TUser>,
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

	const kind = isClientIdUrl(clientId) ? "metadata" : "registered";

	// Metadata clients lose access as soon as the app turns Client ID Metadata Documents off.
	if (kind === "metadata" && !ctx.options.fetchClientMetadata) {
		return oauthError("invalid_client");
	}

	const isCode = grantType === "authorization_code";
	const grant = isCode
		? await unsealCode(ctx, form, clientId)
		: await unsealRefreshToken(ctx, form, clientId);

	if (!grant) {
		return oauthError("invalid_grant");
	}

	const { scopes } = ctx.options;
	let scope: string[] | undefined;

	// A refresh may narrow the grant, never widen it, and is checked before the app's token is used.
	if (scopes?.length) {
		const requested = isCode ? [] : splitScope(form.get("scope"));
		const granted = grant.rawScope && parseScope(grant.rawScope, scopes);

		if (requested.some((value) => !granted?.includes(value))) {
			return oauthError("invalid_scope");
		}

		scope =
			granted && (requested.length ? parseScope(requested, granted) : granted);
	}

	/*
	 * Redeeming a code rotates the refresh token sealed in it. The app refuses a used one, so a
	 * code works only once.
	 */
	const tokens = await ctx.options.tokens.refresh({
		refreshToken: grant.refreshToken,
		client: { id: clientId, kind },
		grantType,
		scope,
	});

	if (!tokens) {
		return oauthError("invalid_grant");
	}

	const refreshToken = await ctx.sealer.seal({
		issuer: ctx.urls.issuer,
		type: "refresh",
		data: {
			clientId,
			resource: grant.resource,
			refreshToken: tokens.refreshToken,
			// The grant itself never changes, whatever this access token got.
			...(grant.rawScope ? { scope: grant.rawScope } : {}),
		},
	});

	return json({
		access_token: tokens.accessToken,
		token_type: "Bearer",
		refresh_token: refreshToken,
		...(tokens.expiresIn === undefined ? {} : { expires_in: tokens.expiresIn }),
		...(scope ? { scope: scope.join(" ") } : {}),
	});
};

export { token };
