import * as Crypto from 'expo-crypto';
import {
  disablePush,
  enablePush,
  type PushApi,
  type PushDeviceStatus,
  type PushNative,
  PUSH_KEY,
  pushState,
  pushTarget,
  pushWanted,
  refreshPush,
  routeForPush,
} from './push';
import type { KeyValueStore } from './storage';

// M6-MOBL-03 (ED-95): the phone's side of push notifications. The permission is asked only when the person turns
// the setting on; the token is registered for the sign-in; turning it off (or signing out) unregisters it.

/** A push token in Expo's format, made per test (never a fixed realistic-looking one). */
const newToken = () => `ExponentPushToken[${Crypto.randomUUID().replace(/-/g, '')}]`;

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: async (k) => map.get(k) ?? null,
    set: async (k, v) => {
      map.set(k, v);
    },
    remove: async (k) => {
      map.delete(k);
    },
  };
}

function fakeNative(overrides: Partial<PushNative> = {}) {
  const token = newToken();
  const calls: string[] = [];
  let permission = { granted: false, canAskAgain: true };
  let afterRequest = { granted: true, canAskAgain: false };
  const native: PushNative = {
    platform: 'android',
    inExpoGo: false,
    projectId: Crypto.randomUUID(),
    getPermission: jest.fn(async () => {
      calls.push('getPermission');
      return permission;
    }),
    requestPermission: jest.fn(async () => {
      calls.push('requestPermission');
      permission = afterRequest;
      return permission;
    }),
    ensureChannel: jest.fn(async () => {
      calls.push('ensureChannel');
    }),
    getToken: jest.fn(async () => {
      calls.push('getToken');
      return token;
    }),
    ...overrides,
  };
  return {
    native,
    token,
    calls,
    setPermission: (p: { granted: boolean; canAskAgain: boolean }) => (permission = p),
    setAfterRequest: (p: { granted: boolean; canAskAgain: boolean }) => (afterRequest = p),
  };
}

function fakeApi(available = true) {
  let registered: { token: string; platform: string } | null = null;
  const status = (): PushDeviceStatus => ({
    available,
    registered: available && registered !== null,
    platform: (registered?.platform as 'ios' | 'android' | undefined) ?? null,
    registered_at: registered ? new Date().toISOString() : null,
  });
  const api: PushApi & { registered: () => typeof registered } = {
    registered: () => registered,
    status: jest.fn(async () => status()),
    register: jest.fn(async (token: string, platform: 'ios' | 'android') => {
      registered = { token, platform };
      return status();
    }),
    unregister: jest.fn(async () => {
      registered = null;
    }),
  };
  return api;
}

describe('turning phone notifications on', () => {
  it('asks for the permission only now, creates the Android channel and registers the token', async () => {
    const { native, token, calls } = fakeNative();
    const api = fakeApi();
    const store = memoryStore();
    // nothing is asked just by looking at the setting
    expect(await pushState(native, api)).toEqual({ status: 'off' });
    expect(native.requestPermission).not.toHaveBeenCalled();

    expect(await enablePush(native, api, store, 'Asset Tracker')).toEqual({ status: 'on' });
    expect(calls).toEqual(['getPermission', 'requestPermission', 'ensureChannel', 'getToken']);
    expect(native.ensureChannel).toHaveBeenCalledWith('Asset Tracker');
    expect(native.getToken).toHaveBeenCalledWith(native.projectId);
    expect(api.registered()).toEqual({ token, platform: 'android' });
    expect(await pushWanted(store)).toBe(true);
    expect(await pushState(native, api)).toEqual({ status: 'on' });
  });

  it('does not ask again when the permission was already given; iOS needs no channel', async () => {
    const f = fakeNative({ platform: 'ios' });
    f.setPermission({ granted: true, canAskAgain: true });
    const api = fakeApi();
    expect(await enablePush(f.native, api, memoryStore(), 'x')).toEqual({ status: 'on' });
    expect(f.native.requestPermission).not.toHaveBeenCalled();
    expect(f.native.ensureChannel).not.toHaveBeenCalled();
    expect(api.registered()?.platform).toBe('ios');
  });

  it('a refused permission registers nothing and says whether the phone can ask again', async () => {
    const f = fakeNative();
    f.setAfterRequest({ granted: false, canAskAgain: false });
    const api = fakeApi();
    const store = memoryStore();
    expect(await enablePush(f.native, api, store, 'x')).toEqual({
      status: 'denied',
      canAskAgain: false,
    });
    expect(api.register).not.toHaveBeenCalled();
    expect(await pushWanted(store)).toBe(false);

    // refused for good: the phone's settings are the only way; it is not asked again
    const again = fakeNative();
    again.setPermission({ granted: false, canAskAgain: false });
    expect(await enablePush(again.native, api, store, 'x')).toEqual({
      status: 'denied',
      canAskAgain: false,
    });
    expect(again.native.requestPermission).not.toHaveBeenCalled();
  });

  it('is not offered where it cannot work: no push on the server, Expo Go on Android, no EAS project', async () => {
    const f = fakeNative();
    expect(await pushState(f.native, fakeApi(false))).toEqual({
      status: 'unsupported',
      reason: 'unavailable',
    });
    expect(await enablePush(f.native, fakeApi(false), memoryStore(), 'x')).toEqual({
      status: 'unsupported',
      reason: 'unavailable',
    });

    const expoGo = fakeNative({ inExpoGo: true, platform: 'android' });
    expect(await pushState(expoGo.native, fakeApi())).toEqual({
      status: 'unsupported',
      reason: 'expo-go',
    });
    expect(await enablePush(expoGo.native, fakeApi(), memoryStore(), 'x')).toMatchObject({
      reason: 'expo-go',
    });
    expect(expoGo.native.getPermission).not.toHaveBeenCalled();

    const noProject = fakeNative({ projectId: null });
    expect(await pushState(noProject.native, fakeApi())).toEqual({
      status: 'unsupported',
      reason: 'no-project',
    });
    expect(noProject.native.requestPermission).not.toHaveBeenCalled();

    const tablet = fakeNative({ platform: 'other' });
    expect(await pushState(tablet.native, fakeApi())).toMatchObject({ reason: 'platform' });
  });

  it('a token or registration that fails leaves the setting off', async () => {
    const f = fakeNative({
      getToken: jest.fn(async () => {
        throw new Error('no network');
      }),
    });
    f.setPermission({ granted: true, canAskAgain: true });
    const store = memoryStore();
    expect(await enablePush(f.native, fakeApi(), store, 'x')).toEqual({ status: 'failed' });
    expect(await pushWanted(store)).toBe(false);
  });
});

