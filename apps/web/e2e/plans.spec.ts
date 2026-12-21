import type { Page } from '@playwright/test';
import {
  MOCK_OPERATOR,
  MOCK_PENDING_SIGNUP,
  MOCK_SIGNUP_LINK_PASSWORD,
  MOCK_SIGNUP_TOKENS,
} from '../src/mocks/fixtures';
import { violations } from './axe';
import { assetId, expect, gotoApp, settled, test } from './fixtures';

/**
 * Plans and self-service sign-up (M6-BILL-02, M6-BILL-05, M6-TOPS-01; ED-77, ED-78) against the mock API:
 * Settings > Plan and billing, the limit message on the asset form, sign-up in two steps (the person, then
 * "Create your organisation" with the invitations first), the "second Free organisation" choice, Create an
 * organisation in the user menu, and the operator's Plan action.
 */

/** The mock organisation's plan (`at-mock-plan`), set before the app loads and kept across reloads. */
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

async function choose(page: Page, label: RegExp | string, option: RegExp | string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

test.describe('Plan and billing', () => {
  test('a Free plan near its limit: the banner, the usage, and the placeholder checkout to Starter', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', assetsInUse: 232 } });
    await gotoApp(page, '/assets');
    const banner = page.getByTestId('plan-banner');
    await expect(banner).toContainText('You are using 232 of 250 active assets on the Free plan.');
    await banner.getByRole('link', { name: 'See your plan' }).click();
    await expect(page).toHaveURL(/\/settings\/plan\/?$/);
    await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
    await expect(page.getByRole('meter', { name: 'Active assets' })).toBeVisible();
    await expect(page.getByText(/Placeholder checkout: no payment is taken/)).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Upgrade to Starter' }).click();
    await expect(page.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
    await expect(page.getByText('Paid by card')).toBeVisible();
  });

  test('at the limit, a new asset is refused with the plan message and a link to the plans', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', assetsInUse: 250 } });
    await gotoApp(page, '/assets/new');
    await choose(page, /^Category/, 'Laptop');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const refused = page
      .getByRole('alert')
      .filter({ hasText: 'Your plan allows 250 active assets. Retire assets or upgrade.' });
    await expect(refused).toBeVisible();
    await expect(page.getByTestId('plan-limit-link')).toHaveAttribute(
      'href',
      /\/settings\/plan\/?$/,
    );
    // one message about the limit: the banner steps aside while the refusal is shown
    await expect(page.getByTestId('plan-banner')).toHaveCount(0);
    await expect(
      page.getByText('Your plan allows 250 active assets. Retire assets or upgrade.'),
    ).toHaveCount(1);
  });

  test('the cards list what each plan includes; no price is decided: Free, Price coming soon, Price on request', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', assetsInUse: 10 } });
    await gotoApp(page, '/settings/plan');
    const free = page.getByTestId('plan-offer-free');
    await expect(free.getByText('Up to 250 active assets')).toBeVisible();
    await expect(free.getByText('Up to 25 software licences')).toBeVisible();
    await expect(free.getByText('API: 60 requests a minute')).toBeVisible();
    await expect(free.getByText('Your plan')).toBeVisible();
    await expect(free.getByRole('button')).toHaveCount(0);
    const pro = page.getByTestId('plan-offer-pro');
    await expect(pro.getByText('SAML single sign-on as an add-on (coming soon)')).toBeVisible();
    await expect(pro.getByText('Limit a person to a site')).toBeVisible();
    await expect(pro.getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled();
    const enterprise = page.getByTestId('plan-offer-enterprise');
    await expect(enterprise.getByText('Invoiced, with contract terms')).toBeVisible();
    await expect(enterprise.getByText('Contact us')).toBeVisible();
    const prices = page.getByTestId('plan-offer-price');
    await expect(prices).toHaveCount(4);
    expect(await prices.allTextContents()).toEqual([
      'Free',
      'Price coming soon',
      'Price coming soon',
      'Price on request',
    ]);
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test('a price from the plan data is shown as it is', async ({ page }) => {
    await mockPlan(page, {
      plan: { key: 'free', assetsInUse: 10 },
      prices: { starter: 'GBP 4 a user a month' },
    });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-offer-starter').getByTestId('plan-offer-price')).toHaveText(
      'GBP 4 a user a month',
    );
    await expect(page.getByTestId('plan-offer-pro').getByTestId('plan-offer-price')).toHaveText(
      'Price coming soon',
    );
  });

  test('moving to a smaller plan the organisation is over: a warning on the card and the button is off', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'pro', assetsInUse: 1200 } });
    await gotoApp(page, '/settings/plan');
    const starter = page.getByTestId('plan-offer-starter');
    await expect(
      starter.getByText('You have 1,200 active assets; Starter allows 500.'),
    ).toBeVisible();
    await expect(starter.getByRole('button', { name: 'Move to Starter' })).toBeDisabled();
    await expect(page.getByTestId('plan-offer-pro').getByText('Your plan')).toBeVisible();
    await expect(page.getByTestId('plan-offer-pro').getByRole('button')).toHaveCount(0);
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const [name, width] of [
      ['wide', 1280],
      ['tablet', 768],
      ['phone', 390],
    ] as const) {
      test(`the cards line up and stay inside the page: ${scheme}, ${name} (${width}px)`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 1000 });
        await mockPlan(page, { plan: { key: 'pro', assetsInUse: 1200 } });
        await gotoApp(page, '/settings/plan');
        await expect(page.getByTestId('plan-offer-starter')).toBeVisible();
        await settled(page);
        const boxes = await Promise.all(
          ['free', 'starter', 'pro', 'enterprise'].map((k) =>
            page.getByTestId(`plan-offer-${k}`).boundingBox(),
          ),
        );
        const rows = new Map<number, number[]>();
        boxes.forEach((b, i) => {
          if (!b) throw new Error('card not laid out');
          const row = rows.get(Math.round(b.y)) ?? [];
          row.push(i);
          rows.set(Math.round(b.y), row);
        });
        // 4 across, 2 on a tablet, 1 on a phone; the cards of a row are as tall as each other
        expect([...rows.values()].map((r) => r.length)).toEqual(
          width >= 1280 ? [4] : width >= 640 ? [2, 2] : [1, 1, 1, 1],
        );
        for (const row of rows.values()) {
          const heights = row.map((i) => Math.round(boxes[i]!.height));
          expect(new Set(heights).size).toBe(1);
        }
        const scroll = await page.evaluate(() => ({
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
        }));
        expect(scroll.scroll).toBeLessThanOrEqual(scroll.client);
        expect(await violations(page)).toEqual([]);
      });
    }
  }

  test('an invoiced plan is managed by the account manager', async ({ page }) => {
    await mockPlan(page, { plan: { key: 'pro', payment: 'invoiced', contractEnd: '2027-12-31' } });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByText('Your plan is managed by your account manager.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Upgrade to|Move to)/ })).toHaveCount(0);
  });
});

