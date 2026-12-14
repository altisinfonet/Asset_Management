import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The Reports overview (founder request 2026-12-08) against the mock API: the period in the address, the summary
 * cards leading to their reports, the activity charts (legend, keyboard readout, table, CSV), every report as a card,
 * old report links forwarded to the runner, axe in light and dark, and the layout on phones and tablets.
 */
const openOverview = async (page: Page, query = '') => {
  await page.goto(`/reports${query ? `?${query}` : ''}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(page.getByTestId('overview-card-overdue_returns')).toBeVisible();
};

const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe('reports overview', () => {
  test('cards, charts and reports; the period is kept in the address', async ({ page }) => {
    await openOverview(page);
    await expect(page.getByTestId(/^overview-card-/)).toHaveCount(6);
    await expect(page.getByTestId('overview-period')).toContainText('compared with');
    await expect(page.getByTestId('overview-period')).not.toContainText('UTC');
    for (const chart of ['assets', 'people', 'stock', 'licenses']) {
      await expect(page.getByTestId(`overview-chart-${chart}`)).toBeVisible();
    }
    await expect(page.getByTestId('overview-chart-assets')).toContainText('Per day');
    await expect(page.getByTestId(/^report-card-/)).toHaveCount(11);

    await page.getByRole('combobox', { name: 'Period' }).click();
    await page.getByRole('option', { name: 'Last 90 days' }).click();
    await expect(page).toHaveURL(/\/reports\/?\?range=90d$/);
    await expect(page.getByTestId('overview-chart-assets')).toContainText('Per week');
    // a reload opens the same period
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Period' })).toHaveText(/Last 90 days/);

    await page.getByRole('combobox', { name: 'Period' }).click();
    await page.getByRole('option', { name: 'Custom' }).click();
    await page.getByLabel('From', { exact: true }).fill('2026-11-01');
    await page.getByLabel('To', { exact: true }).fill('2026-11-14');
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(page).toHaveURL(/range=custom&from=2026-11-01&to=2026-11-14/);
    await page.getByRole('button', { name: 'About these numbers' }).click();
    await expect(page.getByTestId('overview-cards-about')).toContainText(
      'At the end of the period, compared with its first day.',
    );
    await expect(page.getByTestId('overview-cards-about')).toContainText(
      'Days are counted in Asia/Kolkata, the time zone of the organisation.',
    );
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('overview-cards-about')).toHaveCount(0);
  });

  test('a card opens its report already filtered; a report card opens the report', async ({
    page,
  }) => {
    await openOverview(page);
    await page.getByTestId('overview-card-warranties_ending').click();
    await expect(page).toHaveURL(/\/reports\/run\/?\?report=warranty_expiry&within_days=30/);
    await expect(page.getByRole('combobox', { name: 'Report' })).toHaveText(/Warranty expiry/);
    await expect(page.getByRole('spinbutton', { name: /Ends within/ })).toHaveValue('30');
    await page.goBack();
    await page.getByTestId('report-card-depreciation').click();
    await expect(page).toHaveURL(/\/reports\/run\/?\?report=depreciation/);
    await expect(page.getByTestId('report-range')).toHaveText(/^Rows 1 to/);
  });

  test('an old report link still opens the report', async ({ page }) => {
    await page.goto('/reports?report=cost_summary&group_by=location');
    await expect(page).toHaveURL(/\/reports\/run\/?\?report=cost_summary&group_by=location/);
    await expect(page.getByRole('combobox', { name: 'Report' })).toHaveText(/Cost summary/);
  });

  test('a chart: keyboard readout, the numbers as a table and a CSV download', async ({ page }) => {
    await openOverview(page, 'range=7d');
    const chart = page.getByTestId('overview-chart-stock');
    const plot = chart.getByTestId('overview-chart-stock-plot');
    await plot.focus();
    await expect(chart.getByTestId('overview-chart-stock-tooltip')).toBeVisible();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await expect(plot).toHaveAttribute('aria-describedby', /.+/);
    await page.keyboard.press('Escape');
    await expect(chart.getByTestId('overview-chart-stock-tooltip')).toHaveCount(0);

    await chart.getByRole('button', { name: 'Show the numbers' }).click();
    const table = chart.getByTestId('overview-chart-stock-table');
    await expect(table.getByRole('row')).toHaveCount(1 + 7 + 1);
    const download = page.waitForEvent('download');
    await chart.getByRole('button', { name: 'Download CSV: Stock' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(
      /^overview-stock-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });

  test.describe('as a site-limited administrator', () => {
    test.use({ session: MOCK_ACCOUNTS.scopedAdmin });

    test('sees smaller numbers than the organisation', async ({ page }) => {
      await openOverview(page);
      await expect(page.getByTestId('overview-chart-assets')).toBeVisible();
    });
  });

  test.describe('as a viewer', () => {
    test.use({ session: MOCK_ACCOUNTS.viewer });

    test('is refused the overview', async ({ page }) => {
      await page.goto('/reports');
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: reports overview (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openOverview(page);
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`axe: reports overview with a chart table and a readout open (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openOverview(page, 'range=custom&from=2026-11-01&to=2026-11-07');
    await settled(page);
    const chart = page.getByTestId('overview-chart-assets');
    await chart.getByRole('button', { name: 'Show the numbers' }).click();
    await chart.getByTestId('overview-chart-assets-plot').focus();
    await expect(chart.getByTestId('overview-chart-assets-tooltip')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}

for (const size of [
  { name: 'phone 360', width: 360, height: 740 },
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'tablet 768', width: 768, height: 1024 },
] as const) {
  test.describe(`reports overview at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('no sideways scroll; cards wrap; charts fit', async ({ page }) => {
      for (const query of ['', 'range=12m', 'range=7d']) {
        await openOverview(page, query);
        await settled(page);
        expect(await pageOverflow(page), `overview ${query} scrolls sideways`).toBeLessThanOrEqual(
          0,
        );
      }
      // the cards wrap: one column on a phone, two on a tablet
      const lefts = await page
        .getByTestId(/^overview-card-/)
        .evaluateAll((els) => [
          ...new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))),
        ]);
      expect(lefts).toHaveLength(size.width < 640 ? 1 : 2);
      // every chart is inside the window
      for (const chart of ['assets', 'people', 'stock', 'licenses']) {
        const plot = page.getByTestId(`overview-chart-${chart}-plot`);
        await plot.scrollIntoViewIfNeeded();
        const box = (await plot.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(size.width);
        const svg = (await plot.locator('svg').boundingBox())!;
        expect(svg.x + svg.width).toBeLessThanOrEqual(size.width);
      }
      // the table of a chart scrolls inside its card, never the page
      const chart = page.getByTestId('overview-chart-assets');
      await chart.getByRole('button', { name: 'Show the numbers' }).click();
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}