describe('turning it off, and the next start', () => {
  it('off unregisters the token and forgets the setting, even offline', async () => {
    const f = fakeNative();
    const api = fakeApi();
    const store = memoryStore();
    await enablePush(f.native, api, store, 'x');
    await disablePush(api, store);
    expect(api.registered()).toBeNull();
    expect(store.map.has(PUSH_KEY)).toBe(false);

    const offline = fakeApi();
    (offline.unregister as jest.Mock).mockRejectedValueOnce(
      new TypeError('Network request failed'),
    );
    await store.set(PUSH_KEY, 'on');
    await expect(disablePush(offline, store)).resolves.toBeUndefined();
    expect(await pushWanted(store)).toBe(false);
  });

  it('on start the token is registered again silently; without the permission the setting turns off', async () => {
    const f = fakeNative();
    f.setPermission({ granted: true, canAskAgain: true });
    const api = fakeApi();
    const store = memoryStore();
    expect(await refreshPush(f.native, api, store, 'x')).toBe('skipped');
    expect(api.register).not.toHaveBeenCalled();

    await store.set(PUSH_KEY, 'on');
    expect(await refreshPush(f.native, api, store, 'x')).toBe('registered');
    expect(api.registered()?.token).toBe(f.token);
    expect(f.native.requestPermission).not.toHaveBeenCalled();

    // the permission was taken away in the phone's settings
    f.setPermission({ granted: false, canAskAgain: false });
    expect(await refreshPush(f.native, api, store, 'x')).toBe('off');
    expect(api.registered()).toBeNull();
    expect(await pushWanted(store)).toBe(false);
    expect(f.native.requestPermission).not.toHaveBeenCalled();
  });
});

describe('a tapped notification', () => {
  const assetId = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

  it('reads the ids of the data only', () => {
    expect(
      pushTarget({
        notification_id: 'n',
        type: 'asset.checked_out',
        entity_type: 'asset',
        entity_id: assetId,
      }),
    ).toEqual({
      kind: 'asset',
      id: assetId,
    });
    expect(
      pushTarget({ type: 'loan.overdue', entity_type: 'assignment', entity_id: assetId }),
    ).toEqual({
      kind: 'home',
    });
    expect(pushTarget({ entity_type: 'asset', entity_id: '../../etc' })).toEqual({ kind: 'home' });
    expect(pushTarget(null)).toEqual({ kind: 'home' });
    expect(pushTarget('x')).toEqual({ kind: 'home' });
  });

  it('opens the asset card by its label code, else Home', async () => {
    const data = { entity_type: 'asset', entity_id: assetId };
    expect(await routeForPush(data, async () => 'a1b2c3')).toBe('/asset/a1b2c3');
    expect(await routeForPush(data, async () => null)).toBe('/home');
    expect(
      await routeForPush(data, async () => {
        throw new Error('404');
      }),
    ).toBe('/home');
    expect(await routeForPush({ type: 'plan.payment_failed' }, async () => 'x')).toBe('/home');
  });
});
