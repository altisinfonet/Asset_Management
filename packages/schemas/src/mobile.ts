import { z } from 'zod';

/**
 * Mobile app contract pieces shared by the API, the web app and the Expo app (M3-MOB-03, M3-AUTH-01,
 * ED-44): the server's capability document, the setup QR link and server URL normalisation.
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

/** The scheme the setup QR uses. Scanned inside the app, never opened by the phone's camera app. */
export const SETUP_LINK_PREFIX = 'assettracker://setup';

export interface SetupLink {
  /** Base URL of the server, as the phone reaches it (`https://assets.example.org`, `http://192.168.1.101:3000`). */
  server: string;
  /** Optional organisation slug: preselects the organisation at sign-in. */
  tenant?: string;
}

const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/);

export type ServerUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'https-required' | 'has-credentials' };

/**
 * Normalises what a person typed or a QR carried into a server base URL: scheme added when missing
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

/** The text a setup QR encodes. Holds no secret: a server address and, optionally, an organisation slug. */
export function buildSetupLink(link: SetupLink): string {
  const params = new URLSearchParams({ server: link.server });
  if (link.tenant) params.set('tenant', link.tenant);
  return `${SETUP_LINK_PREFIX}?${params.toString()}`;
}

/** Reads a scanned setup QR; `null` for anything that is not one (another QR, a label, garbage). */
export function parseSetupLink(text: string): SetupLink | null {
  const value = text.trim();
  if (!value.toLowerCase().startsWith(`${SETUP_LINK_PREFIX}?`)) return null;
  const params = new URLSearchParams(value.slice(SETUP_LINK_PREFIX.length + 1));
  const server = params.get('server');
  if (!server) return null;
  const tenant = params.get('tenant');
  if (tenant !== null && !slugSchema.safeParse(tenant).success) return null;
  return { server, ...(tenant ? { tenant } : {}) };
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
