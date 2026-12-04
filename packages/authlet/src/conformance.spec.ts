/*
 * Drives the whole flow with oauth4webapi, a spec-compliant OAuth client, instead of requests
 * written to match authlet's own assumptions. Requests are routed to `handle` in memory.
 */
import * as oauth from "oauth4webapi";
import { describe, expect, it } from "vitest";

import { createAuthlet } from "./authlet.js";

import type { TokenHooks } from "./types.js";

const ISSUER = "https://cms.example.com/api/mcp/oauth";
const RESOURCE = "https://cms.example.com/api/mcp";
const REDIRECT_URI = "http://127.0.0.1:3000/callback";
const CLIENT_URL = "https://client.example.com/oauth/metadata.json";

/** The access token minted last, and the scope it was minted with. */
interface Latest {
	accessToken: string;
	scope?: string[] | undefined;
}

const createTokenHooks = (
	latest: Latest,
): TokenHooks<string[], { id: string }> => {
	const used = new Set<string>();
	let counter = 0;
	const next = () => `rt-${String((counter += 1))}`;

	return {
		issue: () => Promise.resolve({ refreshToken: next() }),
		refresh: ({ refreshToken, scope }) => {
			if (used.has(refreshToken)) {
				return Promise.resolve(null);
			}

			used.add(refreshToken);

			latest.accessToken = `access-for-${refreshToken}`;
			latest.scope = scope;

			return Promise.resolve({
				accessToken: latest.accessToken,
				expiresIn: 3600,
				refreshToken: next(),
			});
		},
		revoke: ({ token }) => {
			used.add(token);

			return Promise.resolve();
		},
	};
};

const setup = (scopes?: string[]) => {
	const latest: Latest = { accessToken: "" };
	const authlet = createAuthlet<string[], { id: string }>({
		resource: RESOURCE,
		getUser: (req) =>
			Promise.resolve(
				req.headers.get("Cookie") === "session=1" ? { id: "users:1" } : null,
			),
		loginUrl: (returnTo) => `/login?redirect=${encodeURIComponent(returnTo)}`,
		consentPage: "/consent",
		secret: "a-test-secret-that-is-long-enough!",
		tokens: createTokenHooks(latest),
		fetchClientMetadata: (url) =>
			Promise.resolve(
				url === CLIENT_URL
					? Response.json({
							client_id: CLIENT_URL,
							client_name: "Conformance",
							redirect_uris: [REDIRECT_URI],
						})
					: new Response(null, { status: 404 }),
			),
		...(scopes ? { scopes } : {}),
	});
	const options = {
		[oauth.customFetch]: async (
			url: string,
			{ body, headers, method }: oauth.CustomFetchOptions<string, unknown>,
		) =>
			(await authlet.handle(
				new Request(url, {
					body: body as BodyInit | null,
					headers,
					method,
				}),
			)) ?? new Response(null, { status: 404 }),
	};

	return { authlet, latest, options };
};

type Host = ReturnType<typeof setup>;

const discover = async ({ options }: Host, algorithm: "oauth2" | "oidc") => {
	const issuer = new URL(ISSUER);

	return await oauth.processDiscoveryResponse(
		issuer,
		await oauth.discoveryRequest(issuer, { ...options, algorithm }),
	);
};

const registerClient = async (
	{ options }: Host,
	as: oauth.AuthorizationServer,
): Promise<oauth.Client> =>
	await oauth.processDynamicClientRegistrationResponse(
		await oauth.dynamicClientRegistrationRequest(
			as,
			{ client_name: "Conformance", redirect_uris: [REDIRECT_URI] },
			options,
		),
	);

