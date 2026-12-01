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
	documents: "src/**/*.graphql",
	ignoreNoDocuments: true,
	generates: {
		"src/": {
			preset: "near-operation-file",
			presetConfig: {
				baseTypesPath: "~@internal/ui/graphql/base-types",
				extension: ".gen.ts",
			},
			plugins: ["typescript-operations", "typed-document-node"],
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
