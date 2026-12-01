import type { Page } from "./page.model.js";

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

export interface ResolvedPagination {
	limit: number;
	offset: number;
}

/**
 * Clamp paginator inputs to safe bounds (positive limit capped at
 * {@link MAX_PAGE_LIMIT}, non-negative offset).
 */
export const resolvePagination = (
	limit: number | null | undefined,
	offset: number | null | undefined,
): ResolvedPagination => ({
	limit: Math.min(Math.max(1, limit ?? DEFAULT_PAGE_LIMIT), MAX_PAGE_LIMIT),
	offset: Math.max(0, offset ?? 0),
});

/**
 * Assemble a {@link Page} from a page of rows plus the total count.
 */
export const buildPage = <TNode>(args: {
	nodes: TNode[];
	totalCount: number;
	limit: number;
	offset: number;
}): Page<TNode> => ({
	nodes: args.nodes,
	pageInfo: {
		totalCount: args.totalCount,
		limit: args.limit,
		offset: args.offset,
		hasMore: args.offset + args.nodes.length < args.totalCount,
	},
});
