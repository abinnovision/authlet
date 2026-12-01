import { SwaggerModule } from "@nestjs/swagger";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { bootstrap, createSwaggerConfig } from "../main.js";

/**
 * Boots the application (without listening) and writes the full OpenAPI
 * document to `gen/schemas/openapi.json`. Mirrors `generate-graphql-schema.ts`.
 */
async function generateOpenApiSchema() {
	const { app } = await bootstrap();
	await app.init();

	const document = SwaggerModule.createDocument(app, createSwaggerConfig(), {
		ignoreGlobalPrefix: true,
	});

	const schemaDir = resolve(import.meta.dirname, "../../gen/schemas");
	mkdirSync(schemaDir, { recursive: true });

	writeFileSync(
		resolve(schemaDir, "openapi.json"),
		JSON.stringify(document, null, "\t"),
	);

	await app.close();
	process.exit(0);
}

void generateOpenApiSchema();
