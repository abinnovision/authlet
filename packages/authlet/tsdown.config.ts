import { defineConfig } from "tsdown";

export default defineConfig({
	attw: { profile: "esm-only", level: "error" },
	publint: true,
	unbundle: true,
	format: ["esm"],
	clean: true,
	deps: { neverBundle: true },
});
