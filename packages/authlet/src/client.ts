import { toClientName } from "./endpoints/register.js";
import { readBody } from "./http.js";
import { isValidRedirectUri } from "./redirect-uri.js";

import type { Context } from "./context.js";
import type { SealedValues } from "./seal.js";
import type { AuthletOptions, AuthletUser } from "./types.js";

type Fetcher = NonNullable<AuthletOptions["fetchClientMetadata"]>;

const MAX_URL_LENGTH = 2048;
const MAX_DOCUMENT_LENGTH = 5_120;
const FETCH_TIMEOUT = 5_000;
const JSON_TYPE = /^application\/([\w.+-]+\+)?json\s*(;|$)/i;

/** Whether a `client_id` names a metadata document. Sealed client IDs are compact JWE and never match. */
const isClientIdUrl = (id: string): boolean => id.startsWith("https://");

/**
 * The URL of a metadata document client ID, or `null` when it isn't one authlet may fetch: it must
 * be in canonical form (compared as a string), with a path, no credentials or fragment, and not
 * the issuer, an IP literal or a `localhost` name.
 */
const parseClientIdUrl = (id: string, issuer: string): URL | null => {
	if (
		id.length > MAX_URL_LENGTH ||
		id === issuer ||
		id.includes("#") ||
		!URL.canParse(id)
	) {
		return null;
	}

	const url = new URL(id);
	const host = url.hostname.replace(/\.+$/, "");

	return url.protocol === "https:" &&
		url.href === id &&
		!url.username &&
		!url.password &&
		url.pathname !== "/" &&
		!/^\d+(\.\d+){3}$/.test(host) &&
		!host.startsWith("[") &&
		host !== "localhost" &&
		!host.endsWith(".localhost")
		? url
		: null;
};

/** Absent, or a list containing `value`. */
const allows = (list: unknown, value: string): boolean =>
	list === undefined || (Array.isArray(list) && list.includes(value));

/** The client behind a metadata document, if it describes a public client at `url`. */
const parseClientMetadata = (
	doc: unknown,
	url: string,
): SealedValues["client"] | null => {
	if (typeof doc !== "object" || doc === null) {
		return null;
	}

	const {
		client_id: clientId,
		client_name: clientName,
		redirect_uris: redirectUris,
		token_endpoint_auth_method: authMethod,
		token_endpoint_auth_methods_supported: authMethods,
		grant_types: grantTypes,
		response_types: responseTypes,
	} = doc as Record<string, unknown>;

	return clientId === url &&
		Array.isArray(redirectUris) &&
		redirectUris.length > 0 &&
		redirectUris.every(isValidRedirectUri) &&
		!("client_secret" in doc) &&
		!("client_secret_expires_at" in doc) &&
		(authMethod === undefined || authMethod === "none") &&
		allows(authMethods, "none") &&
		allows(grantTypes, "authorization_code") &&
		allows(responseTypes, "code")
		? { name: toClientName(clientName), redirectUris }
		: null;
};

/**
 * The parsed metadata document, or `null` on any failure. One deadline covers the fetch and the
 * body read, so a fetch that ignores its signal still can't hold the request.
 */
const fetchClientMetadata = async (
	fetcher: Fetcher,
	url: string,
): Promise<unknown> => {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<null>((resolve) => {
		timer = setTimeout(() => {
			resolve(null);
		}, FETCH_TIMEOUT);
	});
	const load = async (): Promise<unknown> => {
		const res = await fetcher(url, {
			headers: { Accept: "application/json" },
			redirect: "manual",
			signal: controller.signal,
		});

		if (
			res.status !== 200 ||
			res.redirected ||
			(res.url && res.url !== url) ||
			!JSON_TYPE.test(res.headers.get("Content-Type") ?? "")
		) {
			return null;
		}

		const text = await readBody(res, MAX_DOCUMENT_LENGTH, controller.signal);

		return text === null ? null : JSON.parse(text);
	};

	try {
		// Caught here, so a rejection after the deadline is never unhandled.
		return await Promise.race([load().catch(() => null), deadline]);
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
};

/** The client behind a `client_id`: its metadata document when enabled, else its sealed registration. */
const resolveClient = async <TAuthorization, TUser extends AuthletUser>(
	{ urls, sealer, options }: Context<TAuthorization, TUser>,
	clientId: string,
): Promise<SealedValues["client"] | null> => {
	if (!isClientIdUrl(clientId)) {
		return (
			(await sealer.unseal({
				issuer: urls.issuer,
				type: "client",
				value: clientId,
			})) ?? null
		);
	}

	const fetcher = options.fetchClientMetadata;

	return fetcher && parseClientIdUrl(clientId, urls.issuer)
		? parseClientMetadata(
				await fetchClientMetadata(fetcher, clientId),
				clientId,
			)
		: null;
};

export { isClientIdUrl, parseClientIdUrl, parseClientMetadata, resolveClient };
