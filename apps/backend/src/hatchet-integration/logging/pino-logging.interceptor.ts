import { Interceptor } from "@abinnovision/nestjs-hatchet";
import { Injectable } from "@nestjs/common";

import { PinoHatchetInterceptor } from "./pino-hatchet-interceptor.js";

import type { BaseCtx } from "@abinnovision/nestjs-hatchet";

/**
 * Interceptor that integrates Pino logging with Hatchet workflow context.
 * Automatically streams all Pino logs to Hatchet during task execution.
 */
@Injectable()
export class PinoLoggingInterceptor extends Interceptor {
	public intercept<T>(ctx: BaseCtx<any>, next: () => Promise<T>): Promise<T> {
		return PinoHatchetInterceptor.runWithHatchetContext(
			{
				context: ctx.fromSDK,
				workflowName: ctx.fromSDK.workflowNameV1(),
				stepName: ctx.fromSDK.taskName(),
			},
			next,
		);
	}
}
