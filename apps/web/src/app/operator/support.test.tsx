import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/app-shell/app-shell';
import { RequireAuth } from '@/components/auth/require-auth';
import { OperatorShell } from '@/components/operator/operator-shell';
import { authApi } from '@/lib/auth/auth-api';
import { operatorApi, setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { operatorSupportApi } from '@/lib/operator/support';
import { supportAccessApi } from '@/lib/support/api';
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from '@/mocks/fixtures';
import { MOCK_ORGANISATIONS } from '@/mocks/operator-state';
import { mutateSupport } from '@/mocks/support-state';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { OrganisationsScreen } from './organisations-screen';
import { SupportSessions } from './support-sessions';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const original = window.location;
let assign: ReturnType<typeof vi.fn>;

async function signInOperator() {
  setOperatorCsrfToken(undefined);
  await operatorApi.login({
    email: MOCK_OPERATOR.email,
    password: MOCK_OPERATOR.password,
    code: MOCK_OPERATOR.code,
  });
}

function renderConsole(ui: React.ReactElement) {
  return renderApp(
    <OperatorSessionProvider>
      <OperatorShell>{ui}</OperatorShell>
    </OperatorSessionProvider>,
  );
}

describe('operator console: support sessions (ED-82)', () => {
  beforeEach(async () => {
    resetRouter();
    resetMockState();
    window.localStorage.clear();
    window.history.pushState({}, '', '/operator/');
    assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign },
    });
    // Acme Schools' Administrator grants read-only support access
    seedSession(MOCK_ACCOUNTS.owner);
    await authApi.getMe();
    await supportAccessApi.grant({ duration: '24h', level: 'read_only', note: 'HD-2291' });
    await signInOperator();
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('shows the grant on its organisation only and starts a session with a reason and the code', async () => {
    const user = userEvent.setup();
    renderConsole(<OrganisationsScreen />);
    const acme = (await screen.findByText('Acme Schools')).closest('tr')!;
    await waitFor(() =>
      expect(within(acme).getByTestId('operator-support-grant')).toHaveTextContent(
        /Support access granted until .* \(Read-only\)/,
      ),
    );
    expect(acme).toHaveTextContent('Note: HD-2291');
    const initech = screen.getByText('Initech Labs').closest('tr')!;
    expect(initech).toHaveTextContent('No support access');
    expect(within(initech).queryByRole('button', { name: /support session/ })).toBeNull();

    await user.click(
      within(acme).getByRole('button', { name: 'Start support session in Acme Schools' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Start a support session in Acme Schools',
    });
    expect(dialog).toHaveTextContent('at most 1 hour');
    await expectNoA11yViolations(dialog);
    // both fields are required
    await user.click(within(dialog).getByRole('button', { name: 'Start session' }));
    expect(within(dialog).getByText('Enter the reason or ticket.')).toBeVisible();
    expect(within(dialog).getByText('Enter the 6-digit code.')).toBeVisible();
    await user.type(within(dialog).getByLabelText(/^Reason or ticket/), 'HD-2291: labels');
    await user.type(within(dialog).getByLabelText(/^Authenticator code/), '000000');
    await user.click(within(dialog).getByRole('button', { name: 'Start session' }));
    expect(
      await within(dialog).findByText('The authenticator code is wrong or was already used.'),
    ).toBeVisible();
    expect(assign).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Authenticator code/), MOCK_OPERATOR.code);
    await user.click(within(dialog).getByRole('button', { name: 'Start session' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect((await operatorSupportApi.sessions())[0]).toMatchObject({
      status: 'active',
      reason: 'HD-2291: labels',
      level: 'read_only',
    });
  });

  it('lists the support sessions and ends one in progress', async () => {
    const user = userEvent.setup();
    await operatorSupportApi.start(MOCK_ORGANISATIONS.acme, {
      code: MOCK_OPERATOR.code,
      reason: 'HD-9',
    });
    renderConsole(<SupportSessions />);
    const table = await screen.findByRole('table', { name: 'Support sessions' });
    const row = (await within(table).findByText('HD-9')).closest('tr')!;
    expect(row).toHaveTextContent('In progress');
    await user.click(within(row).getByRole('button', { name: /^End the support session in/ }));
    await waitFor(() => expect(row).toHaveTextContent('Ended'));
  });
});

describe('support mode in the customer app (ED-82)', () => {
  beforeEach(async () => {
    resetRouter();
    resetMockState();
    window.localStorage.clear();
    assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign },
    });
    seedSession(MOCK_ACCOUNTS.owner);
    await authApi.getMe();
    await supportAccessApi.grant({ duration: '24h', level: 'read_only' });
    await signInOperator();
    await operatorSupportApi.start(MOCK_ORGANISATIONS.acme, {
      code: MOCK_OPERATOR.code,
      reason: 'HD-2291: labels print blank',
    });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('shows the permanent banner, leaves out the personal parts and ends the session', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(
      <RequireAuth>
        <AppShell>
          <p>page</p>
        </AppShell>
      </RequireAuth>,
    );
    const banner = await screen.findByTestId('support-banner');
    expect(banner).toHaveAccessibleName('Support session');
    expect(banner).toHaveTextContent(
      /Support session for Acme Schools by Olivia Operator — read-only — ends at/,
    );
    expect(banner).toHaveTextContent('Reason: HD-2291: labels print blank');
    expect(screen.queryByRole('button', { name: /^Notifications/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'User menu' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Security/ })).toBeNull();
    // ED-83: Contact support is the organisation's people's, never a support session's
    expect(within(menu).queryByRole('menuitem', { name: 'Help and support' })).toBeNull();
    await user.keyboard('{Escape}');
    await expectNoA11yViolations(container);

    await user.click(within(banner).getByRole('button', { name: 'End session' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/operator'));
  });

  it('a session that ended shows its own page, back to the operator console', async () => {
    mutateSupport((state) => {
      state.grants[0]!.status = 'revoked';
      state.grants[0]!.end_reason = 'revoked';
      state.grants[0]!.ended_at = new Date().toISOString();
    });
    renderApp(
      <RequireAuth>
        <p>page</p>
      </RequireAuth>,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'The support session ended' }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to the operator console' }));
    expect(assign).toHaveBeenCalledWith('/operator');
  });
});
