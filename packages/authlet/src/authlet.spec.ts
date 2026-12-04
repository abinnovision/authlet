import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAuthlet } from "./authlet.js";
import { createSealer } from "./seal.js";

import type { Authlet, AuthletOptions, TokenHooks } from "./types.js";

const RESOURCE = "https://cms.example.com/api/mcp";
const ISSUER = `${RESOURCE}/oauth`;
const REDIRECT_URI = "http://127.0.0.1:3000/callback";
const SECRET = "a-test-secret-that-is-long-enough!";

// RFC 7636 appendix B.
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

type Authorization = Record<string, string[]>;

interface User {
	id: string;
	collection: string;
}

/** An app token store that refuses a refresh token once used, as authlet requires. */
const createStore = (refuse = false) => {
	const tokens = new Map<
		string,
		{ userId: string; authorization: Authorization; used: boolean }
	>();
	const mint = (userId: string, authorization: Authorization): string => {
		const refreshToken = `rt-${String(tokens.size + 1)}`;

		tokens.set(refreshToken, { userId, authorization, used: false });

		return refreshToken;
	};

	const hooks: TokenHooks<Authorization, User> = {
		issue: ({ user, authorization }) =>
			Promise.resolve(
				refuse ? null : { refreshToken: mint(user.id, authorization) },
			),
		refresh: ({ refreshToken }) => {
			const entry = tokens.get(refreshToken);

			if (!entry || entry.used) {
				return Promise.resolve(null);
			}

			entry.used = true;

			return Promise.resolve({
				accessToken: `access-for-${refreshToken}`,
				expiresIn: 3600,
				refreshToken: mint(entry.userId, entry.authorization),
			});
		},
		revoke: ({ token }) => {
			tokens.delete(token);

			return Promise.resolve();
		},
	};

	return { tokens, hooks };
};

const setup = ({
	refuse = false,
	fetchClientMetadata,
	scopes,
	store = createStore(refuse),
}: Pick<AuthletOptions, "fetchClientMetadata" | "scopes"> & {
	refuse?: boolean;
	store?: ReturnType<typeof createStore>;
} = {}) => {
	const authlet = createAuthlet<Authorization, User>({
		resource: RESOURCE,
		getUser: (req) =>
			Promise.resolve(
				req.headers.get("Cookie") === "session=alice"
					? { id: "users:alice", collection: "users" }
					: req.headers.get("Cookie") === "session=bob"
						? { id: "users:bob", collection: "users" }
						: null,
			),
		loginUrl: (returnTo) => `/login?redirect=${encodeURIComponent(returnTo)}`,
		consentPage: "/consent",
		secret: SECRET,
		tokens: store.hooks,
		...(fetchClientMetadata ? { fetchClientMetadata } : {}),
		...(scopes ? { scopes } : {}),
	});

	return { authlet, store };
};

const handle = async (authlet: Authlet<Authorization, User>, req: Request) => {
	const res = await authlet.handle(req);

	if (!res) {
		throw new Error(`Not handled: ${req.url}`);
	}

	return res;
};

const location = (res: Response) =>
	new URL(res.headers.get("Location") ?? "", "https://cms.example.com");

