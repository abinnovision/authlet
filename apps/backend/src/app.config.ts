import { configx } from "@abinnovision/nestjs-configx";
import z from "zod";

export class AppConfig extends configx(
	z.object({
		NODE_ENV: z
			.enum(["development", "production", "test", "provision"])
			.default("development"),

		/*
		 * Required: host ports are allocated per checkout, so a hardcoded default
		 * would point at a port belonging to another project.
		 */
		PORT: z.string().transform(Number).pipe(z.number()),

		LOG_LEVEL: z
			.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
			.default("info"),

		CORS_ALLOWED_ORIGINS: z
			.string()
			.default("")
			.transform((value) => value.split(","))
			.pipe(z.string().trim().array()),
	}),
) {}
