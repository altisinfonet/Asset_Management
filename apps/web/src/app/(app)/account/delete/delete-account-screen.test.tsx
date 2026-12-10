import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS, MOCK_PASSWORD, MOCK_TOTP_CODE } from '@/mocks/fixtures';
import { loadState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { DeleteAccountScreen, deletedUrl } from './delete-account-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('DeleteAccountScreen (M6-MOBL-02, ED-80)', () => {
  const original = window.location;
  let replace: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    resetRouter();
    replace = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, replace },
    });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('explains what is deleted and kept, then deletes after the password and the typed email', async () => {
    seedSession(MOCK_ACCOUNTS.manager);
    const { container } = renderApp(<DeleteAccountScreen />);
    expect(await screen.findByRole('heading', { name: 'What is deleted' })).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'What is kept, without your details' }),
    ).toBeVisible();
    expect(screen.getByText(/1 item is still checked out to you/)).toBeVisible();
    // no authenticator code for an account without two-step verification, no "all my logins" without others
    expect(screen.queryByLabelText(/Authenticator code/)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Password/), 'wrong password');
    await user.type(screen.getByLabelText(/Type your email address/), MOCK_ACCOUNTS.manager);
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByText('The password or code is incorrect.')).toBeVisible();
    expect(replace).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), MOCK_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(String(replace.mock.calls[0]![0])).toMatch(
      /^\/account-deleted\?erase=\d{4}-\d{2}-\d{2}$/,
    );
    expect(loadState().session).toBeUndefined();
  });

  it('asks the email typed exactly before anything is sent', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<DeleteAccountScreen />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/^Password/), MOCK_PASSWORD);
    await user.type(screen.getByLabelText(/Type your email address/), 'someone@else.example');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByText('Type your email address exactly as shown.')).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
    expect(loadState().session).toBeDefined();
  });

  it('refuses the only Administrator up front, with the way out', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    renderApp(<DeleteAccountScreen />);
    expect(await screen.findByText(/You are the only Administrator of/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Users' })).toHaveAttribute(
      'href',
      '/settings/users',
    );
    expect(screen.queryByRole('button', { name: 'Delete my account' })).not.toBeInTheDocument();
  });

  it('asks the authenticator code of an account with two-step verification', async () => {
    seedSession(MOCK_ACCOUNTS.mfaOwner);
    renderApp(<DeleteAccountScreen />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/^Password/), MOCK_PASSWORD);
    await user.type(screen.getByLabelText(/Type your email address/), MOCK_ACCOUNTS.mfaOwner);
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(
      await screen.findByText('Enter the 6-digit code from your authenticator app.'),
    ).toBeVisible();
    await user.type(screen.getByLabelText(/Authenticator code/), MOCK_TOTP_CODE);
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  });

  it('offers "all my logins" with the other organisations, and says how many links were sent', async () => {
    seedSession(MOCK_ACCOUNTS.multiTenant);
    renderApp(<DeleteAccountScreen />);
    const user = userEvent.setup();
    const box = await screen.findByRole('checkbox', {
      name: 'Also delete my accounts in other organisations with this email',
    });
    expect(screen.getByText(/Globex Clinics/)).toBeVisible();
    await user.click(box);
    await user.type(screen.getByLabelText(/^Password/), MOCK_PASSWORD);
    await user.type(screen.getByLabelText(/Type your email address/), MOCK_ACCOUNTS.multiTenant);
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(String(replace.mock.calls[0]![0])).toMatch(/&others=1$/);
  });

  it('builds the address of the page after the deletion', () => {
    expect(deletedUrl('2026-12-17T10:00:00.000Z', 0)).toBe('/account-deleted?erase=2026-12-17');
    expect(deletedUrl('2026-12-17T10:00:00.000Z', 2)).toBe(
      '/account-deleted?erase=2026-12-17&others=2',
    );
  });
});
