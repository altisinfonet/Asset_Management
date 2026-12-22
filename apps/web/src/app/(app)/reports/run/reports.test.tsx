import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequirePermission } from '@/components/auth/access-denied';
import { reportsApi } from '@/lib/reports/api';
import {
  paramsFromView,
  shownColumns,
  toggleColumn,
  viewFromParams,
  currentSort,
} from '@/lib/reports/view';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { mutateRegistry, registry } from '@/mocks/registry-state';
import { setMockExportDelay } from '@/mocks/w2-misc-handlers';
import { w2 } from '@/mocks/w2-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ReportsScreen } from './reports-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const open = (query: string) => window.history.pushState({}, '', `/reports/run?${query}`);
/** The address the page last wrote (it replaces, so Back leaves the page). */
const lastAddress = () => {
  const calls = router.replace.mock.calls;
  return new URLSearchParams(String(calls[calls.length - 1]?.[0] ?? '').split('?')[1] ?? '');
};
const table = () => screen.getByRole('region', { name: /report$/ });

describe('report view state', () => {
  it('reads and writes the report, its filters, sort and columns', () => {
    const state = viewFromParams(
      new URLSearchParams('report=inventory&category_id=a,b&sort=-name&cols=asset_tag,name'),
    );
    expect(state).toEqual({
      report: 'inventory',
      filters: { category_id: 'a,b' },
      sort: '-name',
      columns: ['asset_tag', 'name'],
    });
    expect(paramsFromView(state).toString()).toBe(
      'report=inventory&category_id=a%2Cb&sort=-name&cols=asset_tag%2Cname',
    );
  });

  it('chooses columns in the report order and returns to the defaults', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const def = (await reportsApi.catalogue()).find((r) => r.key === 'inventory')!;
    const defaults = def.columns.filter((c) => c.default_visible).map((c) => c.key);
    expect(shownColumns(def, null).map((c) => c.key)).toEqual(defaults);
    const hidden = def.columns.find((c) => !c.default_visible)!;
    const more = toggleColumn(def, null, hidden.key, true)!;
    expect(more).toContain(hidden.key);
    expect(more).toEqual(def.columns.map((c) => c.key).filter((k) => more.includes(k)));
    expect(toggleColumn(def, more, hidden.key, false)).toBeNull();
    expect(currentSort(def, '')).not.toBeNull();
    expect(currentSort(def, '-name')).toEqual({ key: 'name', direction: 'desc' });
  });
});

