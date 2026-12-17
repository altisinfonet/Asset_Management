import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { EnableResult, PushState } from '@/lib/push';
import { wrap } from '@/test/routed';
import { MeScreen } from './MeScreen';
import type { PushSetting } from './PushSettingCard';

jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: [] }, drain: jest.fn() }),
}));

const me = {
  user: {
    display_name: 'Tess Tech',
    email: 'tess@example.org',
    mfa_enabled: false,
    timezone: null,
  },
  tenant: { name: 'Acme', time_zone: 'UTC' },
  effective_time_zone: 'UTC',
  permissions: ['asset:read'],
} as never;

function setting(state: PushState, enable: EnableResult = { status: 'on' }) {
  return {
    load: jest.fn(async () => state),
    enable: jest.fn(async () => enable),
    disable: jest.fn(async () => undefined),
    openSettings: jest.fn(),
  } satisfies PushSetting;
}

function renderMe(push: PushSetting | null) {
  return wrap(
    <MeScreen
      me={me}
      onSignOut={jest.fn()}
      push={push}
      links={{
        storeIos: null,
        storeAndroid: null,
        privacy: null,
        support: null,
        deleteAccount: null,
      }}
    />,
  );
}

/** M6-MOBL-03 (ED-95): Notifications on this phone, in Me. */
describe('Me > Notifications on this phone', () => {
  it('is off by default and explains what it sends before anything is asked', async () => {
    const push = setting({ status: 'off' });
    await renderMe(push);
    const toggle = await screen.findByTestId('me-push-switch');
    expect(toggle.props.value).toBe(false);
    expect(screen.getByText(/what needs you soon/)).toBeTruthy();
    expect(push.enable).not.toHaveBeenCalled();
  });

  it('turning it on asks (through enable) and shows it on; off unregisters', async () => {
    const push = setting({ status: 'off' });
    await renderMe(push);
    fireEvent(await screen.findByTestId('me-push-switch'), 'valueChange', true);
    await waitFor(() => expect(push.enable).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('me-push-switch').props.value).toBe(true));
    expect(screen.getByText(/You can turn it off here/)).toBeTruthy();

    fireEvent(screen.getByTestId('me-push-switch'), 'valueChange', false);
    await waitFor(() => expect(push.disable).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('me-push-switch').props.value).toBe(false));
  });

  it("a refused permission stays off and points to the phone's settings", async () => {
    const push = setting({ status: 'off' }, { status: 'denied', canAskAgain: false });
    await renderMe(push);
    fireEvent(await screen.findByTestId('me-push-switch'), 'valueChange', true);
    expect(await screen.findByTestId('me-push-denied')).toBeTruthy();
    expect(screen.getByTestId('me-push-switch').props.value).toBe(false);
    fireEvent.press(screen.getByTestId('me-push-settings'));
    expect(push.openSettings).toHaveBeenCalled();
  });

  it('is hidden without push on the server, and explains why where the phone cannot have it', async () => {
    await renderMe(setting({ status: 'unsupported', reason: 'unavailable' }));
    await waitFor(() => expect(screen.queryByTestId('me-push')).toBeNull());

    const push = setting({ status: 'unsupported', reason: 'expo-go' });
    await renderMe(push);
    expect(await screen.findByText(/Not available in Expo Go on Android/)).toBeTruthy();
    fireEvent(screen.getByTestId('me-push-switch'), 'valueChange', true);
    expect(push.enable).not.toHaveBeenCalled();
  });
});
