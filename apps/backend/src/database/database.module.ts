import { Inject, Module } from "@nestjs/common";
import { drizzle } from "drizzle-orm/node-postgres";

import { DatabaseAttestor } from "./database.attestor.js";
import { DatabaseConfig } from "./database.config.js";
import { DbClient } from "./database.helper.js";
import * as schemas from "./schemas/index.js";

import type { FactoryProvider, OnModuleDestroy } from "@nestjs/common";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";

const databaseUrlToken = Symbol("DatabaseModule:databaseUrl");
const drizzleClientToken = Symbol("DatabaseModule:drizzleClient");

const drizzleClientFactory: FactoryProvider = {
	provide: drizzleClientToken,
	inject: [databaseUrlToken],
	useFactory: (databaseUrl: string) =>
		drizzle({ schema: schemas, connection: databaseUrl }),
};

const databaseUrlFactory: FactoryProvider = {
	provide: databaseUrlToken,
	inject: [DatabaseConfig],
	useFactory: (config: DatabaseConfig) => config.DATABASE_URL,
};

const drizzleHelperFactory: FactoryProvider = {
	provide: DbClient,
	inject: [drizzleClientToken],
	useFactory: (drizzleClient: DbClient) => drizzleClient,
};

@Module({
	providers: [
		DatabaseAttestor,
		DatabaseConfig,
		databaseUrlFactory,
		drizzleClientFactory,
		drizzleHelperFactory,
	],
	exports: [DbClient],
})
export class DatabaseModule implements OnModuleDestroy {
	public constructor(
		@Inject(drizzleClientToken)
		private readonly db: NodePgDatabase<typeof schemas> & { $client: Pool },
	) {}

	public async onModuleDestroy(): Promise<void> {
		// Close the pg connection pool on shutdown.
		await this.db.$client.end();
	}
}

export { databaseUrlToken, drizzleClientToken };
