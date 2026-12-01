import { ArgsType, Field, Int } from "@nestjs/graphql";

/**
 * Standard offset-based pagination arguments for list queries.
 */
@ArgsType()
export class PaginationArgs {
	@Field(() => Int, { nullable: true })
	public limit!: number | null;

	@Field(() => Int, { nullable: true })
	public offset!: number | null;
}
