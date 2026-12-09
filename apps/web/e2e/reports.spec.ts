import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The standard reports (M5-RPT-01..02, ED-72) against the mock API: the report picker, a filter
 * generated from the definition, the column chooser, sorting by a heading, cursor pages, the totals
 * per currency, CSV and XLSX exports downloaded through the export dialog, and who sees the page.
 */
const table = (page: Page) => page.getByRole('region', { name: /report$/ });
const range = (page: Page) => page.getByTestId('report-range');

const openReports = async (page: Page, query = '') => {
  await page.goto(`/reports/run${query ? `?${query}` : ''}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(range(page)).toHaveText(/^Rows 1 to \d+/);
};

/** The first value of a column on the page. */
const firstCell = (page: Page, column: number) =>
  table(page).getByRole('row').nth(1).getByRole('cell').nth(column);

test.describe('reports', () => {
  test('picks a report, filters it and keeps the choice in the address', async ({ page }) => {
    await openReports(page);
    await expect(page.getByRole('combobox', { name: 'Report' })).toHaveText(/Inventory/);
    await expect(range(page)).toHaveText(/^Rows 1 to 50 of \d+$/);
    // the first column links to the asset
    await expect(table(page).getByRole('row').nth(1).getByRole('link').first()).toHaveAttribute(
      'href',
      /\/assets\/view\/?\?id=/,
    );

    await page.getByRole('combobox', { name: 'Report' }).click();
    await page.getByRole('option', { name: 'Warranty expiry' }).click();
    await expect(page).toHaveURL(/report=warranty_expiry/);
    await expect(page.getByTestId('report-description')).toBeVisible();
    const before = await range(page).textContent();
    await page.getByRole('checkbox', { name: 'Include ended warranties' }).click();
    await expect(page).toHaveURL(/include_expired=true/);
    await expect(range(page)).not.toHaveText(before ?? '');

    // a reload opens the same report with the same filter
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Report' })).toHaveText(/Warranty expiry/);
    await expect(page.getByRole('checkbox', { name: 'Include ended warranties' })).toBeChecked();
  });

  test('shows words, not codes, in the columns that hold a code', async ({ page }) => {
    await openReports(page, 'report=asset_aging');
    const words = /^(Under 1 year|\d to \d years|Over 5 years|Unknown)$/;
    await expect(table(page).getByRole('cell', { name: words }).first()).toBeVisible();
    const codes = /^(under_1|1_to_2|2_to_3|3_to_5|over_5|unknown)$/;
    await expect(table(page).getByRole('cell', { name: codes })).toHaveCount(0);

    await openReports(page, 'report=assets_by_assignee');
    await expect(
      table(page).getByRole('cell', { name: 'Person', exact: true }).first(),
    ).toBeVisible();
    await expect(table(page).getByRole('cell', { name: /^(person|location|asset)$/ })).toHaveCount(
      0,
    );
  });

  test('filters by a list of values, chooses columns and sorts by a heading', async ({ page }) => {
    await openReports(page);
    const all = await range(page).textContent();
    await page.getByRole('button', { name: 'Status type: Any' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Deployed' }).click();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/state_type=deployed/);
    await expect(range(page)).not.toHaveText(all ?? '');

    // the column chooser adds a column the report hides by default
    await expect(table(page).getByRole('columnheader', { name: /Manufacturer/ })).toHaveCount(0);
    await page.getByRole('button', { name: /^Columns/ }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Manufacturer' }).click();
    await page.keyboard.press('Escape');
    await expect(table(page).getByRole('columnheader', { name: /Manufacturer/ })).toBeVisible();
    await expect(page).toHaveURL(/cols=/);

    // the default order is by tag, ascending; a click on the heading reverses it
    const header = table(page).getByRole('columnheader', { name: /Asset tag/ });
    await expect(header).toHaveAttribute('aria-sort', 'ascending');
    const firstTag = await firstCell(page, 0).textContent();
    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', 'descending');
    await expect(page).toHaveURL(/sort=-asset_tag/);
    await expect(firstCell(page, 0)).not.toHaveText(firstTag ?? '');
  });

  test('pages with the cursor and shows the totals of the whole report', async ({ page }) => {
    await openReports(page, 'report=depreciation');
    await expect(range(page)).toHaveText(/^Rows 1 to 50 of \d+$/);
    const totals = page.getByTestId('report-totals');
    await expect(totals).toContainText('USD');
    await expect(totals).toContainText('$');
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(range(page)).toHaveText(/^Rows 51 to 100 of \d+$/);
    // the totals belong to the report, not the page: they stay
    await expect(totals).toContainText('USD');
    await page.getByRole('button', { name: 'Previous' }).click();
    await expect(range(page)).toHaveText(/^Rows 1 to 50 of \d+$/);
  });

  test('exports the report as CSV and as XLSX with the shown columns', async ({ page }) => {
    await openReports(page, 'report=cost_summary&group_by=category');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    let dialog = page.getByRole('dialog', { name: 'Export to CSV' });
    let link = dialog.getByRole('link', { name: 'Download CSV' });
    await expect(link).toBeVisible({ timeout: 15_000 });
    let [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    // the downloaded file is read through the same link (the download itself is a browser matter)
    const csv = await page.evaluate(
      async (url) => (await fetch(url)).text(),
      (await link.getAttribute('href'))!,
    );
    // headed by the labels of the shown columns, the money followed by its currency
    expect(csv.split('\r\n')[0]).toContain('Group');
    expect(csv.split('\r\n')[0]).toContain('Currency');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'Export XLSX' }).click();
    dialog = page.getByRole('dialog', { name: 'Export to XLSX' });
    link = dialog.getByRole('link', { name: 'Download XLSX' });
    await expect(link).toBeVisible({ timeout: 15_000 });
    [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    const head = await page.evaluate(
      async (url) => {
        const response = await fetch(url);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          type: response.headers.get('content-type'),
          zip: String.fromCharCode(bytes[0]!, bytes[1]!),
        };
      },
      (await link.getAttribute('href'))!,
    );
    // a real workbook: a ZIP of the spreadsheet parts
    expect(head).toEqual({
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      zip: 'PK',
    });
  });

  test.describe('as a viewer', () => {
    test.use({ session: MOCK_ACCOUNTS.viewer });

    test('has no Reports entry and is refused the page', async ({ page }) => {
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: 'Primary' });
      await expect(nav.getByRole('link', { name: 'Assets' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Reports' })).toHaveCount(0);
      await page.goto('/reports');
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });

  test.describe('as an auditor', () => {
    test.use({ session: MOCK_ACCOUNTS.auditor });

    test('reads the reports and exports them', async ({ page }) => {
      await page.goto('/');
      await page
        .getByRole('navigation', { name: 'Primary' })
        .getByRole('link', { name: 'Reports' })
        .click();
      // the overview first; a report card opens the report
      await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
      await page.getByTestId('report-card-inventory').click();
      await expect(range(page)).toHaveText(/^Rows 1 to/);
      await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Export XLSX' })).toBeVisible();
    });
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: reports with totals (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openReports(page, 'report=depreciation');
    await expect(page.getByTestId('report-totals')).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`axe: report column chooser open (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openReports(page);
    await settled(page);
    await page.getByRole('button', { name: /^Columns/ }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}
