import type { dbTables } from "../../database/index.js";
import type { Table } from "drizzle-orm";

type GetTableName<T> = T extends Table<infer C> ? C["name"] : never;

/**
 * Union of all entity names derived from the Drizzle schema. As tables are
 * added to `src/database/schemas`, their names become valid entity names for
 * entity-focused exceptions — checked at compile time.
 */
type ProjectEntityName = GetTableName<(typeof dbTables)[keyof typeof dbTables]>;

declare module "@abinnovision/nestjs-exceptions/entity" {
	interface EntityRegistry {
		entities: ProjectEntityName;
	}
}
