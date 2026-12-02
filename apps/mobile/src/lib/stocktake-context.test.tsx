import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { FakeServer } from '../test/fake-server';
import { SessionProvider, useSession } from './session';
import {
  StocktakeMemoryProvider,
  type StocktakeMemoryValue,
  useStocktakeMemory,
} from './stocktake-context';
import type { KeyValueStore } from './storage';

/**
 * The stocktake memory with the real session over the fake sign-in server: opened for the sign-in,
 * kept across a restart of the app, wiped with the tokens (and the queue) when the sign-in ends.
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

function fileStorage() {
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
let memory: StocktakeMemoryValue;
function Probe() {
  session = useSession();
  memory = useStocktakeMemory();
  return <Text testID="probe">{`${session.phase}|${memory.ready}|${memory.current ?? '-'}`}</Text>;
}

describe('StocktakeMemoryProvider', () => {
  it('opens for the sign-in, remembers the session and choices, and is wiped at sign-out', async () => {
    const server = new FakeServer();
    const storage = fileStorage();
    await render(
      <SessionProvider store={memoryStore()} fetchFn={server.fetch}>
        <StocktakeMemoryProvider storage={storage}>
          <Probe />
        </StocktakeMemoryProvider>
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
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('signed-in|true|-'));
    await act(async () => {
      await memory.setCurrent('s1');
      await memory.decide('s1', 'item-1', 'move', 'AT-1');
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('signed-in|true|s1');
    expect(memory.decisionsOf('s1')).toEqual({ 'item-1': { action: 'move', tag: 'AT-1' } });
    expect(storage.text).toMatch(/"current":"s1"/);

    await act(() => session.signOut());
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('sign-in|false|-'));
    await waitFor(() => expect(storage.text).toBeNull());
  });
});