/** Authorization requesting `scope`, consent allowing `granted`, and the code exchange. */
const authorize = async (
	{ authlet, options }: Host,
	as: oauth.AuthorizationServer,
	client: oauth.Client,
	{ scope, granted }: { scope?: string; granted?: string[] } = {},
) => {
	const verifier = oauth.generateRandomCodeVerifier();
	const state = oauth.generateRandomState();
	const authorizationUrl = new URL(as.authorization_endpoint ?? "");

	authorizationUrl.search = new URLSearchParams({
		client_id: client.client_id,
		redirect_uri: REDIRECT_URI,
		response_type: "code",
		code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
		code_challenge_method: "S256",
		state,
		resource: RESOURCE,
		...(scope === undefined ? {} : { scope }),
	}).toString();

	// The browser part: the signed-in user is sent to the consent page and allows the client.
	const browser = { Cookie: "session=1", "Sec-Fetch-Site": "same-origin" };
	const toConsent = await authlet.handle(
		new Request(authorizationUrl, { headers: browser }),
	);
	const consent =
		new URL(toConsent?.headers.get("Location") ?? "", ISSUER).searchParams.get(
			"consent",
		) ?? "";
	const decided = await authlet.decide(
		new Request("https://cms.example.com/consent", {
			method: "POST",
			headers: browser,
		}),
		{
			consent,
			allow: true,
			authorization: ["read"],
			...(granted ? { scope: granted } : {}),
		},
	);

	// Checks `iss` (RFC 9207) and `state` on the way back.
	const callback = oauth.validateAuthResponse(
		as,
		client,
		new URL(decided.headers.get("Location") ?? ""),
		state,
	);

	return await oauth.processAuthorizationCodeResponse(
		as,
		client,
		await oauth.authorizationCodeGrantRequest(
			as,
			client,
			oauth.None(),
			callback,
			REDIRECT_URI,
			verifier,
			options,
		),
	);
};

const refresh = async (
	{ options }: Host,
	as: oauth.AuthorizationServer,
	client: oauth.Client,
	refreshToken: string | undefined,
	scope?: string,
) =>
	await oauth.processRefreshTokenResponse(
		as,
		client,
		await oauth.refreshTokenGrantRequest(
			as,
			client,
			oauth.None(),
			refreshToken ?? "",
			{
				...options,
				...(scope === undefined ? {} : { additionalParameters: { scope } }),
			},
		),
	);

/** The resource request with `route` answering in memory, or the error it was rejected with. */
const requestResource = async (
	route: (req: Request) => Promise<Response>,
	accessToken: string,
) =>
	await oauth
		.protectedResourceRequest(
			accessToken,
			"GET",
			new URL(RESOURCE),
			undefined,
			undefined,
			{
				[oauth.customFetch]: async (
					url: string,
					{ headers, method }: oauth.CustomFetchOptions<string, unknown>,
				) => await route(new Request(url, { headers, method })),
			},
		)
		.catch((error: unknown) => error);

