import { defineProject } from "vitest/config";

export default defineProject({
	test: {
		name: "@internal/app-web#unit",
		include: ["src/**/*.spec.ts", "src/**/*.spec.tsx"],
		environment: "happy-dom",
	},
});
