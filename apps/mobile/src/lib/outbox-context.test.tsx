import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { FakeServer } from '../test/fake-server';
import { type OutboxValue, OutboxProvider, useOutbox } from './outbox-context';
import { SessionProvider, useSession } from './session';
import type { KeyValueStore } from './storage';

/**
 * The app's one retry queue (OutboxProvider) with the real session over the fake sign-in server:
 * bound to the sign-in, drained when the connection comes back (expo-network), wiped with the tokens
 * when the sign-in ends (revoked on the web, or signed out by the user).
 */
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

const network = (jest.requireMock('expo-network') as { __network: { emit: (s: unknown) => void } })
  .__network;

function queueStorage() {
  let text: string | null = null;
  return {
    get text() {
      return text;
    },
    read: async () => text,
    write: async (t: string) => {
      text = t;
    },
    clear: jest.fn(async () => {
      text = null;
    }),
  };
}

let session: ReturnType<typeof useSession>;
let outbox: OutboxValue;
function Probe() {
  session = useSession();
  outbox = useOutbox();
  return (
    <Text testID="probe">{`${session.phase}|${outbox.ready}|${outbox.snapshot.entries.length}`}</Text>
  );
}

async function app(server: FakeServer, storage: ReturnType<typeof queueStorage>) {
  const removeAll = jest.fn(async () => undefined);
  let offline = false;
  const checkouts: string[] = [];
  const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/checkout')) {
      if (offline) return Promise.reject(new TypeError('Network request failed'));
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      checkouts.push(headers.get('authorization') ?? '');
      return Promise.resolve(
        new Response(JSON.stringify({ asset: { id: 'a1' }, assignment: { id: 'as1' } }), {
          status: 201,
          headers: { 'content-type': 'application/json', etag: 'W/"2"' },
        }),
      );
    }
    return server.fetch(input, init);
  }) as typeof fetch;
  await render(
    <SessionProvider store={memoryStore()} fetchFn={fetchFn}>
      <OutboxProvider storage={storage} removeAll={removeAll} uploader={jest.fn()}>
        <Probe />
      </OutboxProvider>
    </SessionProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent(/^connect/));
  await act(() =>
    session.connect({
      url: server.base,
      clientId: 'assettracker-mobile',
      redirectUri: 'assettracker://auth/callback',
    }),
  );
  await act(async () => {
    await session.auth!.signIn('tech@example.org', server.password);
    await session.signedIn();
  });
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('signed-in|true|0'));
  return {
    removeAll,
    checkouts,
    setOffline: (v: boolean) => {
      offline = v;
    },
  };
}

const draft = {
  kind: 'checkout' as const,
  assetId: 'a1',
  assetTag: 'AT-1',
  labelCode: 'L1',
  summary: 'Check out AT-1 to Ana',
  body: { person_id: 'p1' },
  key: 'sheet-key-1',
  ifMatch: null,
  photos: [],
};

describe('OutboxProvider', () => {
  it('opens for the sign-in, keeps an action sent offline, sends it when the connection is back', async () => {
    const storage = queueStorage();
    const server = new FakeServer();
    const ctl = await app(server, storage);
    ctl.setOffline(true);
    await act(async () => {
      expect((await outbox.submit(draft)).status).toBe('queued');
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('signed-in|true|1');
    expect(JSON.parse(storage.text!).owner).toBe(
      `${server.base} 00000000-0000-7000-8000-000000000001`,
    );
    ctl.setOffline(false);
    await act(async () => {
      network.emit({ isConnected: true, isInternetReachable: true });
    });
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('signed-in|true|0'));
  });

  it('a sign-in ended on the web wipes the queue with the tokens', async () => {
    const storage = queueStorage();
    const server = new FakeServer();
    const ctl = await app(server, storage);
    ctl.setOffline(true);
    await act(async () => {
      await outbox.submit(draft);
    });
    server.revoked = true;
    await act(() => session.check());
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('sign-in|false|0'));
    await waitFor(() => expect(storage.text).toBeNull());
    expect(ctl.removeAll).toHaveBeenCalled();
  });

  it('signing out wipes it too', async () => {
    const storage = queueStorage();
    const server = new FakeServer();
    const ctl = await app(server, storage);
    ctl.setOffline(true);
    await act(async () => {
      await outbox.submit(draft);
      await outbox.rememberPerson({ id: 'p1', label: 'Ana' });
    });
    await act(() => session.signOut());
    await waitFor(() => expect(storage.text).toBeNull());
    expect(ctl.removeAll).toHaveBeenCalled();
  });

  it('switching organisation (ED-59) reopens it for the new sign-in; nothing kept of the previous one is ever sent to the other organisation', async () => {
    const storage = queueStorage();
    const server = new FakeServer();
    server.switchTargets = [{ slug: 'globex', name: 'Globex', mfa: false }];
    const ctl = await app(server, storage);
    ctl.setOffline(true);
    await act(async () => {
      expect((await outbox.submit(draft)).status).toBe('queued');
      await outbox.rememberPerson({ id: 'p1', label: 'Ana' });
    });
    // (the Me tab refuses the switch while anything waits; this goes around it on purpose)
    await act(async () => {
      expect((await session.switchOrganisation('globex')).status).toBe('switched');
    });
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('signed-in|true|0'));
    expect(JSON.parse(storage.text ?? '{"owner":""}').owner).not.toContain('000000000001');
    expect(outbox.recentPeople()).toEqual([]);
    ctl.setOffline(false);
    await act(async () => {
      network.emit({ isConnected: true, isInternetReachable: true });
      await outbox.drain();
    });
    // the check-out taken in Acme never went out, least of all with Globex's token
    expect(ctl.checkouts).toEqual([]);
  });
});
