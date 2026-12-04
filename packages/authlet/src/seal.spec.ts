import { afterEach, describe, expect, it, vi } from "vitest";

import { createSealer } from "./seal.js";

const SECRET = "a-test-secret-that-is-long-enough!";
const ISSUER = "https://cms.example.com/api/mcp/oauth";
const CLIENT = { name: "Cursor", redirectUris: ["cursor://callback"] };
const CODE = {
	clientId: "client",
	redirectUri: "cursor://callback",
	codeChallenge: "challenge",
	resource: "https://cms.example.com/api/mcp",
	refreshToken: "refresh",
};

describe("createSealer", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("round-trips data of the same type and issuer", async () => {
		const sealer = createSealer(SECRET);
		const value = await sealer.seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});

		await expect(
			sealer.unseal({ issuer: ISSUER, type: "client", value }),
		).resolves.toEqual(CLIENT);
	});

	it("refuses a value sealed as another type", async () => {
		const sealer = createSealer(SECRET);
		const value = await sealer.seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});

		await expect(
			sealer.unseal({ issuer: ISSUER, type: "code", value }),
		).resolves.toBeUndefined();
	});

	it("refuses a value sealed for another issuer", async () => {
		const sealer = createSealer(SECRET);
		const value = await sealer.seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});

		await expect(
			sealer.unseal({
				issuer: "https://other.example.com/oauth",
				type: "client",
				value,
			}),
		).resolves.toBeUndefined();
	});

	it("refuses a value sealed with another secret", async () => {
		const value = await createSealer(SECRET).seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});

		await expect(
			createSealer(`${SECRET}-other`).unseal({
				issuer: ISSUER,
				type: "client",
				value,
			}),
		).resolves.toBeUndefined();
	});

	it("refuses a tampered value", async () => {
		const sealer = createSealer(SECRET);
		const value = await sealer.seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});
		const tampered = value.slice(0, -2) + (value.endsWith("AA") ? "BB" : "AA");

		await expect(
			sealer.unseal({ issuer: ISSUER, type: "client", value: tampered }),
		).resolves.toBeUndefined();
	});

	it.each(["not.a.jwe", "plain", "", null, undefined])(
		"refuses the malformed value %o",
		async (value) => {
			await expect(
				createSealer(SECRET).unseal({ issuer: ISSUER, type: "client", value }),
			).resolves.toBeUndefined();
		},
	);

	it("expires a code after 60 seconds plus 5 seconds of clock tolerance", async () => {
		vi.useFakeTimers();
		const sealer = createSealer(SECRET);
		const value = await sealer.seal({
			issuer: ISSUER,
			type: "code",
			data: CODE,
		});

		vi.advanceTimersByTime(64_000);
		await expect(
			sealer.unseal({ issuer: ISSUER, type: "code", value }),
		).resolves.toEqual(CODE);

		vi.advanceTimersByTime(1_000);
		await expect(
			sealer.unseal({ issuer: ISSUER, type: "code", value }),
		).resolves.toBeUndefined();
	});

	it("accepts a 256-bit AES-GCM CryptoKey", async () => {
		const key = await crypto.subtle.generateKey(
			{ name: "AES-GCM", length: 256 },
			false,
			["encrypt", "decrypt"],
		);
		const sealer = createSealer(key);
		const value = await sealer.seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});

		await expect(
			sealer.unseal({ issuer: ISSUER, type: "client", value }),
		).resolves.toEqual(CLIENT);
	});

	it("seals with the first secret and unseals with any", async () => {
		const other = `${SECRET}-other`;
		const old = await createSealer(SECRET).seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});
		const rotated = createSealer([other, SECRET]);
		const value = await rotated.seal({
			issuer: ISSUER,
			type: "client",
			data: CLIENT,
		});

		await expect(
			rotated.unseal({ issuer: ISSUER, type: "client", value: old }),
		).resolves.toEqual(CLIENT);
		await expect(
			createSealer(other).unseal({ issuer: ISSUER, type: "client", value }),
		).resolves.toEqual(CLIENT);
		await expect(
			createSealer(SECRET).unseal({ issuer: ISSUER, type: "client", value }),
		).resolves.toBeUndefined();
	});

	it("rejects an empty secret list or a short secret in it", () => {
		expect(() => createSealer([])).toThrow(/empty/);
		expect(() => createSealer([SECRET, "short"])).toThrow(/at least 32/);
	});

	it("rejects a short secret at creation", () => {
		expect(() => createSealer("short")).toThrow(/at least 32/);
	});

	it("rejects a key that isn't for AES-GCM encryption", async () => {
		const key = await crypto.subtle.generateKey(
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);

		expect(() => createSealer(key)).toThrow(/AES-GCM/);
	});

	it("rejects a 128-bit AES-GCM key", async () => {
		const key = await crypto.subtle.generateKey(
			{ name: "AES-GCM", length: 128 },
			false,
			["encrypt", "decrypt"],
		);

		expect(() => createSealer(key)).toThrow(/256-bit/);
	});
});
