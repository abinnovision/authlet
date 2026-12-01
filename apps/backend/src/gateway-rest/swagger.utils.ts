import { DiscoveryService, Reflector } from "@nestjs/core";

import { PUBLIC_API_KEY } from "./decorators/index.js";

import type { INestApplication } from "@nestjs/common";
import type { OpenAPIObject } from "@nestjs/swagger";

const SWAGGER_API_TAGS_KEY = "swagger/apiUseTags";

/**
 * Collect the Swagger tags of all controllers marked with `@PublicApi()`.
 */
export function getPublicApiTags(app: INestApplication): Set<string> {
	const discovery = app.get(DiscoveryService);
	const reflector = app.get(Reflector);
	const tags = new Set<string>();

	for (const wrapper of discovery.getControllers()) {
		if (!wrapper.metatype) {
			continue;
		}

		const isPublic = reflector.get<boolean>(PUBLIC_API_KEY, wrapper.metatype);

		if (isPublic) {
			const controllerTags: string[] =
				(Reflect.getMetadata(SWAGGER_API_TAGS_KEY, wrapper.metatype) as
					string[] | undefined) ?? [];

			for (const tag of controllerTags) {
				tags.add(tag);
			}
		}
	}

	return tags;
}

/**
 * Return a copy of the OpenAPI document containing only operations whose tags
 * overlap with the provided set.
 */
export function filterDocumentByTags(
	document: OpenAPIObject,
	tags: Set<string>,
): OpenAPIObject {
	const paths: OpenAPIObject["paths"] = {};

	for (const [path, pathItem] of Object.entries(document.paths)) {
		const filtered: Record<string, unknown> = {};

		for (const [method, operation] of Object.entries(
			pathItem as Record<string, unknown>,
		)) {
			const op = operation as { tags?: string[] };

			if (op.tags?.some((t) => tags.has(t))) {
				filtered[method] = operation;
			}
		}

		if (Object.keys(filtered).length > 0) {
			paths[path] = filtered;
		}
	}

	return { ...document, paths };
}
