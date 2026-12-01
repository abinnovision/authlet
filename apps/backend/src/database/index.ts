import { Table } from "drizzle-orm";
import * as R from "remeda";

import * as db from "./schemas/index.js";

/**
 * Helper type filtering an object type to only its {@link Table} values.
 */
type FilterByTable<T> = {
	[K in keyof T as T[K] extends Table ? K : never]: T[K];
};

/**
 * Object containing only the raw Drizzle tables (no relations, no helpers).
 * Useful for iterating over tables or deriving entity-name types.
 */
export const dbTables = R.pipe(
	R.entries(db),
	R.filter(([, v]) => v instanceof Table),
	R.fromEntries(),
) as FilterByTable<typeof db>;

export * from "./database.module.js";
export { DbClient } from "./database.helper.js";
export * from "./transaction.helper.js";
export * from "./database-error.helper.js";
export * from "./crud.helper.js";

export { db };
