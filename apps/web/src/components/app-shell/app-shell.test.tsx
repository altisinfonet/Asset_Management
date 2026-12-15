import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { RECENT_STORAGE_KEY } from '@/lib/recent-items';
import { peopleApi } from '@/lib/registry/api';
import { consumablesApi } from '@/lib/stock/api';
import { server } from '@/mocks/server';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { AssetView } from '@/app/(app)/assets/view/asset-view';
import { uid } from '@/mocks/registry-fixtures';
import { AppShell } from './app-shell';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

async function renderShell(email: string = MOCK_ACCOUNTS.owner) {
  seedSession(email);
  const view = renderApp(
    <AppShell>
      <p>page content</p>
    </AppShell>,
  );
  await screen.findByTestId('tenant-name');
  return view;
}

describe('AppShell navigation', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('shows the tenant name and the user in the menu, and has no axe violations', async () => {
    const { container } = await renderShell();
    expect(screen.getByTestId('tenant-name')).toHaveTextContent('Acme Schools');
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Alice Owner')).toBeVisible();
    expect(within(menu).getByText(MOCK_ACCOUNTS.owner)).toBeVisible();
    expect(within(menu).getByRole('menuitem', { name: /Security/ })).toHaveAttribute(
      'href',
      '/account/security',
    );
    // 0.8.1: the language, the regional format and the time zone are on Account > Preferences
    expect(within(menu).getByRole('menuitem', { name: 'Preferences' })).toHaveAttribute(
      'href',
      '/account/preferences',
    );
    await expectNoA11yViolations(container.ownerDocument.body);
  });

  it('role-aware navigation: a viewer does not get Settings, an owner does', async () => {
    const owner = await renderShell(MOCK_ACCOUNTS.owner);
    const ownerNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(ownerNav).getByRole('link', { name: 'Settings' })).toBeVisible();
    owner.unmount();

    await renderShell(MOCK_ACCOUNTS.viewer);
    const viewerNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(viewerNav).getByRole('link', { name: 'Assets' })).toBeVisible();
    expect(within(viewerNav).queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('offers Stocktakes to the stocktake roles and never to a viewer (ED-51)', async () => {
    const owner = await renderShell(MOCK_ACCOUNTS.owner);
    const nav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(nav).getByRole('link', { name: 'Stocktakes' })).toHaveAttribute(
      'href',
      '/stocktakes',
    );
    owner.unmount();

    const auditor = await renderShell(MOCK_ACCOUNTS.auditor);
    const auditorNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(auditorNav).getByRole('link', { name: 'Stocktakes' })).toBeVisible();
    auditor.unmount();

    await renderShell(MOCK_ACCOUNTS.viewer);
    const viewerNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(viewerNav).queryByRole('link', { name: 'Stocktakes' })).not.toBeInTheDocument();
  });

  it('offers Reports with report:read only: owner and auditor, never a viewer (M5-RPT-01)', async () => {
    const owner = await renderShell(MOCK_ACCOUNTS.owner);
    const nav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(nav).getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/reports');
    owner.unmount();

    const auditor = await renderShell(MOCK_ACCOUNTS.auditor);
    const auditorNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(auditorNav).getByRole('link', { name: 'Reports' })).toBeVisible();
    auditor.unmount();

    await renderShell(MOCK_ACCOUNTS.viewer);
    const viewerNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(viewerNav).queryByRole('link', { name: 'Reports' })).not.toBeInTheDocument();
  });

  it('offers accessories and repairs by permission, with the notification bell in the top bar', async () => {
    const owner = await renderShell(MOCK_ACCOUNTS.owner);
    const nav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(nav).getByRole('link', { name: 'Stock' })).toHaveAttribute('href', '/stock');
    expect(within(nav).getByRole('link', { name: 'Repairs' })).toHaveAttribute('href', '/repairs');
    expect(await screen.findByRole('button', { name: 'Notifications, 3 unread' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Notification settings' })).toHaveAttribute(
      'href',
      '/account/notifications',
    );
    // ED-83: Help and support, next to the personal settings
    expect(screen.getByRole('menuitem', { name: 'Help and support' })).toHaveAttribute(
      'href',
      '/help',
    );
    owner.unmount();

    // a viewer reads both (every built-in role holds the read permissions)
    await renderShell(MOCK_ACCOUNTS.viewer);
    const viewerNav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    expect(within(viewerNav).getByRole('link', { name: 'Repairs' })).toBeVisible();
  });

  it('sign out ends the session and returns to the login screen with a notice', async () => {
    await renderShell();
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login?reason=signed_out'));
  });
});

describe('breadcrumbs', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('an asset\'s page names its breadcrumb by the tag, not "Asset" (AT-044)', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    window.history.pushState({}, '', `/assets/view/?id=${uid('asset', 30)}`);
    renderApp(
      <AppShell>
        <AssetView />
      </AppShell>,
    );
    const trail = await screen.findByRole('navigation', { name: 'Breadcrumbs' });
    await waitFor(() =>
      expect(within(trail).getByText('AT-00030')).toHaveAttribute('aria-current', 'page'),
    );
    expect(within(trail).getByRole('link', { name: 'Assets' })).toHaveAttribute('href', '/assets');
    expect(within(trail).queryByText('Asset')).not.toBeInTheDocument();
  });
});

