import KeyvValkey from "@keyv/valkey";

import { KeyvClient, KeyvClientFactory, RedisClient } from "./client.helper.js";

import type { FactoryProvider } from "@nestjs/common";

export const keyvFactories: FactoryProvider[] = [
	{
		provide: KeyvClientFactory,
		inject: [RedisClient],
		useFactory: (client: RedisClient) => {
			// eslint-disable-next-line @typescript-eslint/no-unsafe-argument
			const store = new KeyvValkey(client as any);

			return new KeyvClientFactory(store);
		},
	},
	{
		provide: KeyvClient,
		inject: [KeyvClientFactory],
		useFactory: (factory: KeyvClientFactory) => factory.create(),
	},
];