describe.each(["oauth2", "oidc"] as const)("with %s discovery", (algorithm) => {
	it.each(["registration", "a metadata document"])(
		"completes authorization, code exchange and refresh for a client from %s",
		async (source) => {
			const host = setup();
			const { authlet, latest } = host;
			const as = await discover(host, algorithm);

			expect(
				(as as { client_id_metadata_document_supported?: boolean })
					.client_id_metadata_document_supported,
			).toBe(true);
			expect(as.scopes_supported).toBeUndefined();

			// A metadata document client skips registration: its client_id is the document's URL.
			const client: oauth.Client =
				source === "registration"
					? await registerClient(host, as)
					: { client_id: CLIENT_URL, token_endpoint_auth_method: "none" };

			// Without `scopes`, a requested scope is ignored.
			const tokens = await authorize(host, as, client, { scope: "read" });

			expect(tokens.access_token).toBe("access-for-rt-1");
			expect(tokens.token_type).toBe("bearer");
			expect(tokens.expires_in).toBe(3600);
			expect(tokens.scope).toBeUndefined();

			const refreshed = await refresh(host, as, client, tokens.refresh_token);

			expect(refreshed.access_token).toBe("access-for-rt-2");

			// The resource route accepts only the latest access token.
			const route = async (req: Request) => {
				const auth = await authlet.authenticate(req, (token) =>
					Promise.resolve(token === latest.accessToken ? { token } : null),
				);

				return auth instanceof Response ? auth : Response.json(auth);
			};

			const accessed = await requestResource(route, refreshed.access_token);

			await expect((accessed as Response).json()).resolves.toEqual({
				token: "access-for-rt-2",
			});

			const stale = await requestResource(route, tokens.access_token);

			expect(stale).toBeInstanceOf(oauth.WWWAuthenticateChallengeError);
			expect(
				(stale as oauth.WWWAuthenticateChallengeError).cause[0]?.parameters,
			).toMatchObject({
				error: "invalid_token",
				resource_metadata: `${ISSUER}/.well-known/oauth-protected-resource`,
			});
		},
	);

	it("revokes a refresh token", async () => {
		const host = setup();
		const as = await discover(host, algorithm);

		expect(as.revocation_endpoint).toBe(`${ISSUER}/revoke`);

		const client = await registerClient(host, as);
		const tokens = await authorize(host, as, client);

		await oauth.processRevocationResponse(
			await oauth.revocationRequest(
				as,
				client,
				oauth.None(),
				tokens.refresh_token ?? "",
				host.options,
			),
		);

		await expect(
			refresh(host, as, client, tokens.refresh_token),
		).rejects.toBeInstanceOf(oauth.ResponseBodyError);
	});

	it("grants, narrows and steps up scopes", async () => {
		const host = setup(["read", "write"]);
		const { authlet, latest, options } = host;
		const as = await discover(host, algorithm);
		const resource = await oauth.processResourceDiscoveryResponse(
			new URL(RESOURCE),
			await oauth.resourceDiscoveryRequest(new URL(RESOURCE), options),
		);

		expect(as.scopes_supported).toEqual(["read", "write"]);
		expect(resource.scopes_supported).toEqual(["read", "write"]);

		const client = await registerClient(host, as);
		const tokens = await authorize(host, as, client, { scope: "read write" });

		expect(tokens.scope).toBe("read write");

		const narrowed = await refresh(
			host,
			as,
			client,
			tokens.refresh_token,
			"read",
		);

		expect(narrowed.scope).toBe("read");

		const widened = await refresh(
			host,
			as,
			client,
			narrowed.refresh_token,
			"admin",
		).catch((error: unknown) => error);

		expect(widened).toBeInstanceOf(oauth.ResponseBodyError);
		expect((widened as oauth.ResponseBodyError).error).toBe("invalid_scope");

		const empty = await authorize(host, as, client, {
			scope: "read",
			granted: [],
		});

		expect(empty.scope).toBe("");

		// The refused refresh left its token unused. Step-up: a read-only token gets the 403.
		const readOnly = await refresh(
			host,
			as,
			client,
			narrowed.refresh_token,
			"read",
		);
		const route = async (req: Request) => {
			const auth = await authlet.authenticate(req, (token) =>
				Promise.resolve(
					token === latest.accessToken ? { scope: latest.scope ?? [] } : null,
				),
			);

			if (auth instanceof Response) {
				return auth;
			}

			return auth.scope.includes("write")
				? Response.json(auth)
				: authlet.challenge(req, { scope: ["read", "write"] });
		};

		const insufficient = await requestResource(route, readOnly.access_token);

		expect(insufficient).toBeInstanceOf(oauth.WWWAuthenticateChallengeError);
		expect(
			(insufficient as oauth.WWWAuthenticateChallengeError).response.status,
		).toBe(403);
		expect(
			(insufficient as oauth.WWWAuthenticateChallengeError).cause[0]
				?.parameters,
		).toEqual({
			error: "insufficient_scope",
			scope: "read write",
			resource_metadata: `${ISSUER}/.well-known/oauth-protected-resource`,
		});
	});
});
