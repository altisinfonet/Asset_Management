import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getApi } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { operatorApi, setOperatorCsrfToken } from '@/lib/operator/api';
import { operatorSupportApi } from '@/lib/operator/support';
import { supportAccessApi } from '@/lib/support/api';
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from '@/mocks/fixtures';
import { MOCK_ORGANISATIONS } from '@/mocks/operator-state';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsNav } from './settings-nav';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('Settings > Support access (M6-TOPS-04, ED-82)', () => {
  beforeEach(() => {
    resetRouter();
    resetMockState();
    window.localStorage.clear();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('explains the limits, is off by default, with the earlier grant and no session yet', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="support-access" />);
    expect(await screen.findByRole('heading', { name: 'Support access' })).toBeVisible();
    expect(screen.getByText(/^Never, whatever you choose/)).toBeVisible();
    expect(screen.getByText(/The phone app has no support mode/)).toBeVisible();
    expect(await screen.findByText(/Support access is off/)).toBeVisible();
    // the defaults: 24 hours, read-only
    expect(screen.getByRole('radio', { name: '24 hours' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Read-only/ })).toBeChecked();
    expect(screen.getByText('Nobody from the Asset Tracker team has looked in yet.')).toBeVisible();
    expect(
      within(screen.getByRole('table', { name: 'Support access grants' })).getByText('Expired'),
    ).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('lists a support session and what it did, refusals included', async () => {
    // a read-only grant, a session that reads the assets and tries to add a location, then ends
    await authApi.getMe();
    await supportAccessApi.grant({ duration: '1h', level: 'read_only' });
    setOperatorCsrfToken(undefined);
    await operatorApi.login({
      email: MOCK_OPERATOR.email,
      password: MOCK_OPERATOR.password,
      code: MOCK_OPERATOR.code,
    });
    await operatorSupportApi.start(MOCK_ORGANISATIONS.acme, {
      code: MOCK_OPERATOR.code,
      reason: 'HD-2291',
    });
    await authApi.getMe();
    await getApi().http.GET('/v1/assets');
    await getApi()
      .http.POST('/v1/locations', { body: { name: 'Room 9' } as never })
      .catch(() => undefined);
    await authApi.logout();

    const user = userEvent.setup();
    const { container } = renderApp(<SettingsSectionScreen section="support-access" />);
    const session = await screen.findByText('HD-2291');
    expect(session.closest('li')).toHaveTextContent('Olivia Operator');
    expect(session.closest('li')).toHaveTextContent('Ended');
    await user.click(screen.getByRole('button', { name: /^Show activity of Olivia Operator/ }));
    const table = await screen.findByRole('table', { name: 'What Olivia Operator did' });
    expect(within(table).getByText('GET /v1/assets')).toBeVisible();
    expect(within(table).getByText('Refused (support-read-only)')).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('grants read-only access, shows it until when, then revokes it', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="support-access" />);
    await screen.findByText(/Support access is off/);
    await user.click(screen.getByRole('radio', { name: '1 hour' }));
    await user.type(screen.getByLabelText(/^Note or ticket reference/), 'HD-77');
    await user.click(screen.getByRole('button', { name: 'Grant support access' }));
    const card = await screen.findByTestId('support-active-grant');
    expect(card).toHaveTextContent('Support access is on until');
    expect(card).toHaveTextContent('Read-only: support can look but not change anything.');
    expect(card).toHaveTextContent('Note: HD-77');
    expect(screen.getByRole('button', { name: 'Replace grant' })).toBeVisible();

    await user.click(within(card).getByRole('button', { name: 'Revoke support access' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke support access?' });
    await user.click(within(dialog).getByRole('button', { name: 'Revoke support access' }));
    expect(await screen.findByText(/Support access is off/)).toBeVisible();
    const grants = screen.getByRole('table', { name: 'Support access grants' });
    await waitFor(() => expect(within(grants).getAllByText('Revoked')).toHaveLength(1));
  });

  it('"Allow changes" is an explicit choice with a warning', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="support-access" />);
    await screen.findByText(/Support access is off/);
    expect(screen.queryByTestId('support-allow-changes-warning')).toBeNull();
    await user.click(screen.getByRole('radio', { name: /^Allow changes/ }));
    expect(screen.getByTestId('support-allow-changes-warning')).toHaveTextContent(
      'Support will be able to change your records.',
    );
    await user.click(screen.getByRole('button', { name: 'Grant support access' }));
    expect(await screen.findByTestId('support-active-grant')).toHaveTextContent(
      'Changes allowed: support can also change records.',
    );
  });

  it('is in the settings navigation of an Administrator only', async () => {
    renderApp(<SettingsNav />);
    expect(await screen.findByRole('link', { name: 'Support access' })).toBeVisible();
  });

  it('is not offered to an Asset manager', async () => {
    seedSession(MOCK_ACCOUNTS.manager);
    renderApp(<SettingsNav />);
    await screen.findByRole('link', { name: 'Categories' });
    expect(screen.queryByRole('link', { name: 'Support access' })).toBeNull();
  });
});
