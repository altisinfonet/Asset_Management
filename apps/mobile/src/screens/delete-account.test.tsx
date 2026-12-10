import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  AuthError,
  type DeletionPreview,
  type DeletionResult,
  NetworkError,
} from '@/lib/auth-client';
import { wrap } from '@/test/routed';
import { deletionMessage, eraseDate } from './DeleteAccountSheet';
import { MeScreen } from './MeScreen';

jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: [] }, drain: jest.fn() }),
}));

/** M6-MOBL-02 (ED-80): Delete my account on the Me tab (App Store 5.1.1(v)). */
const me = {
  user: { display_name: 'Tess Tech', email: 'tess@example.org', mfa_enabled: false },
  tenant: { name: 'Acme' },
  permissions: ['asset:read'],
} as never;

const PREVIEW: DeletionPreview = {
  last_administrator: false,
  mfa_required: false,
  items_checked_out: 2,
  grace_days: 7,
  other_organisations: [{ slug: 'globex', name: 'Globex', last_administrator: false }],
};
const RESULT: DeletionResult = {
  status: 'scheduled',
  erase_after: '2026-12-17T10:00:00.000Z',
  items_checked_out: 2,
  other_organisations: [{ slug: 'globex', name: 'Globex', outcome: 'confirmation_sent' }],
};

async function renderMe(
  deletion: {
    load?: () => Promise<DeletionPreview>;
    delete?: jest.Mock;
    done?: jest.Mock;
  } = {},
  extra: Partial<Parameters<typeof MeScreen>[0]> = {},
) {
  const accountDeletion = {
    load: deletion.load ?? (() => Promise.resolve(PREVIEW)),
    delete: deletion.delete ?? jest.fn(() => Promise.resolve(RESULT)),
    done: deletion.done ?? jest.fn(),
  };
  return {
    accountDeletion,
    rendered: await wrap(
      <MeScreen
        me={me}
        onSignOut={jest.fn()}
        links={{
          storeIos: null,
          storeAndroid: null,
          privacy: null,
          support: null,
          deleteAccount: null,
        }}
        accountDeletion={accountDeletion}
        deleteInfoUrl="https://assets.example.test/delete-account"
        {...extra}
      />,
    ),
  };
}

describe('Me > Delete my account', () => {
  it('has its own row, and About links the public page', async () => {
    const open = jest.fn();
    await renderMe({}, { openLink: open });
    expect(await screen.findByTestId('me-delete-account')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('about-delete-info'));
    expect(open).toHaveBeenCalledWith('https://assets.example.test/delete-account');
  });

  it('explains what is deleted and kept, asks the password, deletes, then signs out on Done', async () => {
    const del = jest.fn(() => Promise.resolve(RESULT));
    const done = jest.fn();
    await renderMe({ delete: del, done });
    await fireEvent.press(await screen.findByTestId('me-delete-account'));
    expect(await screen.findByText('What is deleted')).toBeTruthy();
    expect(screen.getByText('What is kept, without your details')).toBeTruthy();
    expect(screen.getByTestId('delete-items')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('delete-confirm'));
    expect(await screen.findByText('Enter your password.')).toBeTruthy();
    expect(del).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('delete-password'), 'secret passphrase');
    await fireEvent(screen.getByTestId('delete-all'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('delete-confirm'));
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith({ password: 'secret passphrase', allOrganisations: true }),
    );
    expect(await screen.findByTestId('delete-done')).toBeTruthy();
    expect(screen.getByText(/erased on 17 Dec 2026/)).toBeTruthy();
    expect(screen.getByText(/in 1 other organisation/)).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('delete-finish'));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('asks the authenticator code of a sign-in with two-step verification', async () => {
    const del = jest.fn(() => Promise.resolve(RESULT));
    await renderMe({
      load: () => Promise.resolve({ ...PREVIEW, mfa_required: true }),
      delete: del,
    });
    await fireEvent.press(await screen.findByTestId('me-delete-account'));
    await fireEvent.changeText(await screen.findByTestId('delete-password'), 'secret passphrase');
    await fireEvent.press(screen.getByTestId('delete-confirm'));
    expect(
      await screen.findByText('Enter the 6-digit code from your authenticator app.'),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('delete-code'), '123 456');
    await fireEvent.press(screen.getByTestId('delete-confirm'));
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith({
        password: 'secret passphrase',
        totpCode: '123 456',
        allOrganisations: false,
      }),
    );
  });

  it('a wrong password is said on the field; nothing is signed out', async () => {
    const del = jest.fn(() =>
      Promise.reject(new AuthError(403, 'reauth-failed', 'The password is wrong.')),
    );
    const done = jest.fn();
    await renderMe({ delete: del, done });
    await fireEvent.press(await screen.findByTestId('me-delete-account'));
    await fireEvent.changeText(await screen.findByTestId('delete-password'), 'wrong');
    await fireEvent.press(screen.getByTestId('delete-confirm'));
    expect(await screen.findByText('The password or code is incorrect.')).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
  });

  it('refuses the only Administrator, with no password field', async () => {
    await renderMe({ load: () => Promise.resolve({ ...PREVIEW, last_administrator: true }) });
    await fireEvent.press(await screen.findByTestId('me-delete-account'));
    expect(await screen.findByTestId('delete-last-admin')).toBeTruthy();
    expect(screen.queryByTestId('delete-password')).toBeNull();
  });

  it('waits while the retry queue holds actions (they would be lost with the sign-in)', async () => {
    const queue = jest.fn();
    await renderMe({}, { queued: 2, onOpenQueue: queue });
    await fireEvent.press(await screen.findByTestId('me-delete-account'));
    expect(await screen.findByTestId('delete-blocked')).toBeTruthy();
    expect(screen.queryByTestId('delete-password')).toBeNull();
    await fireEvent.press(screen.getByTestId('delete-open-queue'));
    expect(queue).toHaveBeenCalled();
  });

  it('says when there is no connection (never queued)', () => {
    expect(deletionMessage(new NetworkError())).toBe(
      'No connection to the server. Deleting your account needs a connection.',
    );
    expect(deletionMessage(new AuthError(409, 'last-administrator', 'x'))).toMatch(
      /only Administrator/,
    );
    expect(eraseDate('2026-01-05T00:00:00Z')).toBe('5 Jan 2026');
    expect(eraseDate('nonsense')).toBe('in a few days');
  });
});
