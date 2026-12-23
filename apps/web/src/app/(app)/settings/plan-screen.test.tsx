import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setFormSubmitter, setNavigator } from '@/lib/plan/hosted-checkout';
import { MOCK_CHOICE_PROVIDERS, mockHostedResult } from '@/mocks/plan-handlers';
import { MOCK_RAZORPAY_KEY } from '@/mocks/razorpay';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { PlanScreen } from './plan-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function setMockPlan(plan: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan, ...extra }));
}

describe('Settings > Plan and billing (ED-77)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('a Free plan near its limit: usage bars, the warning, what it includes, the placeholder checkout', async () => {
    setMockPlan({ key: 'free', assetsInUse: 232 });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    expect(await screen.findByRole('heading', { name: 'Free plan' })).toBeVisible();
    expect(within(screen.getByTestId('plan-current')).getByText('Free')).toBeVisible();
    const assets = screen.getByTestId('plan-meter-assets');
    const meter = within(assets).getByRole('meter', { name: 'Active assets' });
    expect(meter).toHaveAttribute('aria-valuetext', expect.stringMatching(/^\d+ of \d+$/));
    // the warning sits in its meter (founder 2026-12-10)
    expect(within(assets).getByTestId('plan-meter-assets-warning')).toHaveTextContent(
      /You are using \d+ of \d+ active assets on the Free plan\./,
    );
    // ED-81: the stored files and the audit retention of the plan
    expect(
      within(screen.getByTestId('plan-meter-storage')).getByRole('meter', {
        name: 'Files and photos',
      }),
    ).toHaveAttribute('aria-valuetext', '48 MB of 1 GB');
    expect(screen.getByTestId('plan-retention')).toHaveTextContent(
      'Audit log: kept for 1 month on your plan',
    );
    // what the plan includes is on its own card in Change plan, which is marked as the current one
    expect(screen.queryByText('What your plan includes')).toBeNull();
    const current = screen.getByTestId('plan-offer-free');
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(within(current).getByText('Up to 250 active assets')).toBeVisible();
    expect(screen.getByText(/Placeholder checkout: no payment is taken/)).toBeVisible();
    // prices are not decided (F-23): no price on any card
    expect(screen.queryByText(/[$€£₹]\s?\d/)).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Starter' }));
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
    expect(screen.getByText('Paid by card')).toBeVisible();
  });

  it('every card lists what the plan includes, from the plan data', async () => {
    setMockPlan({ key: 'free', assetsInUse: 10 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const lines = (key: string) =>
      within(screen.getByTestId(`plan-offer-${key}-features`))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(lines('free')).toEqual([
      'Up to 250 active assets',
      'Up to 25 software licences',
      'Unlimited users',
      '1 GB of files and photos',
      'Audit log kept for 1 month',
      'API: 60 requests a minute',
    ]);
    expect(lines('starter')).toEqual([
      'Up to 500 active assets',
      'Unlimited software licences',
      'Unlimited users',
      '10 GB of files and photos',
      'Audit log kept for 12 months',
      'Limit a person to a site',
      'Alerts in Slack and Microsoft Teams',
      'API: 120 requests a minute',
    ]);
    expect(lines('pro')).toContain('SAML single sign-on as an add-on (coming soon)');
    expect(lines('pro')).toContain('API: 600 requests a minute');
    expect(lines('enterprise')).toEqual([
      '10,000 active assets or more, by agreement',
      'Unlimited software licences',
      'Unlimited users',
      'Files and photos by agreement (250 GB to start)',
      'Audit log kept for 36 months',
      'Limit a person to a site',
      'Alerts in Slack and Microsoft Teams',
      'SAML single sign-on included (coming soon)',
      'API rate by agreement',
      'Custom limits',
      'Invoiced, with contract terms',
    ]);
  });

  it('no price is decided: Free, Price coming soon, Price on request; a price from the data is shown as it is', async () => {
    setMockPlan({ key: 'free', assetsInUse: 10 });
    seedSession();
    const first = renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const prices = screen.getAllByTestId('plan-offer-price');
    expect(prices).toHaveLength(4);
    expect(prices.map((p) => p.textContent)).toEqual([
      'Free',
      'Price coming soon',
      'Price coming soon',
      'Price on request',
    ]);
    first.unmount();
    setMockPlan({ key: 'free', assetsInUse: 10 }, { prices: { starter: 'GBP 4 a user' } });
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-price'),
    ).toHaveTextContent('GBP 4 a user');
    expect(
      within(screen.getByTestId('plan-offer-pro')).getByText('Price coming soon'),
    ).toBeVisible();
  });

  it('the current plan has the badge and no button; bigger plans say Upgrade, Enterprise says Contact us', async () => {
    setMockPlan({ key: 'starter', assetsInUse: 10 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const starter = screen.getByTestId('plan-offer-starter');
    expect(within(starter).getByText('Your plan')).toBeVisible();
    expect(within(starter).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled();
    const enterprise = screen.getByTestId('plan-offer-enterprise');
    expect(within(enterprise).getByText('Contact us')).toBeVisible();
    expect(within(enterprise).queryByRole('button')).not.toBeInTheDocument();
    // Free cannot be bought: it says so instead of a button
    expect(
      within(screen.getByTestId('plan-offer-free')).getByText('To move to Free, contact us.'),
    ).toBeVisible();
  });

  it('a smaller plan the organisation is over says why and its button is disabled', async () => {
    setMockPlan({ key: 'pro', assetsInUse: 1200 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const starter = screen.getByTestId('plan-offer-starter');
    expect(
      within(starter).getByText('You have 1,200 active assets; Starter allows 500.'),
    ).toBeVisible();
    const button = within(starter).getByRole('button', { name: 'Move to Starter' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('You have 1,200 active assets; Starter allows 500.');
    // Pro is the current plan: no warning on it
    expect(screen.queryByTestId('plan-offer-pro-over')).not.toBeInTheDocument();
  });

  it('a smaller plan the organisation fits is a Move button that works', async () => {
    setMockPlan({ key: 'pro', assetsInUse: 300 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.queryByTestId('plan-offer-starter-over')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Move to Starter' }));
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
  });

  it('an invoiced plan is managed by the account manager: no card form, no buttons', async () => {
    setMockPlan({
      key: 'pro',
      payment: 'invoiced',
      contractStart: '2027-01-01',
      contractEnd: '2027-12-31',
    });
    seedSession();
    renderApp(<PlanScreen />);
    expect(await screen.findByText('Your plan is managed by your account manager.')).toBeVisible();
    expect(screen.queryByTestId('plan-offers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Upgrade to|Move to)/ })).not.toBeInTheDocument();
    expect(screen.getByText('Invoiced by us')).toBeVisible();
    expect(screen.getByTestId('plan-contract')).toHaveTextContent(/^Contract .+ to .+/);
  });

  it('without a payment provider: online payment is not available yet', async () => {
    setMockPlan({ key: 'free', noCheckout: true });
    seedSession();
    renderApp(<PlanScreen />);
    expect(
      await screen.findByText(
        'Online payment is not available yet. Contact us to change your plan.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Upgrade to|Move to)/ })).not.toBeInTheDocument();
  });
});

/**
 * Razorpay (ED-79, plan decision 33) through the mock API and the mock's stand-in checkout. Every price is
 * The prices are our catalogue (plan decision 34, ED-85), before GST.
 */
describe('Settings > Plan and billing with Razorpay (ED-79)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('offers show the price per month or year; no placeholder banner', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.queryByText(/Placeholder checkout/)).not.toBeInTheDocument();
    const price = (key: string) =>
      within(screen.getByTestId(`plan-offer-${key}`)).getByTestId('plan-offer-price');
    // whole rupees without ".00" (founder 2026-12-10)
    expect(price('starter')).toHaveTextContent(/^₹3,499 a month$/);
    expect(price('pro')).toHaveTextContent(/^₹10,999 a month$/);
    // ED-85: our prices are before GST
    expect(within(screen.getByTestId('plan-offer-starter')).getByText('+ GST')).toBeVisible();
    expect(screen.getByTestId('plan-gst-note')).toHaveTextContent(
      /^Prices are before GST; 18% GST is added\.$/,
    );
    // 0.8.2: why INR (the seeded billing details are in India)
    expect(screen.getByTestId('plan-currency-reason')).toHaveTextContent(
      'Prices in INR because your billing country is India. Change it in Billing details.',
    );
    expect(price('free')).toHaveTextContent('Free');
    expect(price('enterprise')).toHaveTextContent('Price on request');
    await userEvent.click(screen.getByRole('radio', { name: 'Yearly' }));
    expect(price('starter')).toHaveTextContent(/^₹34,990 a year$/);
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-monthly'),
    ).toHaveTextContent('That is ₹2,915.83 a month');
    await expectNoA11yViolations(container);
  });

  it('an offer without a price says it is not available in the currency and has no buy button', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      razorpayPrices: { pro: { monthly: null, yearly: null } },
    });
    seedSession();
    renderApp(<PlanScreen />);
    const pro = await screen.findByTestId('plan-offer-pro');
    expect(within(pro).getByTestId('plan-offer-price')).toHaveTextContent(
      'Not available in your currency (INR)',
    );
    expect(within(pro).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Starter' })).toBeEnabled();
  });

  it('Upgrade opens the checkout, the payment is confirmed and the plan changes', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 });
    seedSession();
    renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Starter' }));
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
    expect(await screen.findByText('You are now on the Starter plan.')).toBeVisible();
    const sub = screen.getByTestId('plan-subscription');
    expect(within(sub).getByTestId('plan-subscription-price')).toHaveTextContent('₹3,499 a month');
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Paid');
    // ED-85: the renewal with its amount (GST included) and the saved payment method
    expect(within(sub).getByText(/^Renews on .+ \(₹4,128\.82 incl\. GST\)$/)).toBeVisible();
    expect(within(sub).getByTestId('plan-payment-method')).toHaveTextContent(
      'Paid with Visa ending 1111',
    );
    expect(screen.getByTestId('plan-change-note')).toHaveTextContent(
      'Changing plan starts a new subscription today; the unused days of the current one are not refunded.',
    );
  });

  it('0.7.1: "Pay by card" or "UPI AutoPay" before the payment page; UPI AutoPay is saved for the renewals', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const choice = await screen.findByTestId('payment-method-choice');
    expect(screen.getByRole('group', { name: 'How do you want to pay?' })).toBe(choice);
    // a mobile number is in the billing details: card first
    await waitFor(() =>
      expect(within(choice).getByRole('radio', { name: /Pay by card/ })).toBeChecked(),
    );
    expect(choice).toHaveTextContent('Your card details are saved for the renewals.');
    expect(choice).toHaveTextContent('You approve the renewals in your UPI app.');
    await expectNoA11yViolations(container);
    await userEvent.click(within(choice).getByRole('radio', { name: /UPI AutoPay/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Starter' }));
    expect(await screen.findByText('You are now on the Starter plan.')).toBeVisible();
    expect(screen.getByTestId('plan-payment-method')).toHaveTextContent(
      'Paid with UPI AutoPay (success@razorpay)',
    );
  });

  it('0.8.0: the customer chooses the provider (the first preselected); its methods and mobile number follow; the choice is sent', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      providers: MOCK_CHOICE_PROVIDERS,
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const providers = await screen.findByTestId('payment-provider-choice');
    expect(screen.getByRole('group', { name: 'Pay with' })).toBe(providers);
    expect(within(providers).getByRole('radio', { name: /Razorpay/ })).toBeChecked();
    expect(within(providers).getByTestId('payment-provider-razorpay')).toHaveTextContent(
      'RazorpaySuggestedCard or UPI AutoPay',
    );
    expect(within(providers).getByTestId('payment-provider-payu')).toHaveTextContent(
      'PayUUPI AutoPayNeeds your mobile number',
    );
    // Razorpay takes both: the card / UPI AutoPay choice shows
    expect(screen.getByTestId('payment-method-choice')).toBeVisible();
    await expectNoA11yViolations(container);
    // PayU takes UPI AutoPay only: no method choice; its number comes from the billing details
    await userEvent.click(within(providers).getByRole('radio', { name: /PayU/ }));
    expect(screen.queryByTestId('payment-method-choice')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Starter' }));
    expect(await screen.findByText('You are now on the Starter plan.')).toBeVisible();
    const state = JSON.parse(window.localStorage.getItem('at-mock-plan') ?? '{}');
    expect(state.lastProvider).toBe(MOCK_CHOICE_PROVIDERS[2]!.id);
  });

  it('0.8.0: with one provider nothing to choose; a plan without a price in the currency is not available', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      currency: 'EUR',
      razorpayPrices: {
        starter: { monthly: 3900, yearly: 39000 },
        pro: { monthly: null, yearly: null },
      },
    });
    seedSession();
    renderApp(<PlanScreen />);
    const pro = await screen.findByTestId('plan-offer-pro');
    expect(within(pro).getByTestId('plan-offer-price')).toHaveTextContent(
      'Not available in your currency (EUR)',
    );
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-price'),
    ).toHaveTextContent(/€39(\.00)?/);
    expect(screen.queryByTestId('payment-provider-choice')).toBeNull();
  });

  it('0.7.1: without a mobile number card is not offered and the page says where to add one', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 }, { billing: 'empty' });
    seedSession();
    renderApp(<PlanScreen />);
    const choice = await screen.findByTestId('payment-method-choice');
    expect(await within(choice).findByTestId('payment-method-phone-needed')).toHaveTextContent(
      'To pay by card, add a mobile number in Billing details on this page.',
    );
    expect(within(choice).getByRole('radio', { name: /Pay by card/ })).toBeDisabled();
    expect(within(choice).getByRole('radio', { name: /UPI AutoPay/ })).toBeChecked();
  });

  it('0.7.1: a provider restricted to one method shows no choice', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10, paymentMethods: ['upi'] });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.queryByTestId('payment-method-choice')).toBeNull();
  });

  it('closing the checkout changes nothing and says so', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 });
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'dismiss');
    seedSession();
    renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }));
    expect(await screen.findByTestId('plan-checkout-dismissed')).toHaveTextContent(
      'The payment page was closed. Nothing was paid and your plan has not changed.',
    );
    expect(screen.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  });

  it('a payment that does not verify shows the API detail; the plan stays', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 });
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'bad-signature');
    seedSession();
    renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }));
    expect(
      await screen.findByText(/We could not change your plan\. The payment could not be verified/),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  });

  it('0.8.3: a payment in USD with a card issued in India is refunded: the page says why and what to do', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      currency: 'USD',
      razorpayPrices: { starter: { monthly: 10000 }, pro: { monthly: 30000 } },
      refuseLocation: 'card_issued_in_india',
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Starter' }));
    const message =
      'Your card was issued in India, so this plan is billed in India in rupees with GST. We refunded the payment in full. Set India as the billing country in Billing details and pay again.';
    expect(await screen.findByText(`We could not change your plan. ${message}`)).toBeVisible();
    // the plan is read again: the notice stays on the page (also after a reload), the plan did not change
    const notice = await screen.findByTestId('plan-location-refusal');
    expect(notice).toHaveAttribute('data-reason', 'card_issued_in_india');
    expect(notice).toHaveTextContent(`Payment refunded${message}`);
    expect(screen.getByRole('heading', { name: 'Free plan' })).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('0.8.3: no card country but the connection in India: its own sentence', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      locationRefused: { reason: 'located_in_india', at: new Date().toISOString() },
    });
    seedSession();
    renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-location-refusal')).toHaveTextContent(
      'Your billing details or your connection place you in India, so this plan is billed in India in rupees with GST.',
    );
  });

  it('0.8.3: a saved Indian card on a USD subscription is not renewed automatically: the banner says what to do', async () => {
    setMockPlan({
      key: 'starter',
      payment: 'card',
      provider: 'razorpay',
      currency: 'USD',
      razorpayPrices: { starter: { monthly: 10000 } },
      subscription: 'approval_required',
      locationAction: true,
    });
    seedSession();
    renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-location-renewal')).toHaveTextContent(
      'Your saved card was issued in India, so this plan does not renew in USD: in India it is billed in rupees with GST. Set India as the billing country in Billing details and choose your plan again, or approve the renewal with a card issued outside India.',
    );
    expect(screen.getByTestId('plan-approve-renewal')).toBeVisible();
  });

  it('checkout.js that cannot load says so', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 });
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'load-error');
    seedSession();
    renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }));
    expect(await screen.findByText(/The payment page could not be loaded/)).toBeVisible();
  });

  it('a paid card plan: Cancel subscription asks first, then it ends at the period end', async () => {
    setMockPlan({ key: 'pro', provider: 'razorpay', assetsInUse: 300 });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const sub = await screen.findByTestId('plan-subscription');
    const summary = screen.getByTestId('plan-current');
    expect(within(sub).getByTestId('plan-subscription-price')).toHaveTextContent('₹10,999 a month');
    expect(within(sub).getByText(/^Renews on /)).toBeVisible();
    // the current plan has no buy button; Starter is a new subscription
    expect(screen.getByRole('button', { name: 'Move to Starter' })).toBeEnabled();
    await expectNoA11yViolations(container);
    await userEvent.click(within(summary).getByRole('button', { name: 'Cancel subscription' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel the card subscription?' });
    expect(
      within(dialog).getByText(/Your Pro plan stays until the end of the paid period/),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel subscription' }));
    expect(await within(sub).findByText(/^Ends on /)).toBeVisible();
    expect(within(sub).getByText(/The subscription is cancelled\./)).toBeVisible();
    expect(within(summary).queryByRole('button', { name: 'Cancel subscription' })).toBeNull();
  });

  it('a failed payment: the danger banner with the grace date and Pay now, which pays through the checkout', async () => {
    setMockPlan({
      key: 'pro',
      provider: 'razorpay',
      assetsInUse: 300,
      subscription: 'payment_failed',
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const failed = await screen.findByTestId('plan-payment-failed');
    expect(failed).toHaveTextContent(
      /The last payment failed\. The plan keeps working until .+; then the Free limits apply\./,
    );
    // ED-85: no link to the provider any more (update_payment_url is deprecated)
    expect(within(failed).queryByRole('link')).toBeNull();
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Payment failed');
    // told once: the grace warning line does not repeat it
    expect(screen.queryByText(/The last payment for your plan failed/)).toBeNull();
    await expectNoA11yViolations(container);
    await userEvent.click(within(failed).getByRole('button', { name: 'Pay now' }));
    expect(await screen.findByText('Thank you: your plan is renewed.')).toBeVisible();
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Paid');
    expect(screen.queryByTestId('plan-payment-failed')).toBeNull();
  });

  it('"Approve your renewal": the highlighted notice, then the checkout pays the renewal', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      interval: 'yearly',
      assetsInUse: 30,
      subscription: 'approval_required',
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const notice = await screen.findByTestId('plan-approve-renewal');
    expect(notice).toHaveTextContent('Approve your renewal');
    expect(notice).toHaveTextContent(
      /Your renewal of ₹41,288\.20 on .+ needs your approval: payments above ₹15,000, such as a yearly plan, are never taken automatically\./,
    );
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Approval needed');
    await expectNoA11yViolations(container);
    // 0.7.1: the renewal is paid by card or UPI AutoPay, chosen first
    await userEvent.click(within(notice).getByRole('radio', { name: /UPI AutoPay/ }));
    await userEvent.click(within(notice).getByRole('button', { name: 'Approve and pay' }));
    expect(await screen.findByText('Thank you: your plan is renewed.')).toBeVisible();
    expect(screen.queryByTestId('plan-approve-renewal')).toBeNull();
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Paid');
    expect(screen.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
    expect(screen.getByTestId('plan-payment-method')).toHaveTextContent('UPI AutoPay');
  });

  it('0.8.0: "Approve your renewal" offers the subscription\'s provider first, or another one, and sends the choice', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      interval: 'yearly',
      assetsInUse: 30,
      subscription: 'approval_required',
      providers: MOCK_CHOICE_PROVIDERS.slice(0, 2),
    });
    seedSession();
    renderApp(<PlanScreen />);
    const notice = await screen.findByTestId('plan-approve-renewal');
    const providers = within(notice).getByTestId('payment-provider-choice');
    expect(within(providers).getByRole('radio', { name: /Razorpay/ })).toBeChecked();
    await userEvent.click(within(providers).getByRole('radio', { name: /Cashfree Payments/ }));
    await userEvent.click(within(notice).getByRole('button', { name: 'Approve and pay' }));
    expect(await screen.findByText('Thank you: your plan is renewed.')).toBeVisible();
    const state = JSON.parse(window.localStorage.getItem('at-mock-plan') ?? '{}');
    expect(state.lastProvider).toBe(MOCK_CHOICE_PROVIDERS[1]!.id);
  });

  it('closing the checkout of a renewal approval says nothing was paid', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      interval: 'yearly',
      assetsInUse: 30,
      subscription: 'approval_required',
    });
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'dismiss');
    seedSession();
    renderApp(<PlanScreen />);
    const notice = await screen.findByTestId('plan-approve-renewal');
    await userEvent.click(within(notice).getByRole('button', { name: 'Approve and pay' }));
    expect(
      await screen.findByText(
        'The payment page was closed. Nothing was paid and your plan has not changed.',
      ),
    ).toBeVisible();
    expect(screen.getByTestId('plan-approve-renewal')).toBeVisible();
  });

  it('a renewal in progress says the bank or UPI app notifies first', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      assetsInUse: 30,
      subscription: 'renewing',
    });
    seedSession();
    renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-renewal-in-progress')).toHaveTextContent(
      'Renewal in progress (your bank or UPI app notifies you before the debit)',
    );
    expect(screen.queryByTestId('plan-approve-renewal')).toBeNull();
  });

  it('cancel while a renewal debit is under way says it is refunded when it comes (AUDIT B.102)', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      assetsInUse: 30,
      subscription: 'renewing',
    });
    seedSession();
    renderApp(<PlanScreen />);
    const summary = await screen.findByTestId('plan-current');
    await userEvent.click(within(summary).getByRole('button', { name: 'Cancel subscription' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel the card subscription?' });
    expect(dialog).toHaveTextContent('a renewal payment already under way is stopped');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel subscription' }));
    expect(await screen.findByTestId('plan-renewal-debit')).toHaveTextContent(
      'could not be stopped. If your bank debits it, we refund it in full',
    );
    expect(screen.queryByTestId('plan-renewal-in-progress')).toBeNull();
  });

  it('an ended subscription: Cancelled, Ends on, no cancel button', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      assetsInUse: 30,
      subscription: 'cancelled',
    });
    seedSession();
    renderApp(<PlanScreen />);
    const sub = await screen.findByTestId('plan-subscription');
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Cancelled');
    expect(within(sub).getByText(/^Ends on /)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel subscription' })).toBeNull();
    expect(
      screen.getByText(/Your card subscription has ended\. Your plan keeps working until/),
    ).toBeVisible();
  });

  it('invoices load only when asked: our GST invoices and a credit note with their PDFs; empty and error states', async () => {
    setMockPlan({ key: 'pro', provider: 'razorpay', assetsInUse: 300 });
    seedSession();
    const first = renderApp(<PlanScreen />);
    // the invoices open inside the summary card (founder 2026-12-10: no separate box)
    const summary = await screen.findByTestId('plan-current');
    await within(summary).findByTestId('plan-subscription');
    expect(screen.queryByTestId('plan-invoices')).toBeNull();
    await userEvent.click(within(summary).getByRole('button', { name: 'Show invoices' }));
    const section = await screen.findByTestId('plan-invoices');
    const rows = await within(section).findAllByTestId('plan-invoice');
    expect(rows).toHaveLength(3);
    // the newest invoice: number, taxable, CGST and SGST, total
    expect(rows[0]).toHaveTextContent('AT/2627/00002');
    expect(rows[0]).toHaveTextContent('₹10,999');
    expect(rows[0]).not.toHaveTextContent('₹10,999.00');
    expect(rows[0]).toHaveTextContent('CGST ₹989.91');
    expect(rows[0]).toHaveTextContent('SGST ₹989.91');
    expect(rows[0]).toHaveTextContent('₹12,978.82');
    expect(rows[0]).toHaveTextContent(/Axemtra Pro plan, monthly \(.+ to .+\)/);
    // a credit note is marked and shown as money going back
    expect(rows[1]).toHaveTextContent('CN/2627/00001');
    expect(within(rows[1]!).getByText('Credit note')).toBeVisible();
    expect(rows[1]).toHaveTextContent('-₹12,978.82');
    expect(within(summary).getByRole('button', { name: 'Hide invoices' })).toBeVisible();
    expect(
      within(rows[0]!).getByRole('button', { name: 'Download AT/2627/00002 as a PDF' }),
    ).toBeVisible();
    first.unmount();

    setMockPlan({ key: 'pro', provider: 'razorpay', assetsInUse: 300 }, { invoices: 'none' });
    const second = renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Show invoices' }));
    expect(await screen.findByTestId('plan-invoices-empty')).toHaveTextContent(
      'There are no invoices yet.',
    );
    second.unmount();

    setMockPlan({ key: 'pro', provider: 'razorpay', assetsInUse: 300 }, { invoices: 'error' });
    renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Show invoices' }));
    expect(await screen.findByText('We could not load the invoices.')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Try again' })[0]).toBeVisible();
  });

  it('PDF downloads the invoice with the session cookie and saves it under its number', async () => {
    setMockPlan({ key: 'starter', provider: 'razorpay', assetsInUse: 30 });
    seedSession();
    const created = vi.fn(() => 'blob:mock-invoice');
    const revoked = vi.fn();
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    try {
      renderApp(<PlanScreen />);
      await userEvent.click(await screen.findByRole('button', { name: 'Show invoices' }));
      await userEvent.click(
        await screen.findByRole('button', { name: 'Download AT/2627/00002 as a PDF' }),
      );
      await vi.waitFor(() => expect(saved).toEqual(['AT-2627-00002.pdf']));
      expect(created).toHaveBeenCalledTimes(1);
    } finally {
      click.mockRestore();
    }
  });

  it('over the limit while the soft limit runs: the warning names the ceiling and the date', async () => {
    setMockPlan({ key: 'starter', provider: 'razorpay', assetsInUse: 540, softLimit: true });
    seedSession();
    renderApp(<PlanScreen />);
    expect(
      await screen.findByText(
        /Your organisation is over the 500 active assets of the Starter plan\. You can add up to 600 until .+; then retire assets or upgrade\./,
      ),
    ).toBeVisible();
  });

  it('the fake provider keeps the placeholder checkout and shows no subscription or invoices', async () => {
    setMockPlan({ key: 'pro', payment: 'card', assetsInUse: 300 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.getByText(/Placeholder checkout: no payment is taken/)).toBeVisible();
    expect(screen.queryByTestId('plan-subscription')).toBeNull();
    expect(screen.queryByTestId('plan-invoices')).toBeNull();
  });

  it('ED-81: Starter at ₹3,499 a month, storage near its limit, a shorter audit log announced', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      assetsInUse: 120,
      storageInUse: 9.4 * 1024 ** 3,
      auditPending: true,
      razorpayPrices: { starter: { monthly: 349900, yearly: 3499000 } },
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const sub = await screen.findByTestId('plan-subscription');
    expect(within(sub).getByTestId('plan-subscription-price')).toHaveTextContent('₹3,499 a month');
    const storage = screen.getByTestId('plan-meter-storage');
    expect(within(storage).getByRole('meter')).toHaveAttribute('aria-valuetext', '9.4 GB of 10 GB');
    expect(within(storage).getByTestId('plan-meter-storage-warning')).toHaveTextContent(
      'You are using 9.4 GB of the 10 GB of files on the Starter plan.',
    );
    const pending = screen.getByTestId('plan-retention-pending');
    expect(pending).toHaveTextContent(/^From .+ your plan keeps the audit log for 12 months/);
    expect(within(pending).getByRole('link', { name: 'Audit log settings' })).toHaveAttribute(
      'href',
      '/settings/audit-log',
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Yearly' }));
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-price'),
    ).toHaveTextContent('₹34,990 a year');
    await expectNoA11yViolations(container);
  });

  it('ED-81 (2026-12-10): over the storage since a day: the meter says since when and links to Data export', async () => {
    setMockPlan({
      key: 'free',
      assetsInUse: 10,
      storageInUse: 9.4 * 1024 ** 3,
      storageOverSince: '2026-11-20',
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const storage = await screen.findByTestId('plan-meter-storage');
    expect(within(storage).getByTestId('plan-meter-storage-warning')).toHaveTextContent(
      /^Over your plan's file storage since .+: 9\.4 GB of the 1 GB the Free plan includes\. Nothing is deleted, but new files cannot be uploaded\./,
    );
    expect(within(storage).getByRole('link', { name: 'Data export' })).toHaveAttribute(
      'href',
      '/settings/data-export',
    );
    await expectNoA11yViolations(container);
  });

  it('billing details: the saved ones, India first with the GST states, server checks on their fields', async () => {
    setMockPlan({ key: 'starter', provider: 'razorpay', assetsInUse: 30 });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    const card = await screen.findByTestId('plan-billing');
    const legal = await within(card).findByRole('textbox', { name: /^Legal name/ });
    expect(legal).toHaveValue('Oak Valley School Trust');
    expect(within(card).getByRole('textbox', { name: /^GSTIN/ })).toHaveValue('19AAACR5055K1Z4');
    // ED-86: the payer's country, searchable
    expect(within(card).getByRole('combobox', { name: /^Country of the payer/ })).toHaveValue(
      'India',
    );
    expect(
      within(card).getByRole('combobox', { name: /^State \(place of supply\)/ }),
    ).toHaveTextContent('West Bengal (19)');
    await expectNoA11yViolations(container);

    // a GSTIN of another state is refused here, before it is sent
    const gstin = within(card).getByRole('textbox', { name: /^GSTIN/ });
    await userEvent.clear(gstin);
    await userEvent.type(gstin, '27aaacr5055k1z7');
    expect(gstin).toHaveValue('27AAACR5055K1Z7');
    await userEvent.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(
      await within(card).findByText(
        'The GSTIN starts with another state code than the state chosen.',
      ),
    ).toBeVisible();

    // the server's own check (the check character) is shown on the field
    await userEvent.clear(gstin);
    await userEvent.type(gstin, '19AAACR5055K1Z5');
    await userEvent.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(
      await within(card).findByText(
        'Not a valid GSTIN (15 characters with the right check character).',
      ),
    ).toBeVisible();

    // without a GSTIN, a new mobile number: saved
    await userEvent.clear(gstin);
    const phone = within(card).getByRole('textbox', { name: /^Mobile number/ });
    await userEvent.clear(phone);
    await userEvent.type(phone, '+919811112222');
    await userEvent.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(await screen.findByText('Billing details saved.')).toBeVisible();
    const stored = JSON.parse(window.localStorage.getItem('at-mock-plan') ?? '{}') as {
      billing?: { phone: string | null; gstin: string | null };
    };
    expect(stored.billing).toMatchObject({ phone: '+919811112222', gstin: null });
  });

  it('billing details: required fields and the state in India are asked for', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 }, { billing: 'empty' });
    seedSession();
    renderApp(<PlanScreen />);
    const card = await screen.findByTestId('plan-billing');
    await within(card).findByRole('textbox', { name: /^Legal name/ });
    await userEvent.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(await within(card).findAllByText('Required.')).toHaveLength(3);
    expect(within(card).getByText('Choose the state (the place of supply).')).toBeVisible();
    expect(within(card).getByRole('textbox', { name: /^Legal name/ })).toHaveFocus();
  });
});