describe('ReportsScreen', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('opens the first report with its rows, each linking to the asset, with no axe violations', async () => {
    const { container } = renderApp(<ReportsScreen />);
    const picker = await screen.findByRole('combobox', { name: 'Report' });
    expect(picker).toHaveTextContent('Inventory');
    const first = registry()
      .assets.filter((a) => !a.archived_at)
      .sort((a, b) => a.asset_tag.localeCompare(b.asset_tag))[0]!;
    const link = await screen.findByRole('link', { name: first.asset_tag });
    expect(link).toHaveAttribute('href', `/assets/view?id=${first.id}`);
    expect(screen.getByTestId('report-range')).toHaveTextContent(/^Rows 1 to \d+ of \d+$/);
    await waitFor(() => expect(lastAddress().get('report')).toBe('inventory'));
    // the runner lives on /reports/run (the overview is /reports since 2026-12-08)
    expect(String(router.replace.mock.calls.at(-1)?.[0])).toMatch(/^\/reports\/run\?/);
    await expectNoA11yViolations(container);
  });

  it('picks another report from the address and shows its totals per currency', async () => {
    // two currencies: the projectors were bought in euros
    const projector = registry().categories.find((c) => c.name === 'Projector')!.id;
    mutateRegistry((data) => {
      for (const a of data.assets) {
        if (a.category_id === projector && a.purchase_cost) {
          a.purchase_cost = { ...a.purchase_cost, currency: 'EUR' };
        }
      }
    });
    open('report=cost_summary&group_by=category');
    renderApp(<ReportsScreen />);
    const totals = await screen.findByTestId('report-totals');
    expect(totals).toHaveTextContent('each currency counted separately');
    const rows = within(totals).getAllByTestId('report-total-row');
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(
      expect.arrayContaining(['USD', 'EUR']),
    );
    expect(totals).toHaveTextContent('€');
    expect(totals).toHaveTextContent('$');
    expect(screen.getByRole('combobox', { name: 'Report' })).toHaveTextContent('Cost summary');
  });

  it('filters, sorts by a heading and keeps both in the address', async () => {
    const user = userEvent.setup();
    renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    await user.click(screen.getByRole('checkbox', { name: 'Include archived assets' }));
    await waitFor(() => expect(lastAddress().get('include_archived')).toBe('true'));

    await user.click(within(table()).getByRole('button', { name: /^Name/ }));
    await waitFor(() => expect(lastAddress().get('sort')).toMatch(/^-?name$/));
    const firstSort = lastAddress().get('sort');
    await user.click(within(table()).getByRole('button', { name: /^Name/ }));
    await waitFor(() => expect(lastAddress().get('sort')).not.toBe(firstSort));
  });

  it('shows words, not codes, in the columns that hold a code (age band, holder type)', async () => {
    open('report=asset_aging');
    const first = renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    const bands = await waitFor(() => {
      const cells = within(table())
        .getAllByRole('cell')
        .map((c) => c.textContent ?? '');
      expect(cells.some((c) => /year|Unknown/.test(c))).toBe(true);
      return cells;
    });
    for (const code of ['under_1', '1_to_2', '2_to_3', '3_to_5', 'over_5', 'unknown']) {
      expect(bands).not.toContain(code);
    }
    first.unmount();

    open('report=assets_by_assignee');
    renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    const holders = await waitFor(() => {
      const cells = within(table())
        .getAllByRole('cell')
        .map((c) => c.textContent ?? '');
      expect(cells).toContain('Person');
      return cells;
    });
    for (const code of ['person', 'location', 'asset']) expect(holders).not.toContain(code);
  });

  it('filters by a list of values from a menu of checkboxes', async () => {
    const user = userEvent.setup();
    renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    const before = screen.getByTestId('report-range').textContent;
    await user.click(screen.getByRole('button', { name: 'Status type: Any' }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Deployed' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(lastAddress().get('state_type')).toBe('deployed'));
    await waitFor(() => expect(screen.getByTestId('report-range').textContent).not.toBe(before));
  });

  it('shows and hides columns with the column chooser', async () => {
    const user = userEvent.setup();
    renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    const def = (await reportsApi.catalogue()).find((r) => r.key === 'inventory')!;
    const hidden = def.columns.find((c) => !c.default_visible)!;
    expect(within(table()).queryByRole('columnheader', { name: hidden.label })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Columns/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: hidden.label }));
    await user.keyboard('{Escape}');
    expect(
      await within(table()).findByRole('columnheader', { name: new RegExp(hidden.label) }),
    ).toBeVisible();
    await waitFor(() => expect(lastAddress().get('cols')).toContain(hidden.key));
  });

  it('pages with the cursor', async () => {
    const user = userEvent.setup();
    // the inventory of the seed is longer than one page of 50
    const inventory = await reportsApi.run('inventory', { filters: {}, includeTotal: true });
    expect(inventory.page.has_more).toBe(true);
    renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
    const next = screen.getByRole('button', { name: 'Next' });
    await user.click(next);
    await waitFor(() =>
      expect(screen.getByTestId('report-range')).toHaveTextContent(/^Rows 51 to/),
    );
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => expect(screen.getByTestId('report-range')).toHaveTextContent(/^Rows 1 to/));
  });

  it('exports the report as CSV and XLSX with the filters and the shown columns', async () => {
    setMockExportDelay(0);
    const user = userEvent.setup();
    renderApp(<ReportsScreen />);
    await screen.findByTestId('report-range');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    let dialog = await screen.findByRole('dialog', { name: 'Export to CSV' });
    const csv = await within(dialog).findByRole(
      'link',
      { name: 'Download CSV' },
      { timeout: 5000 },
    );
    expect(csv.getAttribute('href')).toMatch(/\.csv$/);
    const job = w2().exports[w2().exports.length - 1]!;
    expect(job).toMatchObject({ resource: 'report', format: 'csv' });
    expect(job.filters.report).toBe('inventory');
    expect(job.columns).toEqual(
      (await reportsApi.catalogue())
        .find((r) => r.key === 'inventory')!
        .columns.filter((c) => c.default_visible)
        .map((c) => c.key),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Export XLSX' }));
    dialog = await screen.findByRole('dialog', { name: 'Export to XLSX' });
    const xlsx = await within(dialog).findByRole(
      'link',
      { name: 'Download XLSX' },
      { timeout: 5000 },
    );
    expect(xlsx.getAttribute('href')).toMatch(/\.xlsx$/);
  });

  it('offers no export without export:run and refuses a technician (403)', async () => {
    seedSession(MOCK_ACCOUNTS.scopedTechnician);
    renderApp(
      <RequirePermission permission="report:read">
        <ReportsScreen />
      </RequirePermission>,
    );
    expect(await screen.findByTestId('access-denied')).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Report' })).toBeNull();
  });
});
