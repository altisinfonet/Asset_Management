import type { Page, TestInfo } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * ED-85: the operator console's Payment providers page against the mock API: the providers (secrets by their
 * last 4 characters only), Add provider in three steps with the authenticator code, Remove of a provider in use,
 * Test and Enable, and the routing rules.
 */
test.use({ session: 'none' });

async function signIn(page: Page) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in' }).click();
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
    await page.screenshot({ path: `${dir}/${name}-${mode}.png` });
  }
  await page.emulateMedia({ colorScheme: scheme });
}

const row = (page: Page, name: string) =>
  page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });

async function openPage(page: Page) {
  await signIn(page);
  await page.getByRole('link', { name: 'Payment providers' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Payment providers' })).toBeVisible();
  await expect(row(page, 'Razorpay India (live)')).toBeVisible();
}

test('lists the providers and the routing rules, with no secret on the page', async ({ page }) => {
  await openPage(page);
  const live = row(page, 'Razorpay India (live)');
  await expect(live.getByTestId('provider-status')).toHaveText('Enabled');
  await expect(live.getByText('•••• x9Qa')).toBeVisible();
  await expect(live.getByText('2 subscriptions')).toBeVisible();
  const test = row(page, 'Razorpay India (test)');
  await expect(test.getByTestId('provider-status')).toHaveText('Disabled');
  await expect(test.getByTestId('provider-last-test')).toContainText('Failed');
  const routing = page.getByTestId('payment-routing');
  await expect(routing).toContainText(
    'A new checkout goes through the first enabled provider whose currency and country match; the customer never chooses.',
  );
  await expect(routing.getByTestId('routing-rule')).toHaveCount(2);
  await settled(page);
  expect(await violations(page)).toEqual([]);
});

test('Add provider: the kind, the keys, the authenticator code; then the webhook URL and Test connection', async ({
  page,
}) => {
  await openPage(page);
  await page.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment provider' });
  await expect(dialog.getByRole('radio', { name: /Stripe/ })).toBeDisabled();
  await expect(dialog.getByText('Coming soon')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Name in the console/).fill('Razorpay Bank B');
  await dialog.getByLabel(/^Key id/).fill('rzp_test_EXAMPLEonlyNew1');
  await dialog.getByLabel(/^Key secret/).fill('EXAMPLEonly-secret-1234');
  await dialog.getByLabel(/^Webhook secret/).fill('EXAMPLEonly-hook-5678');
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Add provider' }).click();
  const done = page.getByRole('dialog', { name: 'Razorpay Bank B was added' });
  await expect(done.getByTestId('provider-webhook-url')).toContainText('/v1/billing/webhooks/');
  await done.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Connection to Razorpay Bank B works.').first()).toBeVisible();
  const added = row(page, 'Razorpay Bank B');
  await expect(added.getByText('•••• 1234')).toBeVisible();
  await added.getByRole('button', { name: 'Actions for Razorpay Bank B' }).click();
  await page.getByRole('menuitem', { name: 'Enable' }).click();
  await expect(added.getByTestId('provider-status')).toHaveText('Enabled');
  // the secrets never come back
  await expect(page.getByText('EXAMPLEonly-secret-1234')).toHaveCount(0);
});

test('Add provider: PayU with its merchant key, salt and mode (ED-85 phase 2)', async ({
  page,
}, info) => {
  await openPage(page);
  await page.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment provider' });
  await dialog.getByRole('radio', { name: /PayU/ }).check();
  await expect(
    dialog.getByText(
      "Cards and UPI in India on PayU's payment page, with standing instructions for renewals.",
    ),
  ).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'payu-add-kind');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Name in the console/).fill('PayU India (test)');
  await dialog.getByLabel(/^Merchant key/).fill('EXAMPL');
  await dialog.getByLabel(/^Salt/).fill('EXAMPLEonlySalt0000000000000abcd');
  await expect(dialog.getByLabel(/^Salt/)).toHaveAttribute('type', 'password');
  await expect(dialog.getByText(/test\.payu\.in/)).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'payu-add-keys');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Add provider' }).click();
  const done = page.getByRole('dialog', { name: 'PayU India (test) was added' });
  await expect(done.getByText(/on the PayU dashboard \(Developer, Webhooks/)).toBeVisible();
  await expect(done.getByTestId('provider-webhook-url')).toContainText('/v1/billing/webhooks/');
  await shot(page, info, 'payu-add-done');
  await done.getByRole('button', { name: 'Done' }).click();
  await expect(row(page, 'PayU India (test)').getByText('•••• abcd')).toBeVisible();
  await expect(page.getByText('EXAMPLEonlySalt0000000000000abcd')).toHaveCount(0);
});

test('Add provider: Cashfree with its account mode, app id and secret key (ED-85, 0.7.1)', async ({
  page,
}) => {
  await openPage(page);
  await page.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment provider' });
  const cashfree = dialog.getByRole('radio', { name: /Cashfree/ });
  await expect(cashfree).toBeEnabled();
  await cashfree.check();
  await settled(page);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Name in the console/).fill('Cashfree India');
  await expect(dialog.getByText(/A sandbox app id starts with TEST/)).toBeVisible();
  await expect(dialog.getByLabel(/^Webhook secret/)).toHaveCount(0);
  await dialog.getByLabel(/^App id/).fill('TESTEXAMPLEonlyAppId');
  await dialog.getByLabel(/^Secret key/).fill('EXAMPLEonly-cf-5678');
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Add provider' }).click();
  const done = page.getByRole('dialog', { name: 'Cashfree India was added' });
  await expect(done.getByTestId('provider-webhook-url')).toContainText('/v1/billing/webhooks/');
  await expect(done.getByText(/webhook version 2025-01-01/)).toBeVisible();
  await settled(page);
  await done.getByRole('button', { name: 'Done' }).click();
  const added = row(page, 'Cashfree India');
  await expect(added.getByText('•••• 5678')).toBeVisible();
  await expect(page.getByText('EXAMPLEonly-cf-5678')).toHaveCount(0);
});

test('Remove of a provider in use says what uses it and advises Disable', async ({ page }) => {
  await openPage(page);
  await page.getByRole('button', { name: 'Actions for Razorpay India (live)' }).click();
  await page.getByRole('menuitem', { name: 'Remove...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Razorpay India (live)?' });
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(dialog.getByTestId('provider-in-use')).toContainText(
    'still in use: 2 subscriptions, 2 saved payment methods and 0 pending payments. Disable it instead',
  );
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Disable instead' }).click();
  await expect(row(page, 'Razorpay India (live)').getByTestId('provider-status')).toHaveText(
    'Disabled',
  );
});

test('the routing rules: reorder and save; the audit log names the change', async ({ page }) => {
  await openPage(page);
  const routing = page.getByTestId('payment-routing');
  await routing.getByRole('button', { name: 'Move rule 2 up' }).click();
  await routing.getByLabel('Country, Rule 1').fill('us');
  await routing.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByText('The routing rules were saved.').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('payment-routing').getByLabel('Country, Rule 1')).toHaveValue('US');
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('Changed the payment routing rules').first()).toBeVisible();
});
