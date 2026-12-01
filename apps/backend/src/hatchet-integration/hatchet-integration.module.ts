import { Module } from "@nestjs/common";

import { HatchetIntegrationConfig } from "./hatchet-integration.config.js";
import { PinoLoggingInterceptor } from "./logging/index.js";

@Module({
	providers: [HatchetIntegrationConfig, PinoLoggingInterceptor],
	exports: [HatchetIntegrationConfig, PinoLoggingInterceptor],
})
export class HatchetIntegrationModule {}
