import Constants from 'expo-constants';

/** The app's own version (app.json `expo.version`), compared with the server's `min_app_version`. */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.3.1';

/**
 * Plain `http://` servers are accepted only in development: Expo Go and development builds run with
 * `__DEV__` true; a release build (TestFlight, Play, store) requires HTTPS (M3-MOB-03).
 */
export const ALLOW_HTTP: boolean = typeof __DEV__ !== 'undefined' && __DEV__;

/** Defaults until the server's `GET /v1/capabilities` says otherwise. */
export const DEFAULT_CLIENT_ID = 'assettracker-mobile';
export const DEFAULT_REDIRECT_URI = 'assettracker://auth/callback';
