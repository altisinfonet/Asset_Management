import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SecurityScreen } from '@/app/(app)/account/security/security-screen';
import { useI18n } from '@/i18n';
import { authApi } from '@/lib/auth/auth-api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** A day and a number shown the way every screen shows them. */
function Probe() {
  const { formatDate, formatNumber, language } = useI18n();
  return (
    <p data-testid="probe">
      {formatDate('2026-12-15')} | {formatNumber(1234.5)} | {language}
    </p>
  );
}

describe('Account: your own language and regional format (ED-86)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it("starts on the organisation's; a format of your own changes every date and number shown", async () => {
    const user = userEvent.setup();
    const { container } = renderApp(
      <>
        <SecurityScreen />
        <Probe />
      </>,
    );
    const section = await screen.findByTestId('account-language');
    expect(screen.getByRole('combobox', { name: /^Language/ })).toHaveTextContent(
      'Same as the organisation (English)',
    );
    const format = screen.getByRole('combobox', { name: /^Date and number format/ });
    expect(format).toHaveValue('Same as the organisation (English (United States))');
    // only English is switched on: the person is told more languages are coming
    expect(section).toHaveTextContent('More languages are coming.');
    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('Dec 15, 2026 | 1,234.5 | en'),
    );
    await expectNoA11yViolations(container);

    await user.clear(format);
    await user.type(format, 'German (Germany)');
    await user.keyboard('{ArrowDown}{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save language and format' }));
    expect(await screen.findByText('Language and format saved')).toBeVisible();
    expect(screen.getByTestId('probe')).toHaveTextContent('15.12.2026 | 1.234,5 | en');
    expect(screen.getByTestId('account-language-now')).toHaveTextContent('15.12.2026, 1.234,50');
    const me = await authApi.getMe();
    expect(me.user.locale).toBe('de-DE');
    expect(me.effective_locale).toBe('de-DE');
    expect(me.effective_language).toBe('en');
    expect(me.tenant.locale).toBe('en-US');
    // the page says what it is in: <html lang>
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it("goes back to the organisation's format (stored as null)", async () => {
    const user = userEvent.setup();
    await authApi.updateMe({ locale: 'en-GB' });
    renderApp(<SecurityScreen />);
    const format = await screen.findByRole('combobox', { name: /^Date and number format/ });
    await waitFor(() => expect(format).toHaveValue('English (United Kingdom)'));
    await user.clear(format);
    await user.type(format, 'Same as');
    await user.keyboard('{ArrowDown}{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save language and format' }));
    expect(await screen.findByText('Language and format saved')).toBeVisible();
    expect((await authApi.getMe()).user.locale).toBeNull();
  });

  it('the API refuses a language that is not switched on, and a format not of the list', async () => {
    await expect(authApi.updateMe({ language: 'de' })).rejects.toMatchObject({ status: 422 });
    await expect(authApi.updateMe({ locale: 'xx-YY' })).rejects.toMatchObject({ status: 422 });
  });
});
