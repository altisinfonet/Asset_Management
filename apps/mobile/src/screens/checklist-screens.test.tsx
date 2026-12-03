/**
 * What the phone checklist (docs/acceptance/m3-checklist.md) looks at on the screens, as far as it can be
 * checked without a phone: the texts (steps 1, 7, 10), the dark scheme (11), font scaling (12) and the
 * screen-reader labels (13), for the screens of 0.3.1 and of 0.3.2 (the scanner and the asset card).
 * The look on a real phone stays with the checklist.
 */
import { tokens } from '@assettracker/ui-tokens';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import * as ReactNative from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthClient } from '@/lib/auth-client';
import type { Me } from '@/lib/session';
import { ConnectScreen } from './ConnectScreen';
import { HomeScreen } from './HomeScreen';
import { AssetCardScreen } from './AssetCardScreen';
import { MeScreen } from './MeScreen';
import { ScanScreen } from './ScanScreen';
import { SetupQrScreen } from './SetupQrScreen';
import { SignInScreen } from './SignInScreen';

// The camera of Expo Go: the stand-in of jest.setup.js lets the test "show" a code to the scanner.
const scan = (event: { data: string }) => {
  camera.scan(event.data);
};

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const wrap = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

const fakeAuth = (overrides: Partial<AuthClient> = {}): AuthClient =>
  Object.assign(Object.create(AuthClient.prototype), overrides) as AuthClient;

const me = {
  user: { display_name: 'Sam Tech', email: 'sam@acme.example', mfa_enabled: false },
  tenant: {
    id: 't',
    name: 'Acme School',
    base_currency: 'USD',
    branding: { logo_url: null, accent_color: null },
  },
  permissions: ['asset:read', 'asset:checkout', 'asset:checkin', 'location:read', 'asset:update'],
  auth: { method: 'mobile' },
  mfa_enrolment_required: false,
  session: null,
  location_scope: null,
} as unknown as Me;
const server = {
  url: 'http://192.168.1.101:3000',
  serverVersion: '0.3.1',
  clientId: 'assettracker-mobile',
  redirectUri: 'assettracker://auth/callback',
};
const api = { GET: jest.fn(async () => ({ data: { data: [] } })) };
const camera = (
  jest.requireMock('expo-camera') as {
    __camera: { permission: unknown; scan: (data: string) => boolean };
  }
).__camera;
const GRANTED = { granted: true, canAskAgain: true, status: 'granted', expires: 'never' };
afterEach(() => {
  camera.permission = GRANTED;
});

const resolved = {
  match_type: 'label_code',
  entity_type: 'asset',
  allowed_actions: ['checkin', 'transfer'],
  asset: {
    id: 'a1',
    asset_tag: 'AT-00124',
    label_code: 'AB12CD34',
    name: 'Chromebook 3100',
    serial: '5CG1234XYZ',
    category_id: 'c1',
    status_id: 's1',
    custom_data: {},
    status: { id: 's1', name: 'Deployed', state_type: 'deployed' },
    current_assignment: {
      assignment_id: 'as1',
      target_type: 'person',
      target_id: 'p1',
      target_name: 'J. Okafor',
      checked_out_at: '2026-11-10T09:00:00Z',
      expected_return: '2026-11-20',
      overdue: true,
    },
  },
} as const;
const cardApi = {
  GET: jest.fn(async (path: string) =>
    path === '/v1/assets/{id}'
      ? {
          data: {
            ...resolved.asset,
            expanded: {
              model: { id: 'm1', name: 'Chromebook 3100' },
              category: { id: 'c1', name: 'Laptops' },
              location: { id: 'l2', name: 'Room 204', ancestor_ids: ['l2'] },
            },
          },
        }
      : { data: null },
  ),
};
const handoff = { result: resolved as never, startedAt: 0, source: 'camera' as const };

/** Every screen of 0.3.1, for the checks that apply to all of them. */
const SCREENS: Array<[string, () => ReactElement]> = [
  ['connect', () => <ConnectScreen onConnected={jest.fn()} onScanQr={jest.fn()} />],
  [
    'sign-in',
    () => (
      <SignInScreen
        auth={fakeAuth()}
        serverUrl={server.url}
        notice="You were signed out on this phone (the sign-in was ended, for example from the Security page). Sign in again."
        onSignedIn={jest.fn()}
        onChangeServer={jest.fn()}
      />
    ),
  ],
  ['home', () => <HomeScreen me={me} api={api as never} onScan={jest.fn()} />],
  ['scan', () => <ScanScreen api={api as never} active onOpenAsset={jest.fn()} />],
  [
    'scan-permission',
    () => {
      camera.permission = {
        granted: false,
        canAskAgain: false,
        status: 'denied',
        expires: 'never',
      };
      return <ScanScreen api={api as never} active onOpenAsset={jest.fn()} />;
    },
  ],
  [
    'asset-card',
    () => (
      <AssetCardScreen
        api={cardApi as never}
        code="AB12CD34"
        handoff={handoff}
        onBack={jest.fn()}
      />
    ),
  ],
  [
    'me',
    () => <MeScreen me={me} server={server} onSignOut={jest.fn()} onChangeServer={jest.fn()} />,
  ],
  ['setup-qr', () => <SetupQrScreen onScanned={jest.fn()} onCancel={jest.fn()} />],
];

