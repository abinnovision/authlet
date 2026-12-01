import { RequestMethod, StandardSchemaValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { Logger as PinoLogger } from "nestjs-pino";

import { AppConfig } from "./app.config.js";
import { AppModule } from "./app.module.js";
import { CommonConfig, registerEntityDisplayNames } from "./common/index.js";
import {
	filterDocumentByTags,
	getPublicApiTags,
} from "./gateway-rest/index.js";

import type { CorsOptions } from "@nestjs/common/interfaces/external/cors-options.interface";
import type { NestExpressApplication } from "@nestjs/platform-express";

/**
 * Build the CORS configuration.
 */
const buildCorsConfig = (allowedOrigins: string[]) => {
	let origin: CorsOptions["origin"] = true;

	if (allowedOrigins.length === 1 && allowedOrigins[0] === "*") {
		origin = true;
	} else if (allowedOrigins.length > 0) {
		origin = allowedOrigins;
	}

	return { origin, credentials: true, maxAge: 60 * 60 * 2 };
};

/**
 * Build the base Swagger document configuration.
 */
const createSwaggerConfig = (args?: { serverUrl?: string }) => {
	const builder = new DocumentBuilder()
		.setTitle("Service API")
		.setDescription("REST and GraphQL API.")
		.setVersion(process.env["BUILD_VERSION"] ?? "0.0.0-development");

	if (args?.serverUrl) {
		builder.addServer(args.serverUrl);
	}

	return builder.build();
};

const bootstrap = async () => {
	const app = await NestFactory.create<NestExpressApplication>(AppModule, {
		bufferLogs: true,
		rawBody: true,
		bodyParser: false,
	});

	app.useLogger(await app.resolve(PinoLogger));

	const config = app.get(AppConfig);

	// Configure common properties.
	app.enableCors(buildCorsConfig(config.CORS_ALLOWED_ORIGINS));
	app.getHttpAdapter().getInstance().disable("x-powered-by");
	app.enableShutdownHooks();

	// Validate route params that declare a Standard Schema, e.g. `@Body({ schema })`.
	app.useGlobalPipes(new StandardSchemaValidationPipe());

	/*
	 * Prefix all API routes. The root redirect, well-known routes, and the
	 * Kubernetes-style health probes stay at the root, outside the prefix.
	 */
	app.setGlobalPrefix("/api/v1/", {
		exclude: [
			{ path: "/", method: RequestMethod.GET },
			{ path: ".well-known/*slug", method: RequestMethod.ALL },
			{ path: "livez", method: RequestMethod.ALL },
			{ path: "readyz", method: RequestMethod.ALL },
			{ path: "healthz", method: RequestMethod.ALL },
		],
	});

	// Register entity display names for entity-focused exception messages.
	registerEntityDisplayNames();

	return { app, listen: () => app.listen(config.PORT) };
};

/**
 * Set up Swagger/OpenAPI docs. Must be called before `app.listen()` (which
 * calls `init()` internally) so that DiscoveryService can scan `@PublicApi()`
 * controller metadata.
 *
 * Serves a filtered public spec at `/api/docs` and, in development only, the
 * full internal spec at `/api/internal-docs`.
 */
const setupSwagger = (app: NestExpressApplication) => {
	const config = app.get(AppConfig);
	const commonConfig = app.get(CommonConfig);

	const serverUrl = commonConfig.getBackendUrl();

	/*
	 * Generate the full OpenAPI document (all controllers).
	 * `ignoreGlobalPrefix: true` keeps the `/api/v1` prefix out of each path
	 * so it lives exclusively in the `servers[0].url` base URL instead.
	 */
	const fullDocument = SwaggerModule.createDocument(
		app,
		createSwaggerConfig({ serverUrl }),
		{ ignoreGlobalPrefix: true },
	);

	const swaggerUiOptions = {
		swaggerOptions: { withCredentials: true },
	};

	// Public docs: only controllers marked with @PublicApi().
	const publicTags = getPublicApiTags(app);
	const publicDoc = filterDocumentByTags(fullDocument, publicTags);
	SwaggerModule.setup("api/docs", app, publicDoc, swaggerUiOptions);

	// Internal docs: full document, development only.
	if (config.NODE_ENV === "development") {
		SwaggerModule.setup(
			"api/internal-docs",
			app,
			fullDocument,
			swaggerUiOptions,
		);
	}
};

// Only start the server when run directly (not when imported by a generator).
if (import.meta.main) {
	void (async () => {
		const { app, listen } = await bootstrap();

		// Swagger must be set up before the app is initialized (via listen()).
		setupSwagger(app);

		await listen();
	})();
}

export { bootstrap, createSwaggerConfig, setupSwagger };
