import type { Page } from '@playwright/test';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * 0.8.2: Settings > Plan and billing for payers outside India, against the mock API: which currency and why, the tax
 * sentence by situation (GST only on INR prices), UPI AutoPay only in INR, the Billing details' GST rule, and no
 * payment option when no provider takes the payer's currency.
 */

/** The mock organisation's plan (`at-mock-plan`), set before the app loads. */
async function mockPlan(page: Page, value: Record<string, unknown>): Promise<void> {
  await page.addInitScript((v) => {
    try {
      if (!window.localStorage.getItem('at-mock-plan')) {
        window.localStorage.setItem('at-mock-plan', JSON.stringify(v));
      }
    } catch {
      // storage unavailable
    }
  }, value);
}

/** Review screenshots (1280 wide, light) when `PW_SHOTS_DIR` is set; nothing otherwise. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const USD_PRICES = {
  starter: { monthly: 10000, yearly: 100000 },
  pro: { monthly: 30000, yearly: 300000 },
};

test.describe('Plan and billing outside India (0.8.2)', () => {
  test('INR in India: why INR, the GST sentence, card or UPI AutoPay', async ({ page }) => {
    await mockPlan(page, { plan: { key: 'free', provider: 'razorpay', assetsInUse: 10 } });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-currency-reason')).toHaveText(
      'Prices in INR because your billing country is India. Change it in Billing details.',
    );
    await expect(page.getByTestId('plan-gst-note')).toHaveText(
      'Prices are before GST; 18% GST is added.',
    );
    await expect(page.getByTestId('payment-method-choice')).toBeVisible();
    await expect(page.getByTestId('payment-method-upi')).toBeVisible();
    await expect(page.getByTestId('billing-export-note')).toHaveCount(0);
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'plan-inr');
  });

  test('USD for a billing country in the United States: why, before tax, card only, the GST rule in Billing details', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'free',
        provider: 'razorpay',
        assetsInUse: 10,
        currency: 'USD',
        razorpayPrices: USD_PRICES,
      },
      billing: {
        legal_name: 'Hillside Academy Inc',
        address_line1: '1 Market Street',
        address_line2: null,
        city: 'San Francisco',
        postal_code: '94105',
        state_code: null,
        country: 'US',
        gstin: null,
        region: 'CA',
        tax_id_type: null,
        tax_id: null,
        email: 'accounts@hillside.example.org',
        phone: '+14155550100',
        updated_at: '2026-12-01T09:00:00.000Z',
      },
    });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-currency-reason')).toHaveText(
      'Prices in USD because your billing country is United States. Change it in Billing details.',
    );
    const note = page.getByTestId('plan-gst-note');
    await expect(note).toContainText('Prices are before tax.');
    await expect(note).not.toContainText('18% GST is added');
    await expect(page.getByTestId('plan-offer-starter').getByTestId('plan-offer-price')).toHaveText(
      '$100 a month',
    );
    await expect(page.getByTestId('plan-offer-starter').getByText('+ GST')).toHaveCount(0);
    // UPI AutoPay only in INR: no choice to make
    await expect(page.getByTestId('payment-method-choice')).toHaveCount(0);
    await expect(page.getByText('UPI AutoPay')).toHaveCount(0);
    // Billing details: the founder's GST rule, not "outside India no GST"
    await expect(page.getByTestId('billing-export-note')).toHaveText(
      'GST is added when you pay with a card or UPI from India. If you pay with a card issued outside India, the invoice is an export of services without GST. If you pay through Paddle, Paddle adds your local VAT or sales tax and issues the invoice.',
    );
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'plan-usd');
    // the checkout goes through by card
    await page.getByRole('button', { name: 'Upgrade to Starter' }).click();
    await expect(page.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
  });

  test('the INR fallback while USD has no prices; no payment option when no provider takes USD', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'free',
        provider: 'razorpay',
        assetsInUse: 10,
        currencyReason: 'fallback',
        payingCountry: 'US',
        wantedCurrency: 'USD',
      },
    });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-currency-reason')).toHaveText(
      'Prices in INR: prices in USD are not available yet.',
    );
    await expect(page.getByTestId('plan-gst-note')).toHaveText(
      'Prices are before GST; 18% GST is added. If you pay with a card issued outside India, the GST is refunded right after the payment.',
    );
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'plan-fallback');

    await page.evaluate(() =>
      window.localStorage.setItem(
        'at-mock-plan',
        JSON.stringify({
          plan: {
            key: 'free',
            provider: 'razorpay',
            assetsInUse: 10,
            currency: 'USD',
            payingCountry: 'US',
            noPaymentOption: true,
            razorpayPrices: { starter: { monthly: 10000, yearly: 100000 } },
          },
        }),
      ),
    );
    await page.reload();
    await expect(page.getByTestId('plan-no-payment-option')).toHaveText(
      'There is no way to pay in USD online yet. Contact us to change your plan.',
    );
    // the prices are shown, not bought
    await expect(page.getByTestId('plan-offer-starter').getByTestId('plan-offer-price')).toHaveText(
      '$100 a month',
    );
    await expect(page.getByRole('button', { name: /^(Upgrade to|Move to)/ })).toHaveCount(0);
    await shot(page, 'plan-no-payment-option');
  });
});

test.describe("Plan and billing: the customer's location (0.8.3)", () => {
  test('a USD payment with a card issued in India is refunded: why, and what to do', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'free',
        provider: 'razorpay',
        assetsInUse: 10,
        currency: 'USD',
        razorpayPrices: USD_PRICES,
        refuseLocation: 'card_issued_in_india',
      },
    });
    await gotoApp(page, '/settings/plan');
    await page.getByRole('button', { name: 'Upgrade to Starter' }).click();
    const notice = page.getByTestId('plan-location-refusal');
    await expect(notice).toContainText(
      'Your card was issued in India, so this plan is billed in India in rupees with GST. We refunded the payment in full. Set India as the billing country in Billing details and pay again.',
    );
    await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'plan-location-refused');
    // the notice stays after a reload
    await page.reload();
    await expect(page.getByTestId('plan-location-refusal')).toBeVisible();
  });

  test('a saved Indian card on a USD subscription: no automatic renewal, the banner says what to do', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'starter',
        payment: 'card',
        provider: 'razorpay',
        currency: 'USD',
        razorpayPrices: USD_PRICES,
        subscription: 'approval_required',
        locationAction: true,
      },
    });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-location-renewal')).toHaveText(
      'Your saved card was issued in India, so this plan does not renew in USD: in India it is billed in rupees with GST. Set India as the billing country in Billing details and choose your plan again, or approve the renewal with a card issued outside India.',
    );
    await expect(page.getByTestId('plan-approve-renewal')).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'plan-location-renewal');
  });
});

test.describe('Plan and billing through Paddle, the Merchant of Record (ED-89)', () => {
  const PADDLE = {
    provider: 'paddle',
    assetsInUse: 10,
    currency: 'USD',
    payingCountry: 'US',
    razorpayPrices: USD_PRICES,
  };

  /** MOCK DATA: billing details of a payer in the United States. */
  const US_BILLING = {
    legal_name: 'Riverside Academy Inc.',
    address_line1: '200 Main Street',
    address_line2: null,
    city: 'Springfield',
    postal_code: '62701',
    state_code: null,
    country: 'US',
    gstin: null,
    region: 'IL',
    tax_id_type: null,
    tax_id: null,
    email: 'accounts@riverside.example.org',
    phone: null,
    updated_at: '2026-12-01T10:00:00.000Z',
  };

  /** The light screenshots of the Paddle review (`PADDLE_SHOTS_DIR`), 1280 wide. */
  async function paddleShot(page: Page, name: string): Promise<void> {
    const dir = process.env.PADDLE_SHOTS_DIR;
    if (!dir) return;
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.emulateMedia({ colorScheme: 'light' });
    await settled(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  }

  test('a USD customer buys through Paddle: the tax note, the overlay, then billed by Paddle with its invoices', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', ...PADDLE }, billing: US_BILLING });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-gst-note')).toHaveText(
      'Prices are before tax. Paddle, our reseller for customers outside India, adds your local VAT or sales tax at checkout and issues the invoice.',
    );
    await expect(page.getByTestId('payment-method-choice')).toHaveCount(0);
    await page
      .getByTestId('plan-offer-starter')
      .getByRole('button', { name: /Upgrade/ })
      .click();
    await expect(page.getByTestId('plan-merchant-of-record')).toHaveText(
      'Billed by Paddle, our reseller outside India: Paddle renews the plan and issues the invoices with your local tax.',
    );
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await paddleShot(page, 'plan-usd-paddle');
    await page.getByRole('button', { name: 'Show invoices' }).click();
    const rows = page.getByTestId('plan-invoices').getByTestId('plan-invoice');
    await expect(rows).toHaveCount(2);
    await expect(rows.first().getByTestId('plan-invoice-issuer')).toHaveText('Issued by Paddle');
    await expect(rows.first()).toContainText('$120');
    await expect(rows.first()).toContainText('Local tax $20');
    await expect(page.getByTestId('plan-change-note')).toHaveText(
      'Changing plan changes your Paddle subscription at once; Paddle charges or credits the difference with the next renewal.',
    );
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await paddleShot(page, 'invoices-paddle');
    // its PDF downloads through our API like ours
    const download = page.waitForEvent('download');
    await rows
      .first()
      .getByRole('button', { name: /^Download .+ as a PDF$/ })
      .click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  });

  test('a failed renewal at Paddle: no Pay now, the link to update the payment method at Paddle', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'starter', subscription: 'payment_failed', ...PADDLE } });
    await gotoApp(page, '/settings/plan');
    const failed = page.getByTestId('plan-payment-failed');
    await expect(failed.getByRole('link', { name: 'Update payment method' })).toHaveAttribute(
      'href',
      /^https:\/\/sandbox-buy\.paddle\.com\//,
    );
    await expect(failed.getByRole('button', { name: 'Pay now' })).toHaveCount(0);
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
});
