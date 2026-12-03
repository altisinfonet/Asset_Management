import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AuthError, type Organisation, type SwitchResult } from '@/lib/auth-client';
import { wrap } from '@/test/routed';
import { MeScreen } from './MeScreen';
import { queuedSentence, switchMessage } from './SwitchOrganisationCard';

jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: [] }, drain: jest.fn() }),
}));

/** M4-TOPS-02 (ED-59): Switch organisation on the Me tab. */
const ACME: Organisation = { slug: 'acme', name: 'Acme', current: true, mfa_required: false };
const GLOBEX: Organisation = {
  slug: 'globex',
  name: 'Globex',
  current: false,
  mfa_required: false,
};
const INITECH: Organisation = {
  slug: 'initech',
  name: 'Initech',
  current: false,
  mfa_required: true,
};

const me = {
  user: { display_name: 'Tess Tech', email: 'tess@example.org', mfa_enabled: false },
  tenant: { name: 'Acme' },
  permissions: ['asset:read'],
} as never;

function renderMe(
  props: Partial<Parameters<typeof MeScreen>[0]> & {
    onSwitchOrganisation?: (
      slug: string,
      mfa?: { method: 'totp' | 'recovery_code'; code: string },
    ) => Promise<SwitchResult>;
  } = {},
) {
  return wrap(
    <MeScreen
      me={me}
      server={null}
      onSignOut={jest.fn()}
      onChangeServer={jest.fn()}
      links={{ storeIos: null, storeAndroid: null, privacy: null, support: null }}
      {...props}
    />,
  );
}

describe('Me > Switch organisation', () => {
  it('one organisation: the row is not a button and there is no Switch', async () => {
    await renderMe({ organisations: [ACME], onSwitchOrganisation: jest.fn() });
    expect(screen.queryByText('Switch')).toBeNull();
    expect(screen.queryByTestId('switch-organisation')).toBeNull();
  });

  it('lists only the other organisations and switches to the one chosen', async () => {
    const onSwitch = jest.fn(async (): Promise<SwitchResult> => ({
      status: 'switched',
      organisation: { slug: 'globex', name: 'Globex' },
    }));
    await renderMe({ organisations: [ACME, GLOBEX, INITECH], onSwitchOrganisation: onSwitch });
    await fireEvent.press(screen.getByTestId('me-organisation'));
    expect(screen.getByTestId('switch-organisation')).toBeTruthy();
    expect(screen.queryByTestId('switch-to-acme')).toBeNull();
    expect(screen.getByText('Asks for your authenticator code')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('switch-to-globex'));
    expect(screen.getByText(/This phone signs in to Globex/)).toBeTruthy();
    // no code for a sign-in without two-step verification
    expect(screen.queryByTestId('switch-code')).toBeNull();
    await fireEvent.press(screen.getByTestId('switch-confirm'));
    await waitFor(() => expect(onSwitch).toHaveBeenCalledWith('globex', undefined));
  });

  it("asks for the chosen sign-in's code, says when it is wrong, sends the recovery code", async () => {
    const onSwitch = jest
      .fn<Promise<SwitchResult>, [string, { method: 'totp' | 'recovery_code'; code: string }?]>()
      .mockRejectedValueOnce(new AuthError(422, 'mfa-invalid-code', 'wrong'))
      .mockResolvedValueOnce({
        status: 'switched',
        organisation: { slug: 'initech', name: 'Initech' },
      });
    await renderMe({ organisations: [ACME, GLOBEX, INITECH], onSwitchOrganisation: onSwitch });
    await fireEvent.press(screen.getByTestId('me-organisation'));
    await fireEvent.press(screen.getByTestId('switch-to-initech'));
    await fireEvent.press(screen.getByTestId('switch-confirm'));
    expect(screen.getByText('Enter the code.')).toBeTruthy();
    expect(onSwitch).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('switch-code'), '000000');
    await fireEvent.press(screen.getByTestId('switch-confirm'));
    await waitFor(() => expect(screen.getByText(/That code is not right/)).toBeTruthy());
    expect(onSwitch).toHaveBeenLastCalledWith('initech', { method: 'totp', code: '000000' });
    await fireEvent.press(screen.getByLabelText('Recovery code'));
    await fireEvent.changeText(screen.getByTestId('switch-code'), 'ABCD-1234');
    await fireEvent.press(screen.getByTestId('switch-confirm'));
    await waitFor(() =>
      expect(onSwitch).toHaveBeenLastCalledWith('initech', {
        method: 'recovery_code',
        code: 'ABCD-1234',
      }),
    );
  });

  it('a stale list: the server asks for a code the list did not announce', async () => {
    const onSwitch = jest.fn(async (): Promise<SwitchResult> => ({ status: 'mfa' }));
    await renderMe({ organisations: [ACME, GLOBEX], onSwitchOrganisation: onSwitch });
    await fireEvent.press(screen.getByTestId('me-organisation'));
    await fireEvent.press(screen.getByTestId('switch-to-globex'));
    await fireEvent.press(screen.getByTestId('switch-confirm'));
    await waitFor(() => expect(screen.getByTestId('switch-code')).toBeTruthy());
  });

  it('is refused while actions wait in the queue, with the way to send them', async () => {
    const onSwitch = jest.fn();
    const onOpenQueue = jest.fn();
    await renderMe({
      organisations: [ACME, GLOBEX],
      queued: 2,
      onSwitchOrganisation: onSwitch,
      onOpenQueue,
    });
    await fireEvent.press(screen.getByTestId('me-organisation'));
    expect(screen.getByText('2 actions are waiting to be sent')).toBeTruthy();
    expect(screen.queryByTestId('switch-to-globex')).toBeNull();
    await fireEvent.press(screen.getByTestId('switch-open-queue'));
    expect(onOpenQueue).toHaveBeenCalled();
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it('an organisation no longer reachable: says so and reads the list again', async () => {
    const onRefresh = jest.fn();
    const onSwitch = jest.fn(async () => {
      throw new AuthError(404, 'not-found', 'gone');
    });
    await renderMe({
      organisations: [ACME, GLOBEX],
      onSwitchOrganisation: onSwitch,
      onRefreshOrganisations: onRefresh,
    });
    await fireEvent.press(screen.getByTestId('me-organisation'));
    await fireEvent.press(screen.getByTestId('switch-to-globex'));
    await fireEvent.press(screen.getByTestId('switch-confirm'));
    await waitFor(() =>
      expect(screen.getByText('That organisation is no longer available to you.')).toBeTruthy(),
    );
    expect(onRefresh).toHaveBeenCalled();
  });

  it('sentences', () => {
    expect(queuedSentence(1)).toBe('1 action is waiting to be sent');
    expect(switchMessage(new AuthError(429, 'too-many-requests', 'x', 120))).toBe(
      'Too many attempts. Try again in 2 min.',
    );
    expect(switchMessage(new AuthError(409, 'conflict', 'x'))).toMatch(/already signed in/);
  });
});
