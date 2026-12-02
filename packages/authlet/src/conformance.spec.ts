/*
 * Drives the whole flow with oauth4webapi, a spec-compliant OAuth client, instead of requests
 * written to match authlet's own assumptions. Requests are routed to `handle` in memory.
 */
import * as oauth from "oauth4webapi";
import { describe, expect, it } from "vitest";

import { createAuthlet } from "./authlet.js";

import type { TokenHooks } from "./types.js";

const ISSUER = "https://cms.example.com/api/mcp/oauth";
const REDIRECT_URI = "http://127.0.0.1:3000/callback";
const CLIENT_URL = "https://client.example.com/oauth/metadata.json";

const createTokenHooks = (latest: {
	accessToken: string;
}): TokenHooks<string[], { id: string }> => {
	const used = new Set<string>();
	let counter = 0;
	const next = () => `rt-${String((counter += 1))}`;

	return {
		issue: () => Promise.resolve({ refreshToken: next() }),
		refresh: ({ refreshToken }) => {
			if (used.has(refreshToken)) {
				return Promise.resolve(null);
			}

			used.add(refreshToken);

			latest.accessToken = `access-for-${refreshToken}`;

			return Promise.resolve({
				accessToken: latest.accessToken,
				expiresIn: 3600,
				refreshToken: next(),
			});
		},
	};
};

describe.each(["oauth2", "oidc"] as const)("with %s discovery", (algorithm) => {
	it.each(["registration", "a metadata document"])(
		"completes authorization, code exchange and refresh for a client from %s",
		async (source) => {
			const latest = { accessToken: "" };
			const authlet = createAuthlet<string[], { id: string }>({
				resource: "https://cms.example.com/api/mcp",
				getUser: (req) =>
					Promise.resolve(
						req.headers.get("Cookie") === "session=1"
							? { id: "users:1" }
							: null,
					),
				loginUrl: (returnTo) =>
					`/login?redirect=${encodeURIComponent(returnTo)}`,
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
			const issuer = new URL(ISSUER);
			const as = await oauth.processDiscoveryResponse(
				issuer,
				await oauth.discoveryRequest(issuer, { ...options, algorithm }),
			);

			expect(
				(as as { client_id_metadata_document_supported?: boolean })
					.client_id_metadata_document_supported,
			).toBe(true);

			// A metadata document client skips registration: its client_id is the document's URL.
			const client: oauth.Client =
				source === "registration"
					? await oauth.processDynamicClientRegistrationResponse(
							await oauth.dynamicClientRegistrationRequest(
								as,
								{ client_name: "Conformance", redirect_uris: [REDIRECT_URI] },
								options,
							),
						)
					: { client_id: CLIENT_URL, token_endpoint_auth_method: "none" };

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
				resource: "https://cms.example.com/api/mcp",
			}).toString();

			// The browser part: the signed-in user is sent to the consent page and allows the client.
			const browser = { Cookie: "session=1", "Sec-Fetch-Site": "same-origin" };
			const toConsent = await authlet.handle(
				new Request(authorizationUrl, { headers: browser }),
			);
			const consent =
				new URL(
					toConsent?.headers.get("Location") ?? "",
					ISSUER,
				).searchParams.get("consent") ?? "";
			const decided = await authlet.decide(
				new Request("https://cms.example.com/consent", {
					method: "POST",
					headers: browser,
				}),
				{ consent, allow: true, authorization: ["read"] },
			);

			// Checks `iss` (RFC 9207) and `state` on the way back.
			const callback = oauth.validateAuthResponse(
				as,
				client,
				new URL(decided.headers.get("Location") ?? ""),
				state,
			);
			const tokens = await oauth.processAuthorizationCodeResponse(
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

			expect(tokens.access_token).toBe("access-for-rt-1");
			expect(tokens.token_type).toBe("bearer");
			expect(tokens.expires_in).toBe(3600);

			const refreshed = await oauth.processRefreshTokenResponse(
				as,
				client,
				await oauth.refreshTokenGrantRequest(
					as,
					client,
					oauth.None(),
					tokens.refresh_token ?? "",
					options,
				),
			);

			expect(refreshed.access_token).toBe("access-for-rt-2");

			// The resource route accepts only the latest access token.
			const resource = new URL("https://cms.example.com/api/mcp");
			const route = async (req: Request) => {
				const auth = await authlet.authenticate(req, (token) =>
					Promise.resolve(token === latest.accessToken ? { token } : null),
				);

				return auth instanceof Response ? auth : Response.json(auth);
			};

			const resourceOptions = {
				[oauth.customFetch]: async (
					url: string,
					{ headers, method }: oauth.CustomFetchOptions<string, unknown>,
				) => await route(new Request(url, { headers, method })),
			};
			const accessed = await oauth.protectedResourceRequest(
				refreshed.access_token,
				"GET",
				resource,
				undefined,
				undefined,
				resourceOptions,
			);

			await expect(accessed.json()).resolves.toEqual({
				token: "access-for-rt-2",
			});

			const stale = await oauth
				.protectedResourceRequest(
					tokens.access_token,
					"GET",
					resource,
					undefined,
					undefined,
					resourceOptions,
				)
				.catch((error: unknown) => error);

			expect(stale).toBeInstanceOf(oauth.WWWAuthenticateChallengeError);
			expect(
				(stale as oauth.WWWAuthenticateChallengeError).cause[0]?.parameters,
			).toMatchObject({
				error: "invalid_token",
				resource_metadata: `${ISSUER}/.well-known/oauth-protected-resource`,
			});
		},
	);
});
