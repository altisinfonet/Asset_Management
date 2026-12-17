import type { components, TypedClient } from '@assettracker/api-client';
import type { KeyValueStore } from './storage';

/**
 * Push notifications on the phone (M6-MOBL-03, ED-95; Cloud only).
 *
 * The phone asks for the notification permission ONLY when the person turns "Notifications on this phone" on in Me
 * (off by default). Then it gets the Expo push token and registers it for this sign-in (`PUT /v1/auth/push-device`);
 * the server sends what the person's notification preferences (the Phone column) say, with generic text and ids
 * only. Turning it off (or signing out) deletes the token on the server (`DELETE /v1/auth/push-device`). On each start
 * while it is on, the token is registered again (Expo can change it; a new sign-in has none yet).
 *
 * Expo Go on Android cannot receive remote notifications since SDK 53, and a token needs the app's EAS project id
 * (an Expo account): without either the setting says why and stays off. Everything native goes through
 * {@link PushNative}, so the flow is unit tested without a phone; `expo-notifications` itself is loaded lazily (in
 * Expo Go merely importing it logs a warning).
 */

export type PushDeviceStatus = components['schemas']['PushDeviceStatus'];

export type Permission = { granted: boolean; canAskAgain: boolean };

/** The native side (expo-notifications, the platform, the app's project id). */
export interface PushNative {
  platform: 'ios' | 'android' | 'other';
  /** Running in Expo Go (the store client). */
  inExpoGo: boolean;
  /** The EAS project id the push token belongs to (`extra.eas.projectId`); null without an Expo account. */
  projectId: string | null;
  getPermission(): Promise<Permission>;
  requestPermission(): Promise<Permission>;
  /** Android: the channel the server's messages use (`default`). */
  ensureChannel(name: string): Promise<void>;
  getToken(projectId: string): Promise<string>;
}

/** The server side: the phone's own push endpoints. */
export interface PushApi {
  status(): Promise<PushDeviceStatus>;
  register(token: string, platform: 'ios' | 'android'): Promise<PushDeviceStatus>;
  unregister(): Promise<void>;
}

export const PUSH_KEY = 'at.push.v1';
export const ANDROID_CHANNEL = 'default';

/** Why phone notifications cannot be turned on here. */
export type Unsupported =
  | 'unavailable' // the server has no push (PUSH_ENABLED off: self-hosted, or not yet on Cloud)
  | 'expo-go' // Expo Go on Android (SDK 53+): needs the store app or a development build
  | 'no-project' // a build without an EAS project id (no Expo account yet)
  | 'platform'; // not a phone

export type EnableResult =
  | { status: 'on' }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'unsupported'; reason: Unsupported }
  | { status: 'failed' };

/** What the Me screen shows before anything is pressed: is it on, and can it be turned on at all. */
export type PushState =
  { status: 'on' } | { status: 'off' } | { status: 'unsupported'; reason: Unsupported };

function unsupportedHere(native: PushNative): Unsupported | null {
  if (native.platform === 'other') return 'platform';
  if (native.inExpoGo && native.platform === 'android') return 'expo-go';
  if (!native.projectId) return 'no-project';
  return null;
}

/** The state of the setting: the server's answer for this sign-in, else the phone's own limits. */
export async function pushState(native: PushNative, api: PushApi): Promise<PushState> {
  const status = await api.status();
  if (!status.available) return { status: 'unsupported', reason: 'unavailable' };
  const reason = unsupportedHere(native);
  if (reason) return { status: 'unsupported', reason };
  return status.registered ? { status: 'on' } : { status: 'off' };
}

/**
 * The person turned the setting on: the permission (asked now, and only if it was never refused for good), the
 * Android channel, the token, the registration. Remembers "on" on the phone, for the next start.
 */
