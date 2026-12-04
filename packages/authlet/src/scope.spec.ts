import { describe, expect, it } from "vitest";

import { assertScopes, parseScope } from "./scope.js";

describe("parseScope", () => {
	const allowed = ["read", "write"];

	it.each([
		["write read bogus read", ["read", "write"]],
		["  write   read ", ["read", "write"]],
		[["write", "bogus", "write"], ["write"]],
		["", []],
		[null, []],
		[undefined, []],
	])("parses %j", (value, expected) => {
		expect(parseScope(value, allowed)).toEqual(expected);
	});
});

describe("assertScopes", () => {
	it.each(["read", "repo:read", "https://api.example.com/x", "a!#[]~"])(
		"accepts %j",
		(value) => {
			expect(() => {
				assertScopes([value], false);
			}).not.toThrow();
		},
	);

	it.each(["", "a b", 'a"b', "a\\b", "café", "a\nb"])("rejects %j", (value) => {
		expect(() => {
			assertScopes([value], false);
		}).toThrow(/scope token/);
	});
	it("throws on a value that isn't a scope token", () => {
		expect(() => {
			assertScopes(["read", 'a"b'], false);
		}).toThrow(/got "a"b"/);
	});

	it("throws on a duplicate only when unique", () => {
		expect(() => {
			assertScopes(["a", "a"], true);
		}).toThrow(/"a" is listed twice/);
		expect(() => {
			assertScopes(["a", "a"], false);
		}).not.toThrow();
	});
});