const register = async (
	authlet: Authlet<Authorization, User>,
	body: unknown = {
		client_name: "Inspector",
		redirect_uris: [REDIRECT_URI],
	},
) =>
	await handle(
		authlet,
		new Request(`${ISSUER}/register`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
	);

const authorizeUrl = (
	clientId: string,
	overrides: Record<string, string> = {},
) =>
	`${ISSUER}/authorize?${new URLSearchParams({
		client_id: clientId,
		redirect_uri: REDIRECT_URI,
		response_type: "code",
		code_challenge: CHALLENGE,
		code_challenge_method: "S256",
		state: "xyz",
		resource: RESOURCE,
		...overrides,
	}).toString()}`;

const asUser = (url: string, user: string, init: RequestInit = {}) =>
	new Request(url, {
		...init,
		headers: {
			Cookie: `session=${user}`,
			Origin: "https://cms.example.com",
			"Sec-Fetch-Dest": "document",
			"Sec-Fetch-Site": "same-origin",
		},
	});

const tokenRequest = (
	authlet: Authlet<Authorization, User>,
	params: Record<string, string>,
) =>
	handle(
		authlet,
		new Request(`${ISSUER}/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(params),
		}),
	);

/** Runs registration, authorization and consent, returning the client ID and the code. */
const authorizeCode = async (authlet: Authlet<Authorization, User>) => {
	const { client_id: clientId } = (await (await register(authlet)).json()) as {
		client_id: string;
	};
	const consent =
		location(
			await handle(authlet, asUser(authorizeUrl(clientId), "alice")),
		).searchParams.get("consent") ?? "";
	const decided = await authlet.decide(
		asUser("https://cms.example.com/consent", "alice", { method: "POST" }),
		{
			consent,
			allow: true,
			authorization: { posts: ["read"] },
		},
	);

	return {
		clientId,
		consent,
		code: location(decided).searchParams.get("code") ?? "",
		decided,
	};
};

describe("createAuthlet", () => {
	describe("the full flow", () => {
		it("registers, authorizes, issues and rotates tokens", async () => {
			const { authlet, store } = setup();
			const registered = await register(authlet);

			expect(registered.status).toBe(201);

			const client = (await registered.json()) as Record<string, unknown>;

			expect(client).toMatchObject({
				client_name: "Inspector",
				redirect_uris: [REDIRECT_URI],
				token_endpoint_auth_method: "none",
			});

			const clientId = client["client_id"] as string;

			// Signed out: to the login page, returning to the same authorization request.
			const signedOut = await handle(
				authlet,
				new Request(authorizeUrl(clientId)),
			);
			const login = location(signedOut);

			expect(signedOut.status).toBe(302);
			expect(login.pathname).toBe("/login");
			expect(login.searchParams.get("redirect")).toBe(
				new URL(authorizeUrl(clientId)).pathname +
					new URL(authorizeUrl(clientId)).search,
			);

			// Signed in: to the consent page, relative, with a sealed consent.
			const toConsent = await handle(
				authlet,
				asUser(authorizeUrl(clientId), "alice"),
			);

			expect(toConsent.headers.get("Location")).toMatch(/^\/consent\?consent=/);

			const consent = location(toConsent).searchParams.get("consent") ?? "";

			await expect(
				authlet.readConsent(
					asUser("https://cms.example.com/consent", "alice"),
					consent,
				),
			).resolves.toEqual({
				client: {
					id: clientId,
					kind: "registered",
					name: "Inspector",
					redirectUri: REDIRECT_URI,
				},
				user: { id: "users:alice", collection: "users" },
				resource: RESOURCE,
				scope: [],
			});

			const decided = await authlet.decide(
				asUser("https://cms.example.com/consent", "alice", { method: "POST" }),
				{ consent, allow: true, authorization: { posts: ["read"] } },
			);
			const callback = location(decided);

			expect(decided.status).toBe(303);
			expect(callback.origin + callback.pathname).toBe(REDIRECT_URI);
			expect(callback.searchParams.get("state")).toBe("xyz");
			expect(callback.searchParams.get("iss")).toBe(ISSUER);
			expect(store.tokens.get("rt-1")?.authorization).toEqual({
				posts: ["read"],
			});

			const code = callback.searchParams.get("code") ?? "";
			const exchanged = await tokenRequest(authlet, {
				grant_type: "authorization_code",
				client_id: clientId,
				code,
				code_verifier: VERIFIER,
				redirect_uri: REDIRECT_URI,
				resource: RESOURCE,
			});
			const tokens = (await exchanged.json()) as Record<string, unknown>;

			expect(exchanged.status).toBe(200);
			expect(exchanged.headers.get("Cache-Control")).toBe("no-store");
			expect(tokens).toMatchObject({
				access_token: "access-for-rt-1",
				token_type: "Bearer",
				expires_in: 3600,
			});
			expect(tokens["refresh_token"]).not.toBe("rt-2");

			// The same code again: refused, since its refresh token was rotated.
			const replayed = await tokenRequest(authlet, {
				grant_type: "authorization_code",
				client_id: clientId,
				code,
				code_verifier: VERIFIER,
			});

			expect(replayed.status).toBe(400);
			await expect(replayed.json()).resolves.toEqual({
				error: "invalid_grant",
			});

			const refreshed = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: clientId,
				refresh_token: tokens["refresh_token"] as string,
			});

			await expect(refreshed.json()).resolves.toMatchObject({
				access_token: "access-for-rt-2",
			});

			const reused = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: clientId,
				refresh_token: tokens["refresh_token"] as string,
			});

			await expect(reused.json()).resolves.toEqual({ error: "invalid_grant" });
		});
	});

	describe("revoke", () => {
		const revokeRequest = async (
			authlet: Authlet<Authorization, User>,
			params: Record<string, string>,
		) =>
			await authlet.handle(
				new Request(`${ISSUER}/revoke`, {
					method: "POST",
					headers: { "Content-Type": "application/x-www-form-urlencoded" },
					body: new URLSearchParams(params),
				}),
			);

		const issueTokens = async (authlet: Authlet<Authorization, User>) => {
			const { clientId, code } = await authorizeCode(authlet);
			const tokens = (await (
				await tokenRequest(authlet, {
					grant_type: "authorization_code",
					client_id: clientId,
					code,
					code_verifier: VERIFIER,
				})
			).json()) as { access_token: string; refresh_token: string };

			return { clientId, ...tokens };
		};

		it("revokes a refresh token issued to the client", async () => {
			const { authlet, store } = setup();
			const revoke = vi.spyOn(store.hooks, "revoke");
			const { clientId, refresh_token } = await issueTokens(authlet);
			const res = await revokeRequest(authlet, {
				client_id: clientId,
				token: refresh_token,
				token_type_hint: "refresh_token",
			});

			expect(res?.status).toBe(200);
			expect(res?.headers.get("Access-Control-Allow-Origin")).toBe("*");
			expect(revoke).toHaveBeenCalledWith({
				token: "rt-2",
				tokenType: "refresh_token",
				client: { id: clientId, kind: "registered" },
			});

			const refreshed = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: clientId,
				refresh_token,
			});

			await expect(refreshed.json()).resolves.toEqual({
				error: "invalid_grant",
			});
		});

		it("ignores a refresh token issued to another client", async () => {
			const { authlet, store } = setup();
			const revoke = vi.spyOn(store.hooks, "revoke");
			const { refresh_token } = await issueTokens(authlet);
			const res = await revokeRequest(authlet, {
				client_id: "another-client",
				token: refresh_token,
			});

			expect(res?.status).toBe(200);
			expect(revoke).not.toHaveBeenCalled();
		});

		it("passes any other token on as an access token", async () => {
			const { authlet, store } = setup();
			const revoke = vi.spyOn(store.hooks, "revoke");
			const { clientId, access_token } = await issueTokens(authlet);
			const res = await revokeRequest(authlet, {
				client_id: clientId,
				token: access_token,
			});

			expect(res?.status).toBe(200);
			expect(revoke).toHaveBeenCalledWith({
				token: access_token,
				tokenType: "access_token",
				client: { id: clientId, kind: "registered" },
			});
		});

		it.each([{ token: "x" }, { client_id: "x" }])(
			"refuses a request with only %o",
			async (params) => {
				const { authlet } = setup();
				const res = await revokeRequest(authlet, params);

				await expect(res?.json()).resolves.toEqual({
					error: "invalid_request",
				});
			},
		);

		it("is neither served nor advertised without the hook", async () => {
			const store = createStore();

			delete store.hooks.revoke;

			const { authlet } = setup({ store });

			await expect(
				revokeRequest(authlet, { client_id: "x", token: "x" }),
			).resolves.toBeNull();
			await expect(
				(
					await handle(
						authlet,
						new Request(`${ISSUER}/.well-known/openid-configuration`),
					)
				).json(),
			).resolves.not.toHaveProperty("revocation_endpoint");
		});
	});

	describe("discovery", () => {
		it.each([
			`${ISSUER}/.well-known/openid-configuration`,
			"https://cms.example.com/.well-known/oauth-authorization-server/api/mcp/oauth",
			"https://cms.example.com/.well-known/openid-configuration/api/mcp/oauth",
		])("serves the authorization server metadata at %s", async (url) => {
			const { authlet } = setup();
			const res = await handle(authlet, new Request(url));

			expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
			await expect(res.json()).resolves.toMatchObject({
				issuer: ISSUER,
				authorization_endpoint: `${ISSUER}/authorize`,
				token_endpoint: `${ISSUER}/token`,
				registration_endpoint: `${ISSUER}/register`,
				jwks_uri: `${ISSUER}/jwks`,
				code_challenge_methods_supported: ["S256"],
				token_endpoint_auth_methods_supported: ["none"],
			});
		});

		it.each([
			`${ISSUER}/.well-known/oauth-protected-resource`,
			"https://cms.example.com/.well-known/oauth-protected-resource/api/mcp",
		])("serves the protected resource metadata at %s", async (url) => {
			const { authlet } = setup();

			await expect(
				(await handle(authlet, new Request(url))).json(),
			).resolves.toEqual({
				resource: RESOURCE,
				authorization_servers: [ISSUER],
				bearer_methods_supported: ["header"],
			});
		});

		it.each(["openid-configuration", "oauth-protected-resource"])(
			"advertises the configured scopes in %s",
			async (path) => {
				const url = `${ISSUER}/.well-known/${path}`;
				const scoped = setup({ scopes: ["read", "write"] }).authlet;

				await expect(
					(await handle(scoped, new Request(url))).json(),
				).resolves.toMatchObject({ scopes_supported: ["read", "write"] });
				await expect(
					(await handle(setup().authlet, new Request(url))).json(),
				).resolves.not.toHaveProperty("scopes_supported");
			},
		);

		it("serves an empty key set", async () => {
			const { authlet } = setup();

			await expect(
				(await handle(authlet, new Request(`${ISSUER}/jwks`))).json(),
			).resolves.toEqual({ keys: [] });
		});

		it("answers CORS preflights and refuses other methods", async () => {
			const { authlet } = setup();
			const preflight = await handle(
				authlet,
				new Request(`${ISSUER}/token`, { method: "OPTIONS" }),
			);
			const wrongMethod = await handle(authlet, new Request(`${ISSUER}/token`));

			expect(preflight.status).toBe(204);
			expect(preflight.headers.get("Access-Control-Allow-Methods")).toBe(
				"POST, OPTIONS",
			);
			expect(wrongMethod.status).toBe(405);
		});

		it("leaves other requests to the app", async () => {
			const { authlet } = setup();

			await expect(authlet.handle(new Request(RESOURCE))).resolves.toBeNull();
		});
	});

	describe("challenge", () => {
		it("points to the resource metadata below the issuer", () => {
			const { authlet } = setup();
			const res = authlet.challenge(new Request(RESOURCE));

			expect(res.status).toBe(401);
			expect(res.headers.get("WWW-Authenticate")).toBe(
				`Bearer resource_metadata="${ISSUER}/.well-known/oauth-protected-resource"`,
			);
		});

		it("reports a rejected token", () => {
			const { authlet } = setup();
			const res = authlet.challenge(
				new Request(RESOURCE, { headers: { Authorization: "Bearer expired" } }),
			);

			expect(res.headers.get("WWW-Authenticate")).toMatch(
				/^Bearer error="invalid_token", /,
			);
		});

		it.each([
			["a host without scopes", undefined],
			["a host with scopes", ["read"]],
		])("asks for more scope with a 403 on %s", (_, scopes) => {
			const { authlet } = setup(scopes ? { scopes } : {});
			const res = authlet.challenge(new Request(RESOURCE), {
				scope: ["read", "write"],
			});

			expect(res.status).toBe(403);
			expect(res.headers.get("WWW-Authenticate")).toBe(
				`Bearer error="insufficient_scope", scope="read write", resource_metadata="${ISSUER}/.well-known/oauth-protected-resource"`,
			);
		});

		it("omits an empty scope and allows duplicates", () => {
			const { authlet } = setup();

			expect(
				authlet
					.challenge(new Request(RESOURCE), { scope: [] })
					.headers.get("WWW-Authenticate"),
			).not.toContain("scope=");
			expect(
				authlet
					.challenge(new Request(RESOURCE), { scope: ["a", "a"] })
					.headers.get("WWW-Authenticate"),
			).toContain('scope="a a"');
		});

		it("refuses a scope that isn't a scope token", () => {
			const { authlet } = setup();

			expect(() =>
				authlet.challenge(new Request(RESOURCE), { scope: ['x"y'] }),
			).toThrow(/got "x"y"/);
		});

		it("does not report an error for another scheme", () => {
			const { authlet } = setup();
			const res = authlet.challenge(
				new Request(RESOURCE, { headers: { Authorization: "Basic x" } }),
			);

			expect(res.headers.get("WWW-Authenticate")).not.toContain("error=");
		});
	});

	describe("authenticate", () => {
		const request = (authorization?: string) =>
			new Request(RESOURCE, {
				headers: authorization ? { Authorization: authorization } : {},
			});

		it.each(["Bearer t", "bearer t"])(
			"returns verify's result for %s",
			async (header) => {
				const { authlet } = setup();

				await expect(
					authlet.authenticate(request(header), (t) =>
						Promise.resolve(t === "t" ? { id: "u" } : null),
					),
				).resolves.toEqual({ id: "u" });
			},
		);

		it.each([[undefined], ["Basic x"]])(
			"answers %s with a challenge without error",
			async (header) => {
				const { authlet } = setup();
				const verify = vi.fn();
				const res = await authlet.authenticate(request(header), verify);

				expect((res as Response).status).toBe(401);
				expect((res as Response).headers.get("WWW-Authenticate")).not.toContain(
					"error=",
				);
				expect(verify).not.toHaveBeenCalled();
			},
		);

		it.each(["Bearer", "Bearer ", "Bearer a b", "Bearer a;b"])(
			"rejects %j without calling verify",
			async (header) => {
				const { authlet } = setup();
				const verify = vi.fn();
				const res = await authlet.authenticate(request(header), verify);

				expect((res as Response).headers.get("WWW-Authenticate")).toMatch(
					/^Bearer error="invalid_token", /,
				);
				expect(verify).not.toHaveBeenCalled();
			},
		);

		it("rejects a token verify refuses", async () => {
			const { authlet } = setup();
			const res = await authlet.authenticate(request("Bearer t"), () =>
				Promise.resolve(null),
			);

			expect((res as Response).headers.get("WWW-Authenticate")).toMatch(
				/^Bearer error="invalid_token", /,
			);
		});
	});

	describe("register", () => {
		it.each([
			[{ redirect_uris: ["javascript:alert(1)"] }, "invalid_redirect_uri"],
			[{ redirect_uris: [] }, "invalid_redirect_uri"],
			[{ client_name: "x" }, "invalid_redirect_uri"],
			["not an object", "invalid_client_metadata"],
		])("refuses %o", async (body, error) => {
			const { authlet } = setup();
			const res = await register(authlet, body);

			expect(res.status).toBe(400);
			await expect(res.json()).resolves.toEqual({ error });
		});

		it("refuses a body that isn't JSON", async () => {
			const { authlet } = setup();
			const res = await handle(
				authlet,
				new Request(`${ISSUER}/register`, { method: "POST", body: "{" }),
			);

			await expect(res.json()).resolves.toEqual({
				error: "invalid_client_metadata",
			});
		});

		it("refuses an oversized body", async () => {
			const { authlet } = setup();
			const res = await register(authlet, {
				redirect_uris: [REDIRECT_URI],
				client_name: "x".repeat(20_000),
			});

			await expect(res.json()).resolves.toEqual({
				error: "invalid_client_metadata",
			});
		});

		it("names an unnamed client", async () => {
			const { authlet } = setup();
			const res = await register(authlet, { redirect_uris: [REDIRECT_URI] });

			await expect(res.json()).resolves.toMatchObject({
				client_name: "An OAuth client",
			});
		});
	});

	describe("authorize", () => {
		it.each([
			["an unknown client", { client_id: "unknown" }],
			[
				"an unregistered redirect URI",
				{ redirect_uri: "https://evil.example.com/cb" },
			],
			["a missing code challenge", { code_challenge: "" }],
			["the plain challenge method", { code_challenge_method: "plain" }],
			["another response type", { response_type: "token" }],
			["another resource", { resource: "https://other.example.com/mcp" }],
			["an oversized state", { state: "x".repeat(1025) }],
		])("never redirects to the client for %s", async (_, overrides) => {
			const { authlet } = setup();
			const { client_id: clientId } = (await (
				await register(authlet)
			).json()) as {
				client_id: string;
			};
			const res = await handle(
				authlet,
				asUser(authorizeUrl(clientId, overrides), "alice"),
			);

			expect(res.headers.get("Location")).toBe("/consent?error=invalid_link");
		});

		it("fills in what a minimal request leaves out", async () => {
			const { authlet } = setup();
			const { client_id: clientId } = (await (
				await register(authlet)
			).json()) as {
				client_id: string;
			};
			const minimal = new URL(authorizeUrl(clientId));

			for (const name of ["redirect_uri", "resource", "state"]) {
				minimal.searchParams.delete(name);
			}

			const consent =
				location(
					await handle(authlet, asUser(minimal.href, "alice")),
				).searchParams.get("consent") ?? "";
			const decided = await authlet.decide(
				asUser("https://cms.example.com/consent", "alice", { method: "POST" }),
				{ consent, allow: false },
			);
			const callback = location(decided);

			expect(callback.origin + callback.pathname).toBe(REDIRECT_URI);
			expect(callback.searchParams.has("state")).toBe(false);
		});

		it("accepts a loopback redirect URI on another port", async () => {
			const { authlet } = setup();
			const { client_id: clientId } = (await (
				await register(authlet)
			).json()) as {
				client_id: string;
			};
			const res = await handle(
				authlet,
				asUser(
					authorizeUrl(clientId, {
						redirect_uri: "http://127.0.0.1:51234/callback",
					}),
					"alice",
				),
			);

			expect(res.headers.get("Location")).toMatch(/^\/consent\?consent=/);
		});

		it("treats a request with an Authorization header as signed out", async () => {
			const { authlet } = setup();
			const { client_id: clientId } = (await (
				await register(authlet)
			).json()) as {
				client_id: string;
			};
			const res = await handle(
				authlet,
				new Request(authorizeUrl(clientId), {
					headers: { Cookie: "session=alice", Authorization: "Bearer token" },
				}),
			);

			expect(location(res).pathname).toBe("/login");
		});
	});

	describe("decide", () => {
		it("refuses a cross-site submission", async () => {
			const { authlet } = setup();
			const { consent } = await authorizeCode(authlet);
			const res = await authlet.decide(
				new Request("https://cms.example.com/consent", {
					method: "POST",
					headers: { Cookie: "session=alice", "Sec-Fetch-Site": "cross-site" },
				}),
				{ consent, allow: false },
			);

			expect(res.status).toBe(403);
		});

		it("refuses a consent shown to another user", async () => {
			const { authlet } = setup();
			const { consent } = await authorizeCode(authlet);
			const res = await authlet.decide(
				asUser("https://cms.example.com/consent", "bob", { method: "POST" }),
				{ consent, allow: false },
			);

			expect(res.headers.get("Location")).toBe("/consent?error=expired");
			await expect(
				authlet.readConsent(
					asUser("https://cms.example.com/consent", "bob"),
					consent,
				),
			).resolves.toBeNull();
		});

		it.each([
			[
				"a framed submission",
				{ "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "same-origin" },
			],
			[
				"an old browser posting from another site",
				{ Origin: "https://evil.example.com" },
			],
		])("refuses %s", async (_, headers) => {
			const { authlet } = setup();
			const { consent } = await authorizeCode(authlet);
			const res = await authlet.decide(
				new Request("https://cms.example.com/consent", {
					method: "POST",
					headers: { Cookie: "session=alice", ...headers },
				}),
				{ consent, allow: false },
			);

			expect(res.status).toBe(403);
		});

		it.each([
			["from the request's origin", "http://10.0.0.5:3000"],
			["from the issuer's origin behind a proxy", "https://cms.example.com"],
		])("accepts an old browser posting %s", async (_, origin) => {
			const { authlet } = setup();
			const { consent } = await authorizeCode(authlet);
			const res = await authlet.decide(
				new Request("http://10.0.0.5:3000/consent", {
					method: "POST",
					headers: { Cookie: "session=alice", Origin: origin },
				}),
				{ consent, allow: false },
			);

			expect(res.status).toBe(303);
		});

		it("tells the client when the user denies", async () => {
			const { authlet } = setup();
			const { consent } = await authorizeCode(authlet);
			const res = await authlet.decide(
				asUser("https://cms.example.com/consent", "alice", { method: "POST" }),
				{ consent, allow: false },
			);
			const callback = location(res);

			expect(callback.searchParams.get("error")).toBe("access_denied");
			expect(callback.searchParams.get("state")).toBe("xyz");
		});

		it("sends a user the app refuses to the forbidden page", async () => {
			const { authlet } = setup({ refuse: true });
			const { decided } = await authorizeCode(authlet);

			expect(decided.headers.get("Location")).toBe("/consent?error=forbidden");
		});
	});

	describe("token", () => {
		it.each([
			[
				{
					code_verifier: "wrong-verifier-that-is-long-enough-to-be-valid-pkce",
				},
				"invalid_grant",
			],
			[{ client_id: "another-client" }, "invalid_grant"],
			[{ redirect_uri: "http://127.0.0.1:9999/other" }, "invalid_grant"],
			[{ resource: "https://other.example.com/mcp" }, "invalid_grant"],
			[{ code_verifier: "" }, "invalid_request"],
			[{ grant_type: "client_credentials" }, "unsupported_grant_type"],
			[{ grant_type: "" }, "invalid_request"],
		])("refuses a code exchange with %o", async (overrides, error) => {
			const { authlet } = setup();
			const { clientId, code } = await authorizeCode(authlet);
			const res = await tokenRequest(authlet, {
				grant_type: "authorization_code",
				client_id: clientId,
				code,
				code_verifier: VERIFIER,
				...overrides,
			});

			await expect(res.json()).resolves.toEqual({ error });
		});

		it("refuses an oversized body", async () => {
			const { authlet } = setup();
			const res = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: "x",
				refresh_token: "x".repeat(20_000),
			});

			await expect(res.json()).resolves.toEqual({ error: "invalid_request" });
		});

		it("refuses a refresh token presented by another client", async () => {
			const { authlet } = setup();
			const { clientId, code } = await authorizeCode(authlet);
			const tokens = (await (
				await tokenRequest(authlet, {
					grant_type: "authorization_code",
					client_id: clientId,
					code,
					code_verifier: VERIFIER,
				})
			).json()) as { refresh_token: string };
			const res = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: "another-client",
				refresh_token: tokens.refresh_token,
			});

			await expect(res.json()).resolves.toEqual({ error: "invalid_grant" });
		});
	});

	describe("client metadata documents", () => {
		const CLIENT_URL = "https://client.example.com/oauth/metadata.json";
		const DOCUMENT = {
			client_id: CLIENT_URL,
			client_name: "Metadata client",
			redirect_uris: [REDIRECT_URI],
		};

		/** A stub `fetchClientMetadata` answering every URL with `res`. */
		const serve = (res: () => Response | Promise<Response>) =>
			vi.fn((_url: string, _init: RequestInit) => Promise.resolve(res()));

		const consentFor = async (authlet: Authlet<Authorization, User>) =>
			location(
				await handle(authlet, asUser(authorizeUrl(CLIENT_URL), "alice")),
			).searchParams.get("consent") ?? "";

		it("advertises support only when enabled", async () => {
			const metadata = async (authlet: Authlet<Authorization, User>) =>
				(await (
					await handle(
						authlet,
						new Request(`${ISSUER}/.well-known/openid-configuration`),
					)
				).json()) as Record<string, unknown>;

			expect(await metadata(setup().authlet)).not.toHaveProperty(
				"client_id_metadata_document_supported",
			);
			expect(
				await metadata(
					setup({ fetchClientMetadata: serve(() => Response.json(DOCUMENT)) })
						.authlet,
				),
			).toMatchObject({ client_id_metadata_document_supported: true });
		});

		it("authorizes, issues and rotates tokens for a metadata client", async () => {
			const fetcher = serve(() => Response.json(DOCUMENT));
			const { authlet, store } = setup({ fetchClientMetadata: fetcher });
			const issue = vi.spyOn(store.hooks, "issue");
			const refresh = vi.spyOn(store.hooks, "refresh");
			const consent = await consentFor(authlet);
			const client = {
				id: CLIENT_URL,
				kind: "metadata",
				host: "client.example.com",
				name: "Metadata client",
				redirectUri: REDIRECT_URI,
			};

			expect(fetcher).toHaveBeenCalledOnce();
			expect(fetcher.mock.calls[0]?.[0]).toBe(CLIENT_URL);

			const init = fetcher.mock.calls[0]?.[1];

			expect(init?.redirect).toBe("manual");
			expect(new Headers(init?.headers).get("Accept")).toBe("application/json");
			expect(init?.signal).toBeInstanceOf(AbortSignal);
			await expect(
				authlet.readConsent(
					asUser("https://cms.example.com/consent", "alice"),
					consent,
				),
			).resolves.toMatchObject({ client });

			const decided = await authlet.decide(
				asUser("https://cms.example.com/consent", "alice", { method: "POST" }),
				{ consent, allow: true, authorization: { posts: ["read"] } },
			);

			expect(issue.mock.calls[0]?.[0].client).toEqual(client);

			const exchanged = (await (
				await tokenRequest(authlet, {
					grant_type: "authorization_code",
					client_id: CLIENT_URL,
					code: location(decided).searchParams.get("code") ?? "",
					code_verifier: VERIFIER,
				})
			).json()) as { refresh_token: string };
			const refreshed = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: CLIENT_URL,
				refresh_token: exchanged.refresh_token,
			});

			await expect(refreshed.json()).resolves.toMatchObject({
				access_token: "access-for-rt-2",
			});
			expect(refresh.mock.calls.map(([args]) => args.client)).toEqual([
				{ id: CLIENT_URL, kind: "metadata" },
				{ id: CLIENT_URL, kind: "metadata" },
			]);
			// Fetched at the authorization endpoint only.
			expect(fetcher).toHaveBeenCalledOnce();
		});

		it("refuses metadata clients without fetching when disabled", async () => {
			const fetchSpy = vi.spyOn(globalThis, "fetch");
			const { authlet } = setup();
			const res = await handle(
				authlet,
				asUser(authorizeUrl(CLIENT_URL), "alice"),
			);
			const token = await tokenRequest(authlet, {
				grant_type: "refresh_token",
				client_id: CLIENT_URL,
				refresh_token: "x",
			});

			expect(res.headers.get("Location")).toBe("/consent?error=invalid_link");
			await expect(token.json()).resolves.toEqual({ error: "invalid_client" });
			expect(fetchSpy).not.toHaveBeenCalled();
			fetchSpy.mockRestore();
		});

		it("refuses a code and a consent once disabled", async () => {
			const enabled = setup({
				fetchClientMetadata: serve(() => Response.json(DOCUMENT)),
			});
			const consent = await consentFor(enabled.authlet);
			const decided = await enabled.authlet.decide(
				asUser("https://cms.example.com/consent", "alice", { method: "POST" }),
				{ consent, allow: true, authorization: {} },
			);
			const { authlet } = setup();
			const token = await tokenRequest(authlet, {
				grant_type: "authorization_code",
				client_id: CLIENT_URL,
				code: location(decided).searchParams.get("code") ?? "",
				code_verifier: VERIFIER,
			});

			await expect(
				authlet.readConsent(
					asUser("https://cms.example.com/consent", "alice"),
					consent,
				),
			).resolves.toBeNull();
			await expect(token.json()).resolves.toEqual({ error: "invalid_client" });
		});

		it.each([
			"https://localhost/c",
			"https://127.0.0.1/c",
			"https://client.example.com",
			ISSUER,
		])("refuses %s without fetching", async (clientId) => {
			const fetcher = serve(() => Response.json(DOCUMENT));
			const { authlet } = setup({ fetchClientMetadata: fetcher });
			const res = await handle(
				authlet,
				asUser(authorizeUrl(clientId), "alice"),
			);

			expect(res.headers.get("Location")).toBe("/consent?error=invalid_link");
			expect(fetcher).not.toHaveBeenCalled();
		});

		it("sends a signed-out user to login without fetching", async () => {
			const fetcher = serve(() => Response.json(DOCUMENT));
			const { authlet } = setup({ fetchClientMetadata: fetcher });
			const res = await handle(authlet, new Request(authorizeUrl(CLIENT_URL)));

			expect(location(res).pathname).toBe("/login");
			expect(fetcher).not.toHaveBeenCalled();
		});

		const withProperty = (res: Response, name: string, value: unknown) =>
			Object.defineProperty(res, name, { value });

		it.each<[string, () => Response | Promise<Response>]>([
			[
				"a redirect",
				() =>
					new Response(null, {
						status: 302,
						headers: { Location: CLIENT_URL },
					}),
			],
			["a 404", () => new Response(null, { status: 404 })],
			[
				"HTML",
				() =>
					new Response(JSON.stringify(DOCUMENT), {
						headers: { "Content-Type": "text/html" },
					}),
			],
			[
				"JSON text sequences",
				() =>
					new Response(JSON.stringify(DOCUMENT), {
						headers: { "Content-Type": "application/json-seq" },
					}),
			],
			[
				"JSON that doesn't parse",
				() =>
					Response.json(DOCUMENT)
						.text()
						.then(
							(text) =>
								new Response(text.slice(1), {
									headers: { "Content-Type": "application/json" },
								}),
						),
			],
			[
				"a followed redirect",
				() => withProperty(Response.json(DOCUMENT), "redirected", true),
			],
			[
				"another URL",
				() =>
					withProperty(
						Response.json(DOCUMENT),
						"url",
						"https://evil.example/c",
					),
			],
			[
				"a body over 5 KB",
				() => Response.json({ ...DOCUMENT, padding: "x".repeat(5_120) }),
			],
			[
				"another client_id",
				() => Response.json({ ...DOCUMENT, client_id: `${CLIENT_URL}/` }),
			],
			[
				"an unlisted redirect URI",
				() =>
					Response.json({
						...DOCUMENT,
						redirect_uris: ["https://client.example.com/cb"],
					}),
			],
			["a failed fetch", () => Promise.reject(new TypeError("network"))],
		])("shows invalid_link for %s", async (_, res) => {
			const { authlet } = setup({ fetchClientMetadata: serve(res) });
			const authorized = await handle(
				authlet,
				asUser(authorizeUrl(CLIENT_URL), "alice"),
			);

			expect(authorized.headers.get("Location")).toBe(
				"/consent?error=invalid_link",
			);
		});

		describe("with fake timers", () => {
			beforeEach(() => {
				vi.useFakeTimers();
			});

			afterEach(() => {
				vi.useRealTimers();
			});

			it("gives up after 5 seconds on a fetch that ignores its signal", async () => {
				const { authlet } = setup({
					fetchClientMetadata: () =>
						new Promise<Response>((resolve) => {
							setTimeout(() => {
								resolve(Response.json(DOCUMENT));
							}, 10_000);
						}),
				});
				const pending = handle(
					authlet,
					asUser(authorizeUrl(CLIENT_URL), "alice"),
				);

				await vi.advanceTimersByTimeAsync(5_000);

				expect((await pending).headers.get("Location")).toBe(
					"/consent?error=invalid_link",
				);
			});

			it("clears its deadline after a fetch", async () => {
				const { authlet } = setup({
					fetchClientMetadata: serve(() => Response.json(DOCUMENT)),
				});

				await consentFor(authlet);

				expect(vi.getTimerCount()).toBe(0);
			});
		});
	});

	describe("scopes", () => {
		const SCOPES = ["read", "write"];
		const CONSENT_URL = "https://cms.example.com/consent";
		const sealer = createSealer(SECRET);

		/** Authorizes with the requested `scope`, decides with `granted` and redeems the code. */
		const grant = async (
			authlet: Authlet<Authorization, User>,
			scope?: string,
			granted?: readonly string[],
		) => {
			const { client_id: clientId } = (await (
				await register(authlet)
			).json()) as { client_id: string };
			const consent =
				location(
					await handle(
						authlet,
						asUser(
							authorizeUrl(clientId, scope === undefined ? {} : { scope }),
							"alice",
						),
					),
				).searchParams.get("consent") ?? "";
			const decided = await authlet.decide(
				asUser(CONSENT_URL, "alice", { method: "POST" }),
				{
					consent,
					allow: true,
					authorization: {},
					...(granted ? { scope: granted } : {}),
				},
			);
			const code = location(decided).searchParams.get("code") ?? "";
			const tokens = (await (
				await tokenRequest(authlet, {
					grant_type: "authorization_code",
					client_id: clientId,
					code,
					code_verifier: VERIFIER,
				})
			).json()) as Record<string, unknown> & { refresh_token: string };

			return { clientId, consent, code, tokens };
		};

		const refresh = async (
			authlet: Authlet<Authorization, User>,
			clientId: string,
			refreshToken: string,
			scope?: string,
		) =>
			(await (
				await tokenRequest(authlet, {
					grant_type: "refresh_token",
					client_id: clientId,
					refresh_token: refreshToken,
					...(scope === undefined ? {} : { scope }),
				})
			).json()) as Record<string, unknown> & { refresh_token: string };

		it("drops unknown scopes and keeps the grant within the request", async () => {
			const { authlet, store } = setup({ scopes: SCOPES });
			const issue = vi.spyOn(store.hooks, "issue");
			const { consent, tokens } = await grant(authlet, "read bogus", [
				"read",
				"write",
			]);

			await expect(
				authlet.readConsent(asUser(CONSENT_URL, "alice"), consent),
			).resolves.toMatchObject({ scope: ["read"] });
			expect(issue).toHaveBeenCalledWith(
				expect.objectContaining({ scope: ["read"] }),
			);
			expect(tokens["scope"]).toBe("read");
		});

		it("grants the requested scope by default", async () => {
			const { authlet } = setup({ scopes: SCOPES });

			expect((await grant(authlet, "write read")).tokens["scope"]).toBe(
				"read write",
			);
		});

		it("allows any configured scope when none was requested", async () => {
			const { authlet } = setup({ scopes: SCOPES });

			expect((await grant(authlet)).tokens["scope"]).toBe("");
			expect((await grant(authlet, undefined, ["write"])).tokens["scope"]).toBe(
				"write",
			);
		});

		it("narrows a refresh without changing the grant", async () => {
			const { authlet, store } = setup({ scopes: SCOPES });
			const hook = vi.spyOn(store.hooks, "refresh");
			const { clientId, tokens } = await grant(authlet, "read write");
			const narrowed = await refresh(
				authlet,
				clientId,
				tokens.refresh_token,
				"read",
			);

			expect(narrowed["scope"]).toBe("read");
			expect(hook).toHaveBeenLastCalledWith(
				expect.objectContaining({ scope: ["read"] }),
			);

			const plain = await refresh(authlet, clientId, narrowed.refresh_token);

			expect(plain["scope"]).toBe("read write");
			expect(hook).toHaveBeenLastCalledWith(
				expect.objectContaining({ scope: ["read", "write"] }),
			);
		});

		it("treats a blank scope parameter as absent", async () => {
			const { authlet, store } = setup({ scopes: SCOPES });
			const hook = vi.spyOn(store.hooks, "refresh");
			const { clientId, tokens } = await grant(authlet, "read write");

			expect(
				(await refresh(authlet, clientId, tokens.refresh_token, "  "))["scope"],
			).toBe("read write");
			expect(hook).toHaveBeenLastCalledWith(
				expect.objectContaining({ scope: ["read", "write"] }),
			);
		});

		it.each(["write", "read bogus"])(
			"refuses to widen a refresh to %j without using the token",
			async (scope) => {
				const { authlet, store } = setup({ scopes: SCOPES });
				const { clientId, tokens } = await grant(authlet, "read");
				const hook = vi.spyOn(store.hooks, "refresh");

				await expect(
					refresh(authlet, clientId, tokens.refresh_token, scope),
				).resolves.toEqual({ error: "invalid_scope" });
				expect(hook).not.toHaveBeenCalled();
				expect(
					(await refresh(authlet, clientId, tokens.refresh_token))["scope"],
				).toBe("read");
			},
		);

		it("checks the refresh token before the scope", async () => {
			const { authlet } = setup({ scopes: SCOPES });
			const { clientId, tokens } = await grant(authlet, "read");

			await expect(
				refresh(authlet, clientId, "forged", "admin"),
			).resolves.toEqual({ error: "invalid_grant" });
			await expect(
				refresh(authlet, "another-client", tokens.refresh_token, "admin"),
			).resolves.toEqual({ error: "invalid_grant" });
		});

		it("follows the configured scopes without losing the grant", async () => {
			const store = createStore();
			const full = setup({ scopes: SCOPES, store }).authlet;
			const narrow = setup({ scopes: ["read"], store }).authlet;
			const { clientId, tokens } = await grant(full, "read write");
			const narrowed = await refresh(narrow, clientId, tokens.refresh_token);

			expect(narrowed["scope"]).toBe("read");
			await expect(
				refresh(narrow, clientId, narrowed.refresh_token, "write"),
			).resolves.toEqual({ error: "invalid_scope" });
			expect(
				(await refresh(full, clientId, narrowed.refresh_token))["scope"],
			).toBe("read write");
		});

		it("keeps the grant while scopes are turned off", async () => {
			const store = createStore();
			const scoped = setup({ scopes: SCOPES, store }).authlet;
			const unscoped = setup({ store }).authlet;
			const hook = vi.spyOn(store.hooks, "refresh");
			const { clientId, tokens } = await grant(scoped, "read write");
			const off = await refresh(unscoped, clientId, tokens.refresh_token);

			expect(off).not.toHaveProperty("scope");
			expect(hook).toHaveBeenLastCalledWith(
				expect.objectContaining({ scope: undefined }),
			);
			expect(
				(await refresh(scoped, clientId, off.refresh_token))["scope"],
			).toBe("read write");
		});

		it("leaves a grant from before scopes to the app", async () => {
			const store = createStore();
			const scoped = setup({ scopes: SCOPES, store }).authlet;
			const unscoped = setup({ store }).authlet;
			const hook = vi.spyOn(store.hooks, "refresh");
			const { clientId, tokens } = await grant(unscoped, "read");

			await expect(
				refresh(scoped, clientId, tokens.refresh_token, "read"),
			).resolves.toEqual({ error: "invalid_scope" });

			const refreshed = await refresh(scoped, clientId, tokens.refresh_token);

			expect(refreshed).not.toHaveProperty("scope");
			expect(refreshed).toHaveProperty("access_token");
			expect(hook).toHaveBeenLastCalledWith(
				expect.objectContaining({ scope: undefined }),
			);
		});

		it("ignores scope entirely when scopes are off", async () => {
			const { authlet, store } = setup();
			const issue = vi.spyOn(store.hooks, "issue");
			const hook = vi.spyOn(store.hooks, "refresh");
			const { clientId, consent, code, tokens } = await grant(authlet, "read", [
				"read",
			]);

			await expect(
				authlet.readConsent(asUser(CONSENT_URL, "alice"), consent),
			).resolves.toMatchObject({ scope: [] });
			expect(issue).toHaveBeenCalledWith(
				expect.objectContaining({ scope: undefined }),
			);
			expect(tokens).not.toHaveProperty("scope");

			const sealed = await Promise.all([
				sealer.unseal({ issuer: ISSUER, type: "consent", value: consent }),
				sealer.unseal({ issuer: ISSUER, type: "code", value: code }),
				sealer.unseal({
					issuer: ISSUER,
					type: "refresh",
					value: tokens.refresh_token,
				}),
			]);

			for (const value of sealed) {
				expect(value).toBeDefined();
				expect(value).not.toHaveProperty("scope");
			}

			const refreshed = await refresh(
				authlet,
				clientId,
				tokens.refresh_token,
				"anything",
			);

			expect(refreshed).toHaveProperty("access_token");
			expect(refreshed).not.toHaveProperty("scope");
			expect(hook).toHaveBeenLastCalledWith(
				expect.objectContaining({ scope: undefined }),
			);
		});
	});

	describe("setup", () => {
		it("refuses a non-canonical resource at setup", () => {
			expect(() =>
				createAuthlet({
					...setupOptions(),
					resource: "https://cms.example.com/api/mcp/",
				}),
			).toThrow(/did you mean "https:\/\/cms\.example\.com\/api\/mcp"/);
		});

		it.each(["//evil.example.com/consent", "/\\evil.example.com", "consent"])(
			"refuses the relative consent page %s at setup",
			(consentPage) => {
				expect(() => createAuthlet({ ...setupOptions(), consentPage })).toThrow(
					/single "\/"/,
				);
			},
		);

		it.each([[['a"b']], [["a", "a"]]])(
			"refuses the scopes %j at setup",
			(scopes) => {
				expect(() => createAuthlet({ ...setupOptions(), scopes })).toThrow(
					/scope token|listed twice/,
				);
			},
		);

		it("accepts unset or empty scopes", () => {
			expect(() => createAuthlet(setupOptions())).not.toThrow();
			expect(() =>
				createAuthlet({ ...setupOptions(), scopes: [] }),
			).not.toThrow();
		});

		it("resolves the resource and issuer per request", async () => {
			const authlet = createAuthlet({
				...setupOptions(),
				resource: (req) => `https://${new URL(req.url).hostname}/mcp`,
				issuer: (req) => `https://${new URL(req.url).hostname}/auth`,
			});
			const res = await authlet.handle(
				new Request(
					"https://tenant.example.com/auth/.well-known/openid-configuration",
				),
			);

			await expect(res?.json()).resolves.toMatchObject({
				issuer: "https://tenant.example.com/auth",
			});
		});
	});
});

function setupOptions() {
	return {
		resource: RESOURCE,
		getUser: () => Promise.resolve(null),
		loginUrl: (returnTo: string) => returnTo,
		consentPage: "/consent",
		secret: SECRET,
		tokens: createStore().hooks,
	};
}
