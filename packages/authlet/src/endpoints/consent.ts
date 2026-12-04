import { isClientIdUrl } from "../client.js";
import { getBrowserUser, toConsentPage } from "../context.js";
import { redirect, withParams } from "../http.js";
import { parseScope } from "../scope.js";

import type { Context } from "../context.js";
import type { SealedValues } from "../seal.js";
import type {
	AuthletClient,
	AuthletUser,
	Consent,
	DecideArgs,
} from "../types.js";

interface LoadedConsent<TUser extends AuthletUser> {
	consent: SealedValues["consent"];
	client: AuthletClient;
	user: TUser;
}

/** The consent behind a sealed value, if it is valid and shown to the user signed in now. */
const loadConsent = async <TAuthorization, TUser extends AuthletUser>(
	ctx: Context<TAuthorization, TUser>,
	value: string,
): Promise<LoadedConsent<TUser> | null> => {
	const { issuer } = ctx.urls;
	const consent = await ctx.sealer.unseal({ issuer, type: "consent", value });
	const user = await getBrowserUser(ctx);

	if (!consent || user?.id !== consent.userId) {
		return null;
	}

	const { clientId: id, redirectUri, clientName } = consent;
	let client: AuthletClient | undefined;

	if (isClientIdUrl(id)) {
		// Refused once the app turns Client ID Metadata Documents off.
		if (ctx.options.fetchClientMetadata && clientName !== undefined) {
			client = {
				id,
				kind: "metadata",
				host: new URL(id).hostname,
				name: clientName,
				redirectUri,
			};
		}
	} else {
		const registered = await ctx.sealer.unseal({
			issuer,
			type: "client",
			value: id,
		});

		if (registered) {
			client = { id, kind: "registered", name: registered.name, redirectUri };
		}
	}

	return client ? { consent, client, user } : null;
};

const readConsent = async <TAuthorization, TUser extends AuthletUser>(
	ctx: Context<TAuthorization, TUser>,
	value: string,
): Promise<Consent<TUser> | null> => {
	const loaded = await loadConsent(ctx, value);

	return (
		loaded && {
			client: loaded.client,
			user: loaded.user,
			resource: loaded.consent.resource,
			scope: loaded.consent.scope ?? [],
		}
	);
};

/**
 * Whether the request is a top-level form submission from this site. The consent page may be
 * framed by other sites or copied to them; browsers send `Sec-Fetch-*` headers to tell. Older
 * browsers without them must at least send no foreign `Origin`: the request's own origin, or
 * the issuer's for requests that reach the app through a proxy. The consent page should also
 * refuse to be framed.
 */
const isSameOriginNavigation = (req: Request, issuer: string): boolean => {
	const destination = req.headers.get("Sec-Fetch-Dest");
	const site = req.headers.get("Sec-Fetch-Site");
	const origin = req.headers.get("Origin");

	if (destination && destination !== "document") {
		return false;
	}

	if (site) {
		return site === "same-origin";
	}

	return (
		!origin ||
		origin === new URL(req.url).origin ||
		origin === new URL(issuer).origin
	);
};

const decide = async <TAuthorization, TUser extends AuthletUser>(
	ctx: Context<TAuthorization, TUser>,
	args: DecideArgs<TAuthorization>,
): Promise<Response> => {
	if (!isSameOriginNavigation(ctx.req, ctx.urls.issuer)) {
		return new Response(null, { status: 403 });
	}

	const loaded = await loadConsent(ctx, args.consent);

	if (!loaded) {
		return toConsentPage(ctx, { error: "expired" }, 303);
	}

	const { consent, client, user } = loaded;

	// `iss` lets clients that use several authorization servers tell which one answered (RFC 9207).
	const toClient = (params: Record<string, string>): Response =>
		redirect(
			withParams(consent.redirectUri, {
				...params,
				iss: ctx.urls.issuer,
				state: consent.state,
			}),
			303,
		);

	if (!args.allow) {
		return toClient({ error: "access_denied" });
	}

	const { scopes } = ctx.options;
	let scope: string[] | undefined;

	if (scopes?.length) {
		// The request is a ceiling the user can only lower; an empty one allows any configured scope.
		const requested = parseScope(consent.scope, scopes);

		scope = parseScope(
			args.scope ?? requested,
			requested.length ? requested : scopes,
		);
	}

	const issued = await ctx.options.tokens.issue({
		user,
		client,
		authorization: args.authorization,
		resource: consent.resource,
		scope,
	});

	if (!issued) {
		return toConsentPage(ctx, { error: "forbidden" }, 303);
	}

	const code = await ctx.sealer.seal({
		issuer: ctx.urls.issuer,
		type: "code",
		data: {
			clientId: consent.clientId,
			redirectUri: consent.redirectUri,
			codeChallenge: consent.codeChallenge,
			resource: consent.resource,
			refreshToken: issued.refreshToken,
			...(scope ? { scope } : {}),
		},
	});

	return toClient({ code });
};

export { decide, readConsent };
