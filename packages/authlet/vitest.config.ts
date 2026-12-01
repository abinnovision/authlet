import { defineProject } from "vitest/config";

export default defineProject({
	test: {
		name: "authlet#unit",
		include: ["src/**/*.spec.ts"],
		environment: "node",
	},
});