describe('Settings > Plan and billing with PayU (ED-85 phase 2)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/settings/plan/');
  });
  afterEach(() => {
    setFormSubmitter(null);
  });

  it("Upgrade leaves for PayU's page with the form from the API; the way back confirms and the plan changes", async () => {
    setMockPlan({ key: 'free', provider: 'payu', assetsInUse: 10 });
    seedSession();
    const submitted = vi.fn();
    setFormSubmitter(submitted);
    const first = renderApp(<PlanScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upgrade to Starter' }));
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce());
    const form = submitted.mock.calls[0]![0] as { action: string; fields: Record<string, string> };
    expect(form.action).toBe('https://test.payu.in/_payment');
    expect(form.fields).toMatchObject({ amount: '4128.82' });
    const checkoutId = form.fields.udf1!;
    first.unmount();
    // PayU -> the API (verified) -> 303 here
    mockHostedResult(checkoutId, 'paid');
    window.history.replaceState(null, '', `/settings/plan/?checkout=${checkoutId}&result=paid`);
    renderApp(<PlanScreen />);
    expect(await screen.findByText('You are now on the Starter plan.')).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
    // the address is cleaned: a reload asks nothing again
    expect(window.location.search).toBe('');
  });

  it('a return that failed or is still pending says so; the plan stays', async () => {
    setMockPlan({ key: 'free', provider: 'payu', assetsInUse: 10 });
    seedSession();
    const id = '0193c1a0-0000-7000-8000-000000000042';
    window.history.replaceState(null, '', `/settings/plan/?checkout=${id}&result=failed`);
    const first = renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-hosted-return')).toHaveTextContent(
      'The payment did not go through, so your plan has not changed. You can try again.',
    );
    expect(screen.getByRole('heading', { name: 'Free plan' })).toBeVisible();
    first.unmount();
    window.history.replaceState(null, '', `/settings/plan/?checkout=${id}&result=pending`);
    const { container } = renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-hosted-return')).toHaveTextContent(
      'Your bank has not confirmed the payment yet.',
    );
    await expectNoA11yViolations(container);
  });

  it('a "paid" in the address alone proves nothing: the API refuses and the plan stays', async () => {
    setMockPlan({ key: 'free', provider: 'payu', assetsInUse: 10 });
    seedSession();
    window.history.replaceState(
      null,
      '',
      '/settings/plan/?checkout=0193c1a0-0000-7000-8000-000000000043&result=paid',
    );
    renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-hosted-return')).toHaveTextContent(
      /The payment could not be confirmed\. .*could not be verified/,
    );
    expect(screen.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  });
});

