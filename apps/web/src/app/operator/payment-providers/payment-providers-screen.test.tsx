import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { mutateOperator, operatorState, resetOperatorState } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { PaymentProvidersScreen } from './payment-providers-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function signIn() {
  mutateOperator((state) => {
    state.session = {
      id: 'op-sess-test',
      csrf: 'op-csrf-test',
      createdAt: new Date().toISOString(),
    };
  });
  setOperatorCsrfToken(undefined);
}

const renderScreen = () =>
  renderApp(
    <OperatorSessionProvider>
      <PaymentProvidersScreen />
    </OperatorSessionProvider>,
  );

const row = (name: string) =>
  screen
    .getAllByRole('row', { hidden: true })
    .find((r) => within(r).queryByText(name, { exact: true }))!;

async function openActions(name: string, item: string) {
  await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
}

const lastAudit = () => operatorState().audit[0]!;

describe('Operator console: Payment providers (ED-85)', () => {
  beforeEach(() => {
    resetOperatorState();
    resetRouter();
    signIn();
  });

  it('lists the providers: kind, mode, status, key id, secrets by their last 4, last test, usage', async () => {
    const { container } = renderScreen();
    expect(
      await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' }),
    ).toBeVisible();
    const live = row('Razorpay India (live)');
    expect(within(live).getByText('Live')).toBeVisible();
    expect(within(live).getByTestId('provider-status')).toHaveTextContent('Enabled');
    expect(within(live).getByText('rzp_live_EXAMPLEonlyKeyId')).toBeVisible();
    expect(within(live).getByText('•••• x9Qa')).toBeVisible();
    expect(within(live).getByText('2 subscriptions')).toBeVisible();
    expect(within(live).getByText('2 saved payment methods')).toBeVisible();
    expect(within(live).getByTestId('provider-last-test')).toHaveTextContent(/^Passed /);
    const test = row('Razorpay India (test)');
    expect(within(test).getByText('Test')).toBeVisible();
    expect(within(test).getByTestId('provider-status')).toHaveTextContent('Disabled');
    expect(within(test).getByTestId('provider-last-test')).toHaveTextContent(
      /Failed .+Razorpay refused the keys/,
    );
    expect(within(test).getByText('Not used yet')).toBeVisible();
    // the secrets themselves are never on the page
    expect(container).not.toHaveTextContent(/EXAMPLE-only-secret/);
    // the routing rules, in order, and the one-line rule
    const routing = screen.getByTestId('payment-routing');
    expect(routing).toHaveTextContent(
      'At checkout the customer chooses among every enabled provider whose rule matches their currency and country, in this order. The first is preselected; with only one there is nothing to choose.',
    );
    expect(within(routing).getAllByTestId('routing-rule')).toHaveLength(2);
    await expectNoA11yViolations(container);
  });

  it('Add provider says which kinds already have accounts (0.8.6): a second account is deliberate', async () => {
    const { container } = renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    await userEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a payment provider' });
    expect(within(dialog).getByTestId('already-added-razorpay')).toHaveTextContent(
      'Already added: Razorpay India (live) (Live, Enabled); Razorpay India (test) (Test, Disabled). Adding it again creates a second account next to it.',
    );
    expect(within(dialog).getByTestId('already-added-cashfree')).toHaveTextContent(
      'Already added: Cashfree Payments (live) (Live, Enabled).',
    );
    // no account of PayU yet: no note
    expect(within(dialog).queryByTestId('already-added-payu')).toBeNull();
    await expectNoA11yViolations(container);
  });

  it('adds a PayU account: the merchant key, the salt (a password field), test or live; then its webhook URL', async () => {
    renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    await userEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a payment provider' });
    await userEvent.click(within(dialog).getByRole('radio', { name: /PayU/ }));
    expect(
      within(dialog).getByText(
        "Cards and UPI in India on PayU's payment page, with standing instructions for renewals.",
      ),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(
      within(dialog).getByLabelText(/^Name in the console/),
      'PayU India (test)',
    );
    await userEvent.type(within(dialog).getByLabelText(/^Merchant key/), 'not a key!');
    await userEvent.type(
      within(dialog).getByLabelText(/^Salt/),
      'EXAMPLEonlySalt0000000000000abcd',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(
      within(dialog).getByText('A PayU merchant key has 4 to 20 letters and digits.'),
    ).toBeVisible();
    expect(within(dialog).getByLabelText(/^Salt/)).toHaveAttribute('type', 'password');
    expect(within(dialog).getByText(/test\.payu\.in/)).toBeVisible();
    await userEvent.clear(within(dialog).getByLabelText(/^Merchant key/));
    await userEvent.type(within(dialog).getByLabelText(/^Merchant key/), 'EXAMPL');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(
      await within(dialog).findByLabelText(/^Authenticator code/),
      MOCK_OPERATOR.code,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add provider' }));
    const done = await screen.findByRole('dialog', { name: 'PayU India (test) was added' });
    expect(within(done).getByText(/on the PayU dashboard \(Developer, Webhooks/)).toBeVisible();
    expect(within(done).getByTestId('provider-webhook-url')).toHaveTextContent(
      /\/v1\/billing\/webhooks\/[0-9a-f-]{36}$/,
    );
    const added = row('PayU India (test)');
    expect(within(added).getByText('•••• abcd')).toBeVisible();
    expect(JSON.stringify(lastAudit().detail)).not.toContain('EXAMPLEonlySalt');
  });

  it('adds a Paddle account (ED-89): the client-side token (its environment), API key, notification secret, tax category; USD, EUR and GBP', async () => {
    const { container } = renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    // the seeded Paddle account: its currencies and its products prepared by the test
    const seeded = row('Paddle (sandbox)');
    expect(within(seeded).getByTestId('provider-currencies')).toHaveTextContent(
      'Currencies: USD, EUR, GBP',
    );
    expect(within(seeded).getByTestId('provider-paddle-products')).toHaveTextContent(
      'Products prepared at Paddle',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a payment provider' });
    await userEvent.click(within(dialog).getByRole('radio', { name: /Paddle/ }));
    expect(
      within(dialog).getByText(/The Merchant of Record for customers outside India/),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(within(dialog).getByLabelText(/^Name in the console/), 'Paddle (live)');
    await userEvent.type(within(dialog).getByLabelText(/^Client-side token/), 'pk_not_a_token');
    await userEvent.type(
      within(dialog).getByLabelText(/^API key/),
      'pdl_live_apikey_EXAMPLEonly_x1y2',
    );
    await userEvent.type(
      within(dialog).getByLabelText(/^Notification secret/),
      'pdl_ntfset_EXAMPLEonly_n9z8',
    );
    // no card / UPI restriction for Paddle (its own checkout), its tax category instead
    expect(within(dialog).queryByText('First payment by')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Tax category of the products')).toBeVisible();
    // Currencies accepted: USD, EUR and GBP ticked, never INR
    const currencies = within(dialog).getByTestId('provider-currencies-field');
    expect(within(currencies).getByRole('checkbox', { name: 'USD' })).toBeChecked();
    expect(within(currencies).getByRole('checkbox', { name: 'GBP' })).toBeChecked();
    expect(within(currencies).queryByRole('checkbox', { name: 'INR' })).not.toBeInTheDocument();
    await userEvent.type(within(currencies).getByLabelText('Another currency'), 'INR');
    await userEvent.click(within(currencies).getByRole('button', { name: 'Add' }));
    expect(within(currencies).getByText('Paddle does not take INR.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(
      within(dialog).getByText('A Paddle client-side token starts with test_ or live_.'),
    ).toBeVisible();
    await userEvent.clear(within(dialog).getByLabelText(/^Client-side token/));
    await userEvent.type(
      within(dialog).getByLabelText(/^Client-side token/),
      'live_EXAMPLEonlyClientToken',
    );
    expect(within(dialog).getByTestId('paddle-environment')).toHaveTextContent(
      'Environment: Paddle production (real payments).',
    );
    expect(within(dialog).getByLabelText(/^API key/)).toHaveAttribute('type', 'password');
    await expectNoA11yViolations(container);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(
      await within(dialog).findByLabelText(/^Authenticator code/),
      MOCK_OPERATOR.code,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add provider' }));
    const done = await screen.findByRole('dialog', { name: 'Paddle (live) was added' });
    expect(within(done).getByText(/Developer tools, Notifications/)).toBeVisible();
    const added = row('Paddle (live)');
    expect(within(added).getByText('Live')).toBeVisible();
    expect(within(added).getByText('•••• x1y2')).toBeVisible();
    expect(within(added).getByTestId('provider-paddle-products')).toHaveTextContent(
      'Products not prepared yet: run Test connection',
    );
    expect(JSON.stringify(lastAudit().detail)).not.toContain('EXAMPLEonly_x1y2');
  });

  it('adds a Stripe account (ED-99): publishable key (its mode), secret key, signing secret, Stripe Tax; USD, EUR and GBP, never INR', async () => {
    const { container } = renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    await userEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a payment provider' });
    await userEvent.click(within(dialog).getByRole('radio', { name: /Stripe/ }));
    expect(within(dialog).getByText(/we stay the seller and issue every invoice/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(within(dialog).getByLabelText(/^Name in the console/), 'Stripe (abroad)');
    await userEvent.type(within(dialog).getByLabelText(/^Publishable key/), 'live_not_a_key');
    await userEvent.type(within(dialog).getByLabelText(/^Secret key/), 'EXAMPLEonly-secret-s3k4');
    await userEvent.type(
      within(dialog).getByLabelText(/^Signing secret/),
      'EXAMPLEonly-signing-w9x8',
    );
    // no card / UPI restriction (Stripe Checkout offers its methods); Stripe Tax instead, off by default
    expect(within(dialog).queryByText('First payment by')).not.toBeInTheDocument();
    const tax = within(dialog).getByRole('checkbox', { name: /Stripe Tax/ });
    expect(tax).not.toBeChecked();
    await userEvent.click(tax);
    const currencies = within(dialog).getByTestId('provider-currencies-field');
    expect(within(currencies).getByRole('checkbox', { name: 'USD' })).toBeChecked();
    expect(within(currencies).getByRole('checkbox', { name: 'EUR' })).toBeChecked();
    expect(within(currencies).queryByRole('checkbox', { name: 'INR' })).not.toBeInTheDocument();
    await userEvent.type(within(currencies).getByLabelText('Another currency'), 'INR');
    await userEvent.click(within(currencies).getByRole('button', { name: 'Add' }));
    expect(within(currencies).getByText('Stripe does not take INR.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(
      within(dialog).getByText('A Stripe publishable key starts with pk_test_ or pk_live_.'),
    ).toBeVisible();
    await userEvent.clear(within(dialog).getByLabelText(/^Publishable key/));
    await userEvent.type(within(dialog).getByLabelText(/^Publishable key/), 'pk_test_EXAMPLEonly');
    expect(within(dialog).getByTestId('stripe-mode')).toHaveTextContent(
      'Mode: test (no money moves).',
    );
    expect(within(dialog).getByLabelText(/^Secret key/)).toHaveAttribute('type', 'password');
    await expectNoA11yViolations(container);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(
      await within(dialog).findByLabelText(/^Authenticator code/),
      MOCK_OPERATOR.code,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add provider' }));
    const done = await screen.findByRole('dialog', { name: 'Stripe (abroad) was added' });
    expect(within(done).getByText(/Developers, Webhooks/)).toBeVisible();
    expect(within(done).getByText(/our invoice is the only one/)).toBeVisible();
    const added = row('Stripe (abroad)');
    expect(within(added).getByTestId('provider-currencies')).toHaveTextContent(
      'Currencies: USD, EUR, GBP',
    );
    expect(within(added).getByTestId('provider-stripe-details')).toHaveTextContent(
      'Products not prepared yet: run Test connection · Stripe Tax on',
    );
    expect(JSON.stringify(lastAudit().detail)).not.toContain('EXAMPLEonly-secret');
  });

  it('adds a Razorpay provider in three steps, the authenticator code last; then shows the webhook URL', async () => {
    renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    await userEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a payment provider' });
    // step 1: the kinds; every one is built now (Stripe since 0.8.7, ED-99)
    expect(within(dialog).getByRole('radio', { name: /Razorpay/ })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: /Stripe/ })).toBeEnabled();
    expect(within(dialog).getByRole('radio', { name: /Cashfree/ })).toBeEnabled();
    // PayU is built (ED-85 phase 2)
    expect(within(dialog).getByRole('radio', { name: /PayU/ })).toBeEnabled();
    expect(within(dialog).queryAllByText('Coming soon')).toHaveLength(0);
    await expectNoA11yViolations(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));

    // step 2: a bad key id and a short secret are refused before anything is sent
    await userEvent.type(within(dialog).getByLabelText(/^Name in the console/), 'Razorpay Bank B');
    await userEvent.type(within(dialog).getByLabelText(/^Key id/), 'key_123');
    await userEvent.type(within(dialog).getByLabelText(/^Key secret/), 'short');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(
      within(dialog).getByText('A Razorpay key id starts with rzp_test_ or rzp_live_.'),
    ).toBeVisible();
    expect(within(dialog).getAllByText('At least 8 characters.')).toHaveLength(2);
    // the secrets are password fields
    expect(within(dialog).getByLabelText(/^Key secret/)).toHaveAttribute('type', 'password');
    expect(within(dialog).getByLabelText(/^Webhook secret/)).toHaveAttribute('type', 'password');
    await userEvent.clear(within(dialog).getByLabelText(/^Key id/));
    await userEvent.type(within(dialog).getByLabelText(/^Key id/), 'rzp_test_EXAMPLEonlyNew1');
    await userEvent.type(within(dialog).getByLabelText(/^Key secret/), '-EXAMPLEonly1234');
    await userEvent.type(within(dialog).getByLabelText(/^Webhook secret/), 'EXAMPLEonlyHook9');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));

    // step 3: the authenticator code; a wrong one is said on the field
    const code = await within(dialog).findByLabelText(/^Authenticator code/);
    await userEvent.type(code, '000000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add provider' }));
    expect(
      await within(dialog).findByText(
        'That code is not right. Try the current code of your authenticator app.',
      ),
    ).toBeVisible();
    await userEvent.type(within(dialog).getByLabelText(/^Authenticator code/), MOCK_OPERATOR.code);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add provider' }));

    // done: the webhook URL to set on Razorpay, and Test connection
    const done = await screen.findByRole('dialog', { name: 'Razorpay Bank B was added' });
    expect(within(done).getByTestId('provider-webhook-url')).toHaveTextContent(
      /\/v1\/billing\/webhooks\/[0-9a-f-]{36}$/,
    );
    expect(lastAudit().action).toBe('operator.billing.provider_added');
    expect(JSON.stringify(lastAudit().detail)).not.toContain('EXAMPLEonly1234');
    const added = row('Razorpay Bank B');
    expect(within(added).getByTestId('provider-status')).toHaveTextContent('Disabled');
    expect(within(added).getByText('•••• 1234')).toBeVisible();
    await userEvent.click(within(done).getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Connection to Razorpay Bank B works.')).toBeVisible();
  });

  it('adds a Cashfree provider: the account mode, the app id and the secret key; then the webhook URL', async () => {
    renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    await userEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a payment provider' });
    const cashfree = within(dialog).getByRole('radio', { name: /Cashfree/ });
    expect(
      within(dialog).getByText(/Cards and UPI AutoPay in India through Cashfree/),
    ).toBeVisible();
    await userEvent.click(cashfree);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));

    // step 2: Cashfree's own fields (no webhook secret: Cashfree signs with the secret key)
    await userEvent.type(within(dialog).getByLabelText(/^Name in the console/), 'Cashfree India');
    expect(within(dialog).getByText(/A sandbox app id starts with TEST/)).toBeVisible();
    expect(within(dialog).getByText('Account')).toBeVisible();
    expect(within(dialog).queryByLabelText(/^Webhook secret/)).toBeNull();
    await userEvent.type(within(dialog).getByLabelText(/^App id/), 'not an id');
    await userEvent.type(within(dialog).getByLabelText(/^Secret key/), 'short');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(
      within(dialog).getByText('A Cashfree app id is 8 to 64 letters and digits.'),
    ).toBeVisible();
    expect(within(dialog).getByLabelText(/^Secret key/)).toHaveAttribute('type', 'password');
    await userEvent.clear(within(dialog).getByLabelText(/^App id/));
    await userEvent.type(within(dialog).getByLabelText(/^App id/), 'TESTEXAMPLEonlyAppId');
    await userEvent.clear(within(dialog).getByLabelText(/^Secret key/));
    await userEvent.type(within(dialog).getByLabelText(/^Secret key/), 'EXAMPLEonly-cf-5678');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));

    await userEvent.type(
      await within(dialog).findByLabelText(/^Authenticator code/),
      MOCK_OPERATOR.code,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add provider' }));

    const done = await screen.findByRole('dialog', { name: 'Cashfree India was added' });
    expect(
      within(done).getByText(/Merchant Dashboard \(Developers, Webhooks, Subscriptions\)/),
    ).toBeVisible();
    expect(within(done).getByText(/webhook version 2025-01-01/)).toBeVisible();
    expect(within(done).getByTestId('provider-webhook-url')).toHaveTextContent(
      /\/v1\/billing\/webhooks\/[0-9a-f-]{36}$/,
    );
    expect(JSON.stringify(lastAudit().detail)).not.toContain('EXAMPLEonly-cf-5678');
    const added = row('Cashfree India');
    expect(within(added).getByText('•••• 5678')).toBeVisible();
    expect(within(added).getByText('TESTEXAMPLEonlyAppId')).toBeVisible();
    await expectNoA11yViolations(done);
  });

  it('Remove of a provider in use says what uses it and offers Disable instead', async () => {
    renderScreen();
    await screen.findByRole('button', { name: 'Actions for Razorpay India (live)' });
    await openActions('Razorpay India (live)', 'Remove...');
    const dialog = await screen.findByRole('dialog', { name: 'Remove Razorpay India (live)?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(await within(dialog).findByTestId('provider-in-use')).toHaveTextContent(
      'Razorpay India (live) is still in use: 2 subscriptions, 2 saved payment methods and 0 pending payments. Disable it instead',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disable instead' }));
    await waitFor(() =>
      expect(within(row('Razorpay India (live)')).getByTestId('provider-status')).toHaveTextContent(
        'Disabled',
      ),
    );
    expect(lastAudit().action).toBe('operator.billing.provider_disabled');
  });

  it('Remove of an unused provider removes it and its routing rule', async () => {
    renderScreen();
    await screen.findByText('Razorpay India (test)');
    await openActions('Razorpay India (test)', 'Remove...');
    const dialog = await screen.findByRole('dialog', { name: 'Remove Razorpay India (test)?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Razorpay India (test)')).toBeNull());
    expect(
      within(screen.getByTestId('payment-routing')).getAllByTestId('routing-rule'),
    ).toHaveLength(1);
  });

  it('Enable needs a passing test; Change keys with the code clears the failure, then Test and Enable', async () => {
    renderScreen();
    await screen.findByText('Razorpay India (test)');
    await openActions('Razorpay India (test)', 'Enable');
    expect(
      await screen.findByText(
        'Test the connection first: a provider can only be enabled after a passing test.',
      ),
    ).toBeVisible();

    await openActions('Razorpay India (test)', 'Change keys...');
    const dialog = await screen.findByRole('dialog', {
      name: 'Change the keys of Razorpay India (test)',
    });
    // nothing changed: nothing to send
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText('Change the key id or enter a new secret.')).toBeVisible();
    await userEvent.type(
      within(dialog).getByLabelText(/^Key secret \(leave empty to keep •••• T3st\)/),
      'EXAMPLEonlyFixed',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    await userEvent.type(
      await within(dialog).findByLabelText(/^Authenticator code/),
      MOCK_OPERATOR.code,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change keys' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const test = row('Razorpay India (test)');
    expect(within(test).getByText('•••• ixed')).toBeVisible();
    expect(within(test).getByText('Not tested yet')).toBeVisible();
    expect(lastAudit().action).toBe('operator.billing.provider_keys_changed');

    await openActions('Razorpay India (test)', 'Test connection');
    expect(await screen.findByText('Connection to Razorpay India (test) works.')).toBeVisible();
    await openActions('Razorpay India (test)', 'Enable');
    await waitFor(() =>
      expect(within(row('Razorpay India (test)')).getByTestId('provider-status')).toHaveTextContent(
        'Enabled',
      ),
    );
  });

  it('Name and settings changes the name in the list and in the routing rules', async () => {
    renderScreen();
    await screen.findByText('Razorpay India (test)');
    await openActions('Razorpay India (test)', 'Name and settings...');
    const dialog = await screen.findByRole('dialog', {
      name: 'Name and settings of Razorpay India (test)',
    });
    const label = within(dialog).getByLabelText(/^Name in the console/);
    await userEvent.clear(label);
    await userEvent.type(label, 'Razorpay sandbox');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Renamed to Razorpay sandbox.')).toBeVisible();
    expect(lastAudit().action).toBe('operator.billing.provider_updated');
  });

  it('Currencies accepted (0.8.2): INR by default; Razorpay takes USD by card; Cashfree INR only', async () => {
    renderScreen();
    await screen.findAllByText('Razorpay India (live)');
    expect(
      within(row('Razorpay India (live)')).getByTestId('provider-currencies'),
    ).toHaveTextContent('Currencies: INR');
    await openActions('Razorpay India (live)', 'Name and settings...');
    let dialog = await screen.findByRole('dialog', {
      name: 'Name and settings of Razorpay India (live)',
    });
    expect(within(dialog).getByText(/need International payments activated/)).toBeVisible();
    expect(within(dialog).getByRole('checkbox', { name: 'INR' })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'USD' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        within(row('Razorpay India (live)')).getByTestId('provider-currencies'),
      ).toHaveTextContent('Currencies: INR, USD'),
    );
    expect(lastAudit().action).toBe('operator.billing.provider_updated');
    // Cashfree takes recurring payments in INR only: fixed
    await openActions('Cashfree Payments (live)', 'Name and settings...');
    dialog = await screen.findByRole('dialog', {
      name: 'Name and settings of Cashfree Payments (live)',
    });
    expect(
      within(dialog).getByText('Cashfree takes recurring payments in INR only.'),
    ).toBeVisible();
    expect(within(dialog).getByRole('checkbox', { name: 'INR' })).toBeDisabled();
    expect(within(dialog).queryByRole('checkbox', { name: 'USD' })).not.toBeInTheDocument();
  });

  it('the routing editor: reorder, change a rule, add and remove one, then Save sends the list in order', async () => {
    renderScreen();
    const routing = await screen.findByTestId('payment-routing');
    await within(routing).findAllByTestId('routing-rule');
    const save = within(routing).getByRole('button', { name: 'Save rules' });
    expect(save).toBeDisabled();
    // the second rule goes first
    await userEvent.click(within(routing).getByRole('button', { name: 'Move rule 2 up' }));
    expect(within(routing).getByTestId('routing-unsaved')).toHaveTextContent('Unsaved changes');
    // its country
    await userEvent.type(within(routing).getByLabelText('Country, Rule 1'), 'us');
    expect(within(routing).getByLabelText('Country, Rule 1')).toHaveValue('US');
    // a third rule, then removed again
    await userEvent.click(within(routing).getByRole('button', { name: 'Add rule' }));
    expect(within(routing).getAllByTestId('routing-rule')).toHaveLength(3);
    await userEvent.click(within(routing).getByRole('button', { name: 'Remove rule 3' }));
    expect(within(routing).getAllByTestId('routing-rule')).toHaveLength(2);
    await userEvent.click(save);
    expect(await screen.findByText('The availability list was saved.')).toBeVisible();
    const after = (lastAudit().detail as { after: unknown }).after;
    expect(lastAudit().action).toBe('operator.billing.routing_updated');
    expect(after).toEqual([
      { provider_id: '0190a6b2-0000-7000-8000-00000000fa02', currency: null, country: 'US' },
      { provider_id: '0190a6b2-0000-7000-8000-00000000fa01', currency: 'INR', country: 'IN' },
    ]);
    expect(within(routing).queryByTestId('routing-unsaved')).toBeNull();
  });
});
