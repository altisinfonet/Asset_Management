import {
  APP_VERSION_HEADER,
  type CapabilitiesResponse,
  capabilitiesResponseSchema,
  healthResponseSchema,
  normalizeServerUrl,
  versionAtLeast,
} from '@assettracker/schemas';

export type ServerCheck =
  | { ok: true; url: string; capabilities: CapabilitiesResponse }
  | {
      ok: false;
      reason:
        | 'empty'
        | 'invalid'
        | 'https-required'
        | 'has-credentials'
        | 'unreachable'
        | 'not-assettracker'
        | 'unhealthy'
        | 'app-too-old';
      url?: string;
      /** For `app-too-old`: the oldest app version the server serves. */
      minAppVersion?: string;
    };

/** Fetches `GET /v1/capabilities` of a stored server (Update required's Check again); null when unreadable. */
export async function fetchCapabilities(
  url: string,
  opts: { appVersion: string; fetch?: typeof fetch },
): Promise<CapabilitiesResponse | null> {
  try {
    const res = await getJson(opts.fetch ?? fetch, `${url}/v1/capabilities`, opts.appVersion);
    const parsed = capabilitiesResponseSchema.safeParse(res.body);
    return res.status === 200 && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** What the connect screen says for each failure (plain language, no jargon beyond the URL). */
export const SERVER_MESSAGES: Record<Exclude<ServerCheck, { ok: true }>['reason'], string> = {
  empty: 'Enter the address of your Asset Tracker server.',
  invalid: 'That does not look like a web address. Example: https://assets.example.org',
  'https-required':
    'The address must start with https:// (plain http:// works only in development).',
  'has-credentials': 'Leave the user name and password out of the address.',
  unreachable:
    'Could not reach the server. Check the address, that the phone is on the right network, and that the server is running.',
  'not-assettracker': 'This address answers, but it is not an Asset Tracker server.',
  unhealthy:
    'The server answers but is not healthy right now (its database is down). Try again later.',
  'app-too-old': 'This server needs a newer version of the app. Update the app and try again.',
};

const TIMEOUT_MS = 8000;

async function getJson(
  fetchFn: typeof fetch,
  url: string,
  appVersion: string,
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, {
      // The app's version (ED-56), as on every request to the server.
      headers: { accept: 'application/json', [APP_VERSION_HEADER]: appVersion },
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validates a server before the app stores it (M3-MOB-03): the address is normalised (HTTPS required
 * unless `allowHttp`), `/v1/health` must answer healthy, and `/v1/capabilities` must describe an Asset
 * Tracker API v1 that still serves this app version.
 */
export async function checkServer(
  input: string,
  opts: { allowHttp: boolean; appVersion: string; fetch?: typeof fetch },
): Promise<ServerCheck> {
  const normalized = normalizeServerUrl(input, { allowHttp: opts.allowHttp });
  if (!normalized.ok) return { ok: false, reason: normalized.reason };
  const url = normalized.url;
  const fetchFn = opts.fetch ?? fetch;

  let health: { status: number; body: unknown };
  try {
    health = await getJson(fetchFn, `${url}/v1/health`, opts.appVersion);
  } catch {
    return { ok: false, reason: 'unreachable', url };
  }
  const parsedHealth = healthResponseSchema.safeParse(health.body);
  if (!parsedHealth.success) return { ok: false, reason: 'not-assettracker', url };
  if (parsedHealth.data.status !== 'ok') return { ok: false, reason: 'unhealthy', url };

  let caps: { status: number; body: unknown };
  try {
    caps = await getJson(fetchFn, `${url}/v1/capabilities`, opts.appVersion);
  } catch {
    return { ok: false, reason: 'unreachable', url };
  }
  const parsed = capabilitiesResponseSchema.safeParse(caps.body);
  if (caps.status !== 200 || !parsed.success) return { ok: false, reason: 'not-assettracker', url };
  if (!versionAtLeast(opts.appVersion, parsed.data.mobile.min_app_version)) {
    return {
      ok: false,
      reason: 'app-too-old',
      url,
      minAppVersion: parsed.data.mobile.min_app_version,
    };
  }
  return { ok: true, url, capabilities: parsed.data };
}