/**
 * Payers outside India (0.8.2): which currency and why, the tax sentence by situation, card only outside INR, and no
 * payment option when no provider takes the payer's currency.
 */
describe('Settings > Plan and billing outside India (0.8.2)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('USD from the billing country: why, before tax, card only (no choice), no "incl. GST" on the renewal', async () => {
    setMockPlan({
      key: 'starter',
      provider: 'razorpay',
      assetsInUse: 10,
      currency: 'USD',
      payingCountry: 'US',
      razorpayPrices: { starter: { monthly: 10000, yearly: 100000 }, pro: { monthly: 30000 } },
    });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.getByTestId('plan-currency-reason')).toHaveTextContent(
      'Prices in USD because your billing country is United States. Change it in Billing details.',
    );
    const note = screen.getByTestId('plan-gst-note');
    expect(note).toHaveTextContent(
      /^Prices are before tax\. A payment in USD is made with a card issued outside India, without GST\./,
    );
    expect(note).not.toHaveTextContent('18% GST is added');
    expect(
      within(screen.getByTestId('plan-offer-pro')).getByTestId('plan-offer-price'),
    ).toHaveTextContent(/^\$300 a month$/);
    expect(
      within(screen.getByTestId('plan-offer-pro')).queryByText('+ GST'),
    ).not.toBeInTheDocument();
    // UPI AutoPay only in INR: nothing to choose
    expect(screen.queryByTestId('payment-method-choice')).not.toBeInTheDocument();
    expect(screen.queryByText('UPI AutoPay')).not.toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-period')).not.toHaveTextContent('GST');
    await expectNoA11yViolations(container);
  });

  it('the INR fallback says why; a payer outside India is told about the GST refund of a foreign card', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      currencyReason: 'fallback',
      payingCountry: 'US',
      wantedCurrency: 'USD',
    });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.getByTestId('plan-currency-reason')).toHaveTextContent(
      'Prices in INR: prices in USD are not available yet.',
    );
    expect(screen.getByTestId('plan-gst-note')).toHaveTextContent(
      'Prices are before GST; 18% GST is added. If you pay with a card issued outside India, the GST is refunded right after the payment.',
    );
    // INR: card or UPI AutoPay as before
    expect(screen.getByTestId('payment-method-choice')).toBeVisible();
  });

  it('no billing details yet: the default country is said', async () => {
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 }, { billing: 'empty' });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.getByTestId('plan-currency-reason')).toHaveTextContent(
      'Prices in INR: no billing details yet, so India is assumed. Enter yours in Billing details.',
    );
  });

  it('no provider takes the currency: no way to pay in it online yet', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      currency: 'USD',
      payingCountry: 'US',
      noPaymentOption: true,
      razorpayPrices: { starter: { monthly: 10000, yearly: null }, pro: { monthly: 30000 } },
    });
    seedSession();
    renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-no-payment-option')).toHaveTextContent(
      'There is no way to pay in USD online yet. Contact us to change your plan.',
    );
    expect(screen.queryByText(/Online payment is not available yet/)).not.toBeInTheDocument();
    // the prices are shown, not bought
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-price'),
    ).toHaveTextContent(/^\$100 a month$/);
    expect(screen.queryByRole('button', { name: /^(Upgrade to|Move to)/ })).not.toBeInTheDocument();
  });
});

