import { Field, ObjectType } from "@nestjs/graphql";

import { PageInfoModel } from "./page-info.model.js";

import type { Type } from "@nestjs/common";

export interface Page<TNode> {
	nodes: TNode[];
	pageInfo: PageInfoModel;
}

/**
 * Build a `${name}Page` GraphQL object type for a paginated list of `NodeType`.
 *
 * Uses an index-based shape (`nodes` + `pageInfo { totalCount limit offset
 * hasMore }`) rather than Relay edges/cursors — admin tables typically need
 * "page X of Y" UX, not opaque cursors.
 *
 * @example
 * ```ts
 * @ObjectType()
 * class UserPage extends createPageType(User, "User") {}
 * ```
 */
export const createPageType = <TNode>(
	NodeType: Type<TNode>,
	name: string,
): Type<Page<TNode>> => {
	@ObjectType(`${name}Page`)
	class PageClass implements Page<TNode> {
		@Field(() => [NodeType])
		public nodes!: TNode[];

		@Field(() => PageInfoModel)
		public pageInfo!: PageInfoModel;
	}

	return PageClass;
};
