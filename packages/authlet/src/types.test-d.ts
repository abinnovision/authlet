/*
 * Type-level check of the interface against its first consumer, payloadcms-mcpx: a capability
 * matrix as the grant, picked on the consent page. Compiled by `typecheck`, never executed.
 */
import type { Authlet, Consent, CreateAuthlet, IssuedTokens } from "./types.js";

type Capabilities = Record<string, ("read" | "write")[]>;

declare const createAuthlet: CreateAuthlet;
declare const sessionUser: (req: Request) => Promise<{ id: string } | null>;
declare const mint: (
	userId: string,
	grant: Capabilities,
) => Promise<IssuedTokens>;
declare const rotate: (
	refreshToken: string,
	reuseInterval?: number,
) => Promise<IssuedTokens | null>;
declare const parseCapabilities: (form: FormData) => Capabilities;

const authlet = createAuthlet<Capabilities>({
	resource: (req) => `${new URL(req.url).origin}/api/mcp`,
	getUser: sessionUser,
	loginUrl: (returnTo) =>
		`/admin/login?redirect=${encodeURIComponent(returnTo)}`,
	consentPage: "/admin/mcp/authorize",
	secret: "a-secret-of-at-least-32-characters",
	tokens: {
		issue: async ({ user, grant }) => await mint(user.id, grant),
		refresh: async ({ refreshToken, reuseInterval }) =>
			await rotate(refreshToken, reuseInterval),
	},
});

authlet satisfies Authlet<Capabilities>;
void (authlet.readConsent satisfies (
	req: Request,
	consent: string,
) => Promise<Consent | null>);

// The consent form's POST handler in the app: the grant comes from the app's own form fields.
const consentPost = async (req: Request): Promise<Response> => {
	const form = await req.formData();
	const consent = form.get("consent");

	if (typeof consent !== "string") {
		return new Response(null, { status: 400 });
	}

	const grant =
		form.get("decision") === "allow" ? parseCapabilities(form) : null;

	return await authlet.decide(req, { consent, grant });
};

void authlet.decide(new Request("https://cms.example.com"), {
	consent: "",
	// @ts-expect-error The grant must be the app's grant type.
	grant: ["read"],
});

export { consentPost };
