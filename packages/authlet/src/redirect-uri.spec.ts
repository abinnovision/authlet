import { describe, expect, it } from "vitest";

import { isRegisteredRedirectUri, isValidRedirectUri } from "./redirect-uri.js";

describe("isValidRedirectUri", () => {
	it.each([
		"https://client.example.com/callback",
		"http://localhost:6274/callback",
		"http://127.0.0.1/callback",
		"http://[::1]:8080/callback",
		"cursor://anysphere.cursor-mcp/oauth/callback",
	])("accepts %s", (uri) => {
		expect(isValidRedirectUri(uri)).toBe(true);
	});

	it.each([
		"http://client.example.com/callback",
		"https://client.example.com/callback#fragment",
		"javascript:alert(1)",
		"data:text/html,hi",
		"vbscript:msgbox(1)",
		"blob:https://client.example.com/0b2c",
		"file:///etc/passwd",
		"about:blank",
		"view-source:https://client.example.com",
		"wss://client.example.com/callback",
		"intent://callback#Intent;scheme=x;end",
		"chrome://settings",
		"filesystem:https://client.example.com/temporary/x",
		"not a url",
		42,
	])("rejects %s", (uri) => {
		expect(isValidRedirectUri(uri)).toBe(false);
	});
});

describe("isRegisteredRedirectUri", () => {
	const registered = [
		"https://client.example.com/callback",
		"http://127.0.0.1:3000/callback",
	];

	it.each([
		"https://client.example.com/callback",
		"http://127.0.0.1:3000/callback",
		"http://127.0.0.1:51234/callback",
		"http://127.0.0.1/callback",
	])("accepts %s", (uri) => {
		expect(isRegisteredRedirectUri(uri, registered)).toBe(true);
	});

	it.each([
		"https://client.example.com:8443/callback",
		"https://client.example.com/other",
		"http://127.0.0.1:3000/other",
		"http://localhost:3000/callback",
		"not a url",
	])("rejects %s", (uri) => {
		expect(isRegisteredRedirectUri(uri, registered)).toBe(false);
	});
});
