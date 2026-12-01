/**
 * Defines build-injected environment variables available in the application.
 */
interface ImportMetaEnv {
	readonly VITE_BUILD_VERSION: string;
	readonly VITE_BUILD_COMMIT: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
