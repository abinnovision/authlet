import { isClientIdUrl, resolveClient } from "../client.js";
import { getBrowserUser, toConsentPage } from "../context.js";
import { redirect } from "../http.js";
import { isCodeChallenge } from "../pkce.js";
import { isRegisteredRedirectUri } from "../redirect-uri.js";
import { parseScope } from "../scope.js";

import type { Context } from "../context.js";
import type { AuthletUser } from "../types.js";

const MAX_STATE_LENGTH = 1024;

/**
 * The authorization endpoint. A valid request from a signed-in browser user goes to the app's
 * consent page with a sealed consent; a signed-out user goes to the login page first.
 *
 * Invalid requests never redirect to the client: anyone can register a client with any
 * redirect URI, so that would turn this endpoint into an open redirector. They go to the
 * consent page with `error=invalid_link` instead.
 */
const authorize = async <TAuthorization, TUser extends AuthletUser>(
	ctx: Context<TAuthorization, TUser>,
): Promise<Response> => {
	const { req, urls, sealer, options } = ctx;
	const url = new URL(req.url);
	const params = url.searchParams;
	const clientId = params.get("client_id");
	const codeChallenge = params.get("code_challenge");
	const state = params.get("state");

	// RFC 8707: clients name the resource; absent means the only one there is.
	const resource = params.get("resource") ?? urls.resource;

	if (
		!clientId ||
		params.get("response_type") !== "code" ||
		params.get("code_challenge_method") !== "S256" ||
		!codeChallenge ||
		!isCodeChallenge(codeChallenge) ||
		resource !== urls.resource ||
		// It travels inside the sealed consent and back to the client, so it stays bounded.
		(state?.length ?? 0) > MAX_STATE_LENGTH
	) {
		return toConsentPage(ctx, { error: "invalid_link" });
	}

	// Before resolving the client, so signed-out requests never fetch a metadata document.
	const user = await getBrowserUser(ctx);

	if (!user) {
		return redirect(options.loginUrl(url.pathname + url.search, req));
	}

	const client = await resolveClient(ctx, clientId);

	// Optional when the client registered only one.
	const redirectUri =
		params.get("redirect_uri") ??
		(client?.redirectUris.length === 1 ? client.redirectUris[0] : undefined);

	if (
		!client ||
		!redirectUri ||
		!isRegisteredRedirectUri(redirectUri, client.redirectUris)
	) {
		return toConsentPage(ctx, { error: "invalid_link" });
	}

	const consent = await sealer.seal({
		issuer: urls.issuer,
		type: "consent",
		data: {
			clientId,
			redirectUri,
			codeChallenge,
			resource,
			userId: user.id,
			...(state === null ? {} : { state }),
			...(isClientIdUrl(clientId) ? { clientName: client.name } : {}),
			// Unknown scopes are dropped, since errors never go back to the client.
			...(options.scopes?.length
				? { scope: parseScope(params.get("scope"), options.scopes) }
				: {}),
		},
	});

	return toConsentPage(ctx, { consent });
};

export { authorize };
