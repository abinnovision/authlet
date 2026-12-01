import { GenericExceptionFilter } from "@abinnovision/nestjs-exceptions";
import { Global, Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";

import { CommonConfig } from "./common.config.js";
import "./exceptions/entity-registry.js";
import { RequestIdentificationMiddleware } from "./middlewares/request-identification.middleware.js";

import type { MiddlewareConsumer, NestModule } from "@nestjs/common";

/**
 * Global module wiring cross-cutting infrastructure: the standardized
 * exception filter, shared URL config, and request-id middleware.
 */
@Global()
@Module({
	providers: [
		CommonConfig,
		{ provide: APP_FILTER, useClass: GenericExceptionFilter },
	],
	exports: [CommonConfig],
})
export class CommonModule implements NestModule {
	public configure(consumer: MiddlewareConsumer): void {
		consumer.apply(RequestIdentificationMiddleware).forRoutes("*path");
	}
}
