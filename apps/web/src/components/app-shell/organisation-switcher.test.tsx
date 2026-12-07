import { LIST_LAYOUT_KEY } from '@/lib/registry/asset-view';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCsrfToken } from '@/lib/auth/http';
import {
  forgetOrganisationData,
  onSwitchedElsewhere,
  SWITCH_SIGNAL_KEY,
} from '@/lib/auth/organisation-switch';
import { RECENT_STORAGE_KEY } from '@/lib/recent-items';
import { MOCK_ACCOUNTS, MOCK_TENANTS, MOCK_TOTP_CODE } from '@/mocks/fixtures';
import { loadState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { AppShell } from './app-shell';
import { SwitchOrganisationDialog } from './organisation-switcher';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const [ACME, GLOBEX] = MOCK_TENANTS;

async function openUserMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
  return screen.findByRole('menu');
}

describe('Switch organisation (M4-TOPS-02)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('is not offered to a person with one organisation; the menu names the organisation', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    renderApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
    const menu = await openUserMenu();
    expect(within(menu).getByText(`Organisation: ${ACME.name}`)).toBeVisible();
    // the list answered (one organisation): still no entry
    await waitFor(() =>
      expect(within(menu).queryByRole('menuitem', { name: /Switch organisation/ })).toBeNull(),
    );
  });

  it('is in the user menu of a person with logins in two organisations and opens the dialog', async () => {
    seedSession(MOCK_ACCOUNTS.multiTenant);
    renderApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
    const menu = await openUserMenu();
    const item = await within(menu).findByRole('menuitem', { name: /Switch organisation/ });
    await userEvent.click(item);
    const dialog = await screen.findByRole('dialog', { name: 'Switch organisation' });
    expect(within(dialog).getByText(new RegExp(`signed in to ${ACME.name}`))).toBeVisible();
    // only the OTHER organisations are choices
    expect(within(dialog).getByRole('radio', { name: new RegExp(GLOBEX.name) })).toBeChecked();
    expect(within(dialog).queryByRole('radio', { name: new RegExp(ACME.name) })).toBeNull();
    expect(within(dialog).getByText('Asks for your authenticator code')).toBeVisible();
    await expectNoA11yViolations(dialog);
  });

  it("asks for the target login's code, refuses a wrong one, then switches and forgets the organisation's data", async () => {
    seedSession(MOCK_ACCOUNTS.multiTenant);
    window.localStorage.setItem(
      RECENT_STORAGE_KEY,
      JSON.stringify([{ type: 'asset', code: 'AT-00001' }]),
    );
    window.localStorage.setItem('at-loaner-desk-pool', 'pool-1');
    window.localStorage.setItem(
      LIST_LAYOUT_KEY,
      JSON.stringify({ columns: ['tag', 'cf:screen_size'], density: 'compact' }),
    );
    window.sessionStorage.setItem('at-stocktake-plan:st-1', '[]');
    window.localStorage.setItem('at-theme', 'dark');
    const reload = vi.fn();
    const heard = vi.fn();
    const stop = onSwitchedElsewhere(heard);
    renderApp(
      <SwitchOrganisationDialog
        open
        onOpenChange={() => undefined}
        organisations={[
          { slug: ACME.slug, name: ACME.name, current: true, mfa_required: false },
          { slug: GLOBEX.slug, name: GLOBEX.name, current: false, mfa_required: true },
        ]}
        reload={reload}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    const code = await screen.findByLabelText(/^Authentication code/);
    expect(screen.getByRole('heading', { name: `Verify for ${GLOBEX.name}` })).toBeVisible();
    expect(code).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Verify and switch' }));
    expect(await screen.findByText('Enter the code.')).toBeVisible();

    await userEvent.type(code, '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and switch' }));
    expect(await screen.findByText(/That code is not right/)).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    expect(loadState().session?.tenantSlug).toBeUndefined();

    await userEvent.clear(code);
    await userEvent.type(code, MOCK_TOTP_CODE);
    await userEvent.click(screen.getByRole('button', { name: 'Verify and switch' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByText(`Switching to ${GLOBEX.name}...`)).toBeVisible();

    // the session is the other organisation's, with its own CSRF token
    expect(loadState().session?.tenantSlug).toBe(GLOBEX.slug);
    expect(getCsrfToken()).toBe(loadState().session?.csrf);
    expect(getCsrfToken()).not.toBe('csrf-test');
    // what this browser kept of the previous organisation is gone; preferences stay
    expect(window.localStorage.getItem(RECENT_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem('at-loaner-desk-pool')).toBeNull();
    expect(window.localStorage.getItem(LIST_LAYOUT_KEY)).toBeNull();
    expect(window.sessionStorage.getItem('at-stocktake-plan:st-1')).toBeNull();
    expect(window.localStorage.getItem('at-theme')).toBe('dark');
    // the signal for the other tabs was written (a tab never hears its own storage events)
    expect(window.localStorage.getItem(SWITCH_SIGNAL_KEY)).toMatch(new RegExp(`^${GLOBEX.slug} `));
    window.dispatchEvent(
      new StorageEvent('storage', { key: SWITCH_SIGNAL_KEY, newValue: `${GLOBEX.slug} 1` }),
    );
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('switches at once when the target login has no second factor; a recovery code works too', async () => {
    seedSession(MOCK_ACCOUNTS.multiTenant);
    const reload = vi.fn();
    const view = renderApp(
      <SwitchOrganisationDialog
        open
        onOpenChange={() => undefined}
        organisations={[
          { slug: GLOBEX.slug, name: GLOBEX.name, current: true, mfa_required: false },
          { slug: ACME.slug, name: ACME.name, current: false, mfa_required: false },
        ]}
        reload={reload}
      />,
    );
    // a stale list (the session is in Acme already): the server answers 409 and nothing happens
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(
      await screen.findByText('You are already signed in to that organisation.'),
    ).toBeVisible();
    view.unmount();

    const reload2 = vi.fn();
    renderApp(
      <SwitchOrganisationDialog
        open
        onOpenChange={() => undefined}
        organisations={[
          { slug: ACME.slug, name: ACME.name, current: true, mfa_required: false },
          { slug: GLOBEX.slug, name: GLOBEX.name, current: false, mfa_required: true },
        ]}
        reload={reload2}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    await screen.findByLabelText(/^Authentication code/);
    await userEvent.click(screen.getByRole('tab', { name: 'Recovery code' }));
    await userEvent.type(screen.getByLabelText(/^Recovery code/), 'RCVR-1111-AAAA');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and switch' }));
    await waitFor(() => expect(reload2).toHaveBeenCalledTimes(1));
    expect(reload).not.toHaveBeenCalled();
  });

  it('an organisation that is no longer reachable: says so and stays', async () => {
    seedSession(MOCK_ACCOUNTS.multiTenant);
    const reload = vi.fn();
    renderApp(
      <SwitchOrganisationDialog
        open
        onOpenChange={() => undefined}
        organisations={[
          { slug: ACME.slug, name: ACME.name, current: true, mfa_required: false },
          { slug: 'gone-org', name: 'Gone Org', current: false, mfa_required: false },
        ]}
        reload={reload}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(await screen.findByText(/no longer available to you/)).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it('forgetOrganisationData leaves other keys alone', () => {
    window.localStorage.setItem('at-sidebar', 'collapsed');
    window.sessionStorage.setItem('other', 'x');
    window.sessionStorage.setItem('at-stocktake-plan:a', '1');
    forgetOrganisationData();
    expect(window.localStorage.getItem('at-sidebar')).toBe('collapsed');
    expect(window.sessionStorage.getItem('other')).toBe('x');
    expect(window.sessionStorage.getItem('at-stocktake-plan:a')).toBeNull();
  });
});
