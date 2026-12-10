import { FakeServer } from '../test/fake-server';
import { AppVersionGate, versionedFetch } from './app-version';
import { AuthClient, NetworkError, signInMessage, UpdateRequiredError } from './auth-client';
import { readAppLinks } from './config';
import { type DraftAction, Outbox, type OutboxEntry } from './outbox';
import { createPkcePair } from './pkce';
import { type KeyValueStore, TokenStore } from './storage';
import { storeUrlFor } from '../ui/UpdateGate';

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
}

const res = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers });

describe('AppVersionGate (ED-56)', () => {
  it('starts with nothing known and reads the version headers of an answer', () => {
    const gate = new AppVersionGate('0.3.6');
    expect(gate.snapshot()).toMatchObject({ minVersion: null, required: false, available: false });
    gate.observe(res(200, { 'x-app-min-version': '0.3.1', 'x-app-latest-version': '0.4.0' }));
    expect(gate.snapshot()).toMatchObject({
      appVersion: '0.3.6',
      minVersion: '0.3.1',
      latestVersion: '0.4.0',
      required: false,
      available: true,
    });
  });

  it('requires an update after a 426 or a raised minimum, and lets go when the minimum is lowered', () => {
    const gate = new AppVersionGate('0.3.6');
    const heard = jest.fn();
    gate.subscribe(heard);
    gate.observe(res(426, { 'x-app-min-version': '0.4.0' }));
    expect(gate.snapshot()).toMatchObject({
      required: true,
      minVersion: '0.4.0',
      available: false,
    });
    gate.observe(res(200, { 'x-app-min-version': '0.3.6' }));
    expect(gate.snapshot().required).toBe(false);
    gate.observe(res(200, { 'x-app-min-version': '0.10.0' }));
    expect(gate.snapshot().required).toBe(true);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it('ignores answers without the headers (an older server, a proxy page) and malformed values', () => {
    const gate = new AppVersionGate('0.3.6');
    gate.observe(res(200, { 'x-app-min-version': '0.4.0' }));
    gate.observe(res(502));
    gate.observe(res(200, { 'x-app-min-version': 'soon' }));
    expect(gate.snapshot()).toMatchObject({ required: true, minVersion: '0.4.0' });
  });

  it('takes the capabilities, and forgets everything for another server', () => {
    const gate = new AppVersionGate('0.3.6');
    gate.fromCapabilities({
      mobile: { min_app_version: '0.3.1', latest_app_version: '0.3.7' },
    } as never);
    expect(gate.snapshot()).toMatchObject({ available: true, latestVersion: '0.3.7' });
    gate.fromCapabilities({ mobile: { min_app_version: '0.3.1' } } as never);
    expect(gate.snapshot()).toMatchObject({ available: false, latestVersion: null });
    gate.observe(res(426));
    gate.reset();
    expect(gate.snapshot()).toMatchObject({ required: false, minVersion: null });
  });

  it('versionedFetch sends X-App-Version and keeps the caller headers', async () => {
    const gate = new AppVersionGate('0.3.6');
    const base = jest.fn(async (_i: RequestInfo | URL, _init?: RequestInit) =>
      res(200, { 'x-app-min-version': '0.3.1' }),
    );
    await versionedFetch(base as unknown as typeof fetch, gate)('https://s/v1/x', {
      headers: { accept: 'application/json' },
    });
    const headers = new Headers(base.mock.calls[0]![1]!.headers);
    expect(headers.get('x-app-version')).toBe('0.3.6');
    expect(headers.get('accept')).toBe('application/json');
    expect(gate.snapshot().minVersion).toBe('0.3.1');
  });
});

describe('the app below the minimum', () => {
  function client(gate: AppVersionGate, server = new FakeServer()) {
    const auth = new AuthClient({
      server: {
        url: server.base,
        clientId: 'assettracker-mobile',
        redirectUri: 'assettracker://auth/callback',
      },
      tokens: new TokenStore(memoryStore()),
      device: { id: 'd1', platform: 'android' },
      createPkce: createPkcePair,
      fetch: server.fetch,
      versionGate: gate,
    });
    return { auth, server };
  }

  it('sends its version on every request and learns a raised minimum on the next one, signed in', async () => {
    const gate = new AppVersionGate('0.3.6');
    const { auth, server } = client(gate);
    server.minAppVersion = '0.3.1';
    await auth.signIn('tech@example.org', 'correct horse');
    expect(server.calls.every((c) => c.appVersion === '0.3.6')).toBe(true);
    expect((await auth.authorizedFetch(`${server.base}/v1/auth/me`)).status).toBe(200);
    expect(gate.snapshot().required).toBe(false);

    server.minAppVersion = '0.4.0';
    await expect(auth.authorizedFetch(`${server.base}/v1/auth/me`)).rejects.toBeInstanceOf(
      UpdateRequiredError,
    );
    expect(gate.snapshot()).toMatchObject({ required: true, minVersion: '0.4.0' });
    // Still signed in: an update does not cost the sign-in or the queue.
    expect(await auth.isSignedIn()).toBe(true);
  });

  it('refuses the sign-in with a plain sentence', async () => {
    const gate = new AppVersionGate('0.3.6');
    const { auth, server } = client(gate);
    server.minAppVersion = '0.4.0';
    const err = await auth.signIn('tech@example.org', 'correct horse').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpdateRequiredError);
    expect(err).toBeInstanceOf(NetworkError);
    expect(signInMessage(err)).toMatch(/newer version of the app/);
    expect(gate.snapshot().required).toBe(true);
  });

  it('keeps a queued action (same key and body) and sends it once the server takes the app again', async () => {
    let refuse = true;
    const sent: string[] = [];
    let text: string | null = null;
    const box = await Outbox.open({
      storage: {
        read: async () => text,
        write: async (t) => {
          text = t;
        },
        clear: async () => {
          text = null;
        },
      },
      owner: 'https://s 1',
      send: async (e: OutboxEntry) => {
        if (refuse) throw new UpdateRequiredError();
        sent.push(e.key);
        return {
          asset: { id: e.assetId },
          assignment: { id: 'as' },
          etag: undefined,
          replayed: false,
        } as never;
      },
      upload: async () => ({ id: 'att' }),
      removeFile: async () => undefined,
      removeAllFiles: async () => undefined,
      newKey: () => 'new-key',
    });
    const draft = (assetId: string): DraftAction => ({
      kind: 'checkout',
      assetId,
      assetTag: assetId,
      labelCode: null,
      summary: `Check out ${assetId}`,
      body: { person_id: 'p1' },
      key: `key-${assetId}`,
      ifMatch: null,
      photos: [],
    });
    expect((await box.submit(draft('a1'))).status).toBe('queued');
    expect((await box.submit(draft('a2'))).status).toBe('queued');
    const entry = box.snapshot().entries[0]!;
    expect(entry).toMatchObject({
      state: 'waiting',
      error: { code: 'app-update-required', status: 426 },
    });
    expect(entry.error!.body).toMatch(/sent after you update/);
    // A drain while the update is required stops at the first refusal.
    expect(await box.drain()).toEqual({ sent: 0, waiting: 2, failed: 0 });

    refuse = false;
    expect(await box.drain()).toEqual({ sent: 2, waiting: 0, failed: 0 });
    expect(sent).toEqual(['key-a1', 'key-a2']);
  });
});

describe('app links', () => {
  it('reads only https links from app config and picks the store of the platform', () => {
    const links = readAppLinks({
      links: {
        storeIos: 'https://apps.apple.com/app/id1',
        storeAndroid: 'http://insecure.example',
        privacy: '',
        support: 'https://example.org/support',
        deleteAccount: 'https://example.org/delete-account',
      },
    });
    expect(links).toEqual({
      storeIos: 'https://apps.apple.com/app/id1',
      storeAndroid: null,
      privacy: null,
      support: 'https://example.org/support',
      deleteAccount: 'https://example.org/delete-account',
    });
    expect(storeUrlFor(links, 'ios')).toBe('https://apps.apple.com/app/id1');
    expect(storeUrlFor(links, 'android')).toBeNull();
    expect(storeUrlFor(links, 'web')).toBeNull();
    expect(readAppLinks(undefined)).toEqual({
      storeIos: null,
      storeAndroid: null,
      privacy: null,
      support: null,
      deleteAccount: null,
    });
  });
});
