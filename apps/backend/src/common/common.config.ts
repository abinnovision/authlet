import { configx } from "@abinnovision/nestjs-configx";
import { Injectable } from "@nestjs/common";
import z from "zod";

const BACKEND_PREFIX = "/api/v1/";

/**
 * Normalizes a URL by setting its pathname to the specified base path.
 */
const normalizeUrl = (input: string, basePath?: string): URL => {
	const url = new URL(input);
	url.pathname = basePath ?? "";

	return url;
};

/**
 * Ensures the input path does not start with a slash so it can be resolved
 * relative to a base URL.
 */
const normalizeInputPath = (path: string): string => {
	return path.startsWith("/") ? path.slice(1) : path;
};

/**
 * Shared configuration for building absolute URLs to the backend and web
 * applications (used for emails, OpenAPI server URLs, redirects, etc.).
 */
@Injectable()
export class CommonConfig extends configx(
	z.object({
		APP_BASE_URL_BACKEND: z
			.string()
			.pipe(z.url())
			.transform((url) => normalizeUrl(url, BACKEND_PREFIX)),

		APP_BASE_URL_WEB: z
			.string()
			.pipe(z.url())
			.transform((url) => normalizeUrl(url)),
	}),
) {
	/**
	 * Generates an absolute URL to the backend application, automatically
	 * prefixed with the API base path.
	 *
	 * @param path The path to append to the base URL.
	 * @returns The absolute URL as a string.
	 */
	public getBackendUrl(path = ""): string {
		return new URL(
			normalizeInputPath(path),
			this.APP_BASE_URL_BACKEND,
		).toString();
	}

	/**
	 * Generates an absolute URL to the web application.
	 *
	 * @param path The path to append to the base URL.
	 * @returns The absolute URL as a string.
	 */
	public getWebUrl(path = ""): string {
		return new URL(normalizeInputPath(path), this.APP_BASE_URL_WEB).toString();
	}
}
