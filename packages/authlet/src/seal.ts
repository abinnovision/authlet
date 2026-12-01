/**
 * Authenticated encryption for the state authlet hands to clients instead of storing it:
 * client IDs, consent forms, authorization codes and refresh token wrappers.
 *
 * AES-256-GCM via WebCrypto. The `type` is bound as additional authenticated data, so a value
 * sealed as one kind (a client ID) never unseals as another (an authorization code).
 */
interface Sealer {
	seal: (
		type: string,
		data: unknown,
		expiresInSeconds?: number,
	) => Promise<string>;

	/** The sealed data, or `undefined` when the value is malformed, tampered, of another type or expired. */
	unseal: <T>(
		type: string,
		value: string | null | undefined,
	) => Promise<T | undefined>;
}

interface Envelope {
	data: unknown;
	exp?: number;
}

const VERSION = "v1.";
const IV_BYTES = 12;
const MIN_SECRET_LENGTH = 32;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toBase64Url = (bytes: Uint8Array): string =>
	btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");

const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> =>
	Uint8Array.from(
		atob(value.replaceAll("-", "+").replaceAll("_", "/")),
		(char) => char.charCodeAt(0),
	);

const deriveKey = async (secret: string): Promise<CryptoKey> => {
	const material = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		"HKDF",
		false,
		["deriveKey"],
	);

	return await crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: new Uint8Array(),
			info: encoder.encode("authlet/seal/v1"),
		},
		material,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
};

/**
 * Creates a sealer from a secret string (at least 32 characters, stretched with HKDF) or an
 * AES-GCM `CryptoKey` with the `encrypt` and `decrypt` usages.
 */
export const createSealer = (secret: string | CryptoKey): Sealer => {
	// Checked here, not in deriveKey, so a bad secret fails at setup instead of as an unhandled rejection.
	if (typeof secret === "string" && secret.length < MIN_SECRET_LENGTH) {
		throw new Error(
			`The authlet secret must be at least ${String(MIN_SECRET_LENGTH)} characters long.`,
		);
	}

	if (
		typeof secret !== "string" &&
		(secret.algorithm.name !== "AES-GCM" ||
			!secret.usages.includes("encrypt") ||
			!secret.usages.includes("decrypt"))
	) {
		throw new Error(
			"The authlet key must be an AES-GCM CryptoKey with the encrypt and decrypt usages.",
		);
	}

	const key =
		typeof secret === "string" ? deriveKey(secret) : Promise.resolve(secret);

	return {
		seal: async (type, data, expiresInSeconds) => {
			const envelope: Envelope =
				expiresInSeconds === undefined
					? { data }
					: { data, exp: Date.now() + expiresInSeconds * 1000 };
			const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
			const ciphertext = await crypto.subtle.encrypt(
				{ name: "AES-GCM", iv, additionalData: encoder.encode(type) },
				await key,
				encoder.encode(JSON.stringify(envelope)),
			);

			const sealed = new Uint8Array(IV_BYTES + ciphertext.byteLength);
			sealed.set(iv);
			sealed.set(new Uint8Array(ciphertext), IV_BYTES);

			return VERSION + toBase64Url(sealed);
		},

		unseal: async <T>(type: string, value: string | null | undefined) => {
			if (!value?.startsWith(VERSION)) {
				return undefined;
			}

			try {
				const sealed = fromBase64Url(value.slice(VERSION.length));
				const plaintext = await crypto.subtle.decrypt(
					{
						name: "AES-GCM",
						iv: sealed.subarray(0, IV_BYTES),
						additionalData: encoder.encode(type),
					},
					await key,
					sealed.subarray(IV_BYTES),
				);
				const envelope = JSON.parse(decoder.decode(plaintext)) as Envelope;

				return envelope.exp === undefined || envelope.exp > Date.now()
					? (envelope.data as T)
					: undefined;
			} catch {
				return undefined;
			}
		},
	};
};

export type { Sealer };
