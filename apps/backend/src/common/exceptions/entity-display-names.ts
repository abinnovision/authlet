import { configureEntityNameRenderer } from "@abinnovision/nestjs-exceptions/entity";

import type { EntityName } from "@abinnovision/nestjs-exceptions/entity";

/**
 * Human-readable display names for entities, surfaced in entity-focused
 * exception messages. Add an entry per table as the schema grows.
 */
const entityDisplayNames: Partial<Record<EntityName, string>> = {
	// example: user: "User",
};

/**
 * Registers entity display names with the global renderer. Call once at
 * application startup (see `main.ts`).
 */
export const registerEntityDisplayNames = (): void => {
	configureEntityNameRenderer(entityDisplayNames);
};
