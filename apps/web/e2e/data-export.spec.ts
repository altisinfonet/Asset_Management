import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * M4-SHA-02 (ED-63): Settings > Data export against the mock API. The Administrator reads what the
 * archive holds, starts an export, watches it finish (the mock moves it on with every read) and
 * downloads it; the ready export of the seeded history downloads too. Other roles never see the
 * section.
 */
test.describe('data export', () => {
  test('the Administrator starts an export, sees it finish and downloads it', async ({ page }) => {
    await gotoApp(page, '/settings/organisation');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'Data export' })
      .click();
    await expect(page).toHaveURL(/\/settings\/data-export\/?$/);
    await expect(page.getByRole('heading', { name: 'Data export' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Data exports' });
    await expect(table.getByRole('row')).toHaveCount(3);
    await settled(page);
    expect(await violations(page)).toEqual([]);

    // what is in the file, behind a disclosure
    await page.getByText('Show every part of the file').click();
    await expect(page.getByTestId('data-export-parts').getByRole('listitem')).toHaveCount(6);

    await page.getByRole('button', { name: 'Export all data' }).click();
    const current = page.getByTestId('data-export-current');
    await expect(current).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export all data' })).toBeDisabled();
    await expect(current.getByRole('progressbar', { name: 'Export progress' })).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await expect(page.getByText('Your data export is ready')).toBeVisible({ timeout: 20_000 });
    await expect(current).toHaveCount(0);
    await expect(table.getByRole('row')).toHaveCount(4);
    await expect(page.getByRole('button', { name: 'Export all data' })).toBeEnabled();

    const newest = table.getByRole('row').nth(1);
    await expect(newest).toContainText('Ready');
    const download = page.waitForEvent('download');
    await newest.getByRole('button', { name: /^Download the export of/ }).click();
    expect((await download).suggestedFilename()).toMatch(/^data-export-\d{4}-\d{2}-\d{2}\.zip$/);
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test('an archive deleted after 7 days has no download', async ({ page }) => {
    await gotoApp(page, '/settings/data-export');
    const rows = page.getByRole('table', { name: 'Data exports' }).getByRole('row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(2)).toContainText('Deleted after 7 days');
    await expect(rows.nth(2).getByRole('button')).toHaveCount(0);
  });
});

test.describe('data export: other roles', () => {
  test.use({ session: MOCK_ACCOUNTS.manager });

  test('never see the Settings entry or the page', async ({ page }) => {
    await gotoApp(page, '/settings/categories');
    await expect(
      page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link').first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Data export' })).toHaveCount(0);
    await gotoApp(page, '/settings/data-export');
    await expect(page.getByRole('button', { name: 'Export all data' })).toHaveCount(0);
  });
});
