import type { Page, TestInfo } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * 0.8.0 (plan decision 37, ED-88): the operator console's Prices page against the mock API: the price list per plan,
 * billing period and currency before tax, Add currency and an increase with the authenticator code (the 30-day
 * notices), the currency of each paying country, the warnings, and the audit log.
 */
test.use({ session: 'none' });

async function signIn(page: Page) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
}

/** Review screenshots (1280 wide, light and dark) when `PW_SHOTS_DIR` is set; nothing otherwise. */
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  const scheme = info.project.use.colorScheme === 'dark' ? 'dark' : 'light';
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const mode of [scheme, scheme === 'dark' ? 'light' : 'dark'] as const) {
    await page.emulateMedia({ colorScheme: mode });
    await settled(page);
    await page.screenshot({ path: `${dir}/${name}-${mode}.png`, fullPage: true });
  }
  await page.emulateMedia({ colorScheme: scheme });
}

async function openPage(page: Page) {
  await signIn(page);
  await page.getByRole('link', { name: 'Prices' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Prices' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Price list' })).toBeVisible();
}

test('the price list: add a currency with the code, an increase with its notice, an exception; audited', async ({
  page,
}, info) => {
  await openPage(page);
  const table = page.getByRole('table', { name: 'Price list' });
  await expect(table.getByRole('row', { name: /INR/ })).toContainText('₹3,499');
  // Add currency: EUR, without Pro yearly
  await page.getByRole('button', { name: 'Add currency' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add a currency' });
  await dialog.getByLabel(/^Currency/).fill('eur');
  await dialog.getByLabel(/^Starter, monthly/).fill('39');
  await dialog.getByLabel(/^Starter, yearly/).fill('390');
  await dialog.getByLabel(/^Pro, monthly/).fill('119');
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Save prices' }).click();
  await expect(page.getByText('The prices were saved.').first()).toBeVisible();
  await expect(table.getByRole('row', { name: /EUR/ })).toContainText('€39');
  await expect(page.getByTestId('price-warnings')).toContainText('Pro, yearly has no price in EUR');
  // an increase in INR: the notices go out, existing subscriptions keep the old price for 30 days
  await page.getByRole('button', { name: 'Edit the prices in INR' }).click();
  dialog = page.getByRole('dialog', { name: 'Prices in INR' });
  await dialog.getByLabel(/^Starter, monthly/).fill('3999');
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Save prices' }).click();
  await expect(page.getByTestId('price-notices')).toContainText(
    'Starter, monthly: ₹3,499 to ₹3,999',
  );
  await expect(page.getByTestId('price-under-notice')).toContainText('Existing: ₹3,499 until');
  // Switzerland pays in EUR
  const countries = page.getByTestId('price-countries');
  await countries.getByRole('button', { name: 'Add exception' }).click();
  // 0.8.6 (AUDIT B.127): a country picker, searchable by the two-letter code
  await countries.getByRole('combobox', { name: 'Country of exception 1' }).fill('ch');
  await page.getByRole('option', { name: 'Switzerland (CH)' }).click();
  await countries.getByRole('combobox', { name: 'Currency of exception 1' }).click();
  await page.getByRole('option', { name: 'EUR' }).click();
  await countries.getByRole('button', { name: 'Save exceptions' }).click();
  await expect(page.getByText('The exceptions were saved.').first()).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'prices');
  // the dialog, for the review
  await page.getByRole('button', { name: 'Edit the prices in EUR' }).click();
  await expect(page.getByRole('dialog', { name: 'Prices in EUR' })).toBeVisible();
  // the dialog's opening animation over: axe would read its fading text as low contrast
  await settled(page);
  await page
    .getByRole('dialog', { name: 'Prices in EUR' })
    .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'prices-dialog');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  // the audit log names both changes
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('Changed the prices').first()).toBeVisible();
  await expect(page.getByText('Changed the currency of paying countries').first()).toBeVisible();
});
