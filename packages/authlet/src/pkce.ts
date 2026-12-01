import { base64url } from "jose";

/** A code verifier as RFC 7636 section 4.1 defines it. */
const VERIFIER = /^[\w.~-]{43,128}$/;

/** An S256 code challenge: a base64url SHA-256 digest, 43 characters. */
const CHALLENGE = /^[\w-]{43}$/;

const isCodeChallenge = (value: string): boolean => CHALLENGE.test(value);

/** Whether the verifier hashes to the challenge (PKCE S256, RFC 7636 section 4.6). */
const verifyCodeChallenge = async (
	verifier: string,
	challenge: string,
): Promise<boolean> => {
	if (!VERIFIER.test(verifier)) {
		return false;
	}

	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(verifier),
	);

	return base64url.encode(new Uint8Array(digest)) === challenge;
};

export { isCodeChallenge, verifyCodeChallenge };
