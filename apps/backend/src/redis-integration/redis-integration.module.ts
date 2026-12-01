import { Module } from "@nestjs/common";

import { RedisClientFactory } from "./client.factory.js";
import { KeyvClient, KeyvClientFactory, RedisClient } from "./client.helper.js";
import { keyvFactories } from "./keyv.factory.js";
import { RedisAttestor } from "./redis-integration.attestor.js";
import { RedisIntegrationConfig } from "./redis-integration.config.js";

import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";

/**
 * Optional caching integration over Redis/Valkey. Not imported by default —
 * add it to `app.module.ts` and start the `valkey` docker-compose service to
 * enable it. Exports the raw `RedisClient` plus a `KeyvClientFactory` /
 * default `KeyvClient` for the cache abstraction.
 */
@Module({
	providers: [
		RedisIntegrationConfig,
		RedisClientFactory,
		...keyvFactories,
		RedisAttestor,
	],
	exports: [RedisClient, KeyvClientFactory, KeyvClient],
})
export class RedisIntegrationModule implements OnModuleInit, OnModuleDestroy {
	public constructor(private readonly client: RedisClient) {}

	public async onModuleInit(): Promise<void> {
		await this.client.connect();
	}

	public async onModuleDestroy(): Promise<void> {
		await this.client.quit();
	}
}
