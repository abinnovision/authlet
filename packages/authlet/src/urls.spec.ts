import { describe, expect, it } from "vitest";

import { deriveUrls, matchEndpoint } from "./urls.js";

describe("deriveUrls", () => {
	it("defaults the issuer below the resource and builds every URL from it", () => {
		expect(deriveUrls({ resource: "https://cms.example.com/api/mcp" })).toEqual(
			{
				issuer: "https://cms.example.com/api/mcp/oauth",
				resource: "https://cms.example.com/api/mcp",
				authorizationEndpoint:
					"https://cms.example.com/api/mcp/oauth/authorize",
				tokenEndpoint: "https://cms.example.com/api/mcp/oauth/token",
				registrationEndpoint: "https://cms.example.com/api/mcp/oauth/register",
				revocationEndpoint: "https://cms.example.com/api/mcp/oauth/revoke",
				jwksUri: "https://cms.example.com/api/mcp/oauth/jwks",
				resourceMetadata:
					"https://cms.example.com/api/mcp/oauth/.well-known/oauth-protected-resource",
			},
		);
	});

	it("accepts an issuer without a path", () => {
		const urls = deriveUrls({
			resource: "https://cms.example.com/api/mcp",
			issuer: "https://auth.example.com",
		});

		expect(urls.issuer).toBe("https://auth.example.com");
		expect(urls.tokenEndpoint).toBe("https://auth.example.com/token");
	});

	it("allows http only to loopback hosts", () => {
		expect(deriveUrls({ resource: "http://localhost:3000/mcp" }).issuer).toBe(
			"http://localhost:3000/mcp/oauth",
		);
		expect(() =>
			deriveUrls({ resource: "http://cms.example.com/mcp" }),
		).toThrow(/resource/);
	});

	it.each([
		"https://cms.example.com/mcp?tenant=a",
		"https://cms.example.com/mcp#x",
		"https://cms.example.com/mcp/",
		"https://cms.example.com/",
		"https://user:pw@cms.example.com/mcp",
		"https://CMS.example.com/mcp",
		"https://cms.example.com:443/mcp",
		"https://cms.example.com/a/../mcp",
		"https://cms.example.com/mcp?",
		"https://cms.example.com/mcp#",
		"/api/mcp",
	])("rejects the resource %s", (resource) => {
		expect(() => deriveUrls({ resource })).toThrow(/resource/);
	});

	it("rejects an invalid issuer", () => {
		expect(() =>
			deriveUrls({
				resource: "https://cms.example.com/mcp",
				issuer: "ftp://x",
			}),
		).toThrow(/issuer/);
	});
});

describe("matchEndpoint", () => {
	const urls = deriveUrls({ resource: "https://cms.example.com/api/mcp" });

	it.each([
		[
			"https://cms.example.com/api/mcp/oauth/authorize?client_id=x",
			"authorize",
		],
		["https://cms.example.com/api/mcp/oauth/token", "token"],
		["https://cms.example.com/api/mcp/oauth/register", "register"],
		["https://cms.example.com/api/mcp/oauth/jwks", "jwks"],
		// Below the base path: no root route needed.
		[
			"https://cms.example.com/api/mcp/oauth/.well-known/openid-configuration",
			"authorizationServerMetadata",
		],
		[
			"https://cms.example.com/api/mcp/oauth/.well-known/oauth-protected-resource",
			"resourceMetadata",
		],
		// Root-level well-known paths, for hosts that route them here.
		[
			"https://cms.example.com/.well-known/oauth-authorization-server/api/mcp/oauth",
			"authorizationServerMetadata",
		],
		[
			"https://cms.example.com/.well-known/openid-configuration/api/mcp/oauth",
			"authorizationServerMetadata",
		],
		[
			"https://cms.example.com/.well-known/oauth-protected-resource/api/mcp",
			"resourceMetadata",
		],
	])("matches %s as %s", (url, endpoint) => {
		expect(matchEndpoint(url, urls)).toBe(endpoint);
	});

	it.each([
		"https://cms.example.com/api/mcp",
		"https://cms.example.com/api/mcp/oauth",
		"https://cms.example.com/api/mcp/oauth/token/",
		"https://cms.example.com/.well-known/oauth-authorization-server",
	])("ignores %s", (url) => {
		expect(matchEndpoint(url, urls)).toBeNull();
	});

	it("matches behind a TLS-terminating proxy, where the request URL is internal", () => {
		expect(
			matchEndpoint("http://10.0.0.5:3000/api/mcp/oauth/token", urls),
		).toBe("token");
	});

	it("matches root-level discovery for an issuer without a path", () => {
		const rootUrls = deriveUrls({
			resource: "https://cms.example.com/mcp",
			issuer: "https://auth.example.com",
		});

		expect(
			matchEndpoint(
				"https://auth.example.com/.well-known/oauth-authorization-server",
				rootUrls,
			),
		).toBe("authorizationServerMetadata");
	});
});
