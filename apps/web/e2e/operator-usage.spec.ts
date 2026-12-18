import path from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { MOCK_ORGANISATIONS } from '../src/mocks/operator-state';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The operator console's usage views (M6-TOPS-03, ED-96) against the mock API: the Usage column, sort and filter of
 * Organisations, the busiest organisations, one organisation's Usage page with its charts (keyboard readout and the
 * numbers as a table), and axe in light and dark. With `OPERATOR_USAGE_SHOTS=<dir>` it also saves screenshots.
 */
test.use({ session: 'none', viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.OPERATOR_USAGE_SHOTS;

async function signIn(page: Page) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await settled(page);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

const top = (page: Page) => page.getByRole('region', { name: 'Busiest organisations' });

test('Organisations: the Usage column sorts and filters; the busiest organisations; one organisation', async ({
  page,
}) => {
  await signIn(page);
  const orgs = page.getByRole('region', { name: 'Organisations' });

  // sort by the Usage column: the busiest first
  await orgs.getByRole('button', { name: /^Usage \(24 h\)/ }).click();
  await expect(page).toHaveURL(/sort=(-)?requests_24h/);
  if (!/sort=-requests_24h/.test(page.url())) {
    await orgs.getByRole('button', { name: /^Usage \(24 h\)/ }).click();
    await expect(page).toHaveURL(/sort=-requests_24h/);
  }
  await expect(orgs.getByRole('row').nth(1)).toContainText('Acme Schools');

  // the usage filter: only the organisations with server errors
  await page.getByRole('combobox', { name: 'Usage (24 h)' }).click();
  await page.getByRole('option', { name: 'Server errors' }).click();
  await expect(page).toHaveURL(/usage=server_errors/);
  await expect(orgs.getByRole('row').filter({ hasText: 'Initech Labs' })).toHaveCount(0);
  await expect(orgs.getByRole('row').filter({ hasText: 'Globex Clinics' })).toHaveCount(1);

  // the nav item: the busiest organisations
  await page
    .getByRole('navigation', { name: 'Operator console' })
    .getByRole('link', { name: 'Usage' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible();
  await expect(top(page).getByRole('row').nth(1)).toContainText('Acme Schools');
  await page.getByRole('combobox', { name: 'Rank by' }).click();
  await page.getByRole('option', { name: 'Server errors' }).click();
  await expect(page).toHaveURL(/by=errors/);
  await expect(top(page).getByRole('row').nth(1)).toContainText('Globex Clinics');

  // one organisation's usage
  await top(page).getByRole('link', { name: 'Usage of Globex Clinics' }).click();
  await expect(page).toHaveURL(new RegExp(`organisation=${MOCK_ORGANISATIONS.globex}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Globex Clinics' })).toBeVisible();
  await expect(page.getByTestId('usage-requests')).toContainText(/\d/);

  // the chart's keyboard readout and its numbers as a table
  const plot = page.getByTestId('usage-chart-requests-plot');
  await plot.focus();
  await page.keyboard.press('End');
  await expect(page.getByTestId('usage-chart-requests')).toContainText(/Requests/);
  await page.getByTestId('usage-chart-requests-toggle').click();
  // 7 days by hour: a header row and 168 hours
  await expect(page.getByTestId('usage-chart-requests-table').getByRole('row')).toHaveCount(169);

  await page.getByRole('combobox', { name: 'Period' }).click();
  await page.getByRole('option', { name: 'Last 90 days' }).click();
  await expect(page).toHaveURL(/range=90d/);
  await expect(page.getByText('By day (UTC)').first()).toBeVisible();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: operator usage pages (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page);
    await page.goto('/operator/usage');
    await expect(top(page).getByRole('row').nth(1)).toContainText('Acme Schools');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, `operator-usage-top-${scheme}`);

    await page.goto(`/operator/usage?organisation=${MOCK_ORGANISATIONS.acme}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Acme Schools' })).toBeVisible();
    await page.getByTestId('usage-chart-errors-toggle').click();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, `operator-usage-organisation-${scheme}`);
  });
}