describe('Settings > Plan and billing through Paddle, the Merchant of Record (ED-89)', () => {
  const PADDLE = {
    provider: 'paddle',
    assetsInUse: 10,
    currency: 'USD',
    payingCountry: 'US',
    razorpayPrices: {
      starter: { monthly: 10000, yearly: 100000 },
      pro: { monthly: 30000, yearly: 300000 },
    },
  };
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('the offers say Paddle adds the local tax; Upgrade opens the Paddle overlay, the plan changes once confirmed', async () => {
    setMockPlan({ key: 'free', ...PADDLE });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const note = screen.getByTestId('plan-gst-note');
    expect(note).toHaveTextContent(
      'Prices are before tax. Paddle, our reseller for customers outside India, adds your local VAT or sales tax at checkout and issues the invoice.',
    );
    expect(note).not.toHaveTextContent('card issued outside India');
    // Paddle's own checkout offers its methods: nothing to choose here
    expect(screen.queryByTestId('payment-method-choice')).not.toBeInTheDocument();
    await userEvent.click(
      within(screen.getByTestId('plan-offer-starter')).getByRole('button', { name: /Upgrade/ }),
    );
    const summary = await screen.findByTestId('plan-merchant-of-record');
    expect(summary).toHaveTextContent(
      'Billed by Paddle, our reseller outside India: Paddle renews the plan and issues the invoices with your local tax.',
    );
    await expectNoA11yViolations(container);
  });

  it('Paddle has not confirmed yet: the plan stays and the customer is told it changes when Paddle confirms', async () => {
    setMockPlan({ key: 'free', ...PADDLE });
    window.localStorage.setItem('at-mock-paddle', 'pending');
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    await userEvent.click(
      within(screen.getByTestId('plan-offer-starter')).getByRole('button', { name: /Upgrade/ }),
    );
    // the page asks the API again (2 s apart, 5 times) before saying so
    expect(
      await screen.findByText(
        'Paddle took your payment. Your plan changes as soon as Paddle confirms it, usually within a minute.',
        undefined,
        { timeout: 15_000 },
      ),
    ).toBeVisible();
    expect(screen.queryByTestId('plan-merchant-of-record')).not.toBeInTheDocument();
  }, 20_000);

  it('a failed renewal: Paddle retries; no Pay now, the link to update the payment method at Paddle', async () => {
    setMockPlan({ key: 'starter', subscription: 'payment_failed', ...PADDLE });
    seedSession();
    renderApp(<PlanScreen />);
    const failed = await screen.findByTestId('plan-payment-failed');
    expect(within(failed).queryByRole('button', { name: 'Pay now' })).not.toBeInTheDocument();
    const link = within(failed).getByRole('link', { name: 'Update payment method' });
    expect(link).toHaveAttribute(
      'href',
      'https://sandbox-buy.paddle.com/subscription/update?token=EXAMPLEonly',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it("the invoice list shows Paddle's invoices, issued by Paddle with the local tax", async () => {
    setMockPlan({ key: 'starter', ...PADDLE });
    seedSession();
    renderApp(<PlanScreen />);
    const summary = await screen.findByTestId('plan-current');
    await userEvent.click(await within(summary).findByRole('button', { name: 'Show invoices' }));
    const rows = await within(await screen.findByTestId('plan-invoices')).findAllByTestId(
      'plan-invoice',
    );
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByTestId('plan-invoice-issuer')).toHaveTextContent(
      'Issued by Paddle',
    );
    expect(rows[0]).toHaveTextContent('$100');
    expect(rows[0]).toHaveTextContent('$120');
  });

  it('change plan on a Paddle subscription answers the new plan at once (Paddle prorates)', async () => {
    setMockPlan({ key: 'starter', ...PADDLE });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    await userEvent.click(
      within(screen.getByTestId('plan-offer-pro')).getByRole('button', { name: /Upgrade/ }),
    );
    await waitFor(() => expect(screen.getByTestId('plan-current')).toHaveTextContent('Pro'));
    expect(screen.getByTestId('plan-merchant-of-record')).toBeVisible();
  });
});

describe('Settings > Plan and billing through Stripe, for customers outside India (ED-99)', () => {
  const STRIPE = {
    provider: 'stripe',
    assetsInUse: 10,
    currency: 'USD',
    payingCountry: 'DE',
    razorpayPrices: {
      starter: { monthly: 10000, yearly: 100000 },
      pro: { monthly: 30000, yearly: 300000 },
    },
  };
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/settings/plan/');
  });
  afterEach(() => {
    setNavigator(null);
  });

  it('Upgrade goes to Stripe Checkout; the way back confirms through the API and the plan changes, renewed by Stripe', async () => {
    setMockPlan({ key: 'free', ...STRIPE });
    seedSession();
    const went = vi.fn();
    setNavigator(went);
    const first = renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.getByTestId('plan-gst-note')).toHaveTextContent(
      'our invoice for it is in Invoices',
    );
    // Stripe Checkout offers its methods: nothing to choose here
    expect(screen.queryByTestId('payment-method-choice')).not.toBeInTheDocument();
    await userEvent.click(
      within(screen.getByTestId('plan-offer-starter')).getByRole('button', { name: /Upgrade/ }),
    );
    await vi.waitFor(() => expect(went).toHaveBeenCalledOnce());
    expect(went.mock.calls[0]![0]).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    const checkoutId = (
      JSON.parse(window.sessionStorage.getItem('at.hosted-checkout')!) as { checkout_id: string }
    ).checkout_id;
    first.unmount();
    // Stripe -> back here; the API fetches the session from Stripe
    mockHostedResult(checkoutId, 'paid');
    window.history.replaceState(
      null,
      '',
      `/settings/plan/?checkout=${checkoutId}&provider=stripe&result=paid`,
    );
    const { container } = renderApp(<PlanScreen />);
    expect(await screen.findByText('You are now on the Starter plan.')).toBeVisible();
    expect(await screen.findByTestId('plan-renewed-by')).toHaveTextContent(
      'Renewed through Stripe with the card you paid with. Our invoice for each payment is in Invoices.',
    );
    expect(screen.queryByTestId('plan-merchant-of-record')).not.toBeInTheDocument();
    expect(window.location.search).toBe('');
    await expectNoA11yViolations(container);
  });

  it('cancelled on Stripe Checkout: back here, nothing changed', async () => {
    setMockPlan({ key: 'free', ...STRIPE });
    seedSession();
    window.history.replaceState(
      null,
      '',
      '/settings/plan/?checkout=0193c1a0-0000-7000-8000-000000000044&provider=stripe&result=failed',
    );
    renderApp(<PlanScreen />);
    expect(await screen.findByTestId('plan-hosted-return')).toHaveTextContent(
      'The payment did not go through, so your plan has not changed.',
    );
    expect(screen.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  });

  it("the invoice list shows OUR invoices (never Stripe's), with the tax Stripe Tax added shown apart", async () => {
    setMockPlan({ key: 'starter', ...STRIPE });
    seedSession();
    renderApp(<PlanScreen />);
    const summary = await screen.findByTestId('plan-current');
    await userEvent.click(await within(summary).findByRole('button', { name: 'Show invoices' }));
    const rows = await within(await screen.findByTestId('plan-invoices')).findAllByTestId(
      'plan-invoice',
    );
    expect(rows[0]).toHaveTextContent('AT/2627/00002');
    expect(within(rows[0]!).queryByTestId('plan-invoice-issuer')).not.toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('No GST (export)');
    expect(rows[0]).toHaveTextContent('VAT 19% (DE): $19 (added by Stripe Tax)');
  });

  it('a failed renewal: Stripe retries; no Pay now, the link to pay on Stripe', async () => {
    setMockPlan({ key: 'starter', subscription: 'payment_failed', ...STRIPE });
    seedSession();
    renderApp(<PlanScreen />);
    const failed = await screen.findByTestId('plan-payment-failed');
    expect(within(failed).queryByRole('button', { name: 'Pay now' })).not.toBeInTheDocument();
    expect(within(failed).getByRole('link', { name: 'Update payment method' })).toHaveAttribute(
      'href',
      'https://invoice.stripe.com/i/EXAMPLEonly',
    );
  });
});
