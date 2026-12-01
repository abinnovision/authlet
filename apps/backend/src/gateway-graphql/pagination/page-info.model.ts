import { Field, Int, ObjectType } from "@nestjs/graphql";

@ObjectType("PageInfo")
export class PageInfoModel {
	@Field(() => Int)
	public totalCount!: number;

	@Field(() => Int)
	public limit!: number;

	@Field(() => Int)
	public offset!: number;

	@Field(() => Boolean)
	public hasMore!: boolean;
}
