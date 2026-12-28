// Types of bundle-openapi.mjs for the TypeScript tests.
export const OPENAPI_SOURCE: string;
export const OPENAPI_BUNDLE: string;
/** The contract served at GET /v1/openapi.json: without the operator console and what only it used. */
export function publicContract<T extends { paths: Record<string, unknown> }>(source: T): T;
export function bundleOpenApi(): void;