export async function enablePush(
  native: PushNative,
  api: PushApi,
  store: KeyValueStore,
  channelName: string,
): Promise<EnableResult> {
  const status = await api.status();
  if (!status.available) return { status: 'unsupported', reason: 'unavailable' };
  const reason = unsupportedHere(native);
  if (reason) return { status: 'unsupported', reason };
  let permission = await native.getPermission();
  if (!permission.granted && permission.canAskAgain) permission = await native.requestPermission();
  if (!permission.granted) return { status: 'denied', canAskAgain: permission.canAskAgain };
  try {
    if (native.platform === 'android') await native.ensureChannel(channelName);
    const token = await native.getToken(native.projectId!);
    await api.register(token, native.platform as 'ios' | 'android');
  } catch {
    return { status: 'failed' };
  }
  await store.set(PUSH_KEY, 'on');
  return { status: 'on' };
}

/** The person turned it off: the server forgets the token (best effort offline: the sign-out removes it too). */
export async function disablePush(api: PushApi, store: KeyValueStore): Promise<void> {
  await store.remove(PUSH_KEY);
  try {
    await api.unregister();
  } catch {
    // offline: the token goes with the sign-in at the latest
  }
}

/** Whether the person turned phone notifications on, on this phone. */
export async function pushWanted(store: KeyValueStore): Promise<boolean> {
  return (await store.get(PUSH_KEY)) === 'on';
}

/**
 * On start (signed in) while the setting is on: register the current token again, silently. Never asks for the
 * permission; when it was taken away in the phone's settings the setting turns off.
 */
export async function refreshPush(
  native: PushNative,
  api: PushApi,
  store: KeyValueStore,
  channelName: string,
): Promise<'registered' | 'off' | 'skipped'> {
  if (!(await pushWanted(store))) return 'skipped';
  if (unsupportedHere(native)) return 'skipped';
  try {
    const status = await api.status();
    if (!status.available) return 'skipped';
    const permission = await native.getPermission();
    if (!permission.granted) {
      await disablePush(api, store);
      return 'off';
    }
    if (native.platform === 'android') await native.ensureChannel(channelName);
    await api.register(
      await native.getToken(native.projectId!),
      native.platform as 'ios' | 'android',
    );
    return 'registered';
  } catch {
    return 'skipped';
  }
}

/** The phone's push endpoints through the typed API client. */
export function pushApi(api: TypedClient): PushApi {
  return {
    async status() {
      const { data } = await api.GET('/v1/auth/push-device');
      return data as PushDeviceStatus;
    },
    async register(token, platform) {
      const { data } = await api.PUT('/v1/auth/push-device', { body: { token, platform } });
      return data as PushDeviceStatus;
    },
    async unregister() {
      await api.DELETE('/v1/auth/push-device');
    },
  };
}

/** Where a tapped notification leads: the asset it is about, else Home. */
export type PushTarget = { kind: 'asset'; id: string } | { kind: 'home' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the `data` of a tapped notification (ids only: `notification_id`, `type`, `entity_type`, `entity_id`). */
export function pushTarget(data: unknown): PushTarget {
  if (!data || typeof data !== 'object') return { kind: 'home' };
  const d = data as Record<string, unknown>;
  if (d.entity_type === 'asset' && typeof d.entity_id === 'string' && UUID.test(d.entity_id)) {
    return { kind: 'asset', id: d.entity_id };
  }
  return { kind: 'home' };
}

/**
 * The route of a tapped notification: an asset opens its card (`/asset/<label code>`, the code read through
 * `GET /v1/assets/{id}`: the notification itself carries ids only), anything else (or an asset that is gone) Home.
 */
export async function routeForPush(
  data: unknown,
  readLabelCode: (id: string) => Promise<string | null>,
): Promise<string> {
  const target = pushTarget(data);
  if (target.kind === 'asset') {
    try {
      const code = await readLabelCode(target.id);
      if (code) return `/asset/${encodeURIComponent(code)}`;
    } catch {
      // offline or gone: Home
    }
  }
  return '/home';
}
