import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesScreen } from '@/app/(app)/account/preferences/preferences-screen';
import { useI18n } from '@/i18n';
import { authApi } from '@/lib/auth/auth-api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** A fixed instant shown the way every screen shows times. */
function Probe() {
  const { formatDateTime } = useI18n();
  return (
    <p data-testid="probe">
      {formatDateTime('2026-12-11T20:00:00Z', { hourCycle: 'h23', timeStyle: 'short' })}
    </p>
  );
}

describe('Account: your own time zone (ED-84)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it("starts on the organisation's zone; choosing another changes every time shown", async () => {
    const user = userEvent.setup();
    const { container } = renderApp(
      <>
        <PreferencesScreen />
        <Probe />
      </>,
    );
    const zone = await screen.findByRole('combobox', { name: /^Time zone/ });
    expect(zone).toHaveValue('Same as the organisation (Asia/Kolkata)');
    expect(screen.getByTestId('account-time-zone-now')).toHaveTextContent(
      'Times are shown in Asia/Kolkata.',
    );
    // 20:00 UTC is 01:30 the next day in India
    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('Dec 12, 2026, 01:30'),
    );
    await expectNoA11yViolations(container);

    await user.clear(zone);
    await user.type(zone, 'America/New_Y');
    await user.keyboard('{ArrowDown}{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save time zone' }));
    expect(await screen.findByText('Time zone saved')).toBeVisible();
    expect(screen.getByTestId('account-time-zone-now')).toHaveTextContent(
      'Times are shown in America/New_York.',
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('Dec 11, 2026, 15:00');
    const me = await authApi.getMe();
    expect(me.user.timezone).toBe('America/New_York');
    expect(me.effective_time_zone).toBe('America/New_York');
    expect(me.tenant.time_zone).toBe('Asia/Kolkata');
  });

  it("goes back to the organisation's zone (stored as null)", async () => {
    const user = userEvent.setup();
    await authApi.updateMe({ timezone: 'Europe/London' });
    renderApp(<PreferencesScreen />);
    const zone = await screen.findByRole('combobox', { name: /^Time zone/ });
    await waitFor(() => expect(zone).toHaveValue('(UTC+00:00) Europe/London'));
    await user.clear(zone);
    await user.type(zone, 'Same as');
    await user.keyboard('{ArrowDown}{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save time zone' }));
    expect(await screen.findByText('Time zone saved')).toBeVisible();
    expect((await authApi.getMe()).user.timezone).toBeNull();
  });

  it('the API refuses a name that is not a time zone', async () => {
    await expect(authApi.updateMe({ timezone: 'Nowhere/Land' })).rejects.toMatchObject({
      status: 422,
    });
  });
});
