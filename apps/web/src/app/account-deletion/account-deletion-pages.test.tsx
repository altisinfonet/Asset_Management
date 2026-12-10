import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_DELETION_TOKENS, MOCK_TOTP_CODE } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { AccountDeletedScreen } from '../account-deleted/account-deleted-screen';
import { DeleteAccountInfoScreen } from '../delete-account/delete-account-info-screen';
import { CancelDeletionScreen } from './cancel/cancel-deletion-screen';
import { ConfirmDeletionScreen } from './confirm/confirm-deletion-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const at = (url: string) => window.history.pushState({}, '', url);

describe('the public pages of account deletion (M6-MOBL-02, ED-80)', () => {
  beforeEach(() => resetRouter());

  it('/delete-account explains how, what is deleted and kept, and the timing; marked as a draft', async () => {
    const { container } = renderApp(<DeleteAccountInfoScreen />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Delete your Asset Tracker account' }),
    ).toBeVisible();
    for (const heading of [
      'How to delete your account',
      'What is deleted',
      'What is kept',
      'How long it takes',
    ]) {
      expect(screen.getByRole('heading', { name: heading })).toBeVisible();
    }
    expect(screen.getByText(/open Me, then Delete my account/)).toBeVisible();
    expect(screen.getByText(/Draft: this text is being reviewed/)).toBeVisible();
    expect(screen.getAllByRole('link', { name: /support@/ })[0]).toHaveAttribute(
      'href',
      expect.stringMatching(/^mailto:/),
    );
    await expectNoA11yViolations(container);
  });

  it('/account-deleted says the erasure date and the links mailed for the other organisations', async () => {
    at('/account-deleted?erase=2026-12-17&others=2');
    const { container } = renderApp(<AccountDeletedScreen />);
    expect(screen.getByRole('heading', { name: 'Your account is being deleted' })).toBeVisible();
    expect(screen.getByText(/erased on Dec 17, 2026/)).toBeVisible();
    expect(screen.getByText(/in 2 other organisations/)).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('the confirm link asks the other login’s code, then deletes it', async () => {
    at(`/account-deletion/confirm?token=${MOCK_DELETION_TOKENS.confirm}`);
    renderApp(<ConfirmDeletionScreen />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Delete my account there' }));
    expect(await screen.findByRole('heading', { name: 'Verify it is you' })).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: /Code/ }), '000000');
    await user.click(screen.getByRole('button', { name: 'Delete my account there' }));
    expect(
      await screen.findByText('That code is not right, or it was already used.'),
    ).toBeVisible();
    await user.clear(screen.getByRole('textbox', { name: /Code/ }));
    await user.type(screen.getByRole('textbox', { name: /Code/ }), MOCK_TOTP_CODE);
    await user.click(screen.getByRole('button', { name: 'Delete my account there' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Your account in Globex Clinics is being deleted',
      }),
    ).toBeVisible();
  });

  it('the confirm link explains an expired link and the only Administrator', async () => {
    at(`/account-deletion/confirm?token=${MOCK_DELETION_TOKENS.confirmExpired}`);
    const first = renderApp(<ConfirmDeletionScreen />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Delete my account there' }));
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeVisible();
    first.unmount();
    at(`/account-deletion/confirm?token=${MOCK_DELETION_TOKENS.confirmLastAdmin}`);
    renderApp(<ConfirmDeletionScreen />);
    await user.click(screen.getByRole('button', { name: 'Delete my account there' }));
    expect(
      await screen.findByRole('heading', { name: 'You are the only Administrator there' }),
    ).toBeVisible();
  });

  it('the cancel link switches the account on again, once', async () => {
    at(`/account-deletion/cancel?token=${MOCK_DELETION_TOKENS.cancel}`);
    const { container, unmount } = renderApp(<CancelDeletionScreen />);
    await expectNoA11yViolations(container);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Cancel the deletion' }));
    expect(
      await screen.findByRole('heading', { name: 'Your account in Acme Schools is active again' }),
    ).toBeVisible();
    unmount();
    renderApp(<CancelDeletionScreen />);
    await user.click(screen.getByRole('button', { name: 'Cancel the deletion' }));
    expect(await screen.findByRole('heading', { name: 'This link does not work' })).toBeVisible();
  });

  it('a link without a token does not work', () => {
    at('/account-deletion/cancel');
    renderApp(<CancelDeletionScreen />);
    expect(screen.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
  });
});
