import { resolve } from "./context.js";
import { authorize } from "./endpoints/authorize.js";
import { decide, readConsent } from "./endpoints/consent.js";
import {
	authorizationServerMetadata,
	jwks,
	resourceMetadata,
} from "./endpoints/metadata.js";
import { register } from "./endpoints/register.js";
import { revoke } from "./endpoints/revoke.js";
import { token } from "./endpoints/token.js";
import { methodNotAllowed, preflight, withParams } from "./http.js";
import { assertScopes } from "./scope.js";
import { createSealer } from "./seal.js";
import { deriveUrls, matchEndpoint } from "./urls.js";

import type { Context } from "./context.js";
import type {
	Authlet,
	AuthletOptions,
	AuthletUser,
	CreateAuthlet,
} from "./types.js";
import type { AuthletEndpoint } from "./urls.js";

interface Route<TAuthorization, TUser extends AuthletUser> {
	method: "GET" | "POST";

	/** Called from browser-based clients (MCP Inspector, single-page apps), so CORS preflights are answered. */
	cors: boolean;
	run: (ctx: Context<TAuthorization, TUser>) => Promise<Response> | Response;
}

// RFC 6750 section 2.1 b64token.
const BEARER = /^Bearer +([\w.~+/-]+=*)$/i;

const createAuthlet: CreateAuthlet = <
	TAuthorization,
	TUser extends AuthletUser,
>(
	options: AuthletOptions<TAuthorization, TUser>,
): Authlet<TAuthorization, TUser> => {
	const sealer = createSealer(options.secret);

	const contextFor = (req: Request): Context<TAuthorization, TUser> => ({
		req,
		sealer,
		options,
		urls: deriveUrls({
			resource: resolve(options.resource, req),
			issuer: options.issuer && resolve(options.issuer, req),
		}),
	});

	// Fixed URLs are checked at setup; functions only when a request resolves them.
	if (
		typeof options.resource === "string" &&
		typeof options.issuer !== "function"
	) {
		deriveUrls({ resource: options.resource, issuer: options.issuer });
	}

	// A fixed consent page is checked at setup: a relative one must start with a single "/".
	if (typeof options.consentPage === "string") {
		withParams(options.consentPage, {});
	}

	if (options.scopes) {
		assertScopes(options.scopes, true);
	}

	const routes: Partial<Record<AuthletEndpoint, Route<TAuthorization, TUser>>> =
		{
			authorize: { method: "GET", cors: false, run: authorize },
			token: { method: "POST", cors: true, run: token },
			register: { method: "POST", cors: true, run: register },
			...(options.tokens.revoke
				? { revoke: { method: "POST", cors: true, run: revoke } }
				: {}),
			jwks: { method: "GET", cors: true, run: jwks },
			authorizationServerMetadata: {
				method: "GET",
				cors: true,
				run: ({ urls }) => authorizationServerMetadata(urls, options),
			},
			resourceMetadata: {
				method: "GET",
				cors: true,
				run: ({ urls }) => resourceMetadata(urls, options.scopes),
			},
		};

	const challenge = (
		req: Request,
		challengeOptions?: { scope: readonly string[] },
	): Response => {
		const { urls } = contextFor(req);
		const params = [`resource_metadata="${urls.resourceMetadata}"`];

		// RFC 6750 section 3.1: a token without the scopes the request needs.
		if (challengeOptions?.scope !== undefined) {
			const { scope } = challengeOptions;

			// Also keeps quotes and separators out of the header.
			assertScopes(scope, false);

			return new Response(null, {
				status: 403,
				headers: {
					"WWW-Authenticate": `Bearer ${[
						'error="insufficient_scope"',
						...(scope.length ? [`scope="${scope.join(" ")}"`] : []),
						...params,
					].join(", ")}`,
				},
			});
		}

		// RFC 6750 section 3.1: a request that sent a bearer token learns it was rejected.
		if (/^bearer\b/i.test(req.headers.get("Authorization") ?? "")) {
			params.unshift('error="invalid_token"');
		}

		return new Response(null, {
			status: 401,
			headers: { "WWW-Authenticate": `Bearer ${params.join(", ")}` },
		});
	};

	return {
		handle: async (req) => {
			const ctx = contextFor(req);
			const endpoint = matchEndpoint(req.url, ctx.urls);
			const route = endpoint && routes[endpoint];

			if (!route) {
				return null;
			}

			if (route.cors && req.method === "OPTIONS") {
				return preflight(route.method);
			}

			if (req.method !== route.method) {
				return methodNotAllowed(route.method);
			}

			return await route.run(ctx);
		},

		challenge,

		authenticate: async (req, verify) => {
			// A malformed or empty Bearer header gets invalid_token, not RFC 6750's 400 invalid_request.
			const token = BEARER.exec(req.headers.get("Authorization") ?? "")?.[1];

			return (token ? await verify(token) : null) ?? challenge(req);
		},

		readConsent: async (req, consent) =>
			await readConsent(contextFor(req), consent),

		decide: async (req, args) => await decide(contextFor(req), args),
	};
};

export { createAuthlet };
