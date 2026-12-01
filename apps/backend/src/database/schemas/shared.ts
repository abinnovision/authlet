import { timestamp } from "drizzle-orm/pg-core";
import * as R from "remeda";

/**
 * Standard audit columns to spread into every table definition:
 *
 * ```ts
 * export const user = pgTable("user", {
 *   id: uuid("id").primaryKey().defaultRandom(),
 *   // ...
 *   ...defaultEntityColumns,
 * });
 * ```
 */
export const defaultEntityColumns = {
	createdAt: timestamp("created_at").defaultNow().notNull(),
	updatedAt: timestamp("updated_at")
		.defaultNow()
		.notNull()
		.$onUpdate(() => new Date()),
} as const;

/**
 * Field names managed by the system (primary key + audit columns). Useful for
 * stripping non-updatable fields from mutation inputs.
 */
export const SYSTEM_FIELD_NAMES = [
	"id",
	...R.keys(defaultEntityColumns),
] as const;