describe('command palette', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('opens with Ctrl+K, lists navigation from the nav config and navigates on Enter', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    expect(within(dialog).getByRole('option', { name: 'Assets' })).toBeVisible();
    expect(within(dialog).getByRole('option', { name: 'Settings' })).toBeVisible();
    expect(within(dialog).getByRole('option', { name: 'Locations' })).toBeVisible();
    expect(within(dialog).getByRole('option', { name: 'People' })).toBeVisible();
    // modules that are not built yet are not offered
    expect(within(dialog).getByRole('option', { name: 'Loaners' })).toBeVisible();
    expect(within(dialog).getByRole('option', { name: 'Stocktakes' })).toBeVisible();
    expect(within(dialog).queryByRole('option', { name: 'Labels' })).not.toBeInTheDocument();

    await user.type(within(dialog).getByRole('combobox'), 'settings');
    await user.keyboard('{Enter}');
    expect(router.push).toHaveBeenCalledWith('/settings/organisation');
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument();
  });

  it('a typed tag becomes an "Open asset" quick-jump to /assets/view?code= while search cannot answer', async () => {
    server.use(http.get('/v1/search', () => HttpResponse.json({}, { status: 503 })));
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'AT-00124');
    const option = await within(dialog).findByRole('option', { name: 'Open asset AT-00124' });
    await waitFor(() => expect(within(dialog).queryByRole('status')).not.toBeInTheDocument());
    await user.click(option);
    expect(router.push).toHaveBeenCalledWith('/assets/view?code=AT-00124');
  });

  it('a known tag lists the asset once, with no "No results found." and no second quick-jump (AT-004)', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'AT-00124');
    const hit = await within(dialog).findByRole('option', { name: /^AT-00124 \(/ });
    await waitFor(() =>
      expect(within(dialog).queryByRole('option', { name: /Open asset/ })).not.toBeInTheDocument(),
    );
    expect(within(dialog).queryByText('No results found.')).not.toBeInTheDocument();
    await user.click(hit);
    expect(router.push).toHaveBeenCalledWith(`/assets/view?id=${uid('asset', 124)}`);
  });

  it('an unknown tag is not offered as "Open asset" once the search has answered (AT-004)', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'ZZ-99999');
    expect(await within(dialog).findByText('No results found.')).toBeVisible();
    expect(within(dialog).queryByRole('option', { name: /Open asset/ })).not.toBeInTheDocument();
  });

  it('finds people, accessories and consumables by name and opens their pages (AT-004)', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    let dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    const person = (await peopleApi.list({ limit: 1, sort: ['display_name'] })).data[0]!;
    await user.type(within(dialog).getByRole('combobox'), person.display_name);
    const people = await within(dialog).findByRole('group', { name: 'People' });
    // every person of that name is listed (with an email to tell them apart)
    const named = within(people).getAllByRole('option', {
      name: new RegExp(`^${person.display_name}`),
    });
    await user.click(named[0]!);
    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/people\/view\?id=/));

    await user.keyboard('{Control>}k{/Control}');
    dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'HDMI');
    const accessories = await within(dialog).findByRole('group', { name: 'Accessories' });
    await user.click(within(accessories).getByRole('option', { name: 'HDMI cable 2 m' }));
    expect(router.push).toHaveBeenLastCalledWith(
      expect.stringMatching(/^\/stock\/view\?kind=accessory&id=/),
    );

    const consumable = (await consumablesApi.list({ limit: 1 })).data[0]!;
    await user.keyboard('{Control>}k{/Control}');
    dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), consumable.name);
    const consumables = await within(dialog).findByRole('group', { name: 'Consumables' });
    await user.click(within(consumables).getByRole('option', { name: consumable.name }));
    expect(router.push).toHaveBeenLastCalledWith(`/stock/view?kind=consumable&id=${consumable.id}`);
  });

  it('text that is not tag-like (spaces) offers no quick-jump', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'two words');
    expect(within(dialog).queryByRole('option', { name: /Open asset/ })).not.toBeInTheDocument();
  });

  it('remembers recent targets in localStorage and lists them first next time', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('{Control>}k{/Control}');
    let dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'AT-00124');
    await user.click(await within(dialog).findByRole('option', { name: /^AT-00124 \(/ }));
    expect(JSON.parse(window.localStorage.getItem(RECENT_STORAGE_KEY)!)).toEqual([
      { type: 'asset', code: 'AT-00124' },
    ]);

    await user.keyboard('{Control>}k{/Control}');
    dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    const recent = within(dialog).getByRole('group', { name: 'Recent' });
    expect(within(recent).getByRole('option', { name: 'Open asset AT-00124' })).toBeVisible();
  });

  it('still works when localStorage is unavailable', async () => {
    await renderShell();
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const user = userEvent.setup();
      await user.keyboard('{Control>}k{/Control}');
      const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
      await user.click(within(dialog).getByRole('option', { name: 'Assets' }));
      expect(router.push).toHaveBeenCalledWith('/assets');
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });
});

describe('keyboard shortcuts', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('? opens the shortcuts help dialog, Esc closes it and focus returns', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Open the command palette')).toBeVisible();
    expect(within(dialog).getByText('Dashboard')).toBeVisible();
    await expectNoA11yViolations(dialog);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();
  });

  it('g then a goes to Assets; g then an unknown key does nothing; typing in a field is ignored', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.keyboard('ga');
    // the shortcut waits a beat (the scanner guard) so a scanned code cannot trigger it
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/assets'));

    router.push.mockReset();
    await user.keyboard('gx');
    await user.keyboard('a');
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(router.push).not.toHaveBeenCalled();

    await user.click(screen.getByPlaceholderText('Scan or type tag'));
    await user.keyboard('ga');
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the shortcuts are also reachable from the user menu', async () => {
    await renderShell();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'User menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /Keyboard shortcuts/ }));
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  });
});
