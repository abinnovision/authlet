import { HatchetModule } from "@abinnovision/nestjs-hatchet";
import { HealthzModule } from "@abinnovision/nestjs-healthz";
import { Module, RequestMethod } from "@nestjs/common";
import { LoggerModule } from "nestjs-pino";

import { AppConfig } from "./app.config.js";
import { CommonModule } from "./common/index.js";
import { DatabaseModule } from "./database/database.module.js";
import { GatewayGraphqlModule } from "./gateway-graphql/gateway-graphql.module.js";
import { GatewayRestModule } from "./gateway-rest/index.js";
import { HatchetIntegrationConfig } from "./hatchet-integration/hatchet-integration.config.js";
import {
	HatchetIntegrationModule,
	PinoHatchetInterceptor,
	PinoLoggingInterceptor,
} from "./hatchet-integration/index.js";

import type { Options } from "pino-http";

export const AppModuleHatchetInstance = HatchetModule.forRootAsync({
	imports: [HatchetIntegrationModule],
	inject: [HatchetIntegrationConfig],

	/*
	 * Stream Pino logs to Hatchet during workflow execution.
	 * Note: interceptors must be at root level, not inside useFactory return.
	 */
	interceptors: [PinoLoggingInterceptor],
	useFactory: (config: HatchetIntegrationConfig) => ({
		config: {
			token: config.HATCHET_CLIENT_TOKEN,
			api_url: config.HATCHET_API_ENDPOINT,
			tenant_id: config.HATCHET_TENANT_ID,
		},

		// Enable the worker based on the configuration value.
		worker: config.HATCHET_WORKER_ENABLED ? { name: "default" } : undefined,
	}),
});

@Module({
	imports: [
		LoggerModule.forRootAsync({
			providers: [AppConfig],
			inject: [AppConfig],
			useFactory: (config: AppConfig) => {
				const isTest = config.NODE_ENV === "test";

				const pinoHttp: Options = {
					level: isTest ? "silent" : config.LOG_LEVEL,
					genReqId: (req) => req.id,
					serializers: {
						// eslint-disable-next-line @typescript-eslint/no-unsafe-return
						req: ({ headers: _headers, ...rest }) => rest,
						// eslint-disable-next-line @typescript-eslint/no-unsafe-return
						res: ({ headers: _headers, ...rest }) => rest,
					},
					hooks: { logMethod: PinoHatchetInterceptor.createLogMethodHook() },
				};

				if (config.NODE_ENV !== "production") {
					pinoHttp.transport = {
						target: "pino-pretty",
						options: { levelFirst: true, singleLine: true },
					};
				}

				return {
					pinoHttp,
					exclude: [
						{ path: "/healthz", method: RequestMethod.ALL },
						{ path: "/livez", method: RequestMethod.ALL },
						{ path: "/readyz", method: RequestMethod.ALL },
					],
					forRoutes: ["*path"],
				};
			},
		}),

		AppModuleHatchetInstance,

		CommonModule,
		HatchetIntegrationModule,
		DatabaseModule,
		GatewayGraphqlModule,
		GatewayRestModule,
		HealthzModule.forRoot(),
	],
	providers: [AppConfig],
})
export class AppModule {}