type Node = { type: string; props: Record<string, unknown>; children: Array<Node | string> | null };
function nodes(tree: unknown): Node[] {
  const out: Node[] = [];
  const visit = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(visit);
    out.push(n as Node);
    (n as Node).children?.forEach(visit);
  };
  visit(tree);
  return out;
}
const flat = (style: unknown) => ReactNative.StyleSheet.flatten(style as never) ?? {};

describe('step 1: the first screen', () => {
  it('says Asset Tracker and Connect to your organisation’s server', async () => {
    await wrap(<ConnectScreen onConnected={jest.fn()} onScanQr={jest.fn()} />);
    expect(screen.getByText('Asset Tracker')).toBeTruthy();
    expect(screen.getByText("Connect to your organisation's server.")).toBeTruthy();
    expect(screen.getByLabelText('Server address')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Scan setup QR' })).toBeTruthy();
  });
});

describe('step 7: the setup QR scanner', () => {
  it('an asset label or any other code says it is not a setup code and keeps scanning; Cancel goes back', async () => {
    const onScanned = jest.fn();
    const onCancel = jest.fn();
    await wrap(<SetupQrScreen onScanned={onScanned} onCancel={onCancel} />);
    expect(screen.getByText('Point the camera at the setup QR in the web app.')).toBeTruthy();
    await act(async () => scan({ data: 'http://192.168.1.101:3000/s/AB12CD34' }));
    expect(screen.getByText(/^That is not a setup code\./)).toBeTruthy();
    await act(async () => scan({ data: 'random text' }));
    expect(onScanned).not.toHaveBeenCalled();
    // Still scanning: the next, right code is taken.
    await act(async () =>
      scan({ data: 'assettracker://setup?server=http%3A%2F%2F192.168.1.101%3A3000&tenant=acme' }),
    );
    expect(onScanned).toHaveBeenCalledWith({ server: 'http://192.168.1.101:3000', tenant: 'acme' });
    await fireEvent.press(screen.getByTestId('qr-cancel'));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('step 10: Scan and Me', () => {
  it('the Scan tab is the camera with the torch, continuous scan and Enter tag manually (0.3.2)', async () => {
    await wrap(<ScanScreen api={api as never} active onOpenAsset={jest.fn()} />);
    expect(screen.getByTestId('scan-screen')).toBeTruthy();
    expect(screen.getByText('Point at a QR code or barcode')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Torch' })).toBeTruthy();
    expect(screen.getByLabelText('Continuous scan')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enter tag manually' })).toBeTruthy();
  });

  it('Me shows the name, email, organisation, server with its version and two-step sign-in off', async () => {
    await wrap(
      <MeScreen me={me} server={server} onSignOut={jest.fn()} onChangeServer={jest.fn()} />,
    );
    expect(screen.getByText('Sam Tech')).toBeTruthy();
    expect(screen.getByText('sam@acme.example')).toBeTruthy();
    expect(screen.getByText('Acme School')).toBeTruthy();
    expect(screen.getByText('http://192.168.1.101:3000 (v0.3.1)')).toBeTruthy();
    expect(screen.getByText('Off (turn it on in the web app)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use another server' })).toBeTruthy();
  });
});

describe('step 11: dark mode', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(['light', 'dark'] as const)(
    'every screen in %s uses the phone palette of that scheme (background, text, the gradient button)',
    async (scheme) => {
      jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
      const c = tokens.mobile.color[scheme];
      // The camera views are black with white text in both schemes (like the phone's camera app).
      for (const [, ui] of SCREENS.filter(([name]) => name !== 'setup-qr' && name !== 'scan')) {
        const { unmount, toJSON } = await wrap(ui());
        const all = nodes(toJSON());
        const backgrounds = all.map((n) => flat(n.props.style).backgroundColor).filter(Boolean);
        const colors = all.map((n) => flat(n.props.style).color).filter(Boolean);
        expect(backgrounds).toContain(c.bg);
        expect(colors).toContain(c.text);
        // Nothing of the other scheme leaks in.
        const other = tokens.mobile.color[scheme === 'dark' ? 'light' : 'dark'];
        expect(backgrounds).not.toContain(other.bg);
        expect(colors).not.toContain(other.text);
        await unmount();
      }
      // The primary button is the brand gradient (its own background is the gradient's first stop).
      const { toJSON, unmount } = await wrap(SCREENS[0]![1]());
      const button = nodes(toJSON()).find((n) => n.props.accessibilityLabel === 'Continue')!;
      expect(flat(button.props.style).backgroundColor).toBe(c.brand.start);
      await unmount();
    },
  );
});

describe('step 12: larger text', () => {
  it.each(SCREENS)(
    '%s: no text opts out of font scaling and no text has a fixed height',
    async (_n, ui) => {
      const { toJSON } = await wrap(ui());
      for (const n of nodes(toJSON())) {
        expect(n.props.allowFontScaling).not.toBe(false);
        expect(n.props.maxFontSizeMultiplier).toBeUndefined();
        if (n.type === 'Text' || n.type === 'TextInput') {
          const style = flat(n.props.style);
          expect(style.height).toBeUndefined();
          expect(style.maxHeight).toBeUndefined();
          expect(n.props.numberOfLines).toBeUndefined();
        }
        // Touch targets grow with their text: minimum heights only, never a fixed height.
        if (n.props.accessibilityRole === 'button') {
          const style = flat(n.props.style);
          expect(style.height).toBeUndefined();
          expect(Number(style.minHeight)).toBeGreaterThanOrEqual(44);
        }
      }
    },
  );
});

describe('0.3.2 step: the screen reader on the scanner and the card', () => {
  it('the torch is a switch with its state, the chip and the card read their content', async () => {
    await wrap(<ScanScreen api={api as never} active onOpenAsset={jest.fn()} />);
    const torch = screen.getByRole('switch', { name: 'Torch' });
    expect(torch.props.accessibilityState).toEqual({ checked: false });
    await fireEvent.press(torch);
    expect(screen.getByRole('switch', { name: 'Torch' }).props.accessibilityState).toEqual({
      checked: true,
    });
    await screen.unmount();

    await wrap(
      <AssetCardScreen
        api={cardApi as never}
        code="AB12CD34"
        handoff={handoff}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Back to the scanner' })).toBeTruthy();
    expect(await screen.findByLabelText('Location, Room 204')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check in' })).toBeTruthy();
    expect(screen.getByLabelText('No photo')).toBeTruthy();
  });
});

describe('step 13: the screen reader on the sign-in screen', () => {
  it('reads Email, Password and Sign in with their roles, then the code field', async () => {
    const auth = fakeAuth({
      signIn: jest.fn(async () => ({ status: 'mfa' as const, challengeId: 'ch1' })),
    });
    await wrap(
      <SignInScreen
        auth={auth}
        serverUrl={server.url}
        onSignedIn={jest.fn()}
        onChangeServer={jest.fn()}
      />,
    );
    expect(screen.getByRole('header', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBe(screen.getByTestId('email'));
    expect(screen.getByLabelText('Password')).toBe(screen.getByTestId('password'));
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change server' })).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('email'), 'owner@acme.example');
    await fireEvent.changeText(screen.getByTestId('password'), 'pw');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    const code = await screen.findByLabelText('6-digit code');
    expect(code).toBe(screen.getByTestId('totp'));
    expect(code.props.accessibilityHint).toMatch(/authenticator app/);
    expect(screen.getByRole('button', { name: 'Use a recovery code' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Use a recovery code' }));
    expect(screen.getByLabelText('Recovery code')).toBe(screen.getByTestId('recovery-code'));
  });

  it('a refused sign-in is announced (alert role)', async () => {
    const { AuthError } = jest.requireActual('@/lib/auth-client');
    const auth = fakeAuth({
      signIn: jest.fn(async () => {
        throw new AuthError(401, 'invalid-credentials', 'x');
      }),
    });
    await wrap(
      <SignInScreen
        auth={auth}
        serverUrl={server.url}
        onSignedIn={jest.fn()}
        onChangeServer={jest.fn()}
      />,
    );
    await fireEvent.changeText(screen.getByTestId('email'), 'a@b.example');
    await fireEvent.changeText(screen.getByTestId('password'), 'pw');
    await fireEvent.press(screen.getByTestId('sign-in'));
    const banner = await screen.findByTestId('sign-in-error');
    expect(banner.props.accessibilityRole).toBe('alert');
    expect(screen.getByText('The email or password is incorrect.')).toBeTruthy();
  });
});
