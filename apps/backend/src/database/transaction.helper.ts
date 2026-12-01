import type { DbClient } from "./database.helper.js";

/**
 * The transaction client passed to a Drizzle `db.transaction` callback.
 * Use this in place of `DbClient` whenever a method participates in a transaction.
 */
export type Tx = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

/**
 * Either an active transaction or the root client. Useful for single-statement
 * methods that follow the `const client = tx ?? this.db` pattern, where
 * atomicity does not need to be enforced by the callee.
 */
export type TxOrDb = Tx | DbClient;

/**
 * Standard options bag for methods that may join a caller's transaction.
 * Extend (`interface FooOpts extends TxOpts { … }`) when additional options
 * are needed alongside `tx`.
 */
export interface TxOpts {
	tx?: Tx;
}

/**
 * Run `work` inside a transaction, joining the caller's transaction if
 * `opts.tx` is provided, otherwise opening a fresh one on `db`.
 *
 * Use for multi-statement methods that need atomicity but may be composed
 * by callers into a wider transaction.
 *
 * Contract — read this before adopting `TxOpts` on a public method:
 *   Methods accepting `TxOpts` MAY join a caller's transaction. They MUST NOT
 *   enqueue post-commit side effects (notifications, events, cache invalidation)
 *   directly — return them to the caller or use an outbox. When the method is
 *   joined, the commit happens later in the caller's scope, so any "after
 *   commit" reasoning inside the callee is wrong.
 */
export async function runInTx<T>(
	db: DbClient,
	opts: TxOpts | undefined,
	work: (tx: Tx) => Promise<T>,
): Promise<T> {
	return opts?.tx ? await work(opts.tx) : await db.transaction(work);
}
