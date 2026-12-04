import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WorkspaceInactiveScreen } from '../screens/WorkspaceInactiveScreen';
import { FakeServer } from '../test/fake-server';
import { AuthError, signInMessage } from './auth-client';
import { SessionProvider, useSession } from './session';
import type { KeyValueStore } from './storage';

/**
 * ED-58, B.60: the organisation of the phone's sign-in is suspended. The server answers `403 tenant-inactive`
 * to the sign-in, the refresh and every request; the app says "This workspace is not active" (never a network
 * error), keeps the tokens, and returns by itself once the organisation is active again.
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

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

let session: ReturnType<typeof useSession>;
/** What the signed-in layout shows: the inactive screen over the area while the organisation is suspended. */
function Probe() {
  session = useSession();
  if (session.phase === 'signed-in' && session.workspaceInactive) {
    return <WorkspaceInactiveScreen onSignOut={session.signOut} />;
  }
  return null;
}

async function signedInApp(server: FakeServer) {
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <SessionProvider store={memoryStore()} fetchFn={server.fetch}>
        <Probe />
      </SessionProvider>
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(session.phase).toBe('connect'));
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
  expect(session.phase).toBe('signed-in');
  expect(session.workspaceInactive).toBe(false);
}

describe('a suspended organisation on the phone (ED-58, B.60)', () => {
  it('a check shows "This workspace is not active" with Sign out, keeps the tokens, and clears after a reactivation', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    server.suspended = true;
    await act(() => session.check());
    expect(session.phase).toBe('signed-in');
    expect(session.workspaceInactive).toBe(true);
    expect(screen.getByText('This workspace is not active')).toBeTruthy();
    expect(screen.getByText('Contact your administrator.')).toBeTruthy();
    expect(screen.queryByText(/Could not reach the server|No connection/)).toBeNull();
    expect(await session.auth!.isSignedIn()).toBe(true);

    server.suspended = false;
    await act(() => session.check());
    expect(session.workspaceInactive).toBe(false);
    expect(screen.queryByText('This workspace is not active')).toBeNull();
  });

  it('an access token that ran out meanwhile: the refresh is refused the same way, and the phone is not signed out', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    server.expireAccess();
    server.suspended = true;
    await act(() => session.check());
    expect(session.phase).toBe('signed-in');
    expect(session.notice).toBeNull();
    expect(session.workspaceInactive).toBe(true);
    expect(await session.auth!.isSignedIn()).toBe(true);
  });

  it('Sign out leaves for the sign-in screen, where signing in again reads the same words', async () => {
    const server = new FakeServer();
    await signedInApp(server);
    server.suspended = true;
    await act(() => session.check());
    await act(async () => {
      fireEvent.press(screen.getByTestId('inactive-sign-out'));
    });
    await waitFor(() => expect(session.phase).toBe('sign-in'));
    expect(session.workspaceInactive).toBe(false);
    expect(session.notice).toBeNull();

    let refused: unknown;
    await act(async () => {
      refused = await session.auth!.signIn('tech@example.org', server.password).catch((e) => e);
    });
    expect(refused).toBeInstanceOf(AuthError);
    expect(signInMessage(refused)).toBe(
      'This workspace is not active. Contact your administrator.',
    );
  });
});
