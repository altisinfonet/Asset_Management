import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SecurityScreen } from '../security/security-screen';
import { PreferencesScreen } from './preferences-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('Account > Preferences (0.8.1)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('shows the language and regional format first, then the time zone', async () => {
    const { container } = renderApp(<PreferencesScreen />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Preferences' })).toBeVisible();
    const language = await screen.findByTestId('account-language');
    const zone = await screen.findByTestId('account-time-zone');
    // the language section comes before the time zone in the page
    expect(language.compareDocumentPosition(zone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Language and regional format' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Time zone' })).toBeVisible();
    // the first format option is short enough to read in the closed control
    expect(screen.getByRole('combobox', { name: /^Date and number format/ })).toHaveValue(
      'Organisation: English (US)',
    );
    await expectNoA11yViolations(container);
  });

  it('says these are only the person’s own; an Administrator gets a link to the organisation (0.8.2)', async () => {
    renderApp(<PreferencesScreen />);
    const scope = await screen.findByTestId('preferences-scope');
    expect(scope).toHaveTextContent(/^These apply only to you\./);
    expect(
      await within(scope).findByRole('link', { name: "Change the organisation's settings" }),
    ).toHaveAttribute('href', '/settings/organisation');
  });

  it('someone who cannot manage the organisation gets the line without the link', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<PreferencesScreen />);
    const scope = await screen.findByTestId('preferences-scope');
    expect(scope).toHaveTextContent(/^These apply only to you\./);
    expect(within(scope).queryByRole('link')).not.toBeInTheDocument();
  });

  it('Security no longer has the time zone or the language', async () => {
    renderApp(<SecurityScreen />);
    expect(await screen.findByRole('heading', { name: /^Two-step verification/ })).toBeVisible();
    expect(screen.queryByTestId('account-time-zone')).not.toBeInTheDocument();
    expect(screen.queryByTestId('account-language')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Time zone' })).not.toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("an old link to Security's time zone or language section opens Preferences", () => {
    window.history.pushState({}, '', '/account/security#account-time-zone');
    const first = renderApp(<SecurityScreen />);
    expect(router.replace).toHaveBeenCalledWith('/account/preferences#account-time-zone');
    first.unmount();

    window.history.pushState({}, '', '/account/security#account-language');
    renderApp(<SecurityScreen />);
    expect(router.replace).toHaveBeenCalledWith('/account/preferences#account-language');
  });
});
