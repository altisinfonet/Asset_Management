import type { Page } from '@playwright/test';
import { LANGUAGES } from '@assettracker/schemas';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';
import { choose, pick, readyAsset } from './m2-helpers';

/**
 * The receiver's confirmation (V1.1-6, ED-109) against the mock API: the organisation asks always, a check-out to a
 * person is confirmed on the staff member's screen, and the asset page, History and the list filter say so.
 */

test('asks the receiver, who confirms on this screen', async ({ page }) => {
  await gotoApp(page, '/settings/organisation');
  await page.getByRole('radio', { name: 'Always' }).check();
  await page.getByRole('button', { name: 'Save defaults' }).click();
  await expect(page.getByText('Loan defaults saved.').first()).toBeVisible();

  const asset = await readyAsset(page);
  await page.goto(`/assets/view?id=${asset.id}`);
  await page.getByRole('button', { name: 'Check out', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await pick(page, dialog.getByRole('combobox', { name: /Person/ }), 'Maria', /Maria Reyes/);
  await expect(dialog.getByRole('checkbox', { name: 'Ask Maria Reyes to confirm' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Check out', exact: true }).click();
  // the undo of the check-out is offered while the dialog stays
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await settled(page);
  await page.getByRole('link', { name: 'Let Maria Reyes confirm now' }).click();

  await expect(
    page.getByRole('heading', { name: `Alice Owner is giving you ${asset.asset_tag}` }),
  ).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await page.getByRole('checkbox', { name: `I received ${asset.asset_tag}` }).check();
  await page.getByRole('textbox', { name: 'Your name' }).fill('Maria Reyes');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the asset' }).click();

  await expect(page.getByTestId('receipt-status')).toContainText(
    "Confirmed by Maria Reyes (on Alice Owner's screen)",
  );
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(
    page.getByRole('list', { name: 'History' }).getByText('Receipt confirmed, on the spot (web)'),
  ).toBeVisible();
});

test('filters the list by the confirmation', async ({ page }) => {
  await gotoApp(page, '/assets');
  await choose(page, page.getByRole('combobox', { name: 'Confirmation' }), 'Waiting');
  await expect(page).toHaveURL(/confirmation=waiting/);
  // the seed has one hand-over that waits
  await expect(page.getByRole('row')).toHaveCount(2);
  await choose(page, page.getByRole('combobox', { name: 'Confirmation' }), 'Reported as not right');
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('row').nth(1).getByRole('link').first().click();
  await expect(page.getByTestId('receipt-status')).toContainText('The charger is missing.');
});

/** The mock's language state: Arabic offered, the owner reading it. */
async function seedArabic(page: Page): Promise<void> {
  const switches = Object.fromEntries(
    LANGUAGES.map((l) => [
      l.code,
      { available: l.code === 'en' || l.code === 'ar', beta: l.code !== 'en', updated_at: null },
    ]),
  );
  await page.addInitScript(
    (state) => {
      try {
        window.localStorage.setItem('at-mock-languages', JSON.stringify(state));
      } catch {
        // storage unavailable
      }
    },
    {
      switches,
      organisations: {},
      people: { [MOCK_ACCOUNTS.owner.toLowerCase()]: { language: 'ar', locale: 'ar-AE' } },
    },
  );
}

test('the hand-over screen is right to left in Arabic', async ({ page }) => {
  await seedArabic(page);
  await gotoApp(page, '/assets?confirmation=waiting');
  await page.getByRole('row').nth(1).getByRole('link').first().click();
  await page.getByTestId('receipt-status').getByRole('link').click();
  await expect(page).toHaveURL(/hand-over/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('main').getByRole('textbox')).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);
});
