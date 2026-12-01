import introspection from "@internal/app-backend/schema" with { type: "json" };
import { buildClientSchema, printSchema } from "graphql";

import type { CodegenConfig } from "@graphql-codegen/cli";
import type { IntrospectionSchema } from "graphql";

const schema = printSchema(
	buildClientSchema({
		__schema: introspection.__schema as IntrospectionSchema,
	}),
);

const config: CodegenConfig = {
	schema,
	overwrite: true,
	ignoreNoDocuments: true,
	generates: {
		"src/graphql/base-types.gen.ts": {
			plugins: ["typescript"],
			config: {
				enumsAsTypes: true,
				useTypeImports: true,
				scalars: {
					DateTime: { input: "string", output: "string" },
					JSON: "unknown",
				},
			},
		},
	},
};

export default config;
