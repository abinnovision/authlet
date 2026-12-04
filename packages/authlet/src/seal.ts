import { EncryptJWT, jwtDecrypt } from "jose";

/**
 * Everything authlet hands to clients and browsers instead of storing it, keyed by seal type.
 * This is the complete list of state that leaves the server, encrypted.
 */
interface SealedValues {
	/** The `client_id` from dynamic registration (RFC 7591). */
	client: { name: string; redirectUris: string[] };

	/** The pending authorization behind `consentPage?consent=`. Holds the user ID, never the user. */
	consent: {
		clientId: string;
		redirectUri: string;
		codeChallenge: string;
		state?: string;
		resource: string;
		userId: string;

		/** The metadata document's client name, so the consent page needs no second fetch. */
		clientName?: string;

		/** Requested scope within `scopes`. Present on scoped hosts, even empty. */
		scope?: string[];
	};

	/** The authorization code, carrying the refresh token the app issued on consent. */
	code: {
		clientId: string;
		redirectUri: string;
		codeChallenge: string;
		resource: string;
		refreshToken: string;

		/** Granted scope. Present on scoped hosts, even empty. */
		scope?: string[];
	};

	/** The `refresh_token` handed to the client, wrapping the app's own refresh token. */
	refresh: {
		clientId: string;
		resource: string;
		refreshToken: string;

		/** Granted scope, resealed unchanged on every rotation. Absent: no scoped grant. */
		scope?: string[];
	};
}

type SealType = keyof SealedValues;

/** Seconds each value stays valid, or `undefined` for values that live as long as their contents. */
const LIFETIMES: Record<SealType, number | undefined> = {
	client: undefined,
	consent: 20 * 60,
	code: 60,
	refresh: undefined,
};

interface SealArgs<K extends SealType> {
	/** The issuer the value belongs to. A value sealed for one issuer never unseals for another. */
	issuer: string;
	type: K;
	data: SealedValues[K];
}

interface UnsealArgs<K extends SealType> {
	issuer: string;
	type: K;
	value: string | null | undefined;
}

/**
 * Authenticated encryption of `SealedValues` as compact JWE (`dir`, `A256GCM`) via jose. The
 * type is the protected `typ` header and the issuer is the `iss` claim, both checked on unseal,
 * so a client ID never passes as a code and a code from one issuer never redeems at another.
 */
interface Sealer {
	seal: <K extends SealType>(args: SealArgs<K>) => Promise<string>;

	/** The sealed data, or `undefined` when the value is malformed, tampered, of another type or issuer, or expired. */
	unseal: <K extends SealType>(
		args: UnsealArgs<K>,
	) => Promise<SealedValues[K] | undefined>;
}

const MIN_SECRET_LENGTH = 32;
const encoder = new TextEncoder();

/** Versioned, so a later change to a value's shape can refuse old values instead of misreading them. */
const typHeader = (type: SealType): string => `authlet-${type}.v1+jwt`;

/** Seconds of clock skew allowed between instances, small against the 60-second code lifetime. */
const CLOCK_TOLERANCE = 5;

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

const isSealingKey = (key: CryptoKey): boolean =>
	key.algorithm.name === "AES-GCM" &&
	(key.algorithm as AesKeyAlgorithm).length === 256 &&
	key.usages.includes("encrypt") &&
	key.usages.includes("decrypt");

type Secret = string | CryptoKey;

const toKey = (secret: Secret): Promise<CryptoKey> => {
	// Checked here, not in deriveKey, so a bad secret fails at setup instead of as an unhandled rejection.
	if (typeof secret === "string" && secret.length < MIN_SECRET_LENGTH) {
		throw new Error(
			`The authlet secret must be at least ${String(MIN_SECRET_LENGTH)} characters long.`,
		);
	}

	if (typeof secret !== "string" && !isSealingKey(secret)) {
		throw new Error(
			"The authlet key must be a 256-bit AES-GCM CryptoKey with the encrypt and decrypt usages.",
		);
	}

	return typeof secret === "string"
		? deriveKey(secret)
		: Promise.resolve(secret);
};

/**
 * Creates a sealer from a secret string (at least 32 characters, stretched with HKDF) or a
 * 256-bit AES-GCM `CryptoKey` with the `encrypt` and `decrypt` usages. A list seals with its
 * first secret and unseals with any of them, so a new secret can be rolled out before the old
 * one is dropped.
 */
const createSealer = (secret: Secret | readonly Secret[]): Sealer => {
	const keys = [secret].flat().map(toKey);
	const [key] = keys;

	if (!key) {
		throw new Error("The authlet secret list must not be empty.");
	}

	return {
		seal: async ({ issuer, type, data }) => {
			const jwt = new EncryptJWT({ data })
				.setProtectedHeader({
					alg: "dir",
					enc: "A256GCM",
					typ: typHeader(type),
				})
				.setIssuer(issuer)
				.setIssuedAt();
			const lifetime = LIFETIMES[type];

			if (lifetime !== undefined) {
				jwt.setExpirationTime(`${String(lifetime)}s`);
			}

			return await jwt.encrypt(await key);
		},

		unseal: async <K extends SealType>({
			issuer,
			type,
			value,
		}: UnsealArgs<K>) => {
			if (!value) {
				return undefined;
			}

			try {
				const { payload } = await Promise.any(
					keys.map(
						async (candidate) =>
							await jwtDecrypt<{ data: SealedValues[K] }>(
								value,
								await candidate,
								{
									issuer,
									typ: typHeader(type),
									clockTolerance: CLOCK_TOLERANCE,
									keyManagementAlgorithms: ["dir"],
									contentEncryptionAlgorithms: ["A256GCM"],
								},
							),
					),
				);

				return payload.data;
			} catch {
				return undefined;
			}
		},
	};
};

export { createSealer };
export type { Sealer, SealedValues };
