import * as SecureStore from 'expo-secure-store';

/**
 * Everything the app keeps on the phone lives in expo-secure-store (iOS Keychain, Android Keystore),
 * never in plain storage (M3-MOB-04). Items are readable only while the device is unlocked and never
 * migrate to another device through a backup.
 */
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const KEYS = {
  /**
   * Before 0.6.1 the server address chosen on the connect screen (or from a setup QR). The app now has
   * its address built in (`configuredServerUrl`); a stored one is read once at start and removed.
   */
  legacyServer: 'at.server.v1',
  tokens: 'at.tokens.v1',
  deviceId: 'at.device-id.v1',
  /** Appearance: `light` or `dark`; absent = follow the phone (ED-55). */
  theme: 'at.theme.v1',
  /** Accent preset (`teal`, `blue`...); absent = violet-pink (ED-55). */
  accent: 'at.accent.v1',
  /** The newest app release whose "A newer version is available" banner was dismissed (ED-56). */
  updateDismissed: 'at.update-dismissed.v1',
  /** The layout direction the app last reloaded for, and when (the loop guard of `@/i18n/direction`). */
  directionReload: 'at.direction-reload.v1',
  /** The support address the server last answered (ED-101), for Help without a connection. */
  supportEmail: 'at.support-email.v1',
  /** The last "ask the receiver" setting read (ED-109), for a sheet without a connection. Per sign-in. */
  receiverSetting: 'at.receiver-setting.v1',
} as const;

export interface StoredTokens {
  access: string;
  /** Epoch milliseconds. */
  accessExpiresAt: number;
  refresh: string;
  sessionId: string;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export const secureStore: KeyValueStore = {
  get: (key) => SecureStore.getItemAsync(key, OPTIONS),
  set: (key, value) => SecureStore.setItemAsync(key, value, OPTIONS),
  remove: (key) => SecureStore.deleteItemAsync(key, OPTIONS),
};

async function readJson<T>(store: KeyValueStore, key: string): Promise<T | null> {
  const raw = await store.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    await store.remove(key);
    return null;
  }
}

/** The token store: tokens only ever pass through here (M3-MOB-04). */
export class TokenStore {
  constructor(private readonly store: KeyValueStore = secureStore) {}

  load(): Promise<StoredTokens | null> {
    return readJson<StoredTokens>(this.store, KEYS.tokens);
  }

  save(tokens: StoredTokens): Promise<void> {
    return this.store.set(KEYS.tokens, JSON.stringify(tokens));
  }

  clear(): Promise<void> {
    return this.store.remove(KEYS.tokens);
  }
}

/**
 * A random id for this installation, made once and kept: the server binds refresh tokens to it, and
 * the Security page tells phones apart by it. Not a hardware identifier.
 */
export async function deviceId(
  store: KeyValueStore = secureStore,
  random: () => string,
): Promise<string> {
  const existing = await store.get(KEYS.deviceId);
  if (existing && /^[A-Za-z0-9._:-]{8,128}$/.test(existing)) return existing;
  const id = `app-${random()}`;
  await store.set(KEYS.deviceId, id);
  return id;
}
