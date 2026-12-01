import * as R from "remeda";

import { isPgErrorCode, PgErrorCode } from "./database-error.helper.js";
import { ValidationException } from "../common/exceptions/validation.exception.js";

import type { EntityName } from "@abinnovision/nestjs-exceptions/entity";

/**
 * Picks the whitelisted, defined fields off a service's update args — the
 * `R.pipe(args, R.pick(fields), R.pickBy(R.isDefined))` shape repeated across
 * CRUD services.
 */
export function pickUpdatableFields<
	TArgs extends object,
	TFields extends ReadonlyArray<keyof TArgs>,
>(args: TArgs, fields: TFields): Partial<Pick<TArgs, TFields[number]>> {
	return R.pipe(args, R.pick(fields), R.pickBy(R.isDefined)) as Partial<
		Pick<TArgs, TFields[number]>
	>;
}

export interface UniqueViolationContext {
	entity: EntityName;
	message: string;
}

/**
 * Runs an insert/update `fn`, translating a UNIQUE_VIOLATION into a
 * {@link ValidationException}. All other errors propagate unchanged.
 */
export async function withUniqueViolationHandling<TRow>(
	fn: () => Promise<TRow[]>,
	ctx: UniqueViolationContext,
): Promise<TRow | undefined> {
	try {
		const [row] = await fn();

		return row;
	} catch (error) {
		if (isPgErrorCode(error, PgErrorCode.UNIQUE_VIOLATION)) {
			throw new ValidationException(
				{ entity: ctx.entity, message: ctx.message },
				{ cause: error },
			);
		}

		throw error;
	}
}
