import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { uid } from '@/mocks/registry-fixtures';
import { mutateRegistry } from '@/mocks/registry-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { AssetFormScreen } from './asset-form-screen';
import { AssetView } from './view/asset-view';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

async function pick(label: RegExp | string, option: RegExp | string) {
  await userEvent.click(await screen.findByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('AssetFormScreen (create)', () => {
  beforeEach(() => {
    resetRouter();
    window.history.pushState({}, '', '/assets/new/');
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('renders the custom fields of the chosen category and validates them before saving', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(<AssetFormScreen kind="new" />);
    expect(await screen.findByRole('heading', { name: 'New asset', level: 1 })).toBeVisible();
    expect(screen.queryByRole('group', { name: /Fields for/ })).not.toBeInTheDocument();

    await pick(/^Category/, 'Chromebook');
    const fields = await screen.findByRole('group', { name: 'Fields for Chromebook' });
    // one input of the right kind per definition
    expect(within(fields).getByRole('textbox', { name: /^OS version/ })).toBeRequired();
    expect(
      within(fields).getByRole('textbox', { name: 'Screen size (in) (optional)' }),
    ).toHaveAttribute('inputmode', 'decimal');
    expect(within(fields).getByRole('checkbox', { name: 'Managed' })).toBeVisible();
    expect(within(fields).getByLabelText('Enrollment date (optional)')).toHaveAttribute(
      'type',
      'date',
    );
    expect(within(fields).getByLabelText('Admin console URL (optional)')).toHaveAttribute(
      'type',
      'url',
    );
    expect(within(fields).getByRole('group', { name: 'Accessories (optional)' })).toBeVisible();
    expect(within(fields).getByRole('combobox', { name: 'Condition (optional)' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('1 field needs attention')).toBeVisible();
    expect(within(fields).getByText('This field is required.')).toBeVisible();
    expect(router.push).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it('creates the asset with typed custom values and goes to its page', async () => {
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Chromebook');
    await user.type(await screen.findByRole('textbox', { name: /^OS version/ }), 'ChromeOS 126');
    await user.type(screen.getByRole('textbox', { name: 'Screen size (in) (optional)' }), '11.6');
    await user.click(screen.getByRole('checkbox', { name: 'Managed' }));
    await user.click(screen.getByRole('checkbox', { name: 'Charger' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const target = String(router.push.mock.calls[0]![0]);
    const id = new URL(target, 'http://x').searchParams.get('id')!;
    const created = await assetsApi.get(id);
    expect(created.value.asset_tag).toBe('AT-00131');
    expect(created.value.custom_data).toMatchObject({
      os_version: 'ChromeOS 126',
      screen_size: 11.6,
      managed: true,
      accessories: ['charger'],
    });
  });

  it('chooses the department from the list; where the asset is stays the location', async () => {
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.type(await screen.findByRole('textbox', { name: 'Lamp hours (optional)' }), '10');
    expect(screen.getByText('Who owns or pays for it. Where it is stays Location.')).toBeVisible();
    await pick(/^Department/, /^Mathematics/);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const id = new URL(String(router.push.mock.calls[0]![0]), 'http://x').searchParams.get('id')!;
    const created = (await assetsApi.get(id)).value;
    expect(created.department_id).toBe(uid('department', 3));
    expect(created.location_id).toBeNull();
  });

  it('a new asset starts at the main site (0.8.6); the field can still be cleared', async () => {
    mutateRegistry((d) => {
      d.locations.find((l) => l.id === uid('location', 2))!.is_main_site = true;
    });
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    expect(
      await screen.findByText(
        'Starts at the main site, Main building. Change it if the asset is somewhere else.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const id = new URL(String(router.push.mock.calls[0]![0]), 'http://x').searchParams.get('id')!;
    expect((await assetsApi.get(id)).value.location_id).toBe(uid('location', 2));
  });

  it('saves a depreciation period and a residual value, refusing one above the cost (M5-RPT-04)', async () => {
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.type(await screen.findByRole('textbox', { name: 'Lamp hours (optional)' }), '10');
    expect(screen.getByRole('group', { name: 'Depreciation' })).toBeVisible();
    await user.type(screen.getByLabelText(/^Cost/), '500');
    await user.type(screen.getByLabelText(/^Depreciation period/), '36');
    await user.type(screen.getByLabelText(/^Residual value/), '600');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Must not be more than the purchase cost.')).toBeVisible();
    expect(router.push).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/^Residual value/));
    await user.type(screen.getByLabelText(/^Residual value/), '50');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const id = new URL(String(router.push.mock.calls[0]![0]), 'http://x').searchParams.get('id')!;
    const created = (await assetsApi.get(id)).value;
    expect(created.depreciation_months).toBe(36);
    expect(created.residual_value).toEqual({ amount_minor: 5000, currency: 'USD' });
  });

  it('warns, without blocking, when the warranty ends before the purchase date (AT-021)', async () => {
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.type(await screen.findByRole('textbox', { name: 'Lamp hours (optional)' }), '10');
    const warning = /This is before the purchase date/;
    await user.type(screen.getByLabelText(/^Purchase date/), '2026-03-01');
    await user.type(screen.getByLabelText(/^Warranty ends/), '2025-12-31');
    expect(await screen.findByText(warning)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });

  it('the automatic tag hint never shows an empty prefix (AT-020)', async () => {
    renderApp(<AssetFormScreen kind="new" />);
    expect(
      await screen.findByText(
        'The next number is assigned when you save, with the prefix of the category you choose.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Prefix:\s*$/)).not.toBeInTheDocument();
    await pick(/^Category/, 'Laptop');
    expect(
      await screen.findByText('The next number is assigned when you save. Prefix: LAP-'),
    ).toBeVisible();
  });

  it('shows the server tag conflict on the tag field', async () => {
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.click(screen.getByRole('radio', { name: 'Enter my own' }));
    await user.type(screen.getByRole('textbox', { name: /^Tag/ }), 'PRJ-00001');
    await user.type(await screen.findByRole('textbox', { name: 'Lamp hours (optional)' }), '10');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const tag = screen.getByRole('textbox', { name: /^Tag/ });
    await waitFor(() => expect(tag).toBeInvalid());
    expect(tag).toHaveAccessibleDescription(/already in use/);
  });
});

describe('AssetFormScreen (edit, 412 conflict)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('a stale save offers to reload, keeping my edits merged over the latest version', async () => {
    const id = uid('asset', 30);
    window.history.pushState({}, '', `/assets/edit/?id=${id}`);
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="edit" />);
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: /^Tag/ })).toHaveValue('AT-00030'),
    );

    await assetsApi.update(id, { notes: 'changed by someone else' }); // the other user saves first
    await user.type(screen.getByLabelText('Serial number (optional)'), '-MINE');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('This asset changed')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Reload and keep my changes' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Notes (optional)')).toHaveValue('changed by someone else'),
    );
    expect((screen.getByLabelText('Serial number (optional)') as HTMLInputElement).value).toContain(
      '-MINE',
    );

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/assets/view?id=${id}`));
    const saved = (await assetsApi.get(id)).value;
    expect(saved.notes).toBe('changed by someone else');
    expect(saved.serial).toContain('-MINE');
  });

  it('a saved edit refreshes the asset page that is already loaded (AT-005)', async () => {
    const id = uid('asset', 30);
    window.history.pushState({}, '', `/assets/edit/?id=${id}`);
    const user = userEvent.setup();
    // the asset page was opened first (its query is cached and fresh), then Edit
    renderApp(
      <>
        <AssetView />
        <AssetFormScreen kind="edit" />
      </>,
      { workflows: true },
    );
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: /^Tag/ })).toHaveValue('AT-00030'),
    );
    expect(await screen.findByTestId('asset-tag')).toHaveTextContent('AT-00030');

    const name = screen.getByLabelText('Name (optional)', { exact: true });
    await user.clear(name);
    await user.type(name, 'QA Edited');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/assets/view?id=${id}`));
    // without a reload: the page shows the saved name
    expect(await screen.findByRole('heading', { name: 'QA Edited', level: 1 })).toBeVisible();
  });

  it('a clone starts without tag and serial', async () => {
    const id = uid('asset', 124);
    window.history.pushState({}, '', `/assets/new/?clone=${id}`);
    renderApp(<AssetFormScreen kind="new" />);
    expect(await screen.findByRole('heading', { name: 'Clone asset', level: 1 })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText('Serial number (optional)')).toHaveValue(''));
    expect(screen.getByRole('radio', { name: 'Automatic' })).toBeChecked();
    expect(await screen.findByRole('textbox', { name: /^OS version/ })).not.toHaveValue('');
  });

  it('an unknown asset id says not found', async () => {
    window.history.pushState({}, '', `/assets/edit/?id=${uid('asset', 9999)}`);
    renderApp(<AssetFormScreen kind="edit" />);
    expect(await screen.findByTestId('asset-not-found')).toBeVisible();
  });
});

describe('AssetFormScreen (permissions)', () => {
  it('a viewer sees the 403 screen instead of the form', async () => {
    resetRouter();
    window.history.pushState({}, '', '/assets/new/');
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<AssetFormScreen kind="new" />);
    expect(await screen.findByTestId('access-denied')).toBeVisible();
  });
});
