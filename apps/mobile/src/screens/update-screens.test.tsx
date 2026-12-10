import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { appVersionGate } from '@/lib/app-update';
import { AppVersionGate, type AppUpdateState } from '@/lib/app-version';
import type { KeyValueStore } from '@/lib/storage';
import { wrap } from '@/test/routed';
import { UpdateAvailableBanner, UpdateGate } from '@/ui/UpdateGate';
import { MeScreen } from './MeScreen';
import { UpdateRequiredScreen } from './UpdateRequiredScreen';

const mockDrain = jest.fn(async () => undefined);
let mockEntries: unknown[] = [];
jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: mockEntries }, drain: mockDrain }),
}));

/** M3-QA-03 (ED-56): Update required, the "newer version" banner and Me's About rows. */
const REQUIRED: AppUpdateState = {
  appVersion: '0.3.6',
  minVersion: '0.4.0',
  latestVersion: null,
  required: true,
  available: false,
};

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
}

const caps = (min: string, latest: string | null = null) =>
  new Response(
    JSON.stringify({
      product: 'assettracker',
      api_version: 'v1',
      server_version: '0.3.6',
      mobile: {
        min_app_version: min,
        latest_app_version: latest,
        client_id: 'assettracker-mobile',
        redirect_uris: ['assettracker://auth/callback'],
        pkce_methods: ['S256'],
        grant_types: ['authorization_code', 'refresh_token'],
        sign_in_methods: ['password'],
        mfa_methods: ['totp', 'recovery_code'],
        access_token_ttl_seconds: 900,
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

describe('Update required', () => {
  it('says which version the phone has and which one is needed, and that the queue is kept', async () => {
    await wrap(
      <UpdateRequiredScreen
        state={REQUIRED}
        waiting={3}
        storeUrl="https://apps.apple.com/app/id1"
        inExpoGo={false}
        onOpenStore={jest.fn()}
        onCheckAgain={jest.fn(async () => undefined)}
      />,
    );
    expect(screen.getByRole('header', { name: 'Update required' })).toBeTruthy();
    expect(screen.getByTestId('update-versions')).toHaveTextContent(
      'This phone has version 0.3.6. The server needs version 0.4.0 or newer.',
    );
    expect(screen.getByTestId('update-queue')).toHaveTextContent(
      /3 actions are kept on this phone and will be sent after you update/,
    );
    expect(screen.getByRole('button', { name: 'Update the app' })).toBeTruthy();
  });

  it('opens the store page in a store build', async () => {
    const open = jest.fn();
    await wrap(
      <UpdateRequiredScreen
        state={REQUIRED}
        waiting={0}
        storeUrl="https://play.google.com/store/apps/details?id=app.assettracker.mobile"
        inExpoGo={false}
        onOpenStore={open}
        onCheckAgain={jest.fn(async () => undefined)}
      />,
    );
    expect(screen.queryByTestId('update-queue')).toBeNull();
    await fireEvent.press(screen.getByTestId('update-open-store'));
    expect(open).toHaveBeenCalledWith(
      'https://play.google.com/store/apps/details?id=app.assettracker.mobile',
    );
  });

  it('explains how to load the newer version in Expo Go (no store page there)', async () => {
    await wrap(
      <UpdateRequiredScreen
        state={REQUIRED}
        waiting={1}
        storeUrl="https://apps.apple.com/app/id1"
        inExpoGo
        onOpenStore={jest.fn()}
        onCheckAgain={jest.fn(async () => undefined)}
      />,
    );
    expect(screen.queryByTestId('update-open-store')).toBeNull();
    expect(screen.getByTestId('update-instructions')).toHaveTextContent(/Expo Go.*Reload/);
    expect(screen.getByTestId('update-queue')).toHaveTextContent(/1 action is kept/);
  });
});

describe('UpdateGate', () => {
  afterEach(() => {
    appVersionGate.reset();
    mockEntries = [];
  });

  it('covers the app while an update is required, and lets go when Check again finds it allowed', async () => {
    const gate = new AppVersionGate('0.3.6');
    mockEntries = [{}, {}];
    const fetchFn = jest
      .fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>()
      .mockResolvedValueOnce(caps('0.4.0'))
      .mockResolvedValueOnce(caps('0.3.1'));
    await wrap(
      <UpdateGate gate={gate} inExpoGo fetchFn={fetchFn as unknown as typeof fetch}>
        <Text>Home underneath</Text>
      </UpdateGate>,
    );
    expect(screen.queryByTestId('update-required')).toBeNull();
    await act(async () =>
      gate.observe(new Response(null, { status: 426, headers: { 'x-app-min-version': '0.4.0' } })),
    );
    expect(screen.getByTestId('update-required')).toBeTruthy();
    expect(screen.getByTestId('update-queue')).toHaveTextContent(/2 actions are kept/);

    // Still required: stays.
    await fireEvent.press(screen.getByTestId('update-check-again'));
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    expect(String(fetchFn.mock.calls[0]![0])).toBe('https://assets.example.test/v1/capabilities');
    expect(new Headers(fetchFn.mock.calls[0]![1]!.headers).get('x-app-version')).toBe('0.3.6');
    expect(screen.getByTestId('update-required')).toBeTruthy();

    // The minimum was lowered: the app goes on and sends what waited.
    await fireEvent.press(screen.getByTestId('update-check-again'));
    await waitFor(() => expect(screen.queryByTestId('update-required')).toBeNull());
    expect(mockDrain).toHaveBeenCalled();
    expect(screen.getByText('Home underneath')).toBeTruthy();
  });
});

describe('A newer version is available', () => {
  it('shows a gentle banner, and Not now hides it for that version only', async () => {
    const gate = new AppVersionGate('0.3.6');
    const store = memoryStore();
    gate.observe(
      new Response(null, {
        status: 200,
        headers: { 'x-app-min-version': '0.3.1', 'x-app-latest-version': '0.3.7' },
      }),
    );
    await wrap(
      <UpdateAvailableBanner
        gate={gate}
        store={store}
        inExpoGo={false}
        links={{
          storeIos: null,
          storeAndroid: null,
          privacy: null,
          support: null,
          deleteAccount: null,
        }}
      />,
    );
    expect(await screen.findByTestId('update-available')).toHaveTextContent(
      /Version 0.3.7 is out; this phone has 0.3.6/,
    );
    await fireEvent.press(screen.getByTestId('update-available-dismiss'));
    expect(screen.queryByTestId('update-available')).toBeNull();
    await waitFor(() => expect(store.data.get('at.update-dismissed.v1')).toBe('0.3.7'));

    // A newer release shows it again.
    await act(async () =>
      gate.observe(
        new Response(null, {
          status: 200,
          headers: { 'x-app-min-version': '0.3.1', 'x-app-latest-version': '0.3.8' },
        }),
      ),
    );
    expect(await screen.findByTestId('update-available')).toHaveTextContent(/Version 0.3.8/);
  });

  it('stays away for a dismissed version and when the app is current', async () => {
    const gate = new AppVersionGate('0.3.7');
    const store = memoryStore();
    gate.observe(
      new Response(null, {
        status: 200,
        headers: { 'x-app-min-version': '0.3.1', 'x-app-latest-version': '0.3.7' },
      }),
    );
    await wrap(<UpdateAvailableBanner gate={gate} store={store} />);
    expect(screen.queryByTestId('update-available')).toBeNull();
  });
});

describe('Me: About', () => {
  afterEach(() => appVersionGate.reset());

  it('shows the app version, and the privacy and support links when published', async () => {
    const open = jest.fn();
    await wrap(
      <MeScreen
        me={null}
        onSignOut={jest.fn()}
        links={{
          storeIos: null,
          storeAndroid: null,
          privacy: 'https://example.org/privacy',
          support: 'https://example.org/support',
          deleteAccount: null,
        }}
        openLink={open}
      />,
    );
    expect(screen.getByTestId('about-version')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('about-privacy'));
    await fireEvent.press(screen.getByTestId('about-support'));
    expect(open.mock.calls).toEqual([
      ['https://example.org/privacy'],
      ['https://example.org/support'],
    ]);
  });

  it('says what is not published yet, and a newer version', async () => {
    await act(async () =>
      appVersionGate.observe(
        new Response(null, {
          status: 200,
          headers: { 'x-app-min-version': '0.0.1', 'x-app-latest-version': '99.0.0' },
        }),
      ),
    );
    await wrap(
      <MeScreen
        me={null}
        onSignOut={jest.fn()}
        links={{
          storeIos: null,
          storeAndroid: null,
          privacy: null,
          support: null,
          deleteAccount: null,
        }}
      />,
    );
    expect(screen.getByLabelText(/Privacy policy, Not published yet/)).toBeTruthy();
    expect(
      screen.getByLabelText(/Help and support, Ask your organisation's administrator/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/App version, .*, 99\.0\.0 available/)).toBeTruthy();
  });
});
