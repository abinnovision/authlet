import { describe, expect, it } from "vitest";

import { isCodeChallenge, verifyCodeChallenge } from "./pkce.js";

// RFC 7636 appendix B.
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

describe("verifyCodeChallenge", () => {
	it("accepts the verifier from RFC 7636 appendix B", async () => {
		await expect(verifyCodeChallenge(VERIFIER, CHALLENGE)).resolves.toBe(true);
	});

	it("rejects another verifier", async () => {
		await expect(
			verifyCodeChallenge(`${VERIFIER.slice(0, -1)}A`, CHALLENGE),
		).resolves.toBe(false);
	});

	it.each(["short", `${VERIFIER}!`, "a".repeat(129)])(
		"rejects the malformed verifier %s",
		async (verifier) => {
			await expect(verifyCodeChallenge(verifier, CHALLENGE)).resolves.toBe(
				false,
			);
		},
	);
});

describe("isCodeChallenge", () => {
	it("accepts an S256 challenge", () => {
		expect(isCodeChallenge(CHALLENGE)).toBe(true);
	});

	it.each(["plain-verifier", `${CHALLENGE}=`, ""])("rejects %s", (value) => {
		expect(isCodeChallenge(value)).toBe(false);
	});
});
