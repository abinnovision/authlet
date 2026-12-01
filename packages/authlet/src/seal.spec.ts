import { afterEach, describe, expect, it, vi } from "vitest";

import { createSealer } from "./seal.js";

const SECRET = "a-test-secret-that-is-long-enough!";

describe("createSealer", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("round-trips data of the same type", async () => {
		const sealer = createSealer(SECRET);
		const sealed = await sealer.seal("client", { name: "Cursor" });

		await expect(sealer.unseal("client", sealed)).resolves.toEqual({
			name: "Cursor",
		});
	});

	it("refuses a value sealed as another type", async () => {
		const sealer = createSealer(SECRET);
		const sealed = await sealer.seal("client", { name: "Cursor" });

		await expect(sealer.unseal("code", sealed)).resolves.toBeUndefined();
	});

	it("refuses a value sealed with another secret", async () => {
		const sealed = await createSealer(SECRET).seal("client", {});

		await expect(
			createSealer(`${SECRET}-other`).unseal("client", sealed),
		).resolves.toBeUndefined();
	});

	it("refuses a tampered value", async () => {
		const sealer = createSealer(SECRET);
		const sealed = await sealer.seal("client", { name: "Cursor" });
		const tampered =
			sealed.slice(0, -2) + (sealed.endsWith("AA") ? "BB" : "AA");

		await expect(sealer.unseal("client", tampered)).resolves.toBeUndefined();
	});

	it("refuses malformed and missing values", async () => {
		const sealer = createSealer(SECRET);

		await expect(
			sealer.unseal("client", "v1.not base64"),
		).resolves.toBeUndefined();
		await expect(sealer.unseal("client", "plain")).resolves.toBeUndefined();
		await expect(sealer.unseal("client", null)).resolves.toBeUndefined();
	});

	it("refuses an expired value", async () => {
		vi.useFakeTimers();
		const sealer = createSealer(SECRET);
		const sealed = await sealer.seal("code", { a: 1 }, 60);

		vi.advanceTimersByTime(59_000);
		await expect(sealer.unseal("code", sealed)).resolves.toEqual({ a: 1 });

		vi.advanceTimersByTime(1_000);
		await expect(sealer.unseal("code", sealed)).resolves.toBeUndefined();
	});

	it("accepts an AES-GCM CryptoKey", async () => {
		const key = await crypto.subtle.generateKey(
			{ name: "AES-GCM", length: 256 },
			false,
			["encrypt", "decrypt"],
		);
		const sealer = createSealer(key);

		await expect(
			sealer.unseal("client", await sealer.seal("client", "x")),
		).resolves.toBe("x");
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
});
