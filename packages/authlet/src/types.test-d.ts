/*
 * Type-level check of the interface against its first consumer, payloadcms-mcpx: a capability
 * matrix as the authorization, picked on the consent page, and a Payload user from one of several
 * auth collections. Compiled by `typecheck`, never executed.
 */
import { createAuthlet } from "./authlet.js";

import type {
	Authlet,
	Consent,
	IssuedRefreshToken,
	IssuedTokens,
} from "./types.js";

type Capabilities = Record<string, ("read" | "write")[]>;

interface McpUser {
	id: string;
	collection: string;
}

declare const sessionUser: (req: Request) => Promise<McpUser | null>;
declare const mint: (
	user: McpUser,
	authorization: Capabilities,
) => Promise<IssuedRefreshToken | null>;
declare const rotate: (
	refreshToken: string,
	singleUse: boolean,
) => Promise<IssuedTokens | null>;
declare const publicUrl: (path: string) => string;
declare const parseCapabilities: (form: FormData) => Capabilities;

const authlet = createAuthlet<Capabilities, McpUser>({
	// From trusted configuration, never from the request's Host header.
	resource: () => publicUrl("/api/mcp"),
	getUser: sessionUser,
	loginUrl: (returnTo) =>
		`/admin/login?redirect=${encodeURIComponent(returnTo)}`,
	consentPage: "/admin/mcp/authorize",
	secret: "a-secret-of-at-least-32-characters",
	tokens: {
		issue: async ({ user, authorization }) => await mint(user, authorization),
		refresh: async ({ refreshToken, grantType }) =>
			await rotate(refreshToken, grantType === "authorization_code"),
	},
});

authlet satisfies Authlet<Capabilities, McpUser>;
void (authlet.readConsent satisfies (
	req: Request,
	consent: string,
) => Promise<Consent<McpUser> | null>);

// The consent form's POST handler in the app: the authorization comes from the app's own form fields.
const consentPost = async (req: Request): Promise<Response> => {
	const form = await req.formData();
	const consent = form.get("consent");

	if (typeof consent !== "string") {
		return new Response(null, { status: 400 });
	}

	return await authlet.decide(
		req,
		form.get("decision") === "allow"
			? { consent, allow: true, authorization: parseCapabilities(form) }
			: { consent, allow: false },
	);
};

void authlet.decide(new Request("https://cms.example.com"), {
	consent: "",
	allow: true,
	// @ts-expect-error The authorization must be the app's type.
	authorization: ["read"],
});

// @ts-expect-error Allowing requires an authorization.
void authlet.decide(new Request("https://cms.example.com"), {
	consent: "",
	allow: true,
});

// The default user type still works for apps that only have an `id`.
createAuthlet<Capabilities>({
	resource: "https://cms.example.com/api/mcp",
	getUser: async () => await Promise.resolve({ id: "users:1" }),
	loginUrl: (returnTo) => returnTo,
	consentPage: "/consent",
	secret: "a-secret-of-at-least-32-characters",
	fetchClientMetadata: fetch,
	tokens: {
		// @ts-expect-error Without an explicit TUser, `issue` only sees `id`.
		issue: async ({ user }) => await mint(user, {}),
		refresh: async ({ refreshToken }) => await rotate(refreshToken, false),
	},
}) satisfies Authlet<Capabilities>;

// The resource route: a `Response` is returned as is, and the rest is the verifier's type.
const resourceRoute = async (req: Request): Promise<Response> => {
	const auth = await authlet.authenticate(req, (token) =>
		Promise.resolve(token ? { userId: token } : null),
	);

	if (auth instanceof Response) {
		return auth;
	}

	auth.userId satisfies string;

	return new Response(auth.userId);
};

void authlet.authenticate(new Request("https://cms.example.com"), () =>
	// @ts-expect-error `verify` must resolve to an object or `null`.
	Promise.resolve("token"),
);

// Only metadata clients have a host, the identity the consent page shows for them.
const clientIdentity = (consent: Consent<McpUser>): string => {
	if (consent.client.kind === "metadata") {
		return consent.client.host;
	}

	// @ts-expect-error A registered client has no host.
	void consent.client.host;

	return consent.client.name;
};

export { clientIdentity, consentPost, resourceRoute };
