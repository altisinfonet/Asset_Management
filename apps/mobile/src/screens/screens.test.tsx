import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ReactElement } from 'react';
import { AuthClient } from '@/lib/auth-client';
import type { Me } from '@/lib/session';
import { HomeScreen } from './HomeScreen';
import { ConnectScreen } from './ConnectScreen';
import { SignInScreen } from './SignInScreen';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const wrap = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

const CAPS = {
  product: 'assettracker',
  api_version: 'v1',
  server_version: '0.3.1',
  mobile: {
    min_app_version: '0.3.1',
    client_id: 'assettracker-mobile',
    redirect_uris: ['assettracker://auth/callback'],
    pkce_methods: ['S256'],
    grant_types: ['authorization_code', 'refresh_token'],
    sign_in_methods: ['password'],
    mfa_methods: ['totp', 'recovery_code'],
    access_token_ttl_seconds: 900,
  },
};

describe('ConnectScreen', () => {
  it('checks the server and hands back what to store', async () => {
    const fetchFn = jest.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith('/v1/health')
              ? { status: 'ok', checks: { db: { status: 'ok' } }, uptimeSeconds: 1 }
              : CAPS,
          ),
        ),
    ) as unknown as typeof fetch;
    const onConnected = jest.fn();
    await wrap(<ConnectScreen onConnected={onConnected} onScanQr={jest.fn()} fetchFn={fetchFn} />);
    await fireEvent.changeText(screen.getByTestId('server-url'), 'http://192.168.1.101:3000/');
    await fireEvent.press(screen.getByTestId('connect'));
    await waitFor(() => expect(onConnected).toHaveBeenCalled());
    expect(onConnected).toHaveBeenCalledWith({
      url: 'http://192.168.1.101:3000',
      serverVersion: '0.3.1',
      clientId: 'assettracker-mobile',
      redirectUri: 'assettracker://auth/callback',
    });
  });

  it('says why a server cannot be used', async () => {
    const fetchFn = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;
    await wrap(<ConnectScreen onConnected={jest.fn()} onScanQr={jest.fn()} fetchFn={fetchFn} />);
    await fireEvent.changeText(screen.getByTestId('server-url'), 'https://nowhere.example');
    await fireEvent.press(screen.getByTestId('connect'));
    expect(await screen.findByText(/Could not reach the server/)).toBeTruthy();
  });

  it('a link or setup QR only fills in the address: nothing is contacted until the person taps Continue (SR-10)', async () => {
    const fetchFn = jest.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith('/v1/health')
              ? { status: 'ok', checks: { db: { status: 'ok' } }, uptimeSeconds: 1 }
              : CAPS,
          ),
        ),
    ) as unknown as typeof fetch;
    const onConnected = jest.fn();
    await wrap(
      <ConnectScreen
        initialUrl="https://assets.example.org"
        initialTenant="acme"
        currentServerUrl="https://assets.mine.example"
        onConnected={onConnected}
        onScanQr={jest.fn()}
        fetchFn={fetchFn}
      />,
    );
    // the address is shown, with what continuing would do to the current sign-in
    expect(screen.getByTestId('server-url').props.value).toBe('https://assets.example.org');
    expect(screen.getByText(/signs you out of https:\/\/assets\.mine\.example/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchFn).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('connect'));
    await waitFor(() =>
      expect(onConnected).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'https://assets.example.org', tenant: 'acme' }),
      ),
    );
  });
});

