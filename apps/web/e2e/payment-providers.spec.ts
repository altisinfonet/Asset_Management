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
    'At checkout the customer chooses among every enabled provider whose rule matches their currency and country, in this order. The first is preselected; with only one there is nothing to choose.',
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
  // ED-99 (0.8.7): Stripe can be added now; no kind is "Coming soon" any more
  await expect(dialog.getByRole('radio', { name: /Stripe/ })).toBeEnabled();
  await expect(dialog.getByText('Coming soon')).toHaveCount(0);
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

test('Add provider: Paddle, the Merchant of Record outside India (ED-89): token, API key, notification secret, tax category', async ({
  page,
}, info) => {
  await openPage(page);
  // the seeded Paddle account: its currencies and its products prepared
  const seeded = row(page, 'Paddle (sandbox)');
  await expect(seeded.getByTestId('provider-currencies')).toHaveText('Currencies: USD, EUR, GBP');
  await expect(seeded.getByTestId('provider-paddle-products')).toHaveText(
    'Products prepared at Paddle',
  );
  await page.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment provider' });
  await dialog.getByRole('radio', { name: /Paddle/ }).check();
  await expect(
    dialog.getByText(/The Merchant of Record for customers outside India/),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Name in the console/).fill('Paddle (live)');
  await dialog.getByLabel(/^Client-side token/).fill('live_EXAMPLEonlyClientToken');
  await dialog.getByLabel(/^API key/).fill('pdl_live_apikey_EXAMPLEonly_x1y2');
  await dialog.getByLabel(/^Notification secret/).fill('pdl_ntfset_EXAMPLEonly_n9z8');
  await expect(dialog.getByTestId('paddle-environment')).toHaveText(
    'Environment: Paddle production (real payments).',
  );
  await expect(dialog.getByLabel(/^API key/)).toHaveAttribute('type', 'password');
  const currencies = dialog.getByTestId('provider-currencies-field');
  await expect(currencies.getByRole('checkbox', { name: 'USD' })).toBeChecked();
  await expect(currencies.getByRole('checkbox', { name: 'INR' })).toHaveCount(0);
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'paddle-add-keys');
  const paddleDir = process.env.PADDLE_SHOTS_DIR;
  if (paddleDir) {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.emulateMedia({ colorScheme: 'light' });
    await settled(page);
    await page.screenshot({ path: `${paddleDir}/add-provider-paddle.png` });
  }
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Add provider' }).click();
  const done = page.getByRole('dialog', { name: 'Paddle (live) was added' });
  await expect(done.getByText(/Developer tools, Notifications/)).toBeVisible();
  await done.getByRole('button', { name: 'Done' }).click();
  const added = row(page, 'Paddle (live)');
  await expect(added.getByText('•••• x1y2')).toBeVisible();
  await expect(added.getByTestId('provider-paddle-products')).toHaveText(
    'Products not prepared yet: run Test connection',
  );
  await expect(page.getByText('pdl_live_apikey_EXAMPLEonly_x1y2')).toHaveCount(0);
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
  await expect(page.getByText('The availability list was saved.').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('payment-routing').getByLabel('Country, Rule 1')).toHaveValue('US');
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(
    page.getByText('Changed where the payment providers are offered').first(),
  ).toBeVisible();
});

test('0.7.2 / 0.8.0: the availability list warns as it is edited (a disabled provider, a currency without prices, INR only in IN, a rule that adds nothing); Save still works', async ({
  page,
}, info) => {
  await openPage(page);
  const routing = page.getByTestId('payment-routing');
  const rules = routing.getByTestId('routing-rule');
  // the seed: rule 2 names the disabled test provider; INR is then taken only in India
  await expect(rules.nth(0).getByTestId('routing-rule-warnings')).toHaveCount(0);
  await expect(rules.nth(1).getByTestId('routing-rule-warnings')).toContainText(
    'Skipped: Razorpay India (test) is disabled',
  );
  await expect(routing.getByTestId('routing-warnings')).toContainText(
    'Providers are offered for INR only in IN',
  );
  // a rule for USD: no prices in it
  await routing.getByRole('button', { name: 'Add rule' }).click();
  await routing.getByRole('combobox', { name: 'Currency, Rule 3' }).click();
  await page.getByRole('option', { name: 'USD' }).click();
  await expect(rules.nth(2).getByTestId('routing-rule-warnings')).toContainText(
    'Never used: there are no prices in USD',
  );
  // the same provider for INR in India again, below rule 1: it adds nothing
  await routing.getByRole('button', { name: 'Add rule' }).click();
  await routing.getByRole('combobox', { name: 'Currency, Rule 4' }).click();
  await page.getByRole('option', { name: 'INR' }).click();
  await routing.getByLabel('Country, Rule 4').fill('in');
  await expect(rules.nth(3).getByTestId('routing-rule-warnings')).toContainText(
    'Adds nothing: rule 1 above it already offers this provider for every checkout this rule matches.',
  );
  await expect(routing.getByRole('button', { name: 'Save rules' })).toBeEnabled();
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'routing-warnings');
  await routing.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByText('The availability list was saved.').first()).toBeVisible();
});

