import { DrizzleQueryError } from "drizzle-orm";
import { DatabaseError } from "pg";

/**
 * Standard PostgreSQL error codes.
 * @see https://www.postgresql.org/docs/current/errcodes-appendix.html
 */
export const PgErrorCode = {
	UNIQUE_VIOLATION: "23505",
	FOREIGN_KEY_VIOLATION: "23503",
	CHECK_VIOLATION: "23514",
	NOT_NULL_VIOLATION: "23502",
	LOCK_NOT_AVAILABLE: "55P03",
	DEADLOCK_DETECTED: "40P01",
} as const;

export type PgErrorCode = (typeof PgErrorCode)[keyof typeof PgErrorCode];

/**
 * Checks whether the given value is a {@link DrizzleQueryError} whose cause is
 * a pg {@link DatabaseError}.
 */
export const isPgError = (
	error: unknown,
): error is DrizzleQueryError & { cause: DatabaseError } => {
	if (!(error instanceof DrizzleQueryError)) {
		return false;
	}

	return !(!error.cause || !(error.cause instanceof DatabaseError));
};

/**
 * Checks whether the given value is a PostgreSQL error with the specified code.
 *
 * @param error The error to check.
 * @param code The PostgreSQL error code to compare against.
 */
export const isPgErrorCode = (
	error: unknown,
	code: PgErrorCode,
): error is DrizzleQueryError & { cause: DatabaseError } => {
	if (!isPgError(error)) {
		return false;
	}

	return error.cause.code === code;
};
