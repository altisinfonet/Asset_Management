import { normalizeServerUrl } from '@assettracker/schemas';
import Constants, { ExecutionEnvironment } from 'expo-constants';

/**
 * The app's own version (app.json `expo.version`), compared with the server's `min_app_version` and
 * sent on every request as `X-App-Version` (ED-56).
 */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.3.4';

/** The product name (app.json `expo.name`; a placeholder until founder decision F-30). */
export const APP_NAME: string = Constants.expoConfig?.name ?? 'Asset Tracker';

/**
 * A development run (Expo Go, development builds): `__DEV__` true. Plain `http://` server addresses are
 * accepted only then; a release build (TestFlight, Play, store) requires HTTPS (M3-MOB-03).
 */
export const IS_DEV: boolean = typeof __DEV__ !== 'undefined' && __DEV__;
export const ALLOW_HTTP: boolean = IS_DEV;

/** The app's OAuth client and redirect (the server's `GET /v1/capabilities` lists the same). */
export const DEFAULT_CLIENT_ID = 'assettracker-mobile';
export const DEFAULT_REDIRECT_URI = 'assettracker://auth/callback';

/**
 * THE address of Asset Tracker Cloud (plan decision 32: one shared `app.<domain>` for every customer).
 * The app has it built in; there is no server to choose and no setup QR. A placeholder until the
 * founder registers the domain: change it here, in this one place, before a store build.
 */
export const CLOUD_API_URL = 'https://app.assettracker.example';

/**
 * The server this build talks to: `EXPO_PUBLIC_API_URL` when set (development: `apps/mobile/.env`
 * with the PC's network address for Expo Go, e.g. `http://192.168.1.101:3001`; Expo inlines it when
 * the bundle is built), otherwise the Cloud address. An address that is not valid for this build (plain
 * `http://` in a release build, a typo) is ignored in favour of the Cloud address.
 */
export function configuredServerUrl(
  fromEnv: string | undefined = process.env.EXPO_PUBLIC_API_URL,
  allowHttp: boolean = ALLOW_HTTP,
): string {
  if (fromEnv && fromEnv.trim()) {
    const normalized = normalizeServerUrl(fromEnv, { allowHttp });
    if (normalized.ok) return normalized.url;
    console.warn(`EXPO_PUBLIC_API_URL "${fromEnv}" is not usable here; using ${CLOUD_API_URL}.`);
  }
  return CLOUD_API_URL;
}

/**
 * The address of the public website (apps/site), beside the Cloud address: Help and support opens its guides
 * (`/help/`, ED-83). A placeholder until the founder registers the domain: change it here, with CLOUD_API_URL.
 */
export const CLOUD_SITE_URL = 'https://assettracker.example';

/**
 * The website this build links to: `EXPO_PUBLIC_SITE_URL` when set (development: the PC's network address of the
 * local site, e.g. `http://192.168.1.101:3005`), otherwise the Cloud website. Same rules as the server address.
 */
export function configuredSiteUrl(
  fromEnv: string | undefined = process.env.EXPO_PUBLIC_SITE_URL,
  allowHttp: boolean = ALLOW_HTTP,
): string {
  if (fromEnv && fromEnv.trim()) {
    const normalized = normalizeServerUrl(fromEnv, { allowHttp });
    if (normalized.ok) return normalized.url;
    console.warn(`EXPO_PUBLIC_SITE_URL "${fromEnv}" is not usable here; using ${CLOUD_SITE_URL}.`);
  }
  return CLOUD_SITE_URL;
}

/**
 * The documentation site (apps/docs, `docs.<domain>`, ADR 0013) built into the app: empty until the founder chooses
 * the domain, so Help and support opens the website's guides (`/help/`) as before. Set it here (with CLOUD_SITE_URL)
 * when the docs site is published; Help then opens `${docs}/guides/`.
 */
export const CLOUD_DOCS_URL = '';

/**
 * The documentation site this build links to: `EXPO_PUBLIC_DOCS_URL` when set (development: the PC's network address
 * of the local docs site, e.g. `http://192.168.1.101:3006`), otherwise CLOUD_DOCS_URL (empty: no docs site yet).
 */
export function configuredDocsUrl(
  fromEnv: string | undefined = process.env.EXPO_PUBLIC_DOCS_URL,
  allowHttp: boolean = ALLOW_HTTP,
): string {
  if (fromEnv && fromEnv.trim()) {
    const normalized = normalizeServerUrl(fromEnv, { allowHttp });
    if (normalized.ok) return normalized.url;
    console.warn(`EXPO_PUBLIC_DOCS_URL "${fromEnv}" is not usable here; using the built-in one.`);
  }
  return CLOUD_DOCS_URL;
}

/** The server of the app: the configured address and the app's OAuth client. */
export interface AppServer {
  /** Base URL (`https://app.assettracker.example`; `http://192.168.1.101:3001` in development). */
  url: string;
  clientId: string;
  redirectUri: string;
}

export function appServer(url: string = configuredServerUrl()): AppServer {
  return { url, clientId: DEFAULT_CLIENT_ID, redirectUri: DEFAULT_REDIRECT_URI };
}

/**
 * Links of the app (ED-56, M3-QA-02), from app config `expo.extra.links` so a release changes them in
 * one place: the store pages (Update required's button), the privacy policy and the support page (Me).
 * Empty until the founder publishes them (F-24); the screens then say so instead of opening nothing.
 */
export interface AppLinks {
  storeIos: string | null;
  storeAndroid: string | null;
  privacy: string | null;
  support: string | null;
  /** M6-MOBL-02 (ED-80): the public page on account deletion (the marketing site's, once it exists). */
  deleteAccount: string | null;
}

function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\/\S+$/.test(value.trim()) ? value.trim() : null;
}

export function readAppLinks(extra: unknown = Constants.expoConfig?.extra): AppLinks {
  const links = (extra as { links?: Record<string, unknown> } | undefined)?.links ?? {};
  return {
    storeIos: httpsUrl(links.storeIos),
    storeAndroid: httpsUrl(links.storeAndroid),
    privacy: httpsUrl(links.privacy),
    support: httpsUrl(links.support),
    deleteAccount: httpsUrl(links.deleteAccount),
  };
}

export const APP_LINKS: AppLinks = readAppLinks();

/**
 * Running inside Expo Go (the founder's phones in M3): there is no store page for this app; an update
 * is a newer version of the project loaded again in Expo Go.
 */
export const IN_EXPO_GO: boolean =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
