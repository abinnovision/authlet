import { NestFactory } from "@nestjs/core";
import {
	GraphQLSchemaBuilderModule,
	GraphQLSchemaFactory,
} from "@nestjs/graphql";
import {
	introspectionFromSchema,
	lexicographicSortSchema,
	printSchema,
} from "graphql";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import * as gqlResolvers from "../gateway-graphql/resolvers/index.js";

async function generateSchema() {
	const app = await NestFactory.create(GraphQLSchemaBuilderModule);
	await app.init();

	const gqlSchemaFactory = app.get(GraphQLSchemaFactory);
	const schema = await gqlSchemaFactory.create(Object.values(gqlResolvers));

	const sortedSchema = lexicographicSortSchema(schema);

	const schemaDir = resolve(import.meta.dirname, "../../gen/schemas");
	mkdirSync(schemaDir, { recursive: true });

	writeFileSync(
		resolve(schemaDir, "backend-schema.gql"),
		printSchema(sortedSchema),
	);

	writeFileSync(
		resolve(schemaDir, "backend-schema.json"),
		JSON.stringify(introspectionFromSchema(sortedSchema), null, "\t"),
	);

	await app.close();
}

void generateSchema();
