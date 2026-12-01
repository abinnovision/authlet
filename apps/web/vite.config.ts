import importMetaEnv from "@import-meta-env/unplugin";
import { tanstackRouter } from "@tanstack/router-vite-plugin";
import react from "@vitejs/plugin-react";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import checker from "vite-plugin-checker";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), "");

	/*
	 * The dev-server port lives in the root .env, not apps/web/.env: that file is the
	 * @import-meta-env schema, and a build-tool port has no business in the client
	 * bundle's runtime env contract. loadEnv does not walk up, so read the root too.
	 */
	const rootEnv = loadEnv(mode, resolve(__dirname, "../.."), "");

	return {
		plugins: [
			react(),
			mode !== "test" &&
				importMetaEnv.vite({
					example: resolve(__dirname, ".env.example"),
					transformMode: mode === "production" ? "runtime" : "compile-time",
				}),
			mode !== "test" && tanstackRouter(),
			mode !== "test" &&
				checker({
					typescript: {
						tsconfigPath: "./tsconfig.build.json",
					},
				}),
		],

		define: {
			"import.meta.env.VITE_BUILD_VERSION": JSON.stringify(
				env["BUILD_VERSION"] ?? "v0.0.0-development",
			),
			"import.meta.env.VITE_BUILD_COMMIT": JSON.stringify(
				env["BUILD_COMMIT"] ?? "development",
			),
		},

		clearScreen: false,

		build: {
			outDir: "dist",
			sourcemap: mode === "development" ? true : "hidden",
		},

		resolve: {
			alias: {
				"@": resolve(__dirname, "./src"),
			},
		},

		server: {
			host: true,
			/*
			 * `||` not `??`: loadEnv yields "" for an unset key, and Number("") is 0,
			 * which binds a random port and silently defeats strictPort.
			 */
			port: Number(rootEnv["WEB_PORT"]) || 3000,
			strictPort: true,
		},
	};
});
