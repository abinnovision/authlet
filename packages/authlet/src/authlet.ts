import { resolve } from "./context.js";
import { authorize } from "./endpoints/authorize.js";
import { decide, readConsent } from "./endpoints/consent.js";
import {
	authorizationServerMetadata,
	jwks,
	resourceMetadata,
} from "./endpoints/metadata.js";
import { register } from "./endpoints/register.js";
import { token } from "./endpoints/token.js";
import { methodNotAllowed, preflight, withParams } from "./http.js";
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

interface Route<TGrant, TUser extends AuthletUser> {
	method: "GET" | "POST";

	/** Called from browsers by clients such as MCP Inspector, so CORS preflights are answered. */
	cors: boolean;
	run: (ctx: Context<TGrant, TUser>) => Promise<Response> | Response;
}

const createAuthlet: CreateAuthlet = <TGrant, TUser extends AuthletUser>(
	options: AuthletOptions<TGrant, TUser>,
): Authlet<TGrant, TUser> => {
	const sealer = createSealer(options.secret);

	const contextFor = (req: Request): Context<TGrant, TUser> => ({
		req,
		sealer,
		options,
		urls: deriveUrls({
			resource: resolve(options.resource, req),
			...(options.issuer === undefined
				? {}
				: { issuer: resolve(options.issuer, req) }),
		}),
	});

	// Fixed URLs are checked at setup; functions only when a request resolves them.
	if (
		typeof options.resource === "string" &&
		typeof options.issuer !== "function"
	) {
		deriveUrls({
			resource: options.resource,
			...(options.issuer === undefined ? {} : { issuer: options.issuer }),
		});
	}

	// A fixed consent page is checked at setup: a relative one must start with a single "/".
	if (typeof options.consentPage === "string") {
		withParams(options.consentPage, {});
	}

	const routes: Record<AuthletEndpoint, Route<TGrant, TUser>> = {
		authorize: { method: "GET", cors: false, run: authorize },
		token: { method: "POST", cors: true, run: token },
		register: { method: "POST", cors: true, run: register },
		jwks: { method: "GET", cors: true, run: jwks },
		authorizationServerMetadata: {
			method: "GET",
			cors: true,
			run: ({ urls }) => authorizationServerMetadata(urls),
		},
		resourceMetadata: {
			method: "GET",
			cors: true,
			run: ({ urls }) => resourceMetadata(urls),
		},
	};

	return {
		handle: async (req) => {
			const ctx = contextFor(req);
			const endpoint = matchEndpoint(req.url, ctx.urls);

			if (!endpoint) {
				return null;
			}

			const route = routes[endpoint];

			if (route.cors && req.method === "OPTIONS") {
				return preflight(route.method);
			}

			if (req.method !== route.method) {
				return methodNotAllowed(route.method);
			}

			return await route.run(ctx);
		},

		challenge: (req) => {
			const { urls } = contextFor(req);
			const params = [`resource_metadata="${urls.resourceMetadata}"`];

			// RFC 6750 section 3.1: a request that sent a token learns it was rejected.
			if (req.headers.has("Authorization")) {
				params.unshift('error="invalid_token"');
			}

			return new Response(null, {
				status: 401,
				headers: { "WWW-Authenticate": `Bearer ${params.join(", ")}` },
			});
		},

		readConsent: async (req, consent) =>
			await readConsent(contextFor(req), consent),

		decide: async (req, args) => await decide(contextFor(req), args),
	};
};

export { createAuthlet };