test('0.8.0: the availability list offers every matching provider in order; the preview shows what a customer sees', async ({
  page,
}, info) => {
  await openPage(page);
  const routing = page.getByTestId('payment-routing');
  await expect(
    routing.getByRole('heading', { name: 'Where each provider is offered' }),
  ).toBeVisible();
  const preview = routing.getByTestId('routing-preview');
  // the seed: only Razorpay live is offered in India for INR
  await expect(preview.getByTestId('routing-preview-list')).toHaveText(
    'Razorpay India (live) (preselected)',
  );
  // Cashfree for INR in every country, below: offered second
  await routing.getByRole('button', { name: 'Add rule' }).click();
  await routing.getByRole('combobox', { name: 'Provider, Rule 3' }).click();
  await page.getByRole('option', { name: 'Cashfree Payments (live)' }).click();
  await routing.getByRole('combobox', { name: 'Currency, Rule 3' }).click();
  await page.getByRole('option', { name: 'INR' }).click();
  await expect(preview.getByTestId('routing-preview-list').getByRole('listitem')).toHaveText([
    'Razorpay India (live) (preselected)',
    'Cashfree Payments (live)',
  ]);
  // a customer elsewhere: Cashfree only
  await preview.getByLabel('Paying country').fill('np');
  await expect(preview.getByTestId('routing-preview-list')).toHaveText(
    'Cashfree Payments (live) (preselected)',
  );
  await preview.getByLabel('Paying country').fill('in');
  await expect(routing.getByTestId('routing-warnings')).toHaveCount(0);
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'availability-list');
  await routing.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByText('The availability list was saved.').first()).toBeVisible();
});

test('0.7.2: Payments... and Refund...: partial, with a reason and the authenticator code; a credit note follows', async ({
  page,
}, info) => {
  await signIn(page);
  await page.getByRole('button', { name: 'Actions for Acme Schools' }).click();
  await page.getByRole('menuitem', { name: 'Payments...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Payments of Acme Schools' });
  // two paid payments and (0.8.3) one refused for the customer's location, with its evidence
  await expect(dialog.getByTestId('operator-payment')).toHaveCount(3);
  await expect(dialog.getByTestId('operator-refund')).toContainText('CN/2627/00003');
  await expect(dialog.getByTestId('operator-payment-refused')).toHaveText('Refused: location');
  await expect(dialog.getByTestId('operator-payment-location').last()).toContainText(
    'Location: billing United States, IP United States, card India. Decided: India (card_india).',
  );
  await dialog
    .getByRole('button', { name: /Refund the payment/ })
    .first()
    .click();
  // the dialog's title now names the refund
  const form = page.getByRole('dialog').getByTestId('refund-form');
  await form.getByLabel('Part of it').check();
  await form.getByLabel(/^Amount/).fill('1750');
  await form.getByLabel(/^Reason/).fill('Charged twice by mistake.');
  await form.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  expect(await violations(page)).toEqual([]);
  await shot(page, info, 'refund-dialog');
  await form.getByRole('button', { name: /Refund ₹1,750/ }).click();
  await expect(page.getByText(/Refunded ₹1,750\. Credit note CN\/2627\//).first()).toBeVisible();
  await expect(
    page.getByRole('dialog').getByTestId('operator-payment-refunded').first(),
  ).toContainText('₹1,750 refunded');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('Refunded a payment').first()).toBeVisible();
});
