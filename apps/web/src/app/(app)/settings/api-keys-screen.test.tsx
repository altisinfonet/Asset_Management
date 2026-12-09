import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiKeysApi } from '@/lib/api-keys/api';
import { MOCK_API_KEY_IDS } from '@/mocks/api-key-handlers';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsGate } from './settings-gate';
import { SettingsNav } from './settings-nav';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const KEY = /^[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{43}$/;

describe('Settings > API keys (M5-API-01)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
    // jsdom is not a secure context: copying goes through execCommand, which it lacks
    document.execCommand = vi.fn(() => true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('lists the keys with owner, permissions, expiry, last use and status', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="api-keys" />);
    expect(await screen.findByRole('heading', { name: 'API keys' })).toBeVisible();
    const table = await screen.findByRole('table', { name: 'API keys' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(6));
    const helpdesk = within(table).getByTestId(`api-key-row-${MOCK_API_KEY_IDS.helpdesk}`);
    expect(helpdesk).toHaveTextContent('Helpdesk sync');
    expect(helpdesk).toHaveTextContent('5 permissions');
    expect(helpdesk).toHaveTextContent('Assets, People and users');
    expect(helpdesk).toHaveTextContent('from 203.0.113.24');
    expect(helpdesk).toHaveTextContent('Active');
    const limited = within(table).getByTestId(`api-key-row-${MOCK_API_KEY_IDS.limited}`);
    expect(limited).toHaveTextContent('Limited: the owner no longer has See the audit log.');
    expect(limited).toHaveTextContent('Never');
    const disabled = within(table).getByTestId(`api-key-row-${MOCK_API_KEY_IDS.disabled}`);
    expect(disabled).toHaveTextContent('Disabled');
    expect(disabled).toHaveTextContent('Morgan Former');
    expect(disabled).toHaveTextContent('Never used');
    const revoked = within(table).getByTestId(`api-key-row-${MOCK_API_KEY_IDS.revoked}`);
    expect(revoked).toHaveTextContent('Revoked');
    expect(within(revoked).queryByRole('button', { name: /Revoke/ })).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('filters by status and keeps the filter in the address', async () => {
    const user = userEvent.setup();
    const list = vi.spyOn(apiKeysApi, 'list');
    renderApp(<SettingsSectionScreen section="api-keys" />);
    const table = await screen.findByRole('table', { name: 'API keys' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(6));
    await user.click(screen.getByRole('button', { name: 'Revoked' }));
    expect(screen.getByRole('button', { name: 'Revoked' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    expect(list).toHaveBeenLastCalledWith({ limit: 100, status: 'revoked' });
    expect(router.replace).toHaveBeenLastCalledWith('/settings/api-keys?status=revoked', {
      scroll: false,
    });
  });

  it('reads the filter from the address', async () => {
    window.history.pushState({}, '', '/settings/api-keys?status=active');
    renderApp(<SettingsSectionScreen section="api-keys" />);
    const table = await screen.findByRole('table', { name: 'API keys' });
    // active lists the disabled key too (with its status), never the revoked one
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(5));
    expect(
      within(table).queryByTestId(`api-key-row-${MOCK_API_KEY_IDS.revoked}`),
    ).not.toBeInTheDocument();
  });

  it('creates a key: checks the form, offers presets, then shows the key once with Copy', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(apiKeysApi, 'create');
    renderApp(<SettingsSectionScreen section="api-keys" />);
    await user.click(await screen.findByRole('button', { name: 'Create API key' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create API key' });
    // one compact row per area, collapsed, with a summary; no raw codes
    for (const area of ['Assets', 'People and users', 'Licences', 'Reports and audit']) {
      const row = within(dialog).getByRole('button', { name: new RegExp(`^${area}`) });
      expect(row).toBeVisible();
      expect(row).toHaveAttribute('aria-expanded', 'false');
      expect(row).toHaveTextContent('None');
    }
    expect(within(dialog).queryByRole('checkbox', { name: 'See assets' })).not.toBeInTheDocument();
    // a key never holds apikey:manage: it is not offered
    expect(within(dialog).queryByText('apikey:manage')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Create key' }));
    expect(await within(dialog).findByText('Enter a name for the key.')).toBeVisible();
    expect(within(dialog).getByText('Choose at least one permission.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();

    const assets = within(dialog).getByTestId('api-key-area-assets');
    const assetsRow = within(assets).getByRole('button', { name: /^Assets/ });
    await user.click(within(dialog).getByRole('button', { name: 'Read only' }));
    // the summaries follow the preset; the areas stay collapsed
    expect(assetsRow).toHaveTextContent('3 of 11');
    expect(assetsRow).toHaveAttribute('aria-expanded', 'false');
    expect(within(assets).getByRole('checkbox', { name: 'All of Assets' })).toHaveAttribute(
      'aria-checked',
      'mixed',
    );
    await user.click(assetsRow);
    expect(assetsRow).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByRole('checkbox', { name: 'See assets' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Check out' })).not.toBeChecked();
    await user.click(
      within(dialog).getByRole('button', { name: 'Custodian: check out / check in' }),
    );
    expect(within(dialog).getByRole('checkbox', { name: 'Check out' })).toBeChecked();
    expect(within(dialog).getByText('6 chosen')).toBeVisible();
    // the area checkbox is tri-state: partial -> all -> none
    await user.click(within(assets).getByRole('checkbox', { name: 'All of Assets' }));
    expect(within(assets).getByRole('checkbox', { name: 'All of Assets' })).toBeChecked();
    expect(assetsRow).toHaveTextContent('11 of 11');
    await user.click(within(assets).getByRole('checkbox', { name: 'All of Assets' }));
    expect(within(assets).getByRole('checkbox', { name: 'All of Assets' })).not.toBeChecked();
    expect(assetsRow).toHaveTextContent('None');
    expect(within(dialog).getByText('2 chosen')).toBeVisible();
    await user.click(
      within(dialog).getByRole('button', { name: 'Custodian: check out / check in' }),
    );
    expect(within(dialog).getByText('6 chosen')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /^Licences/ }));
    expect(within(dialog).getByRole('checkbox', { name: 'See licences' })).not.toBeChecked();

    await user.type(within(dialog).getByLabelText(/^Name/), 'Helpdesk scanner');
    await user.click(within(dialog).getByRole('radio', { name: 'Never' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create key' }));

    const done = await screen.findByRole('dialog', { name: 'Your new API key' });
    expect(create).toHaveBeenLastCalledWith({
      name: 'Helpdesk scanner',
      // in the picker's order
      scopes: [
        'asset:read',
        'asset:checkout',
        'asset:checkin',
        'search:read',
        'person:read',
        'location:read',
      ],
      expires_at: null,
    });
    expect(within(done).getByText('Copy it now. You will not see it again.')).toBeVisible();
    const secret = within(done).getByTestId('api-key-secret').textContent ?? '';
    expect(secret).toMatch(KEY);
    expect(within(done).getByTestId('api-key-example')).toHaveTextContent(
      `curl -H "Authorization: Bearer ${secret}"`,
    );
    await user.click(within(done).getByRole('button', { name: 'Copy key' }));
    expect(await within(done).findByRole('button', { name: 'Copied' })).toBeVisible();
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    await expectNoA11yViolations(document.body);

    await user.click(within(done).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // shown once: gone from the page, never in a list answer; the new key is listed
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    const listed = await apiKeysApi.list();
    expect(JSON.stringify(listed)).not.toContain(secret);
    const table = screen.getByRole('table', { name: 'API keys' });
    expect(await within(table).findByText('Helpdesk scanner')).toBeVisible();
  });

  it('hides the permission codes until "Show permission codes" is on, and remembers the choice', async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem('at.apiKeys.showCodes');
    const view = renderApp(<SettingsSectionScreen section="api-keys" />);
    await user.click(await screen.findByRole('button', { name: 'Create API key' }));
    let dialog = await screen.findByRole('dialog', { name: 'Create API key' });
    await user.click(within(dialog).getByRole('button', { name: /^Locations/ }));
    const area = within(dialog).getByTestId('api-key-area-locations');
    // the code is the tooltip, not text
    expect(within(area).getByTitle('location:read')).toHaveTextContent('See locations');
    expect(within(area).queryByText('location:read')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Show permission codes' }));
    expect(within(area).getByText('location:read')).toBeVisible();
    expect(within(area).getByText('location:manage')).toBeVisible();
    await expectNoA11yViolations(dialog);
    expect(window.localStorage.getItem('at.apiKeys.showCodes')).toBe('1');

    // closed and opened again: still on
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Create API key' }));
    dialog = await screen.findByRole('dialog', { name: 'Create API key' });
    expect(within(dialog).getByRole('checkbox', { name: 'Show permission codes' })).toBeChecked();
    view.unmount();
    window.localStorage.removeItem('at.apiKeys.showCodes');
  });

  it('sends an expiry 90 days ahead by default', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(apiKeysApi, 'create');
    renderApp(<SettingsSectionScreen section="api-keys" />);
    await user.click(await screen.findByRole('button', { name: 'Create API key' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create API key' });
    expect(within(dialog).getByRole('radio', { name: 'In 90 days' })).toBeChecked();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Short lived');
    await user.click(within(dialog).getByRole('button', { name: /^Assets/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'See assets' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create key' }));
    await screen.findByRole('dialog', { name: 'Your new API key' });
    const sent = create.mock.calls[0]![0];
    const days = (Date.parse(sent.expires_at!) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
    expect(sent.scopes).toEqual(['asset:read']);
  });

  it('revokes a key after a confirmation; it stays listed as Revoked', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="api-keys" />);
    const table = await screen.findByRole('table', { name: 'API keys' });
    const row = await within(table).findByTestId(`api-key-row-${MOCK_API_KEY_IDS.kiosk}`);
    await user.click(within(row).getByRole('button', { name: 'Revoke Stock kiosk' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke key "Stock kiosk"?' });
    expect(dialog).toHaveTextContent('Scripts using it stop working at once.');
    await user.click(within(dialog).getByRole('button', { name: 'Revoke key' }));
    await waitFor(() =>
      expect(within(table).getByTestId(`api-key-row-${MOCK_API_KEY_IDS.kiosk}`)).toHaveTextContent(
        'Revoked',
      ),
    );
    expect((await apiKeysApi.get(MOCK_API_KEY_IDS.kiosk)).status).toBe('revoked');
  });

  it('shows API keys in the settings navigation only with apikey:manage, else the 403 screen', async () => {
    window.history.pushState({}, '', '/settings/api-keys');
    const admin = renderApp(<SettingsNav />);
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' });
    expect(await within(nav).findByRole('link', { name: 'API keys' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    admin.unmount();

    for (const email of [MOCK_ACCOUNTS.manager, MOCK_ACCOUNTS.scopedAdmin]) {
      seedSession(email);
      window.history.pushState({}, '', '/settings/api-keys');
      const view = renderApp(
        <>
          <SettingsNav />
          <SettingsGate>
            <p>secret page</p>
          </SettingsGate>
        </>,
      );
      expect(await screen.findByTestId('access-denied')).toBeVisible();
      expect(screen.queryByText('secret page')).not.toBeInTheDocument();
      const navigation = screen.getByRole('navigation', { name: 'Settings sections' });
      await waitFor(() =>
        expect(within(navigation).getAllByRole('link').length).toBeGreaterThan(0),
      );
      expect(within(navigation).queryByRole('link', { name: 'API keys' })).not.toBeInTheDocument();
      view.unmount();
    }
  });
});
