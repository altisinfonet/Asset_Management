import { APP_VERSION_HEADER, SUPPORT_EMAIL } from '@assettracker/schemas';
import { useEffect, useState } from 'react';
import { APP_VERSION } from './config';
import { KEYS, secureStore, type KeyValueStore } from './storage';

/**
 * The support address the operator set in the console's Settings (ED-101; `GET /v1/public/settings`, no sign-in). The
 * last one read is kept on the phone, so Help shows it offline too; before the first answer (or with a server older
 * than the setting) the product's own address.
 */
const ADDRESS = /^[^\s@?&]+@[^\s@?&]+$/;
const TIMEOUT_MS = 8000;

const addressOf = (value: unknown): string | null =>
  typeof value === 'string' && value.length <= 254 && ADDRESS.test(value) ? value : null;

export async function storedSupportEmail(store: KeyValueStore = secureStore): Promise<string> {
  const stored = await store.get(KEYS.supportEmail).catch(() => null);
  return addressOf(stored) ?? SUPPORT_EMAIL;
}

/** Asks the server and keeps the answer; null when it could not be asked (what was kept stays). */
export async function refreshSupportEmail(
  serverUrl: string,
  store: KeyValueStore = secureStore,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(`${serverUrl}/v1/public/settings`, {
      headers: { accept: 'application/json', [APP_VERSION_HEADER]: APP_VERSION },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const address = addressOf(((await res.json()) as { support_email?: unknown }).support_email);
    if (address) await store.set(KEYS.supportEmail, address);
    return address;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The address to show: the kept one at once, then the server's. */
export function useSupportEmail(serverUrl: string | undefined): string {
  const [address, setAddress] = useState(SUPPORT_EMAIL);
  useEffect(() => {
    let gone = false;
    void (async () => {
      const kept = await storedSupportEmail();
      if (!gone) setAddress(kept);
      const fresh = serverUrl ? await refreshSupportEmail(serverUrl) : null;
      if (!gone && fresh) setAddress(fresh);
    })();
    return () => {
      gone = true;
    };
  }, [serverUrl]);
  return address;
}
