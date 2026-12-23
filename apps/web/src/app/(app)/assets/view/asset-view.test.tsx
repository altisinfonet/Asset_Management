import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { uid } from '@/mocks/registry-fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { AssetView } from './asset-view';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const open = (query: string) => window.history.pushState({}, '', `/assets/view/?${query}`);

/** The n-th ready asset (n > 0 picks a later one, so tests that change an asset do not share it). */
async function ready(n = 0) {
  return (
    await assetsApi.list({
      state_type: ['deployable'],
      assigned: false,
      sort: ['asset_tag'],
      limit: 20,
    })
  ).data[n]!;
}
async function held() {
  return (await assetsApi.list({ assigned: true, sort: ['asset_tag'], limit: 1 })).data[0]!;
}

describe('AssetView: custody actions', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('a ready asset offers Check out; a held one offers Check in and Transfer and says who holds it', async () => {
    const free = await ready();
    open(`id=${free.id}`);
    const view = renderApp(<AssetView />, { workflows: true });
    expect(await screen.findByRole('button', { name: 'Check out' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
    view.unmount();

    const taken = await held();
    open(`id=${taken.id}`);
    renderApp(<AssetView />, { workflows: true });
    expect(await screen.findByRole('button', { name: 'Check in' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Transfer' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Check out' })).not.toBeInTheDocument();
    // the holder is in "Where and who" (layout of 2026-12-23), no longer in the header
    const where = screen.getByRole('region', { name: 'Where and who' });
    expect(within(where).getByTestId('asset-holder')).toHaveTextContent(
      taken.current_assignment!.target_name!,
    );
    expect(within(where).getByText('Assigned to')).toBeVisible();
    expect(within(where).queryByText('Not checked out')).not.toBeInTheDocument();
  });

  it('the details show who holds it and the due date, with an overdue mark when it is late', async () => {
    const late = (await assetsApi.list({ assigned: true, limit: 200 })).data.find(
      (a) => (a.current_assignment?.expected_return ?? '9') < '2026-11-17',
    )!;
    open(`id=${late.id}`);
    renderApp(<AssetView />, { workflows: true });
    const overview = await screen.findByText('Due back');
    expect(overview.nextElementSibling).toHaveTextContent(/Overdue/);
  });

  it('arriving from a scan leaves focus where it is (the scan field), not on the primary action', async () => {
    // founder decision (walk-through step 17): the next scan must not land on Check out / Check in
    const free = await ready();
    open(`id=${free.id}&scanned=1`);
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    try {
      renderApp(<AssetView />, { workflows: true });
      const button = await screen.findByRole('button', { name: 'Check out' });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(button).not.toHaveFocus();
      expect(field).toHaveFocus();
    } finally {
      field.remove();
    }
  });

  it('the Check out button opens the dialog for the asset', async () => {
    const free = await ready();
    open(`id=${free.id}`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    await user.click(await screen.findByRole('button', { name: 'Check out' }));
    expect(
      await screen.findByRole('dialog', { name: `Check out ${free.asset_tag}` }),
    ).toBeVisible();
  });

  it('a read-only role has no custody buttons', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    const free = await ready();
    open(`id=${free.id}`);
    renderApp(<AssetView />, { workflows: true });
    await screen.findByTestId('asset-tag');
    for (const name of ['Check out', 'Check in', 'Transfer']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});

describe('AssetView: layout (2026-12-23)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  const openMore = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'More' }));
    return screen.findByRole('menu');
  };
  const items = (menu: HTMLElement) =>
    within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);

  it('keeps Check out, Edit and Print labels visible and puts the rest in More, in order', async () => {
    const free = await ready();
    open(`id=${free.id}`);
    const user = userEvent.setup();
    const { container } = renderApp(<AssetView />, { workflows: true });
    expect(await screen.findByRole('button', { name: 'Check out' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Edit' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Print labels' })).toBeVisible();
    for (const name of ['Copy tag', 'Mark as lost or stolen', 'Dispose', 'Archive']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('link', { name: 'Clone' })).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
    const menu = await openMore(user);
    expect(items(menu)).toEqual([
      'Copy tag',
      'Clone',
      'Mark as lost or stolen',
      'Dispose',
      'Archive',
    ]);
    expect(within(menu).getAllByRole('separator')).toHaveLength(1);
  });

  it('the menu opens from the keyboard and Archive in it asks for confirmation', async () => {
    const free = await ready(1);
    open(`id=${free.id}`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    const trigger = await screen.findByRole('button', { name: 'More' });
    trigger.focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Copy tag' })).toBeVisible();
    await user.click(within(menu).getByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByRole('dialog', { name: `Archive ${free.asset_tag}?` })).toBeVisible();
  });

  it('a read-only role finds only Copy tag in More, and no Edit', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    const free = await ready();
    open(`id=${free.id}`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    await screen.findByTestId('asset-tag');
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    const menu = await openMore(user);
    expect(items(menu)).toEqual(['Copy tag']);
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument();
  });

  it('an archived asset shows Restore as a button; More keeps Copy tag and Clone only', async () => {
    const free = await ready(6);
    await assetsApi.archive(free.id, (await assetsApi.get(free.id)).etag);
    open(`id=${free.id}`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    expect(await screen.findByRole('button', { name: 'Restore' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    const menu = await openMore(user);
    expect(items(menu)).toEqual(['Copy tag', 'Clone']);
  });

  it('shows the status and the serial once, in the header', async () => {
    const free = await ready();
    open(`id=${free.id}`);
    renderApp(<AssetView />, { workflows: true });
    await screen.findByTestId('asset-tag');
    expect(screen.getAllByText(free.serial!)).toHaveLength(1);
    const status = free.status!.name;
    expect(screen.getAllByText(status, { exact: false })).toHaveLength(1);
    const details = screen.getByRole('region', { name: 'Details' });
    expect(within(details).queryByText('Serial')).not.toBeInTheDocument();
    expect(within(details).queryByText('Status')).not.toBeInTheDocument();
  });

  it('a free asset reads "Not checked out" and its location under Where and who', async () => {
    const free = await ready();
    open(`id=${free.id}`);
    renderApp(<AssetView />, { workflows: true });
    const where = await screen.findByRole('region', { name: 'Where and who' });
    expect(await within(where).findByText('Location')).toBeVisible();
    expect(within(where).getByText('Not checked out')).toBeVisible();
    expect(within(where).queryByTestId('asset-holder')).not.toBeInTheDocument();
  });

  it('lists no empty field; an empty section says so, with "Add them" only for people who may edit', async () => {
    const free = await ready(7);
    await assetsApi.update(free.id, {
      purchase_date: null,
      purchase_cost: null,
      vendor_id: null,
      order_number: null,
      warranty_end: null,
      department_id: null,
      notes: null,
    });
    open(`id=${free.id}`);
    const view = renderApp(<AssetView />, { workflows: true });
    const purchase = await screen.findByRole('region', { name: 'Purchase' });
    expect(await within(purchase).findByTestId('asset-purchase-empty')).toHaveTextContent(
      'No purchase details yet. Add them',
    );
    expect(within(purchase).getByRole('link', { name: 'Add them' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/assets/edit`),
    );
    expect(within(purchase).queryByRole('term')).not.toBeInTheDocument();
    const details = screen.getByRole('region', { name: 'Details' });
    expect(await within(details).findByText('Category')).toBeVisible();
    for (const label of ['Department', 'Notes']) {
      expect(within(details).queryByText(label)).not.toBeInTheDocument();
    }
    expect(screen.queryByText('-', { exact: true })).not.toBeInTheDocument();
    view.unmount();

    seedSession(MOCK_ACCOUNTS.viewer);
    open(`id=${free.id}`);
    renderApp(<AssetView />, { workflows: true });
    const readOnly = await screen.findByTestId('asset-purchase-empty');
    expect(readOnly).toHaveTextContent('No purchase details yet.');
    expect(within(readOnly).queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('AssetView: History tab', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('is the real chain of custody: who did what, with the details, newest first', async () => {
    const taken = await held();
    open(`id=${taken.id}&tab=history`);
    const { container } = renderApp(<AssetView />, { workflows: true });
    const list = await screen.findByRole('list', { name: 'History' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Checked out');
    expect(items[0]).toHaveTextContent(`Checked out to ${taken.current_assignment!.target_name}`);
    expect(items[0]).toHaveTextContent('by Sam Lee');
    expect(items.at(-1)).toHaveTextContent('Created');
    expect(items.at(-1)).toHaveTextContent('by Alice Owner');
    await expectNoA11yViolations(container);
  });

  it('filters by kind of event', async () => {
    const taken = await held();
    open(`id=${taken.id}&tab=history`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    await screen.findByRole('list', { name: 'History' });
    await user.click(screen.getByRole('combobox', { name: 'Show' }));
    await user.click(await screen.findByRole('option', { name: 'Custody' }));
    await waitFor(() => {
      const items = within(screen.getByRole('list', { name: 'History' })).getAllByRole('listitem');
      expect(items.every((li) => /Checked (out|in)|Transferred/.test(li.textContent ?? ''))).toBe(
        true,
      );
      expect(items.some((li) => li.textContent?.includes('Created'))).toBe(false);
    });
    await user.click(screen.getByRole('combobox', { name: 'Show' }));
    await user.click(await screen.findByRole('option', { name: 'Repairs' }));
    expect(await screen.findByText('No events of this kind.')).toBeVisible();
  });

  it('shows the new events after a check-in without a reload', async () => {
    const taken = await held();
    open(`id=${taken.id}&tab=history`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    await screen.findByRole('list', { name: 'History' });
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    const dialog = await screen.findByRole('dialog', { name: `Check in ${taken.asset_tag}` });
    await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
    await screen.findByText(`${taken.asset_tag} checked in.`);
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'History' })).getAllByRole('listitem')[0],
      ).toHaveTextContent('Checked in'),
    );
  });
});

describe('AssetView: Attachments tab', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('is the attachments panel of the asset', async () => {
    open(`id=${uid('asset', 124)}&tab=attachments`);
    renderApp(<AssetView />, { workflows: true });
    const list = await screen.findByRole('list', { name: 'Attached files' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Choose files' })).toBeVisible();
  });

  it('a role without attachment rights is told so', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    open(`id=${uid('asset', 124)}&tab=attachments`);
    renderApp(<AssetView />, { workflows: true });
    // the viewer may read attachments but not write them
    expect(await screen.findByRole('list', { name: 'Attached files' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Choose files' })).not.toBeInTheDocument();
  });
});