/**
 * PayU (ED-85 phase 2) in the mock build: a hosted checkout. The mock's stand-in for PayU's page records the answer
 * and goes where the API's `303` sends the browser (Settings > Plan and billing with `checkout` and `result`); the
 * page confirms through the API. Nothing is loaded from payu.in (checked).
 */
test.describe('Plan and billing with PayU', () => {
  function noPayuRequests(page: Page): string[] {
    const seen: string[] = [];
    page.on('request', (request) => {
      if (/payu\.in$/.test(new URL(request.url()).hostname)) seen.push(request.url());
    });
    return seen;
  }

  test("Upgrade leaves for PayU's page and comes back to Plan and billing on the new plan", async ({
    page,
  }) => {
    const external = noPayuRequests(page);
    await mockPlan(page, { plan: { key: 'free', provider: 'payu', assetsInUse: 10 } });
    await gotoApp(page, '/settings/plan');
    const starter = page.getByTestId('plan-offer-starter');
    await expect(starter.getByTestId('plan-offer-price')).toHaveText('₹3,499 a month');
    await starter.getByRole('button', { name: 'Upgrade to Starter' }).click();
    // back from "PayU": the address carries the checkout, the page confirms it, then cleans the address
    await expect(page.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
    await expect(page.getByText('You are now on the Starter plan.').first()).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/plan\/?$/);
    await expect(page.getByTestId('plan-subscription-state')).toHaveText('Paid');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    expect(external).toEqual([]);
  });

  test('a payment PayU did not take: back on Plan and billing, nothing changed, try again', async ({
    page,
  }) => {
    await page.addInitScript(() => window.localStorage.setItem('at-mock-payu', 'failed'));
    await mockPlan(page, { plan: { key: 'free', provider: 'payu', assetsInUse: 10 } });
    await gotoApp(page, '/settings/plan');
    await page
      .getByTestId('plan-offer-pro')
      .getByRole('button', { name: 'Upgrade to Pro' })
      .click();
    await expect(page.getByTestId('plan-hosted-return')).toHaveText(
      'The payment did not go through, so your plan has not changed. You can try again.',
    );
    await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
});

/**
 * Razorpay (ED-79, ED-85) in the mock build: the checkout is the mock's stand-in, so nothing is loaded from
 * razorpay.com (checked). The prices are our catalogue (plan decision 34), before GST.
 */
test.describe('Plan and billing with Razorpay', () => {
  /** Fails the test when the page asks razorpay.com for anything. */
  function noRazorpayRequests(page: Page): string[] {
    const seen: string[] = [];
    page.on('request', (request) => {
      if (/razorpay\.com/.test(new URL(request.url()).hostname)) seen.push(request.url());
    });
    return seen;
  }

  test('prices per month or year, Upgrade pays through the checkout, the subscription and its invoices', async ({
    page,
  }) => {
    const external = noRazorpayRequests(page);
    await mockPlan(page, { plan: { key: 'free', provider: 'razorpay', assetsInUse: 10 } });
    await gotoApp(page, '/settings/plan');
    const starter = page.getByTestId('plan-offer-starter');
    await expect(starter.getByTestId('plan-offer-price')).toHaveText('₹3,499 a month');
    await expect(starter.getByText('+ GST')).toBeVisible();
    await expect(page.getByText(/Placeholder checkout/)).toHaveCount(0);
    await page.getByText('Yearly', { exact: true }).click();
    await expect(starter.getByTestId('plan-offer-price')).toHaveText('₹34,990 a year');
    await page.getByText('Monthly', { exact: true }).click();
    await settled(page);
    expect(await violations(page)).toEqual([]);

    await starter.getByRole('button', { name: 'Upgrade to Starter' }).click();
    await expect(page.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
    // .first(): the toast and its screen-reader announcement both carry the sentence
    await expect(page.getByText('You are now on the Starter plan.').first()).toBeVisible();
    const summary = page.getByTestId('plan-current');
    const sub = page.getByTestId('plan-subscription');
    await expect(sub.getByTestId('plan-subscription-price')).toHaveText('₹3,499 a month');
    await expect(page.getByTestId('plan-subscription-state')).toHaveText('Paid');
    await expect(sub.getByText(/^Renews on .+ \(₹4,128\.82 incl\. GST\)$/)).toBeVisible();
    await expect(sub.getByTestId('plan-payment-method')).toHaveText('Paid with Visa ending 1111');
    await expect(page.getByTestId('plan-change-note')).toBeVisible();

    // the invoices open inside the summary card (founder 2026-12-10)
    await summary.getByRole('button', { name: 'Show invoices' }).click();
    const invoices = page.getByTestId('plan-invoices');
    await expect(invoices.getByTestId('plan-invoice')).toHaveCount(3);
    const newest = invoices.getByTestId('plan-invoice').first();
    await expect(newest).toContainText('AT/2627/00002');
    await expect(newest).toContainText('CGST ₹314.91');
    await expect(newest).toContainText('SGST ₹314.91');
    await expect(newest).toContainText('₹4,128.82');
    await expect(invoices.getByTestId('plan-invoice').nth(1)).toContainText('Credit note');
    // ED-85: the PDF is fetched with the session cookie and saved under its number
    const download = page.waitForEvent('download');
    await newest.getByRole('button', { name: 'Download AT/2627/00002 as a PDF' }).click();
    expect((await download).suggestedFilename()).toBe('AT-2627-00002.pdf');

    // the plan survives a reload (the mock keeps it), and Cancel subscription asks first
    await page.reload();
    await summary.getByRole('button', { name: 'Cancel subscription' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel the card subscription?' });
    await dialog.getByRole('button', { name: 'Cancel subscription' }).click();
    await expect(sub.getByText(/^Ends on /)).toBeVisible();
    expect(external).toEqual([]);
  });

  test('a failed payment: the banner on every page, and on the plan page Pay now', async ({
    page,
  }) => {
    const external = noRazorpayRequests(page);
    await mockPlan(page, {
      plan: { key: 'pro', provider: 'razorpay', assetsInUse: 300, subscription: 'payment_failed' },
    });
    await gotoApp(page, '/assets');
    const banner = page.getByTestId('plan-banner');
    await expect(banner).toContainText(
      /The last payment for your plan failed\. Your plan keeps working until .+, then the Free limits apply\./,
    );
    await banner.getByRole('link', { name: 'See your plan' }).click();
    await expect(page).toHaveURL(/\/settings\/plan\/?$/);
    const failed = page.getByTestId('plan-payment-failed');
    await expect(failed).toContainText(
      /The last payment failed\. The plan keeps working until .+; then the Free limits apply\./,
    );
    await expect(page.getByTestId('plan-subscription-state')).toHaveText('Payment failed');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    // ED-85: Pay now opens the checkout for the renewal; paid, the plan is renewed
    await failed.getByRole('button', { name: 'Pay now' }).click();
    await expect(page.getByText('Thank you: your plan is renewed.').first()).toBeVisible();
    await expect(page.getByTestId('plan-subscription-state')).toHaveText('Paid');
    await expect(page.getByTestId('plan-payment-failed')).toHaveCount(0);
    expect(external).toEqual([]);
  });

  test('"Approve your renewal" above the automatic-debit limit: the notice, then the checkout pays it', async ({
    page,
  }) => {
    const external = noRazorpayRequests(page);
    await mockPlan(page, {
      plan: {
        key: 'starter',
        provider: 'razorpay',
        interval: 'yearly',
        assetsInUse: 30,
        subscription: 'approval_required',
      },
    });
    await gotoApp(page, '/settings/plan');
    const notice = page.getByTestId('plan-approve-renewal');
    await expect(notice).toContainText('Approve your renewal');
    await expect(notice).toContainText(/Your renewal of ₹41,288\.20 on .+ needs your approval/);
    await expect(page.getByTestId('plan-subscription-state')).toHaveText('Approval needed');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    // 0.7.1: the renewal is paid by card or UPI AutoPay, chosen first
    await notice.getByText('UPI AutoPay', { exact: true }).click();
    const shots = process.env.PAYMENT_METHOD_SHOTS;
    if (shots) await notice.screenshot({ path: `${shots}/approve-renewal-choice-light.png` });
    const sent = page.waitForRequest((r) =>
      new URL(r.url()).pathname.endsWith('/subscription/approve-renewal'),
    );
    await notice.getByRole('button', { name: 'Approve and pay' }).click();
    expect((await sent).postDataJSON()).toEqual({ method: 'upi' });
    await expect(page.getByText('Thank you: your plan is renewed.').first()).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(page.getByTestId('plan-subscription-state')).toHaveText('Paid');
    expect(external).toEqual([]);
  });

  test('billing details: India and its GST states, a server check on its field, then saved', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'starter', provider: 'razorpay', assetsInUse: 30 } });
    await gotoApp(page, '/settings/plan');
    const card = page.getByTestId('plan-billing');
    await expect(card.getByLabel(/^Legal name/)).toHaveValue('Oak Valley School Trust');
    await expect(card.getByRole('combobox', { name: /^Country of the payer/ })).toHaveValue(
      'India',
    );
    await expect(card.getByRole('combobox', { name: /^State \(place of supply\)/ })).toContainText(
      'West Bengal (19)',
    );
    await card.getByLabel(/^GSTIN/).fill('19AAACR5055K1Z5');
    await card.getByRole('button', { name: 'Save billing details' }).click();
    await expect(
      card.getByText('Not a valid GSTIN (15 characters with the right check character).'),
    ).toBeVisible();
    await settled(page);
    // the focused field scrolled the form under the sticky header; axe counts what it covers as too small
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await violations(page)).toEqual([]);
    await card.getByLabel(/^GSTIN/).fill('');
    await card.getByLabel(/^Mobile number/).fill('+919811112222');
    await card.getByRole('button', { name: 'Save billing details' }).click();
    await expect(page.getByText('Billing details saved.').first()).toBeVisible();
    // kept across a reload
    await page.reload();
    await expect(page.getByTestId('plan-billing').getByLabel(/^Mobile number/)).toHaveValue(
      '+919811112222',
    );
  });

  // 0.8.0 (ED-88): several providers offered for the customer's currency and country: the customer chooses
  test('the customer chooses the payment provider (the first preselected); its methods follow; the choice is sent', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'free',
        provider: 'razorpay',
        assetsInUse: 10,
        providers: [
          {
            id: '0190a6b2-0000-7000-8000-00000000fa01',
            kind: 'razorpay',
            label: 'Razorpay',
            methods: ['card', 'upi'],
            phone_required: false,
          },
          {
            id: '0190a6b2-0000-7000-8000-00000000fa12',
            kind: 'cashfree',
            label: 'Cashfree Payments',
            methods: ['card', 'upi'],
            phone_required: true,
          },
          {
            id: '0190a6b2-0000-7000-8000-00000000fa13',
            kind: 'payu',
            label: 'PayU',
            methods: ['upi'],
            phone_required: true,
          },
        ],
      },
    });
    await gotoApp(page, '/settings/plan');
    const providers = page.getByTestId('payment-provider-choice');
    await expect(providers.getByRole('radio', { name: /Razorpay/ })).toBeChecked();
    await expect(page.getByTestId('payment-method-choice')).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    const dir = process.env.PW_SHOTS_DIR;
    if (dir) {
      await page.setViewportSize({ width: 1280, height: 900 });
      for (const mode of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: mode });
        await settled(page);
        await page.screenshot({
          path: `${dir}/checkout-provider-choice-${mode}.png`,
          fullPage: true,
        });
      }
      await page.emulateMedia({ colorScheme: 'light' });
    }
    // PayU takes UPI AutoPay only: no card / UPI choice
    await providers.getByText('PayU', { exact: true }).click();
    await expect(page.getByTestId('payment-method-choice')).toHaveCount(0);
    const sent = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/v1/plan/checkout',
    );
    await page.getByRole('button', { name: 'Upgrade to Starter' }).click();
    expect((await sent).postDataJSON()).toMatchObject({
      plan: 'starter',
      provider_id: '0190a6b2-0000-7000-8000-00000000fa13',
    });
  });

  test("a plan without a price in the customer's currency is not available in it", async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'free',
        provider: 'razorpay',
        assetsInUse: 10,
        currency: 'EUR',
        razorpayPrices: {
          starter: { monthly: 3900, yearly: 39000 },
          pro: { monthly: null, yearly: null },
        },
      },
    });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-offer-pro').getByTestId('plan-offer-price')).toHaveText(
      'Not available in your currency (EUR)',
    );
    await expect(page.getByRole('button', { name: 'Upgrade to Pro' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Upgrade to Starter' })).toBeEnabled();
  });

  // 0.7.1: a recurring Razorpay order carries one method, so card or UPI AutoPay is chosen before the payment page
  for (const scheme of ['light', 'dark'] as const) {
    test(`card or UPI AutoPay before the payment page, then the plan paid by UPI AutoPay: ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await mockPlan(page, { plan: { key: 'free', provider: 'razorpay', assetsInUse: 10 } });
      await gotoApp(page, '/settings/plan');
      const choice = page.getByTestId('payment-method-choice');
      await expect(choice.getByRole('radio', { name: /Pay by card/ })).toBeChecked();
      await choice.getByText('UPI AutoPay', { exact: true }).click();
      await expect(choice.getByRole('radio', { name: /UPI AutoPay/ })).toBeChecked();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      const shots = process.env.PAYMENT_METHOD_SHOTS;
      if (shots) {
        await choice.screenshot({ path: `${shots}/plan-choice-${scheme}.png` });
        await page.screenshot({ path: `${shots}/plan-page-${scheme}.png`, fullPage: false });
      }
      const sent = page.waitForRequest(
        (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/v1/plan/checkout',
      );
      await page.getByRole('button', { name: 'Upgrade to Starter' }).click();
      expect((await sent).postDataJSON()).toMatchObject({ plan: 'starter', method: 'upi' });
      await expect(page.getByTestId('plan-payment-method')).toHaveText(
        'Paid with UPI AutoPay (success@razorpay)',
      );
    });
  }

  test('without a mobile number card is not offered; a provider restricted to UPI AutoPay asks nothing', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: { key: 'free', provider: 'razorpay', assetsInUse: 10 },
      billing: 'empty',
    });
    await gotoApp(page, '/settings/plan');
    const choice = page.getByTestId('payment-method-choice');
    await expect(choice.getByTestId('payment-method-phone-needed')).toHaveText(
      'To pay by card, add a mobile number in Billing details on this page.',
    );
    await expect(choice.getByRole('radio', { name: /Pay by card/ })).toBeDisabled();
    await expect(choice.getByRole('radio', { name: /UPI AutoPay/ })).toBeChecked();
    // a mobile number saved in Billing details: card can be chosen
    const card = page.getByTestId('plan-billing');
    await card.getByLabel(/^Legal name/).fill('Oak Valley School Trust');
    await card
      .getByLabel(/^Address/)
      .first()
      .fill('12 Park Street');
    await card.getByLabel(/^City/).fill('Kolkata');
    await choose(page, /^State \(place of supply\)/, 'West Bengal (19)');
    await card.getByLabel(/^Mobile number/).fill('+919811112222');
    await card.getByRole('button', { name: 'Save billing details' }).click();
    await expect(page.getByText('Billing details saved.').first()).toBeVisible();
    await expect(choice.getByRole('radio', { name: /Pay by card/ })).toBeEnabled();
    await expect(choice.getByTestId('payment-method-phone-needed')).toHaveCount(0);

    await page.evaluate(() => {
      const v = JSON.parse(window.localStorage.getItem('at-mock-plan')!);
      v.plan.paymentMethods = ['upi'];
      window.localStorage.setItem('at-mock-plan', JSON.stringify(v));
    });
    await page.reload();
    await expect(page.getByTestId('plan-offers')).toBeVisible();
    await expect(page.getByTestId('payment-method-choice')).toHaveCount(0);
  });

  test('closing the payment page changes nothing', async ({ page }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('at-mock-razorpay', 'dismiss');
      } catch {
        // storage unavailable
      }
    });
    await mockPlan(page, { plan: { key: 'free', provider: 'razorpay', assetsInUse: 10 } });
    await gotoApp(page, '/settings/plan');
    await page.getByRole('button', { name: 'Upgrade to Pro' }).click();
    await expect(page.getByTestId('plan-checkout-dismissed')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  });
});

/** ED-81 (M6-TOPS-03, M6-BILL-03): storage for files and the audit retention of the plan. */
test.describe('plan limits', () => {
  test('Starter at ₹3,499 a month: one summary card, the usage card with the storage bar, aligned widths', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: {
        key: 'starter',
        provider: 'razorpay',
        assetsInUse: 120,
        storageInUse: 9.4 * 1024 ** 3,
        razorpayPrices: { starter: { monthly: 349900, yearly: 3499000 } },
      },
    });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-subscription-price')).toHaveText('₹3,499 a month');
    await expect(page.getByTestId('plan-meter-storage').getByRole('meter')).toHaveAttribute(
      'aria-valuetext',
      '9.4 GB of 10 GB',
    );
    await expect(page.getByTestId('plan-meter-storage-warning')).toHaveText(
      'You are using 9.4 GB of the 10 GB of files on the Starter plan.',
    );
    await expect(page.getByText('What your plan includes')).toHaveCount(0);
    await expect(page.getByTestId('plan-offer-starter')).toHaveAttribute('aria-current', 'true');
    await settled(page);
    // one content width: the summary, the usage and the Change plan grid line up
    const widths = await Promise.all(
      ['plan-current', 'plan-usage', 'plan-billing', 'plan-offers'].map(async (id) => {
        const box = await page.getByTestId(id).boundingBox();
        return [Math.round(box!.x), Math.round(box!.width)];
      }),
    );
    expect(new Set(widths.map((w) => w.join(':'))).size).toBe(1);
    expect(await violations(page)).toEqual([]);
  });

  test('the storage bar near its limit also warns on every page', async ({ page }) => {
    await mockPlan(page, { plan: { key: 'free', storageInUse: 1000 * 1024 ** 2 } });
    await gotoApp(page, '/assets');
    await expect(page.getByTestId('plan-banner')).toContainText(
      'You are using 1,000 MB of the 1 GB of files on the Free plan.',
    );
  });

  test('over the plan storage for a while: every page says since when, with links to Data export and the plan', async ({
    page,
  }) => {
    await mockPlan(page, {
      plan: { key: 'free', storageInUse: 9.4 * 1024 ** 3, storageOverSince: '2026-11-20' },
    });
    await gotoApp(page, '/assets');
    const banner = page.getByTestId('plan-banner');
    await expect(banner).toContainText("Over your plan's file storage since");
    await expect(banner).toContainText('9.4 GB of the 1 GB the Free plan includes');
    await expect(banner.getByRole('link', { name: 'Data export' })).toHaveAttribute(
      'href',
      /\/settings\/data-export\/?$/,
    );
    await expect(banner.getByRole('link', { name: 'Plan and billing' })).toHaveAttribute(
      'href',
      /\/settings\/plan\/?$/,
    );
    await gotoApp(page, '/settings/plan');
    await expect(page.getByTestId('plan-meter-storage-warning')).toContainText(
      "Over your plan's file storage since",
    );
    await expect(page.getByTestId('plan-storage-data-export')).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test('a full storage refuses a new upload with the plan message and a link to the plans', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', storageInUse: 1024 ** 3 } });
    await gotoApp(page, `/assets/view?id=${assetId(124)}&tab=attachments`);
    await page.locator('input[type=file]').setInputFiles({
      name: 'manual.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 mock'),
    });
    const row = page.getByRole('listitem').filter({ hasText: 'manual.pdf' });
    await expect(row.getByRole('alert')).toHaveText(
      'Your plan includes 1 GB of files. Delete files or upgrade.',
    );
    await expect(row.getByTestId('plan-limit-link')).toHaveAttribute(
      'href',
      /\/settings\/plan\/?$/,
    );
    // downloads and deletes are never refused: the existing files stay downloadable
    await expect(page.getByRole('button', { name: 'Download purchase-order.pdf' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test('the audit retention: the plan maximum, longer choices greyed with the plan, a reduction announced', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', auditPending: true } });
    await gotoApp(page, '/settings/audit-log');
    await expect(page.getByTestId('audit-retention-plan')).toContainText(
      'Your Free plan keeps the audit log for at most 1 month.',
    );
    await expect(page.getByTestId('audit-retention-pending')).toContainText(
      'your plan keeps the audit log for 1 month',
    );
    await page.getByRole('combobox', { name: 'Keep entries for' }).click();
    await expect(
      page.getByRole('option', { name: '36 months (available on Pro)' }),
    ).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
});

test.describe('self-service sign-up (two steps, ED-78 2026-12-09)', () => {
  test.use({ session: 'none' });

  test('from "Don\'t have an account? Sign up" to "Check your email"', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText("Don't have an account?")).toBeVisible();
    // 0.8.5 (F-6): the Terms of Service and the Privacy policy below the sign-in card
    await expect(
      page.getByTestId('legal-links').getByRole('link', { name: /^Terms of Service/ }),
    ).toHaveAttribute('href', /\/terms\/$/);
    await page.getByRole('link', { name: 'Sign up', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign up' })).toBeVisible();
    await expect(page.getByLabel(/^Organisation name/)).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
    await page.getByLabel(/^Your name/).fill('Ana Silva');
    await page.getByLabel(/^Work email/).fill('ana.silva@example.org');
    await page.getByLabel(/^Password/).fill('a long enough passphrase');
    // 0.8.5 (F-6): the Terms of Service and the Privacy policy must be accepted
    await page.getByRole('button', { name: 'Sign up', exact: true }).click();
    await expect(
      page.getByText('Agree to the Terms of Service and the Privacy policy to sign up.'),
    ).toBeVisible();
    await page.getByRole('checkbox', { name: /^I agree to the Terms of Service/ }).click();
    await page.getByRole('button', { name: 'Sign up', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible();
    await expect(page.getByText(/We sent a link to ana\.silva@example\.org/)).toBeVisible();
    await page.getByRole('button', { name: 'Send again' }).click();
    await expect(page.getByText('We sent the link again.')).toBeVisible();
  });

  test('the link opens "Create your organisation": an invitation first, Join signs in there', async ({
    page,
  }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.invited}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'You have been invited' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Join Oak Valley School' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page).not.toHaveURL(/signup/);
  });

  test('the link asks for the password chosen first; Forgot it? Set a new one (2026-12-09)', async ({
    page,
  }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.password}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Enter your password' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByLabel(/^Password/).fill('not the one I chose');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByText('That is not the password you chose. Try again, or set a new one.'),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Forgot the password you chose? Set a new one' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Set a new password' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByLabel(/^New password/).fill('A brand new long passphrase');
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
    await page.getByLabel(/^Organisation name/).fill('Owner School');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page.getByTestId('tenant-name')).toHaveText('Owner School');
  });

  test('the link: the right password chosen at sign-up opens the step', async ({ page }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.password}`);
    await page.getByLabel(/^Password/).fill(MOCK_SIGNUP_LINK_PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
  });

  test('creating the organisation signs the owner in', async ({ page }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.valid}`);
    await page.getByLabel(/^Organisation name/).fill('Pine Ridge Academy');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByTestId('tenant-name')).toHaveText('Pine Ridge Academy');
  });

  test('a second Free organisation: a paid plan, no request for approval', async ({ page }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.second}`);
    await page.getByLabel(/^Organisation name/).fill('Hillside Primary');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(
      page.getByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await expect(
      page.getByText('To create Hillside Primary, choose a paid plan for it.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /approval/i })).toHaveCount(0);
    await page.getByRole('button', { name: 'Change the name' }).click();
    await expect(page.getByLabel(/^Organisation name/)).toHaveValue('Hillside Primary');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    // 0.7.1: card or UPI AutoPay first; a card asks for the mobile number its e-mandate needs
    const choice = page.getByTestId('payment-method-choice');
    await expect(choice.getByRole('radio', { name: /UPI AutoPay/ })).toBeChecked();
    await choice.getByText('Pay by card', { exact: true }).click();
    await page.getByLabel(/^Mobile number/).fill('+919000090000');
    const shots = process.env.PAYMENT_METHOD_SHOTS;
    if (shots) await choice.screenshot({ path: `${shots}/signup-choice-light.png` });
    await page.getByRole('button', { name: 'Create on Starter' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page).not.toHaveURL(/signup/);
  });

  test('0.7.2: a provider that needs the mobile number (Cashfree, PayU) asks for it with any method', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', provider: 'razorpay', phoneRequired: true } });
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.second}`);
    await page.getByLabel(/^Organisation name/).fill('Hillside Primary');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    const choice = page.getByTestId('payment-method-choice');
    await expect(choice.getByRole('radio', { name: /UPI AutoPay/ })).toBeChecked();
    // UPI AutoPay too: the number is asked, with why and the country code
    const phone = page.getByLabel(/^Mobile number/);
    await expect(phone).toBeVisible();
    await expect(page.getByText(/Needed for every payment/)).toBeVisible();
    await page.getByRole('button', { name: 'Create on Starter' }).click();
    await expect(page.getByText(/Enter your mobile number/)).toBeVisible();
    expect(await violations(page)).toEqual([]);
    const dir = process.env.PW_SHOTS_DIR;
    if (dir) {
      await page.setViewportSize({ width: 1280, height: 900 });
      for (const mode of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: mode });
        await settled(page);
        await page.screenshot({ path: `${dir}/signup-mobile-${mode}.png` });
      }
    }
    await phone.fill('+91 90000 90017');
    const sent = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/v1/signup/checkout',
    );
    await page.getByRole('button', { name: 'Create on Starter' }).click();
    expect((await sent).postDataJSON()).toMatchObject({ method: 'upi', phone: '+919000090017' });
    await expect(page.locator('main#main')).toBeVisible();
  });

  test('an unfinished sign-up signs in: "Confirm your email" first, with Send again', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByRole('link', { name: 'Finish creating your organisation' })).toHaveCount(
      0,
    );
    await page.getByLabel(/^Email/).fill(MOCK_PENDING_SIGNUP.unconfirmed);
    await page.getByLabel(/^Password/).fill(MOCK_PENDING_SIGNUP.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Confirm your email' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Send again' }).click();
    await expect(
      page.getByText('We sent a new link. The earlier link no longer works.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  });

  test('an unfinished sign-up signs in: "Create your organisation", then the dashboard', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel(/^Email/).fill(MOCK_PENDING_SIGNUP.confirmed);
    await page.getByLabel(/^Password/).fill(MOCK_PENDING_SIGNUP.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByLabel(/^Organisation name/).fill('Pine Ridge Academy');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByTestId('tenant-name')).toHaveText('Pine Ridge Academy');
  });
});

test.describe('Create an organisation in the user menu (ED-78 2026-12-09)', () => {
  test('creates one and switches to it', async ({ page }) => {
    await gotoApp(page, '/');
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitem', { name: 'Create an organisation' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create an organisation' });
    await expect(dialog.getByText('Oak Valley School')).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await dialog.getByLabel(/^Organisation name/).fill('Second Site School');
    await dialog.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page.getByTestId('tenant-name')).toHaveText('Second Site School');
  });

  test('a second Free one is refused: a paid plan or another name, no request for approval', async ({
    page,
  }) => {
    await gotoApp(page, '/');
    const create = async (name: string) => {
      await page.getByRole('button', { name: 'User menu' }).click();
      await page.getByRole('menuitem', { name: 'Create an organisation' }).click();
      const dialog = page.getByRole('dialog', { name: 'Create an organisation' });
      await dialog.getByLabel(/^Organisation name/).fill(name);
      await dialog.getByRole('button', { name: 'Create organisation' }).click();
      return dialog;
    };
    await create('Second Site School');
    await expect(page.getByTestId('tenant-name')).toHaveText('Second Site School');
    const dialog = await create('Third Site School');
    await expect(
      dialog.getByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    await expect(
      dialog.getByText('To create Third Site School, choose a paid plan for it.'),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: /approval/i })).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Change the name' }).click();
    await expect(dialog.getByLabel(/^Organisation name/)).toHaveValue('Third Site School');
    await dialog.getByRole('button', { name: 'Create organisation' }).click();
    await dialog.getByRole('button', { name: 'Create on Starter' }).click();
    await expect(page.getByTestId('tenant-name')).toHaveText('Third Site School');
  });
});

test.describe('operator console', () => {
  test.use({ session: 'none' });

  test('the Plan action sets an invoiced plan with a contract', async ({ page }) => {
    await page.goto('/operator/login');
    await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
    await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
    await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
    await page.getByRole('button', { name: 'Actions for Initech Labs' }).click();
    await page.getByRole('menuitem', { name: 'Plan...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Plan of Initech Labs' });
    await expect(dialog.getByTestId('plan-effective')).toHaveText(
      'Now in force: Free, up to 250 active assets',
    );
    await choose(page, /^Plan/, 'Enterprise');
    await choose(page, /^How it is paid/, 'Invoiced by us');
    await dialog.getByLabel(/^Contract end/).fill('2027-12-31');
    await dialog.getByLabel(/^Note/).fill('PO 2026-118');
    expect(await violations(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Save plan' }).click();
    await expect(dialog.getByTestId('plan-effective')).toHaveText(
      'Now in force: Enterprise, up to 10,000 active assets',
    );
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const row = page.getByTestId('plan-initech-labs');
    await expect(row).toContainText('Enterprise');
    await expect(row).toContainText('Invoiced by us');

    // ED-81: the storage and audit-retention overrides, and what is used
    await page.getByRole('button', { name: 'Actions for Acme Schools' }).click();
    await page.getByRole('menuitem', { name: 'Plan...' }).click();
    const acme = page.getByRole('dialog', { name: 'Plan of Acme Schools' });
    // ED-85: the subscription says which provider it is paid through
    await expect(acme.getByTestId('operator-plan-subscription')).toContainText(
      'Paid through Razorpay India (live) (Razorpay)',
    );
    await expect(acme.getByTestId('plan-usage')).toContainText('Files: 7.4 GB of 50 GB.');
    await acme.getByLabel(/^Storage for files/).fill('75');
    await acme.getByRole('button', { name: 'Save plan' }).click();
    await expect(acme.getByTestId('plan-usage')).toContainText('Files: 7.4 GB of 75 GB.');
    await acme.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('link', { name: 'Sign-ups' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign-ups' })).toBeVisible();
    await expect(page.getByTestId('signup-funnel')).toBeVisible();
    // 2026-12-11: no waiting list and no approval of a second Free organisation
    await expect(page.getByRole('button', { name: /Approve/ })).toHaveCount(0);
    // ED-81: paid but unfinished sign-ups
    const unfinished = page.getByTestId('signup-unfinished');
    await expect(unfinished.getByText('Refund to do')).toBeVisible();
    await unfinished.getByRole('button', { name: 'Mark refunded: sub_EXAMPLEonly0091' }).click();
    await expect(unfinished.getByText('Refund to do')).toHaveCount(0);
    // The notification slides in: read the colours only once every animation has finished.
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => a.playState !== 'running'),
    );
    expect(await violations(page)).toEqual([]);
  });
});
