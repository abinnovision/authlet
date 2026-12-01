import {
	base,
	configFiles,
	stylistic,
	vitest,
} from "@abinnovision/eslint-config-base";
import { react, tailwind } from "@abinnovision/eslint-config-react";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
	{
		extends: [base, react, tailwind, vitest, stylistic],
		languageOptions: {
			parserOptions: {
				project: "./tsconfig.json",
				tsconfigRootDir: import.meta.dirname,
			},
		},
		settings: { "better-tailwindcss": { entryPoint: "src/globals.css" } },
	},
	{ files: ["*.{c,m,}{t,j}s"], extends: [configFiles] },
	globalIgnores(["**/*.generated.ts", "**/*.gen.ts", "dist"]),
]);
