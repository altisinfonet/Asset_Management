import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { FakeServer } from '../test/fake-server';
import { SessionProvider, useSession } from './session';
import type { KeyValueStore } from './storage';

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
async function signedInApp(server: FakeServer) {
  offline = false;
  const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) =>
    offline
      ? Promise.reject(new TypeError('Network request failed'))
      : server.fetch(input, init)) as typeof fetch;
  await render(
    <SessionProvider store={memoryStore()} fetchFn={fetchFn}>
      <Probe />
    </SessionProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('connect|'));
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

  it('check() offline keeps the app as it is', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    offline = true;
    await act(() => session.check());
    expect(screen.getByTestId('phase')).toHaveTextContent('signed-in|');
  });
});
