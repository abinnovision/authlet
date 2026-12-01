import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Load environment variables from .env.local
config({ path: [".env", ".env.local"] });

// Check if DATABASE_URL is defined in the environment variables.
const url = process.env["DATABASE_URL"];
if (!url) {
	throw new Error("Missing DATABASE_URL environment variable.");
}

export default defineConfig({
	out: "./drizzle",
	schema: "./src/database/schemas/index.ts",
	dialect: "postgresql",
	dbCredentials: { url },
});
