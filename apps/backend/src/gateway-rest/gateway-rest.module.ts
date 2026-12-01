import { Module } from "@nestjs/common";

/**
 * REST transport gateway. Register REST controllers here; mark public ones
 * with `@PublicApi()` (see `decorators/public-api.decorator.ts`) so they
 * surface in the public OpenAPI docs at `/api/docs`.
 *
 * Runs alongside the GraphQL gateway; delete this module and its
 * `gateway-rest` directory if the service only exposes GraphQL.
 */
@Module({
	controllers: [],
	providers: [],
})
export class GatewayRestModule {}
