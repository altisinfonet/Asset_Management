import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ReactElement } from 'react';
import { AuthClient } from '@/lib/auth-client';
import type { Me } from '@/lib/session';
import { HomeScreen } from './HomeScreen';
import { SignInScreen } from './SignInScreen';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const wrap = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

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
      <SignInScreen auth={auth} serverUrl="https://assets.example.org" onSignedIn={onSignedIn} />,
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
    await wrap(<SignInScreen auth={auth} serverUrl="https://a.example" onSignedIn={jest.fn()} />);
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
      />,
    );
    expect(screen.getByText('You were signed out on this phone.')).toBeTruthy();
  });
});

describe('SignInScreen: Google and Microsoft (ED-105)', () => {
  function fakeAuth(overrides: Partial<AuthClient>): AuthClient {
    return Object.assign(Object.create(AuthClient.prototype), overrides) as AuthClient;
  }
  const providers = jest.fn(async () => [
    { id: 'google', name: 'Google' },
    { id: 'microsoft', name: 'Microsoft' },
  ]);
  const open = jest.fn();

  it('shows a button for each provider the server offers, with a hint for screen readers', async () => {
    await wrap(
      <SignInScreen
        auth={fakeAuth({ signInProviders: providers })}
        onSignedIn={jest.fn()}
        openAuthSession={open}
      />,
    );
    const google = await screen.findByRole('button', { name: 'Sign in with Google' });
    expect(google.props.accessibilityHint).toBe(
      'Opens Google in a secure browser window. Sign in there, then you come back here.',
    );
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeTruthy();
  });

  it('shows no button when the server offers none (or cannot be reached)', async () => {
    await wrap(
      <SignInScreen
        auth={fakeAuth({ signInProviders: jest.fn(async () => []) })}
        onSignedIn={jest.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('sign-in')).toBeTruthy());
    expect(screen.queryByTestId('sign-in-google')).toBeNull();
  });

  it('signs in with the provider and the system window of the screen', async () => {
    const signInWithProvider = jest.fn(async () => ({ status: 'signed-in' as const }));
    const onSignedIn = jest.fn();
    await wrap(
      <SignInScreen
        auth={fakeAuth({ signInProviders: providers, signInWithProvider })}
        onSignedIn={onSignedIn}
        openAuthSession={open}
      />,
    );
    await fireEvent.press(await screen.findByTestId('sign-in-microsoft'));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(signInWithProvider).toHaveBeenCalledWith('microsoft', open);
  });

  it('a closed window goes back to the form without a message', async () => {
    const signInWithProvider = jest.fn(async () => ({ status: 'cancelled' as const }));
    const onSignedIn = jest.fn();
    await wrap(
      <SignInScreen
        auth={fakeAuth({ signInProviders: providers, signInWithProvider })}
        onSignedIn={onSignedIn}
        openAuthSession={open}
      />,
    );
    await fireEvent.press(await screen.findByTestId('sign-in-google'));
    await waitFor(() => expect(signInWithProvider).toHaveBeenCalled());
    expect(screen.getByTestId('email')).toBeTruthy();
    expect(screen.queryByTestId('sign-in-error')).toBeNull();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the sign-in is refused", async () => {
    const { AuthError } = jest.requireActual('@/lib/auth-client');
    const signInWithProvider = jest.fn(async () => {
      throw new AuthError(
        401,
        'federated-not-linked',
        'No account here is linked to this Google account.',
      );
    });
    await wrap(
      <SignInScreen
        auth={fakeAuth({ signInProviders: providers, signInWithProvider })}
        onSignedIn={jest.fn()}
        openAuthSession={open}
      />,
    );
    await fireEvent.press(await screen.findByTestId('sign-in-google'));
    expect(
      await screen.findByText(/No account here is linked to this Google account\./),
    ).toBeTruthy();
    expect(screen.getByTestId('sign-in-google')).toBeTruthy();
  });

  it('asks for the second factor, naming the provider account', async () => {
    const verify = jest.fn(async () => ({ status: 'signed-in' as const }));
    const onSignedIn = jest.fn();
    await wrap(
      <SignInScreen
        auth={fakeAuth({
          signInProviders: providers,
          signInWithProvider: jest.fn(async () => ({ status: 'mfa' as const, challengeId: 'ch9' })),
          verifySecondFactor: verify,
        })}
        onSignedIn={onSignedIn}
        openAuthSession={open}
      />,
    );
    await fireEvent.press(await screen.findByTestId('sign-in-google'));
    expect(await screen.findByText('Your Google account')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('totp'), '123456');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(verify).toHaveBeenCalledWith('ch9', 'totp', '123456');
  });

  it('the organisation choice of a provider sign-in goes with its ticket', async () => {
    const continueWithProvider = jest.fn(async () => ({ status: 'signed-in' as const }));
    const signIn = jest.fn();
    const onSignedIn = jest.fn();
    await wrap(
      <SignInScreen
        auth={fakeAuth({
          signInProviders: providers,
          signIn,
          signInWithProvider: jest.fn(async () => ({
            status: 'choose-organisation' as const,
            organisations: [
              { slug: 'acme', name: 'Acme' },
              { slug: 'globex', name: 'Globex' },
            ],
            ticket: 'fx.t',
          })),
          continueWithProvider,
        })}
        onSignedIn={onSignedIn}
        openAuthSession={open}
      />,
    );
    await fireEvent.press(await screen.findByTestId('sign-in-google'));
    await fireEvent.press(await screen.findByTestId('org-globex'));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(continueWithProvider).toHaveBeenCalledWith('fx.t', 'globex');
    expect(signIn).not.toHaveBeenCalled();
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
