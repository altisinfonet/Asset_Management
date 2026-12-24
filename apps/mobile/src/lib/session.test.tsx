import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { FakeServer } from '../test/fake-server';
import { knownTag, rememberLabel } from './label-names';
import { scanTimings } from './scan-timings';
import { SessionProvider, useSession } from './session';
import { KEYS, type KeyValueStore } from './storage';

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

let session: ReturnType<typeof useSession>;
function Probe() {
  session = useSession();
  return <Text testID="phase">{`${session.phase}|${session.notice ?? ''}`}</Text>;
}

let offline = false;
async function signedInApp(server: FakeServer, store = memoryStore()) {
  offline = false;
  const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) =>
    offline
      ? Promise.reject(new TypeError('Network request failed'))
      : server.fetch(input, init)) as typeof fetch;
  await render(
    <SessionProvider store={store} fetchFn={fetchFn} serverUrl={server.base}>
      <Probe />
    </SessionProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('sign-in|'));
  await act(async () => {
    await session.auth!.signIn('tech@example.org', server.password);
    await session.signedIn();
  });
  expect(screen.getByTestId('phase')).toHaveTextContent('signed-in|');
}

describe('SessionProvider: an open app notices a sign-in ended elsewhere (checklist step 15)', () => {
  it('check() (a tab switch) shows the sign-in screen with the notice after a revoke from the web', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    server.revoked = true; // the Security page in the web app signed the phone out
    await act(() => session.check());
    expect(screen.getByTestId('phase')).toHaveTextContent(
      /^sign-in\|You were signed out on this phone/,
    );
  });

  it('the app coming back to the front checks the sign-in', async () => {
    const listeners: Array<(s: string) => void> = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (s: string) => void);
      return { remove: jest.fn() } as never;
    });
    const server = new FakeServer();
    await signedInApp(server);
    server.revoked = true;
    await act(async () => {
      for (const listener of listeners) listener('active');
    });
    await waitFor(() =>
      expect(screen.getByTestId('phase')).toHaveTextContent(/^sign-in\|You were signed out/),
    );
  });

  it('check() refreshes an access token that ran out while the app was in the background', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    server.expireAccess();
    server.calls = [];
    await act(() => session.check());
    expect(server.calls.map((c) => c.path)).toEqual([
      '/v1/auth/me',
      '/v1/auth/mobile/token',
      '/v1/auth/me',
    ]);
    expect(screen.getByTestId('phase')).toHaveTextContent('signed-in|');
  });

  it('switching organisation (ED-59) forgets what the phone held of the previous one and loads the new one', async () => {
    const server = new FakeServer();
    server.switchTargets = [{ slug: 'globex', name: 'Globex', mfa: false }];
    await signedInApp(server);
    scanTimings.record({ ms: 400, outcome: 'card', source: 'camera' });
    rememberLabel('0123456789abcdef0123456789abcdef', 'AT-00001');
    const before = session.generation;
    expect(await act(() => session.organisations())).toEqual([
      { slug: 'acme', name: 'Acme', current: true, mfa_required: false },
      { slug: 'globex', name: 'Globex', current: false, mfa_required: false },
    ]);
    server.calls = [];
    await act(async () => {
      expect((await session.switchOrganisation('globex')).status).toBe('switched');
    });
    expect(screen.getByTestId('phase')).toHaveTextContent('signed-in|');
    expect(session.generation).toBe(before + 1);
    expect(scanTimings.list()).toEqual([]);
    expect(knownTag('0123456789abcdef0123456789abcdef')).toBeNull();
    // the new sign-in's `me` was read with the new token
    expect(server.calls.map((c) => c.path)).toEqual(['/v1/auth/mobile/switch', '/v1/auth/me']);
    expect(server.calls[1]!.auth).not.toBe(server.calls[0]!.auth);
  });

  it.each(['sign-out', 'switch'])(
    '%s forgets the remembered "ask the receiver" setting (ED-109)',
    async (how) => {
      const server = new FakeServer();
      server.switchTargets = [{ slug: 'globex', name: 'Globex', mfa: false }];
      const store = memoryStore();
      await signedInApp(server, store);
      await store.set(KEYS.receiverSetting, '{"mode":"always","category_ids":[]}');
      await act(async () => {
        if (how === 'switch') await session.switchOrganisation('globex');
        else await session.signOut();
      });
      await waitFor(async () => expect(await store.get(KEYS.receiverSetting)).toBeNull());
    },
  );

  it('check() offline keeps the app as it is', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    offline = true;
    await act(() => session.check());
    expect(screen.getByTestId('phase')).toHaveTextContent('signed-in|');
  });
});

describe('SessionProvider: the server address is built in (plan decision 32)', () => {
  const tokens = JSON.stringify({
    access: 'atm_x',
    accessExpiresAt: Date.now() + 60_000,
    refresh: 'atr_x',
    sessionId: 's',
  });

  it('opens on Sign in with the configured address; nothing to connect first', async () => {
    const server = new FakeServer();
    await render(
      <SessionProvider store={memoryStore()} fetchFn={server.fetch} serverUrl={server.base}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('sign-in|'));
    expect(session.server).toEqual({
      url: server.base,
      clientId: 'assettracker-mobile',
      redirectUri: 'assettracker://auth/callback',
    });
    expect(server.calls).toEqual([]);
  });

  it('an install from before 0.6.1: the stored address is removed, and a sign-in on another server with it', async () => {
    const server = new FakeServer();
    const store = memoryStore();
    await store.set('at.server.v1', JSON.stringify({ url: 'http://192.168.1.101:3000' }));
    await store.set('at.tokens.v1', tokens);
    await render(
      <SessionProvider store={store} fetchFn={server.fetch} serverUrl={server.base}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('sign-in|'));
    expect(await store.get('at.server.v1')).toBeNull();
    expect(await store.get('at.tokens.v1')).toBeNull();
  });

  it('an install from before 0.6.1 on this same server keeps its sign-in', async () => {
    const server = new FakeServer();
    const store = memoryStore();
    await store.set('at.server.v1', JSON.stringify({ url: server.base, tenant: 'acme' }));
    await store.set('at.tokens.v1', tokens);
    await render(
      <SessionProvider store={store} fetchFn={server.fetch} serverUrl={server.base}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('phase')).not.toHaveTextContent('loading'));
    expect(await store.get('at.server.v1')).toBeNull();
    expect(await store.get('at.tokens.v1')).not.toBeNull();
  });
});
