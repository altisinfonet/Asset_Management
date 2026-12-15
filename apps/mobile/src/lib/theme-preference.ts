import { useCallback, useEffect, useState } from 'react';
import { t } from '@/i18n';
import { type AccentName, DEFAULT_ACCENT, type ThemePreference } from '@/ui/theme';
import { KEYS, type KeyValueStore, secureStore } from './storage';

/**
 * The appearance choices of the Me screen (ED-55): System / Light / Dark and the accent colour preset,
 * kept on the phone in the same store as the server address (expo-secure-store, works in Expo Go).
 * System and Violet-pink are the defaults (nothing stored). Not tied to the server or the sign-in:
 * changing server or signing out keeps them.
 */
/** The `label` of each option is read when it is shown (a getter), so it follows the language. */
export const THEME_PREFERENCES: ReadonlyArray<{ value: ThemePreference; readonly label: string }> =
  [
    {
      value: 'system',
      get label() {
        return t('me.appearance.themes.system');
      },
    },
    {
      value: 'light',
      get label() {
        return t('me.appearance.themes.light');
      },
    },
    {
      value: 'dark',
      get label() {
        return t('me.appearance.themes.dark');
      },
    },
  ];

export const ACCENTS: ReadonlyArray<{ value: AccentName; readonly label: string }> = [
  {
    value: 'violet-pink',
    get label() {
      return t('me.appearance.accents.violetPink');
    },
  },
  {
    value: 'teal',
    get label() {
      return t('me.appearance.accents.teal');
    },
  },
  {
    value: 'blue',
    get label() {
      return t('me.appearance.accents.blue');
    },
  },
  {
    value: 'orange',
    get label() {
      return t('me.appearance.accents.orange');
    },
  },
  {
    value: 'green',
    get label() {
      return t('me.appearance.accents.green');
    },
  },
  {
    value: 'rose',
    get label() {
      return t('me.appearance.accents.rose');
    },
  },
  {
    value: 'purple',
    get label() {
      return t('me.appearance.accents.purple');
    },
  },
  {
    value: 'graphite',
    get label() {
      return t('me.appearance.accents.graphite');
    },
  },
];

/**
 * Columns of the accent grid on Me (eight equal tiles, never a lone stretched one): four in a row, or
 * two on a narrow phone (under 360 pt) or with large text (font scale above 1.3), where four labels
 * would not fit. Both divide eight, so every row is full.
 */
export function accentColumns(windowWidth: number, fontScale: number): 2 | 4 {
  return windowWidth >= 360 && fontScale <= 1.3 ? 4 : 2;
}

export function parsePreference(raw: string | null | undefined): ThemePreference {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function parseAccent(raw: string | null | undefined): AccentName {
  return ACCENTS.find((a) => a.value === raw)?.value ?? DEFAULT_ACCENT;
}

async function read(store: KeyValueStore, key: string): Promise<string | null> {
  try {
    return await store.get(key);
  } catch {
    return null;
  }
}

export async function loadThemePreference(
  store: KeyValueStore = secureStore,
): Promise<ThemePreference> {
  return parsePreference(await read(store, KEYS.theme));
}

export async function saveThemePreference(
  preference: ThemePreference,
  store: KeyValueStore = secureStore,
): Promise<void> {
  if (preference === 'system') await store.remove(KEYS.theme);
  else await store.set(KEYS.theme, preference);
}

export async function loadAccent(store: KeyValueStore = secureStore): Promise<AccentName> {
  return parseAccent(await read(store, KEYS.accent));
}

export async function saveAccent(
  accent: AccentName,
  store: KeyValueStore = secureStore,
): Promise<void> {
  if (accent === DEFAULT_ACCENT) await store.remove(KEYS.accent);
  else await store.set(KEYS.accent, accent);
}

/**
 * The stored choices as state: the defaults until the store answers, then the stored values; a change
 * applies at once and is written in the background (a failed write only loses the memory of it).
 */
export function useThemePreferenceState(store: KeyValueStore = secureStore) {
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [accent, setAccentState] = useState<AccentName>(DEFAULT_ACCENT);
  // The store has answered (the launch screen waits for it so the first frame has the right theme).
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadThemePreference(store), loadAccent(store)]).then(([p, a]) => {
      if (cancelled) return;
      // A choice made before the store answered wins.
      setPreferenceState((current) => (current === 'system' ? p : current));
      setAccentState((current) => (current === DEFAULT_ACCENT ? a : current));
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [store]);
  const setPreference = useCallback(
    (p: ThemePreference) => {
      setPreferenceState(p);
      void saveThemePreference(p, store).catch(() => undefined);
    },
    [store],
  );
  const setAccent = useCallback(
    (a: AccentName) => {
      setAccentState(a);
      void saveAccent(a, store).catch(() => undefined);
    },
    [store],
  );
  return { preference, setPreference, accent, setAccent, loaded };
}
