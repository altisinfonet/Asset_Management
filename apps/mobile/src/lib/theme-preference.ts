import { useCallback, useEffect, useState } from 'react';
import type { ThemePreference } from '@/ui/theme';
import { KEYS, type KeyValueStore, secureStore } from './storage';

/**
 * The appearance choice of the Me screen (System / Light / Dark, ED-55), kept on the phone in the same
 * store as the server address (expo-secure-store, works in Expo Go). System is the default and follows
 * the phone. Not tied to the server or the sign-in: changing server or signing out keeps it.
 */
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

export function parsePreference(raw: string | null | undefined): ThemePreference {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export async function loadThemePreference(
  store: KeyValueStore = secureStore,
): Promise<ThemePreference> {
  try {
    return parsePreference(await store.get(KEYS.theme));
  } catch {
    return 'system';
  }
}

export async function saveThemePreference(
  preference: ThemePreference,
  store: KeyValueStore = secureStore,
): Promise<void> {
  if (preference === 'system') await store.remove(KEYS.theme);
  else await store.set(KEYS.theme, preference);
}

/**
 * The stored choice as state: `system` until the store answers, then the stored value; a change
 * applies at once and is written in the background (a failed write only loses the memory of it).
 */
export function useThemePreferenceState(store: KeyValueStore = secureStore) {
  const [preference, setState] = useState<ThemePreference>('system');
  useEffect(() => {
    let cancelled = false;
    void loadThemePreference(store).then((p) => {
      if (!cancelled) setState((current) => (current === 'system' ? p : current));
    });
    return () => {
      cancelled = true;
    };
  }, [store]);
  const setPreference = useCallback(
    (p: ThemePreference) => {
      setState(p);
      void saveThemePreference(p, store).catch(() => undefined);
    },
    [store],
  );
  return { preference, setPreference };
}
