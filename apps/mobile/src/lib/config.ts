import Constants, { ExecutionEnvironment } from 'expo-constants';

/**
 * The app's own version (app.json `expo.version`), compared with the server's `min_app_version` and
 * sent on every request as `X-App-Version` (ED-56).
 */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.3.4';

/** The product name (app.json `expo.name`; a placeholder until founder decision F-30). */
export const APP_NAME: string = Constants.expoConfig?.name ?? 'Asset Tracker';

/**
 * Plain `http://` servers are accepted only in development: Expo Go and development builds run with
 * `__DEV__` true; a release build (TestFlight, Play, store) requires HTTPS (M3-MOB-03).
 */
export const ALLOW_HTTP: boolean = typeof __DEV__ !== 'undefined' && __DEV__;

/** Defaults until the server's `GET /v1/capabilities` says otherwise. */
export const DEFAULT_CLIENT_ID = 'assettracker-mobile';
export const DEFAULT_REDIRECT_URI = 'assettracker://auth/callback';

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
  };
}

export const APP_LINKS: AppLinks = readAppLinks();

/**
 * Running inside Expo Go (the founder's phones in M3): there is no store page for this app; an update
 * is a newer version of the project loaded again in Expo Go.
 */
export const IN_EXPO_GO: boolean =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