describe('SignInScreen', () => {
  function fakeAuth(overrides: Partial<AuthClient>): AuthClient {
    return Object.assign(Object.create(AuthClient.prototype), overrides) as AuthClient;
  }

  it('sends the six digits by themselves exactly once, then signs in', async () => {
    const verify = jest.fn(async () => ({ status: 'signed-in' as const }));
    const auth = fakeAuth({
      signIn: jest.fn(async () => ({ status: 'mfa' as const, challengeId: 'ch1' })),
      verifySecondFactor: verify,
    });
    const onSignedIn = jest.fn();
    await wrap(
      <SignInScreen
        auth={auth}
        serverUrl="https://assets.example.org"
        onSignedIn={onSignedIn}
        onChangeServer={jest.fn()}
      />,
    );
    await fireEvent.changeText(screen.getByTestId('email'), 'owner@acme.example');
    await fireEvent.changeText(screen.getByTestId('password'), 'secret');
    await fireEvent.press(screen.getByTestId('sign-in'));
    const field = await screen.findByTestId('totp');
    await fireEvent.changeText(field, '12345');
    expect(verify).not.toHaveBeenCalled();
    await fireEvent.changeText(field, '123456');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('ch1', 'totp', '123456');
  });

  it('a wrong code shows a message and the same code is not sent again by itself', async () => {
    const { AuthError } = jest.requireActual('@/lib/auth-client');
    const verify = jest.fn(async () => {
      throw new AuthError(401, 'mfa-invalid-code', 'wrong');
    });
    const auth = fakeAuth({
      signIn: jest.fn(async () => ({ status: 'mfa' as const, challengeId: 'ch1' })),
      verifySecondFactor: verify,
    });
    await wrap(
      <SignInScreen
        auth={auth}
        serverUrl="https://a.example"
        onSignedIn={jest.fn()}
        onChangeServer={jest.fn()}
      />,
    );
    await fireEvent.changeText(screen.getByTestId('email'), 'a@b.example');
    await fireEvent.changeText(screen.getByTestId('password'), 'x');
    await fireEvent.press(screen.getByTestId('sign-in'));
    const field = await screen.findByTestId('totp');
    await fireEvent.changeText(field, '111111');
    expect(await screen.findByText(/That code is not right/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('totp'), '111111');
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('asks for the organisation when the email belongs to several, then sends the choice', async () => {
    const signIn = jest
      .fn()
      .mockResolvedValueOnce({
        status: 'choose-organisation',
        organisations: [
          { slug: 'acme', name: 'Acme' },
          { slug: 'globex', name: 'Globex' },
        ],
      })
      .mockResolvedValueOnce({ status: 'signed-in' });
    const onSignedIn = jest.fn();
    await wrap(
      <SignInScreen
        auth={fakeAuth({ signIn })}
        serverUrl="https://a.example"
        onSignedIn={onSignedIn}
        onChangeServer={jest.fn()}
      />,
    );
    await fireEvent.changeText(screen.getByTestId('email'), 'both@x.example');
    await fireEvent.changeText(screen.getByTestId('password'), 'pw');
    await fireEvent.press(screen.getByTestId('sign-in'));
    await fireEvent.press(await screen.findByTestId('org-globex'));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(signIn).toHaveBeenLastCalledWith('both@x.example', 'pw', 'globex');
  });

  it('shows why the phone was signed out', async () => {
    await wrap(
      <SignInScreen
        auth={fakeAuth({})}
        serverUrl="https://a.example"
        notice="You were signed out on this phone."
        onSignedIn={jest.fn()}
        onChangeServer={jest.fn()}
      />,
    );
    expect(screen.getByText('You were signed out on this phone.')).toBeTruthy();
  });
});

describe('HomeScreen', () => {
  const me = (permissions: string[]): Me =>
    ({
      user: { display_name: 'Sam Tech', email: 'sam@acme.example', mfa_enabled: false },
      tenant: {
        id: 't',
        name: 'Acme School',
        base_currency: 'USD',
        branding: { logo_url: null, accent_color: null },
      },
      permissions,
      auth: { method: 'mobile' },
      mfa_enrolment_required: false,
      session: null,
      location_scope: null,
    }) as unknown as Me;

  it('shows the person, the organisation and only the actions of the role', async () => {
    const api = {
      GET: jest.fn(async () => ({
        data: { data: [{ id: '1', asset_tag: 'AT-00001', name: 'Chromebook 1' }] },
      })),
    };
    await wrap(
      <HomeScreen
        me={me(['asset:read', 'asset:checkout', 'asset:checkin'])}
        api={api as never}
        onScan={jest.fn()}
      />,
    );
    expect(screen.getByText('Hello, Sam Tech')).toBeTruthy();
    expect(screen.getByText('Acme School · Technician')).toBeTruthy();
    expect(screen.getByTestId('action-scan')).toBeTruthy();
    expect(screen.getByTestId('action-checkout')).toBeTruthy();
    expect(screen.queryByTestId('action-repairs')).toBeNull();
    expect(await screen.findByTestId('recent-AT-00001')).toBeTruthy();
    expect(api.GET).toHaveBeenCalledWith('/v1/assets', {
      params: { query: { limit: 5, sort: ['-updated_at'] } },
    });
  });

  it('a principal without asset access sees no actions and no asset list', async () => {
    const api = { GET: jest.fn() };
    await wrap(<HomeScreen me={me(['user:read'])} api={api as never} onScan={jest.fn()} />);
    expect(screen.getByText(/Your role has no field actions/)).toBeTruthy();
    expect(screen.queryByText('Recently changed')).toBeNull();
    expect(api.GET).not.toHaveBeenCalled();
  });
});
