import { configx } from "@abinnovision/nestjs-configx";
import { Injectable } from "@nestjs/common";
import z from "zod";

@Injectable()
export class RedisIntegrationConfig extends configx(
	z.object({
		/*
		 * Redis/Valkey URL. Format:
		 *   redis://[[username:]password@]host[:port][/database]
		 * Examples:
		 *   redis://localhost:6379
		 *   redis://:password@localhost:6379/0
		 *   rediss://user:pass@host:6380/1 (TLS)
		 */
		REDIS_URL: z.string().default("redis://localhost:6379"),

		// Optional key prefix for multi-tenant isolation.
		REDIS_KEY_PREFIX: z.string().default("app:"),
	}),
) {}
