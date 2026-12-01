import { Redis } from "ioredis";
import { getLoggerToken, InjectPinoLogger } from "nestjs-pino";

import { RedisClient } from "./client.helper.js";
import { RedisIntegrationConfig } from "./redis-integration.config.js";

import type { RedisOptions } from "ioredis";
import type { PinoLogger } from "nestjs-pino";

// This is needed due to the nature of how nestjs-pino works.
InjectPinoLogger(Redis.name);

/**
 * Creates ioredis connection options from config.
 * `replyMapping` is omitted since the url constructor overload types it differently.
 */
const createRedisOptions = (
	config: RedisIntegrationConfig,
	logger: PinoLogger,
): { url: string; options: Omit<RedisOptions, "replyMapping"> } => ({
	url: config.REDIS_URL,
	options: {
		keyPrefix: config.REDIS_KEY_PREFIX,
		maxRetriesPerRequest: 3,
		retryStrategy: (times: number) => {
			if (times > 3) {
				logger.error({ times }, "Redis connection max retries exceeded");

				// Stop retrying.
				return null;
			}

			return Math.min(times * 100, 2000);
		},
		// Don't connect until the first command / explicit connect().
		lazyConnect: true,
	},
});

/**
 * Provider factory for the main Redis client.
 */
export const RedisClientFactory = {
	provide: RedisClient,
	inject: [RedisIntegrationConfig, getLoggerToken(Redis.name)],
	useFactory: (
		config: RedisIntegrationConfig,
		logger: PinoLogger,
	): RedisClient => {
		const { url, options } = createRedisOptions(config, logger);
		const client = new Redis(url, options);

		client.on("connect", () => {
			logger.info("Redis client connected");
		});

		client.on("error", (error) => {
			logger.error({ err: error }, "Redis client connection failed");
		});

		client.on("close", () => {
			logger.warn("Redis client connection closed");
		});

		return client;
	},
};
