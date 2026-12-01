import { HealthAttestor } from "@abinnovision/nestjs-healthz";
import { sql } from "drizzle-orm";

import { DbClient } from "./database.helper.js";

import type { HealthCheckOutcome } from "@abinnovision/nestjs-healthz";

/**
 * Reports database reachability to the healthz module by running a trivial
 * `SELECT 1`. Marked critical so a failure fails the readiness probe.
 */
@HealthAttestor({ name: "database", critical: true, minIntervalMs: 1000 })
export class DatabaseAttestor implements HealthAttestor {
	public constructor(private readonly db: DbClient) {}

	public async check(): Promise<HealthCheckOutcome> {
		return await this.db.execute(sql`SELECT 1`).then(
			() => ({ status: "ok" }),
			() => ({ status: "down" }),
		);
	}
}
