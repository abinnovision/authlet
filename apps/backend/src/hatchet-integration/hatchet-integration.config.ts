import { configx } from "@abinnovision/nestjs-configx";
import z from "zod";

export class HatchetIntegrationConfig extends configx(
	z.object({
		HATCHET_CLIENT_TOKEN: z.string(),
		HATCHET_API_ENDPOINT: z.string(),
		HATCHET_TENANT_ID: z.string(),

		HATCHET_WORKER_ENABLED: z
			.string()
			.default("true")
			.transform((value) => value === "true")
			.pipe(z.boolean()),
	}),
) {}
