import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS, MOCK_PASSWORD } from '@/mocks/fixtures';
import { loadState, updateState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { FederatedSection } from './federated-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const goToProvider = vi.fn();
vi.mock('@/lib/auth/federated', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/federated')>()),
  goToProvider: (url: string) => goToProvider(url),
}));

describe('Account > Security: Google and Microsoft (ED-98)', () => {
  beforeEach(() => {
    resetRouter();
    goToProvider.mockReset();
    window.sessionStorage.clear();
  });

  it('links a provider after the password, then lists it after the way back', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const { container } = renderApp(<FederatedSection />);
    const google = await screen.findByTestId('federated-google');
    expect(within(google).getByText('Not linked')).toBeVisible();
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Link Google' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link Google' });
    // a wrong password stops here
    await user.type(within(dialog).getByLabelText(/^Current password/), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Continue to Google' }));
    expect(await within(dialog).findByText('That password is not correct.')).toBeVisible();
    expect(goToProvider).not.toHaveBeenCalled();
    const field = within(dialog).getByLabelText(/^Current password/);
    await user.clear(field);
    await user.type(field, MOCK_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Continue to Google' }));
    await waitFor(() => expect(goToProvider).toHaveBeenCalledTimes(1));
    expect(JSON.parse(window.sessionStorage.getItem('at.federated-flow')!)).toMatchObject({
      provider: 'google',
      intent: 'link',
    });
  });

  it('says so after the way back and unlinks after a confirmation', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    updateState((s) => {
      s.federatedLinks = {
        [MOCK_ACCOUNTS.owner]: [
          {
            provider: 'microsoft',
            email: 'alice@outlook.example',
            linked_via: 'account',
            linked_at: '2026-12-18T09:00:00.000Z',
          },
        ],
      };
    });
    window.history.pushState({}, '', '/account/security?linked=microsoft');
    renderApp(<FederatedSection />);
    expect(
      await screen.findByText('Microsoft is linked. You can now sign in with it.'),
    ).toBeVisible();
    expect(window.location.search).toBe('');
    const microsoft = await screen.findByTestId('federated-microsoft');
    expect(within(microsoft).getByText('Linked')).toBeVisible();
    expect(within(microsoft).getByText(/alice@outlook\.example/)).toBeVisible();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Unlink Microsoft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unlink Microsoft?' });
    await user.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    expect(await screen.findByText('Microsoft was unlinked.')).toBeVisible();
    await waitFor(() =>
      expect(
        within(screen.getByTestId('federated-microsoft')).getByText('Not linked'),
      ).toBeVisible(),
    );
    expect(loadState().federatedLinks?.[MOCK_ACCOUNTS.owner]).toEqual([]);
  });
});
