import { z } from 'zod';

/**
 * Mobile app contract pieces shared by the API, the web app and the Expo app (M3-MOB-03, M3-AUTH-01,
 * ED-44): the server's capability document and server URL normalisation. (The setup QR and its
 * `assettracker://setup` link are gone since 0.6.1: the app has the Cloud address built in.)
 */

/** `GET /v1/capabilities` response body: what the app checks before it stores a server URL. */
export const capabilitiesResponseSchema = z.object({
  product: z.literal('assettracker'),
  api_version: z.literal('v1'),
  server_version: z.string(),
  mobile: z.object({
    min_app_version: z.string().regex(/^\d+\.\d+\.\d+$/),
    /** Newest app release the server knows of (ED-56); null or absent (servers before 0.3.6): none. */
    latest_app_version: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .nullable()
      .optional(),
    client_id: z.string(),
    redirect_uris: z.array(z.string()).min(1),
    pkce_methods: z.array(z.literal('S256')).min(1),
    grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])),
    sign_in_methods: z.array(z.enum(['password'])),
    mfa_methods: z.array(z.enum(['totp', 'recovery_code'])),
    access_token_ttl_seconds: z.number().int().positive(),
  }),
});
export type CapabilitiesResponse = z.infer<typeof capabilitiesResponseSchema>;

/**
 * Minimum app version (ED-56): the app sends its version on every request; the server answers the
 * oldest version it serves (and the newest release, when set) on those responses and refuses an older
 * app with `426 app-update-required` (header names in lower case, as `Headers.get` takes them).
 */
export const APP_VERSION_HEADER = 'x-app-version';
export const APP_MIN_VERSION_HEADER = 'x-app-min-version';
export const APP_LATEST_VERSION_HEADER = 'x-app-latest-version';
export const APP_UPDATE_REQUIRED = 'app-update-required';

export type ServerUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'https-required' | 'has-credentials' };

/**
 * Normalises a configured server address (the app's `EXPO_PUBLIC_API_URL`) into a server base URL: scheme added when missing
 * (https), path, query and fragment dropped (the API lives at `<base>/v1`), no trailing slash.
 * Plain `http://` is accepted only when `allowHttp` (development builds and Expo Go, for a LAN stack).
 */
export function normalizeServerUrl(input: string, opts: { allowHttp: boolean }): ServerUrlResult {
  const raw = input.trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return { ok: false, reason: 'invalid' };
  if (!url.hostname) return { ok: false, reason: 'invalid' };
  if (url.username || url.password) return { ok: false, reason: 'has-credentials' };
  if (url.protocol === 'http:' && !opts.allowHttp) return { ok: false, reason: 'https-required' };
  return { ok: true, url: `${url.protocol}//${url.host}` };
}

/** `a.b.c` >= `x.y.z`, numerically. */
export function versionAtLeast(version: string, minimum: string): boolean {
  const a = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const b = minimum.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}
