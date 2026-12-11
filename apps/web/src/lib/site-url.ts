/** The public website's address in development (`pnpm --filter @assettracker/site dev` or `serve`). */
export const DEFAULT_SITE_URL = 'http://localhost:3005';

/**
 * The base URL of the public website (apps/site), without a trailing slash: where the Help page links the guides
 * (`/help/<slug>/`, ED-83). Set at build time with `NEXT_PUBLIC_SITE_URL` (e.g. `https://assettrack.com`); the
 * default is the site's local development address.
 */
export function resolveSiteUrl(value: string | undefined): string {
  const url = value?.trim() || DEFAULT_SITE_URL;
  return url.replace(/\/+$/, '');
}

// Named in full so Next.js inlines it at build time.
export const SITE_URL: string = resolveSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);
