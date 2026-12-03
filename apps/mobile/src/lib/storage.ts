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
  server: 'at.server.v1',
  tokens: 'at.tokens.v1',
  deviceId: 'at.device-id.v1',
  /** Appearance: `light` or `dark`; absent = follow the phone (ED-55). */
  theme: 'at.theme.v1',
  /** Accent preset (`teal`, `blue`...); absent = violet-pink (ED-55). */
  accent: 'at.accent.v1',
  /** The newest app release whose "A newer version is available" banner was dismissed (ED-56). */
  updateDismissed: 'at.update-dismissed.v1',
} as const;

export interface StoredServer {
  /** Base URL, as validated (`https://assets.example.org`, `http://192.168.1.101:3000` in development). */
  url: string;
  /** Organisation slug from the setup QR: preselects the organisation at sign-in. */
  tenant?: string;
  serverVersion?: string;
  clientId: string;
  redirectUri: string;
}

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

export class ServerStore {
  constructor(private readonly store: KeyValueStore = secureStore) {}

  load(): Promise<StoredServer | null> {
    return readJson<StoredServer>(this.store, KEYS.server);
  }

  save(server: StoredServer): Promise<void> {
    return this.store.set(KEYS.server, JSON.stringify(server));
  }

  clear(): Promise<void> {
    return this.store.remove(KEYS.server);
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
