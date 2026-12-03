import { useSyncExternalStore } from 'react';
import { AppVersionGate, type AppUpdateState } from './app-version';
import { APP_VERSION } from './config';
import { KEYS, type KeyValueStore, secureStore } from './storage';

/**
 * The app's side of the minimum version (ED-56) that needs Expo: the one gate of this app version (bound to
 * the stored server; reset when the server changes), the hook for screens, and the memory of a dismissed
 * "A newer version is available". The plain logic is in `app-version.ts` (also used by the live tests in Node).
 */
export const appVersionGate = new AppVersionGate(APP_VERSION);

/** The update state for screens. */
export function useAppUpdate(gate: AppVersionGate = appVersionGate): AppUpdateState {
  return useSyncExternalStore(gate.subscribe, gate.snapshot, gate.snapshot);
}

// ------------------------------------------------------------- "A newer version" banner memory

/** The newest release whose banner was dismissed on this phone (shown again for a newer one). */
export async function loadDismissedVersion(
  store: KeyValueStore = secureStore,
): Promise<string | null> {
  try {
    return await store.get(KEYS.updateDismissed);
  } catch {
    return null;
  }
}

export async function saveDismissedVersion(
  version: string,
  store: KeyValueStore = secureStore,
): Promise<void> {
  try {
    await store.set(KEYS.updateDismissed, version);
  } catch {
    // only the memory of the dismissal is lost
  }
}
