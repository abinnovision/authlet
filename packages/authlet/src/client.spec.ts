import { describe, expect, it, vi } from "vitest";

import { parseClientIdUrl, parseClientMetadata } from "./client.js";
import { readBody } from "./http.js";

const ISSUER = "https://cms.example.com/api/mcp/oauth";
const CLIENT_ID = "https://app.example.com/client.json";

// The example from the MCP authorization spec.
const DOCUMENT = {
	client_id: CLIENT_ID,
	client_name: "Example MCP Client",
	client_uri: "https://app.example.com",
	logo_uri: "https://app.example.com/logo.png",
	redirect_uris: [
		"http://127.0.0.1:3000/callback",
		"http://localhost:3000/callback",
	],
	grant_types: ["authorization_code"],
	response_types: ["code"],
	token_endpoint_auth_method: "none",
};

describe("parseClientIdUrl", () => {
	it.each([
		CLIENT_ID,
		"https://app.example.com:8443/c",
		"https://app.example.com/c?v=1",
	])("accepts %s", (id) => {
		expect(parseClientIdUrl(id, ISSUER)?.href).toBe(id);
	});

	it.each([
		"http://app.example.com/c",
		"https://app.example.com",
		"https://app.example.com/",
		"https://user:pass@app.example.com/c",
		"https://app.example.com/c#x",
		"https://app.example.com/c#",
		"https://app.example.com/a/../c",
		"https://app.example.com:443/c",
		"https://APP.example.com/c",
		"https://127.0.0.1/c",
		"https://[::1]/c",
		"https://localhost/c",
		"https://localhost./c",
		"https://a.localhost/c",
		"https://a.localhost./c",
		"https://localhost../c",
		"https://a.localhost../c",
		ISSUER,
		`https://app.example.com/${"x".repeat(2048)}`,
	])("refuses %s", (id) => {
		expect(parseClientIdUrl(id, ISSUER)).toBeNull();
	});
});

describe("parseClientMetadata", () => {
	it("accepts the MCP spec example", () => {
		expect(parseClientMetadata(DOCUMENT, CLIENT_ID)).toEqual({
			name: "Example MCP Client",
			redirectUris: DOCUMENT.redirect_uris,
		});
	});

	it("accepts more redirect URIs than registration does", () => {
		const redirectUris = Array.from(
			{ length: 11 },
			(_, i) => `https://app.example.com/cb/${String(i)}`,
		);

		expect(
			parseClientMetadata(
				{ client_id: CLIENT_ID, redirect_uris: redirectUris },
				CLIENT_ID,
			),
		).toEqual({ name: "An OAuth client", redirectUris });
	});

	it.each([
		["another client_id", { client_id: `${CLIENT_ID}/` }],
		["no redirect_uris", { redirect_uris: undefined }],
		["empty redirect_uris", { redirect_uris: [] }],
		["an invalid redirect URI", { redirect_uris: ["javascript:alert(1)"] }],
		["a client_secret", { client_secret: "s" }],
		["client_secret_expires_at", { client_secret_expires_at: 0 }],
		[
			"client_secret_basic",
			{ token_endpoint_auth_method: "client_secret_basic" },
		],
		[
			"auth methods without none",
			{ token_endpoint_auth_methods_supported: ["private_key_jwt"] },
		],
		["another grant type", { grant_types: ["client_credentials"] }],
		["another response type", { response_types: ["token"] }],
	])("refuses %s", (_, overrides) => {
		expect(
			parseClientMetadata({ ...DOCUMENT, ...overrides }, CLIENT_ID),
		).toBeNull();
	});

	it.each([null, "document", [DOCUMENT]])("refuses %j", (doc) => {
		expect(parseClientMetadata(doc, CLIENT_ID)).toBeNull();
	});
});

describe("readBody", () => {
	it("reads a missing body as empty", async () => {
		await expect(readBody(new Response(null))).resolves.toBe("");
	});

	it("counts bytes, not characters", async () => {
		await expect(readBody(new Response("éé"), 4)).resolves.toBe("éé");
		await expect(readBody(new Response("éé"), 3)).resolves.toBeNull();
	});

	it("cancels a stream past the cap", async () => {
		const cancel = vi.fn();
		const body = new ReadableStream<Uint8Array>({
			pull: (controller) => {
				controller.enqueue(new Uint8Array(1024));
			},
			cancel,
		});

		await expect(readBody(new Response(body), 2048)).resolves.toBeNull();
		expect(cancel).toHaveBeenCalled();
	});
});
