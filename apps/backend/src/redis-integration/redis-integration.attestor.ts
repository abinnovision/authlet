import { HealthAttestor } from "@abinnovision/nestjs-healthz";

import { RedisClient } from "./client.helper.js";

import type { HealthCheckOutcome } from "@abinnovision/nestjs-healthz";

@HealthAttestor({ name: "redis", critical: true, minIntervalMs: 1000 })
export class RedisAttestor implements HealthAttestor {
	public constructor(private readonly redis: RedisClient) {}

	public async check(): Promise<HealthCheckOutcome> {
		await this.redis.ping();

		return { status: "ok" };
	}
}
