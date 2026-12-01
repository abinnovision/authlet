import { AsyncLocalStorage } from "async_hooks";
import { format } from "util";

import type { Context } from "@abinnovision/nestjs-hatchet/sdk";

interface HatchetContextStore {
	hatchetContext: Context<any, any>;
	workflowName: string;
	stepName: string;

	/** Flag to prevent recursion when streaming logs to Hatchet */
	isStreaming?: boolean;
}

/**
 * Pino interceptor that streams application logs to Hatchet when running in workflow context
 */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class PinoHatchetInterceptor {
	private static readonly asyncLocalStorage =
		new AsyncLocalStorage<HatchetContextStore>();

	/**
	 * Executes a function within a Hatchet context for automatic log streaming
	 */
	public static runWithHatchetContext<T>(
		options: {
			context: Context<any, any>;
			workflowName: string;
			stepName: string;
		},
		fn: () => Promise<T>,
	): Promise<T> {
		return PinoHatchetInterceptor.asyncLocalStorage.run(
			{
				hatchetContext: options.context,
				workflowName: options.workflowName,
				stepName: options.stepName,
			},
			fn,
		);
	}

	/**
	 * Creates the Pino logMethod hook
	 */
	public static createLogMethodHook() {
		return function logMethod(
			this: any,
			inputArgs: any[],
			method: (...args: any[]) => any,
			level: number,
		): any {
			// Filter out Hatchet-streamed logs from console to prevent duplication
			if (PinoHatchetInterceptor.isHatchetStreamedLog(inputArgs)) {
				return;
			}

			// Filter out Hatchet SDK internal logs from console (they duplicate our streamed logs)
			if (PinoHatchetInterceptor.isHatchetSdkLog(inputArgs)) {
				return;
			}

			// Execute original Pino logging
			// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
			const result: any = method.apply(this, inputArgs);

			// Stream to Hatchet if in workflow context
			PinoHatchetInterceptor.streamToHatchet(inputArgs, level);

			return result;
		};
	}

	/**
	 * Streams application logs to Hatchet when in workflow context
	 */
	private static streamToHatchet(args: any[], level: number): void {
		const store = PinoHatchetInterceptor.asyncLocalStorage.getStore();
		if (!store?.hatchetContext) {
			return;
		}

		/*
		 * Prevent recursion: skip if we're already streaming to Hatchet.
		 * This happens because Hatchet SDK uses NestJS Logger internally,
		 * which routes back through Pino when configured as the app logger.
		 */
		if (store.isStreaming) {
			return;
		}

		// Skip Hatchet's own internal logs to prevent infinite loops
		if (PinoHatchetInterceptor.isHatchetInternalLog(args)) {
			return;
		}

		try {
			const { message, metadata } =
				PinoHatchetInterceptor.extractMessageAndMetadata(args);

			// Build structured extra data for Hatchet
			const extra = {
				workflow: store.workflowName,
				step: store.stepName,
				...metadata,
			};

			// Set streaming flag to prevent recursion
			store.isStreaming = true;

			// Use appropriate logger method based on level
			const loggerMethod = PinoHatchetInterceptor.getLoggerMethod(level);
			const loggerFn = store.hatchetContext.logger[loggerMethod] as (
				message: string,
				extra?: Record<string, unknown>,
			) => Promise<void>;
			void loggerFn(message, extra).finally(() => {
				store.isStreaming = false;
			});
		} catch {
			// Silently fail to avoid disrupting application flow
			store.isStreaming = false;
		}
	}

	private static getLoggerMethod(
		level: number,
	): "debug" | "info" | "warn" | "error" {
		if (level <= 10) {
			return "debug";
		}

		if (level <= 20) {
			return "debug";
		}

		if (level <= 30) {
			return "info";
		}

		if (level <= 40) {
			return "warn";
		}

		return "error";
	}

	private static isHatchetInternalLog(args: any[]): boolean {
		return args.some((arg) => {
			if (!arg || typeof arg !== "object") {
				return false;
			}

			const obj = arg as Record<string, unknown>;

			return "hatchetContext" in obj && obj["hatchetContext"] !== undefined;
		});
	}

	private static isHatchetStreamedLog(args: any[]): boolean {
		if (args.length >= 2) {
			const [metadata, message]: [unknown, unknown] = args as [
				unknown,
				unknown,
			];

			return (
				typeof metadata === "object" &&
				metadata !== null &&
				"workflowRunId" in metadata &&
				"taskRunId" in metadata &&
				metadata.workflowRunId !== undefined &&
				metadata.taskRunId !== undefined &&
				typeof message === "string" &&
				message.startsWith("[")
			);
		}

		return false;
	}

	/**
	 * Detects logs from Hatchet SDK's context logger (HatchetClient/ctx).
	 * These are filtered from console to prevent duplication when streaming logs.
	 * We only filter "ctx" logs, not Worker/other SDK logs which are useful.
	 */
	private static isHatchetSdkLog(args: any[]): boolean {
		if (args.length >= 1) {
			const [metadata] = args as [unknown];
			if (typeof metadata === "object" && metadata !== null) {
				const obj = metadata as Record<string, unknown>;
				if (typeof obj["context"] === "string") {
					// Only filter ctx logs (duplicates of streamed logs), keep Worker logs etc.
					return obj["context"] === "HatchetClient/ctx";
				}
			}
		}

		return false;
	}

	private static extractMessageAndMetadata(args: any[]): {
		message: string;
		metadata: Record<string, unknown>;
	} {
		if (args.length === 1) {
			return { message: String(args[0]), metadata: {} };
		}

		if (args.length >= 2) {
			const [obj, msg, ...interpolationArgs]: [unknown, unknown, ...unknown[]] =
				args as [unknown, unknown, ...unknown[]];
			const metadata: Record<string, unknown> = {};

			if (typeof obj === "object" && obj !== null) {
				// Extract all metadata from the log object, excluding internal Pino fields
				const pinoInternalFields = new Set([
					"pid",
					"hostname",
					"level",
					"time",
					"msg",
					"v",
				]);

				for (const [key, value] of Object.entries(
					obj as Record<string, unknown>,
				)) {
					if (!pinoInternalFields.has(key)) {
						metadata[key] = value;
					}
				}
			}

			// Interpolate printf-style format specifiers (%d, %s, %o, etc.)
			const messageTemplate = String(msg);
			const message =
				interpolationArgs.length > 0
					? format(messageTemplate, ...interpolationArgs)
					: messageTemplate;

			return { message, metadata };
		}

		return { message: "", metadata: {} };
	}
}
