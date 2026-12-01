import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import { randomUUID } from "node:crypto";

import { Item } from "../models/item.model.js";

// In-memory store for demonstration purposes.
const items: Item[] = [];

@Resolver(() => Item)
export class ItemResolver {
	@Query(() => [Item], { description: "List all items" })
	public items(): Item[] {
		return items;
	}

	@Mutation(() => Item, { description: "Create a new item" })
	public createItem(
		@Args("name") name: string,
		@Args("description", { nullable: true }) description?: string,
	): Item {
		const item: Item = {
			id: randomUUID(),
			name,
			...(description !== undefined && { description }),
			createdAt: new Date(),
		};

		items.push(item);

		return item;
	}
}
