import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderCheckout } from './razorpay-checkout';

/**
 * Cashfree's hosted subscription checkout in the browser (ED-85, 0.7.1): cashfree.js is loaded once and on demand,
 * `subscriptionsCheckout` opens Cashfree's page in a new tab with the API's session (no key in the code), and the
 * waiting dialog resolves with our checkout id and Cashfree's subscription id ("I have paid") or changes nothing
 * (Cancel). Nothing here reaches cashfree.com: the script tag never loads in jsdom and `window.Cashfree` is a double.
 */
type Mod = typeof import('./cashfree-checkout');

/** MOCK values only (never a real app id or session). */
const CHECKOUT: ProviderCheckout = {
  provider: 'cashfree',
  provider_id: '0190a6b2-0000-7000-8000-00000000fa03',
  key_id: 'TESTEXAMPLEonlyAppId',
  checkout_id: '0193c1a0-0000-7000-8000-000000000003',
  order_id: 'at_0193c1a0000070008000000000000003',
  customer_id: '23639858',
  recurring: true,
  session_id: 'subs_session_EXAMPLEonly',
  environment: 'sandbox',
  amount: 412882,
  currency: 'INR',
  subscription_id: 'sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e03',
  plan: 'starter',
  interval: 'monthly',
  name: 'Asset Tracker',
  description: 'Starter plan, monthly',
  prefill: { name: 'Alice Admin', email: 'alice@example.org', contact: '+919000090000' },
  notes: {},
};

let mod: Mod;
const subscriptionsCheckout = vi.fn(async () => ({ redirect: true }));
const factory = vi.fn(() => ({ subscriptionsCheckout }));

beforeEach(async () => {
  vi.resetModules();
  mod = await import('./cashfree-checkout');
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  subscriptionsCheckout.mockClear();
  factory.mockClear();
  (window as { Cashfree?: unknown }).Cashfree = factory;
});
afterEach(() => {
  delete (window as { Cashfree?: unknown }).Cashfree;
  document.body.querySelectorAll('dialog').forEach((d) => d.remove());
});

describe('Cashfree checkout (ED-85)', () => {
  it('opens the session in a new tab in the account mode, and "I have paid" answers our checkout and subscription', async () => {
    const outcome = mod.cashfreeOpener(CHECKOUT);
    const dialog = await screen.findByTestId('cashfree-wait');
    expect(factory).toHaveBeenCalledWith({ mode: 'sandbox' });
    expect(subscriptionsCheckout).toHaveBeenCalledWith({
      subsSessionId: 'subs_session_EXAMPLEonly',
      redirectTarget: '_blank',
    });
    expect(within(dialog).getByText('Complete the payment at Cashfree')).toBeTruthy();
    expect(within(dialog).getByText(/Pay ₹4,128.82 there/)).toBeTruthy();
    // blocked tab: opened again from a click
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Open the payment page again' }),
    );
    expect(subscriptionsCheckout).toHaveBeenCalledTimes(2);
    await userEvent.click(within(dialog).getByRole('button', { name: 'I have paid' }));
    await expect(outcome).resolves.toEqual({
      status: 'paid',
      payment: {
        checkout_id: CHECKOUT.checkout_id,
        provider_response: { subscription_id: CHECKOUT.order_id },
      },
    });
    expect(screen.queryByTestId('cashfree-wait')).toBeNull();
  });

  it('Cancel changes nothing; a production account opens Cashfree in production mode', async () => {
    const outcome = mod.cashfreeOpener({ ...CHECKOUT, environment: 'production' });
    const dialog = await screen.findByTestId('cashfree-wait');
    expect(factory).toHaveBeenCalledWith({ mode: 'production' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await expect(outcome).resolves.toEqual({ status: 'dismissed' });
  });

  it('a checkout without a session, or a script that cannot load, says the page could not be loaded', async () => {
    const { CheckoutLoadError } = await import('./razorpay-checkout');
    await expect(mod.cashfreeOpener({ ...CHECKOUT, session_id: undefined })).rejects.toBeInstanceOf(
      CheckoutLoadError,
    );
    delete (window as { Cashfree?: unknown }).Cashfree;
    const loading = mod.loadCashfree();
    const script = document.head.querySelector('script')!;
    expect(script.src).toBe(mod.CASHFREE_SDK_SCRIPT);
    script.dispatchEvent(new Event('error'));
    await expect(loading).rejects.toBeInstanceOf(CheckoutLoadError);
    // tried again: a new tag
    void mod.loadCashfree().catch(() => undefined);
    expect(document.head.querySelectorAll('script')).toHaveLength(1);
  });

  it('openCheckout chooses Cashfree for a Cashfree checkout', async () => {
    const checkout = await import('./razorpay-checkout');
    checkout.setCheckoutOpener(null);
    const outcome = checkout.openCheckout(CHECKOUT);
    const dialog = await screen.findByTestId('cashfree-wait');
    expect(subscriptionsCheckout).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await expect(outcome).resolves.toEqual({ status: 'dismissed' });
  });
});
