import { NodePgDatabase } from "drizzle-orm/node-postgres/driver";

import type * as dbSchemas from "./schemas/index.js";

/**
 * Database client helper for NestJS DI container. Includes type information for the database schema.
 */
export class DbClient extends NodePgDatabase<typeof dbSchemas> {}
