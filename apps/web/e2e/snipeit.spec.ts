import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS, MOCK_SNIPE_FLAKY_TOKEN, MOCK_SNIPE_TOKEN } from '../src/mocks/fixtures';
import { expect, gotoApp, test } from './fixtures';

/**
 * The Snipe-IT importer (M5-SNIPE-04, ED-71) against the mock API: connect and test, choose, read
 * (with a throttled wait), the dry run with its reconciliation and the child imports' rows, import and
 * the report; a refused token, a private address, cancel, reopening the page mid-run, resuming a run
 * that failed, and the 403 screen for roles without `integration:manage`. The mock Snipe-IT reads in
 * about ten seconds, so these tests wait longer than the default.
 */
const LONG = { timeout: 30_000 };

async function connect(
  page: Page,
  token = MOCK_SNIPE_TOKEN,
  address = 'https://snipe.example.com',
) {
  await gotoApp(page, '/imports/snipeit/run');
  await expect(page.getByRole('heading', { name: 'Connect to Snipe-IT' })).toBeVisible();
  await page.getByLabel(/^Snipe-IT address/).fill(address);
  await page.getByLabel(/^API token/).fill(token);
}

async function startReading(page: Page, token = MOCK_SNIPE_TOKEN) {
  await connect(page, token);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Start reading from Snipe-IT' }).click();
  await expect(page).toHaveURL(/\/imports\/snipeit\/run\/?\?id=/);
  await expect(page.getByRole('heading', { name: 'Reading from Snipe-IT' })).toBeVisible();
}

test.describe('Snipe-IT import', () => {
  test.describe.configure({ timeout: 120_000 });

  test('the whole migration: connect, test, choose, read, dry run, review, import, report', async ({
    page,
  }) => {
    // reached from the imports list
    await gotoApp(page, '/imports');
    await page.getByRole('link', { name: 'Import from Snipe-IT' }).click();
    await expect(
      page.getByRole('heading', { name: 'Import from Snipe-IT', level: 1 }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'New Snipe-IT import' }).click();

    await expect(page.getByRole('heading', { name: 'Connect to Snipe-IT' })).toBeVisible();
    await page.getByLabel(/^Snipe-IT address/).fill('https://snipe.example.com');
    await page.getByLabel(/^API token/).fill(MOCK_SNIPE_TOKEN);
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(page.getByTestId('snipeit-test-result')).toContainText(
      'Connected. Snipe-IT has 300 assets this token can read.',
    );
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(page.getByRole('heading', { name: 'Choose what to import' })).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'What to import' }).getByRole('checkbox'),
    ).toHaveCount(15);
    await page.getByRole('checkbox', { name: 'Include check-out history' }).click();
    await page.getByRole('button', { name: 'Start reading from Snipe-IT' }).click();

    await expect(page.getByRole('heading', { name: 'Reading from Snipe-IT' })).toBeVisible();
    await expect(page.getByTestId('snipeit-progress-text')).toContainText(/Reading /);
    await expect(page.getByTestId('snipeit-throttled')).toContainText(
      'Snipe-IT asked us to slow down; continuing at',
      LONG,
    );

    await expect(page.getByRole('button', { name: 'Run the dry run' })).toBeVisible(LONG);
    await expect(page.getByRole('table', { name: 'What was read from Snipe-IT' })).toBeVisible();
    await page.getByRole('button', { name: 'Run the dry run' }).click();

    const plan = page.getByRole('table', { name: 'What the dry run would do' });
    await expect(plan).toBeVisible(LONG);
    const assets = plan.getByRole('row', { name: /^Assets/ });
    await expect(assets).toContainText('295');
    await expect(plan.getByRole('row', { name: /^Check-out history/ })).toBeVisible();
    await assets.getByText(/^Why \(/).click();
    await expect(
      assets.getByText(/The model of the asset was deleted in Snipe-IT\./),
    ).toBeVisible();

    // the row-level dry run of a child import, on the existing import screens
    await plan.getByRole('link', { name: 'Review rows of Assets' }).click();
    await expect(page).toHaveURL(/\/imports\/job\/?\?id=/);
    await expect(page.getByRole('heading', { name: 'Dry run' })).toBeVisible();
    await expect(page.getByTestId('import-tile-error')).toContainText('3');
    await expect(page.getByTestId('import-from-snipeit')).toBeVisible();
    await page.goBack();

    await expect(plan).toBeVisible(LONG);
    await page.getByRole('button', { name: /^Import [\d,]+ records$/ }).click();
    await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible(LONG);
    const result = page.getByRole('table', { name: 'What was imported' });
    await expect(result.getByRole('row', { name: /^Assets/ })).toContainText('295');
    await expect(page.getByText(/updated, never created twice/)).toBeVisible();

    // the run is in the list as done
    await page.getByRole('link', { name: 'Snipe-IT imports' }).click();
    await expect(
      page.getByRole('table', { name: 'Snipe-IT imports' }).getByText('Done'),
    ).toBeVisible();
    // the one-off connection was not kept
    await expect(
      page.getByText('No saved connections. A connection is only kept when you choose to save it.'),
    ).toBeVisible();
  });

  test('a refused token says so in plain words', async ({ page }) => {
    await connect(page, 'not-the-right-token');
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(page.getByTestId('snipeit-test-result')).toContainText(
      'Snipe-IT refused the API token.',
    );
  });

  test('a private address is refused', async ({ page }) => {
    await connect(page, MOCK_SNIPE_TOKEN, 'https://169.254.169.254');
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(page.getByTestId('snipeit-test-result')).toContainText(
      'private or internal network',
    );
  });

  test('cancels a run while it reads', async ({ page }) => {
    await startReading(page);
    await page.getByRole('button', { name: 'Cancel import' }).click();
    await expect(page.getByRole('heading', { name: 'Import cancelled' })).toBeVisible(LONG);
    await expect(page.getByRole('button', { name: 'Cancel import' })).toHaveCount(0);
  });

  test('reopening the page mid-run carries on where the run is', async ({ page }) => {
    await startReading(page);
    await expect(page.getByTestId('snipeit-progress-text')).toContainText(/Reading /);
    const url = page.url();
    await page.reload();
    expect(page.url()).toBe(url);
    await expect(page.getByRole('heading', { name: 'Reading from Snipe-IT' })).toBeVisible();
    await expect(page.getByTestId('snipeit-progress-text')).toContainText(/\(\d+%\)/);
    await expect(page.getByRole('button', { name: 'Run the dry run' })).toBeVisible(LONG);
  });

  test('a run that failed while reading resumes from where it stopped', async ({ page }) => {
    await startReading(page, MOCK_SNIPE_FLAKY_TOKEN);
    await expect(page.getByRole('heading', { name: 'The import stopped' })).toBeVisible(LONG);
    await expect(page.getByTestId('snipeit-error')).toContainText('did not answer in time');
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('button', { name: 'Run the dry run' })).toBeVisible(LONG);
  });
});

for (const account of [MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.manager]) {
  test.describe(`Snipe-IT import as ${account}`, () => {
    test.use({ session: account });
    test('gets the 403 screen', async ({ page }) => {
      await gotoApp(page, '/imports/snipeit');
      await expect(page.getByTestId('access-denied')).toBeVisible();
      await gotoApp(page, '/imports/snipeit/run');
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });
}
