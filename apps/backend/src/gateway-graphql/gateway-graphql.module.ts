import { YogaDriver } from "@graphql-yoga/nestjs";
import { useGraphQLSSE } from "@graphql-yoga/plugin-graphql-sse";
import { Module } from "@nestjs/common";
import { GraphQLModule } from "@nestjs/graphql";

import * as gqlResolvers from "./resolvers/index.js";

import type { YogaDriverConfig } from "@graphql-yoga/nestjs";

/**
 * GraphQL transport gateway (Yoga, code-first). Runs alongside the REST
 * gateway; delete this module and its `gateway-graphql` directory if the
 * service only exposes REST.
 */
@Module({
	imports: [
		GraphQLModule.forRoot<YogaDriverConfig>({
			path: "/api/v1/graphql",
			driver: YogaDriver,
			autoSchemaFile: true,
			// Disable schema introspection outside development.
			introspection: process.env["NODE_ENV"] !== "production",
			plugins: [useGraphQLSSE()],
		}),
	],
	providers: [...Object.values(gqlResolvers)],
})
export class GatewayGraphqlModule {}
