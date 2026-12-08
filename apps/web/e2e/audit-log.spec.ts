import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { MOCK_LICENSE_IDS } from '../src/mocks/license-handlers';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * Settings > Audit log (M5-AUD-01/02, ED-73) against the mock API: filters kept in the address,
 * cursor pages, the details drawer with the changes (a secret shown as "Hidden", never its text),
 * the link to the record, the export, the retention (changed by an Administrator, read-only for an
 * Auditor), axe in light and dark, and a phone width without sideways scrolling.
 */
const table = (page: Page) => page.getByRole('region', { name: 'Audit log entries' });
const range = (page: Page) => page.getByTestId('audit-range');

const openAudit = async (page: Page, query = '') => {
  await page.goto(`/settings/audit-log${query ? `?${query}` : ''}`);
  await expect(page.getByRole('heading', { level: 2, name: 'Audit log' })).toBeVisible();
  await expect(range(page)).toHaveText(/^Entries 1 to \d+$/);
};

test.describe('audit log', () => {
  test('filters by kind of record and action, kept in the address', async ({ page }) => {
    await openAudit(page);
    await expect(range(page)).toHaveText('Entries 1 to 25');
    await page.getByRole('combobox', { name: 'Kind of record' }).click();
    await page.getByRole('option', { name: 'Asset', exact: true }).click();
    await expect(page).toHaveURL(/entity_type=asset/);
    await expect(range(page)).not.toHaveText('Entries 1 to 25');
    await page.getByRole('combobox', { name: 'Action' }).click();
    await page.getByRole('option', { name: /asset\.archived/ }).click();
    await expect(page).toHaveURL(/action=asset\.archived/);
    await expect(range(page)).toHaveText('Entries 1 to 1');
    // a record that no longer exists has no link
    await table(page).getByText('asset.archived').click();
    const drawer = page.getByTestId('audit-drawer');
    await expect(drawer.getByText('No longer exists')).toBeVisible();
    await expect(drawer.getByTestId('audit-record-link')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // a reload opens the same view
    await page.reload();
    await expect(range(page)).toHaveText('Entries 1 to 1');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(range(page)).toHaveText('Entries 1 to 25');
    await expect(page).not.toHaveURL(/entity_type=/);
  });

  test('filters by date range and by who', async ({ page }) => {
    await openAudit(page);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel('From', { exact: true }).fill(tomorrow);
    await expect(page).toHaveURL(new RegExp(`from=${tomorrow}`));
    await expect(page.getByText('No entries')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('combobox', { name: 'Who' }).fill('Priya');
    await page.getByRole('option', { name: /Priya Patel/ }).click();
    await expect(page).toHaveURL(/actor=0190a6b2-0000-7000-8000-000000000008/);
    const rows = table(page).getByRole('row');
    await expect(rows.nth(1)).toContainText('Priya Patel');
  });

  test('opens an entry: changes with the key hidden, the link to the licence', async ({ page }) => {
    await openAudit(page);
    await table(page).getByText('license.updated').click();
    const drawer = page.getByTestId('audit-drawer');
    await expect(drawer.getByTestId('audit-diff')).toBeVisible();
    await expect(drawer.getByTestId('audit-hidden')).toHaveCount(2);
    await expect(drawer).not.toContainText('MOCK-SECRET-KEY');
    await expect(page.locator('body')).not.toContainText('MOCK-SECRET-KEY');
    await expect(drawer.getByTestId('audit-record-link')).toHaveAttribute(
      'href',
      new RegExp(`/licenses/view/?\\?id=${MOCK_LICENSE_IDS.office}`),
    );
    await drawer.getByRole('button', { name: 'Show all changes to this record' }).click();
    await expect(page).toHaveURL(new RegExp(`entity_id=${MOCK_LICENSE_IDS.office}`));
    await expect(page.getByTestId('audit-record-chip')).toBeVisible();
    await expect(range(page)).toHaveText('Entries 1 to 1');
  });

  test('pages through the log with the filters kept', async ({ page }) => {
    await openAudit(page);
    await expect(range(page)).toHaveText('Entries 1 to 25');
    await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(range(page)).toHaveText('Entries 26 to 42');
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
    await page.getByRole('button', { name: 'Previous' }).click();
    await expect(range(page)).toHaveText('Entries 1 to 25');
  });

  test('exports the filtered log as CSV without a secret', async ({ page }) => {
    await openAudit(page, 'entity_type=license');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export to CSV' });
    const link = dialog.getByRole('link', { name: 'Download CSV' });
    await expect(link).toBeVisible({ timeout: 15_000 });
    const csv = await page.evaluate(
      async (url) => (await fetch(url)).text(),
      (await link.getAttribute('href'))!,
    );
    expect(csv.split('\r\n')[0]).toContain('action');
    expect(csv).toContain('license.updated');
    expect(csv).not.toContain('MOCK-SECRET-KEY');
  });

  test('an Administrator shortens the retention after a warning', async ({ page }) => {
    await openAudit(page);
    const panel = page.getByTestId('audit-retention');
    await expect(panel).toContainText('as long as the service keeps them (36 months)');
    await panel.getByRole('combobox', { name: 'Keep entries for' }).click();
    await page.getByRole('option', { name: '12 months' }).click();
    await panel.getByRole('button', { name: 'Save' }).click();
    const dialog = page.getByRole('dialog', { name: 'Keep entries for a shorter time?' });
    await expect(dialog).toContainText('older than 12 months');
    await dialog.getByRole('button', { name: 'Remove older entries' }).click();
    await expect(panel).toContainText('Entries are kept for 12 months.');
    // the change itself is the newest entry
    await expect(table(page).getByRole('row').nth(1)).toContainText(
      'tenant_settings.audit_log_updated',
    );
  });

  test.describe('as an auditor', () => {
    test.use({ session: MOCK_ACCOUNTS.auditor });

    test('reads the log and the retention, and cannot change it', async ({ page }) => {
      await page.goto('/settings/organisation');
      await page
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('link', { name: 'Audit log' })
        .click();
      await expect(range(page)).toHaveText(/^Entries 1 to/);
      await expect(page.getByText('Only an Administrator can change this.')).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Keep entries for' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
    });
  });

  test.describe('as a viewer', () => {
    test.use({ session: MOCK_ACCOUNTS.viewer });

    test('is refused the page', async ({ page }) => {
      await page.goto('/settings/audit-log');
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });

  test('fits a phone without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAudit(page);
    await settled(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await table(page).getByText('license.updated').click();
    await expect(page.getByTestId('audit-diff')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: audit log (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openAudit(page);
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`axe: audit entry drawer (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openAudit(page);
    await settled(page);
    await table(page).getByText('license.updated').click();
    await expect(page.getByTestId('audit-diff')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}
