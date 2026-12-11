import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
      'Audit log: Kept for 1 month on your plan',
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
 * MOCK DATA (1.00 INR and the like): no real price is decided (F-23).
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
    expect(price('starter')).toHaveTextContent(/^₹1 a month$/);
    expect(price('pro')).toHaveTextContent(/^₹2 a month$/);
    expect(price('free')).toHaveTextContent('Free');
    expect(price('enterprise')).toHaveTextContent('Price on request');
    await userEvent.click(screen.getByRole('radio', { name: 'Yearly' }));
    expect(price('starter')).toHaveTextContent(/^₹10 a year$/);
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-monthly'),
    ).toHaveTextContent('That is ₹0.83 a month');
    await expectNoA11yViolations(container);
  });

  it('an offer without a price says "Prices are not set yet" and has no buy button', async () => {
    setMockPlan({
      key: 'free',
      provider: 'razorpay',
      assetsInUse: 10,
      razorpayPrices: { pro: { monthly: null, yearly: null } },
    });
    seedSession();
    renderApp(<PlanScreen />);
    const pro = await screen.findByTestId('plan-offer-pro');
    expect(within(pro).getByTestId('plan-offer-price')).toHaveTextContent('Prices are not set yet');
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
    expect(within(sub).getByTestId('plan-subscription-price')).toHaveTextContent('₹1 a month');
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Paid');
    expect(within(sub).getByText(/^Renews on /)).toBeVisible();
    expect(screen.getByTestId('plan-change-note')).toHaveTextContent(
      'Changing plan starts a new subscription today; the unused days of the current one are not refunded.',
    );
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
    expect(within(sub).getByTestId('plan-subscription-price')).toHaveTextContent('₹2 a month');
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

  it('a failed payment: the danger banner with the grace date and the link to update the payment method', async () => {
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
    const link = within(failed).getByRole('link', { name: /Update the payment method/ });
    expect(link).toHaveAttribute('href', 'https://rzp.io/rzp/EXAMPLEonly');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('plan-subscription-state')).toHaveTextContent('Payment failed');
    // told once: the grace warning line does not repeat it
    expect(screen.queryByText(/The last payment for your plan failed/)).toBeNull();
    await expectNoA11yViolations(container);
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

  it('invoices load only when asked: rows with the amount and a View link; empty and error states', async () => {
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
    expect(rows[0]).toHaveTextContent('₹2');
    expect(rows[0]).not.toHaveTextContent('₹2.00');
    expect(within(summary).getByRole('button', { name: 'Hide invoices' })).toBeVisible();
    expect(rows[0]).toHaveTextContent('Paid');
    const view = within(rows[0]!).getByRole('link', { name: /^View the invoice of / });
    expect(view).toHaveAttribute('target', '_blank');
    expect(view).toHaveAttribute('rel', 'noopener noreferrer');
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
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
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
});
