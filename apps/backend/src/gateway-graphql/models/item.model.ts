import { Field, ID, ObjectType } from "@nestjs/graphql";

@ObjectType()
export class Item {
	@Field(() => ID)
	public id!: string;

	@Field()
	public name!: string;

	@Field({ nullable: true })
	public description?: string;

	@Field()
	public createdAt!: Date;
}
