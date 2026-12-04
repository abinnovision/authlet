// RFC 6749 section 3.3 scope-token: %x21 / %x23-5B / %x5D-7E.
const SCOPE_TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]+$/;

/** Splits a space-delimited `scope` parameter into its entries. */
const splitScope = (value: string | null | undefined): string[] =>
	(value ?? "").split(" ").filter(Boolean);

/**
 * The entries of `allowed` present in `value`, in `allowed` order and without duplicates.
 * Anything else is dropped.
 */
const parseScope = (
	value: string | null | readonly string[] | undefined,
	allowed: readonly string[],
): string[] => {
	const entries = new Set(
		typeof value === "string" || !value ? splitScope(value) : value,
	);

	return allowed.filter((scope) => entries.has(scope));
};

/** Throws on a value that isn't a scope token, or, with `unique`, on a duplicate. */
const assertScopes = (scopes: readonly string[], unique: boolean): void => {
	for (const [index, scope] of scopes.entries()) {
		if (!SCOPE_TOKEN.test(scope)) {
			throw new Error(`A scope must be a scope token, got "${scope}".`);
		}

		if (unique && scopes.indexOf(scope) !== index) {
			throw new Error(`The authlet scope "${scope}" is listed twice.`);
		}
	}
};

export { assertScopes, parseScope, splitScope };
