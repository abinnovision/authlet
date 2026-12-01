import { configx } from "@abinnovision/nestjs-configx";
import { Injectable } from "@nestjs/common";
import z from "zod";

@Injectable()
export class DatabaseConfig extends configx(
	z.object({
		DATABASE_URL: z.string(),
	}),
) {}
