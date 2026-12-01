import { SetMetadata } from "@nestjs/common";

export const PUBLIC_API_KEY = "swagger:public-api";

/**
 * Marks a controller as part of the public API documentation.
 *
 * Controllers decorated with `@PublicApi()` appear in the public-facing
 * Swagger UI at `/api/docs`. All other controllers are only visible in the
 * internal docs (development only).
 */
export const PublicApi = () => SetMetadata(PUBLIC_API_KEY, true);
