import { Keyv } from "keyv";

import type { Redis } from "ioredis";
import type { KeyvStorageAdapter } from "keyv";

/**
 * DI token providing the raw ioredis client with proper type information.
 */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Intentional pattern for NestJS DI typing
export class RedisClient extends (class {} as new () => Redis) {}

/**
 * DI token providing the default Keyv client with proper type information.
 */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Intentional pattern for NestJS DI typing
export class KeyvClient extends (class {} as new () => Keyv) {}

/**
 * Factory for creating namespaced Keyv clients over a shared store.
 */
export class KeyvClientFactory {
	private readonly defaultInstance: KeyvClient;

	public constructor(private readonly store: KeyvStorageAdapter) {
		this.defaultInstance = new Keyv({ store: this.store });
	}

	public create(namespace?: string): KeyvClient {
		if (!namespace) {
			return this.defaultInstance;
		}

		return new Keyv({ store: this.store, namespace });
	}
}
