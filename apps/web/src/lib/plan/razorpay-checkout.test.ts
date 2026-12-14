import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderCheckout } from './razorpay-checkout';

/**
 * Razorpay Checkout in the browser (ED-79): the script is loaded once and on demand, a load that fails says
 * so and can be tried again, the checkout opens with what the API answered (no key in the code), and a paid
 * creation repeats the same call with Razorpay's three values. Nothing here reaches razorpay.com: the script
 * tag never loads in jsdom, and `window.Razorpay` is a test double.
 */
type Mod = typeof import('./razorpay-checkout');

/** MOCK values only (never a real key or id): an order checkout of ED-85. */
const CHECKOUT: ProviderCheckout = {
  provider: 'razorpay',
  provider_id: '0190a6b2-0000-7000-8000-00000000fa01',
  key_id: 'rzp_EXAMPLEonlyKeyId',
  checkout_id: '0193c1a0-0000-7000-8000-000000000002',
  order_id: 'order_EXAMPLEonly0002',
  customer_id: 'cust_EXAMPLEonly0001',
  recurring: true,
  amount: 412882,
  currency: 'INR',
  subscription_id: 'sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e02',
  plan: 'starter',
  interval: 'monthly',
  name: 'Asset Tracker',
  description: 'Starter plan, monthly',
  prefill: { name: 'Alice Admin', email: null, contact: '+919000090000' },
  notes: {
    checkout_id: '0193c1a0-0000-7000-8000-000000000002',
    plan: 'starter',
    interval: 'monthly',
  },
};
/** A checkout of 0.6.x (a Razorpay subscription, no order). */
const LEGACY: ProviderCheckout = {
  ...CHECKOUT,
  order_id: null,
  customer_id: null,
  recurring: false,
  subscription_id: 'sub_EXAMPLEonly0002',
};

let mod: Mod;
beforeEach(async () => {
  vi.resetModules();
  mod = await import('./razorpay-checkout');
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  delete (window as { Razorpay?: unknown }).Razorpay;
});
afterEach(() => {
  delete (window as { Razorpay?: unknown }).Razorpay;
});

const scripts = () =>
  [...document.head.querySelectorAll('script')].filter(
    (s) => s.src === mod.RAZORPAY_CHECKOUT_SCRIPT,
  );

describe('loadRazorpayCheckout', () => {
  it('adds one script tag for checkout.razorpay.com, once, and resolves with window.Razorpay', async () => {
    const first = mod.loadRazorpayCheckout();
    const second = mod.loadRazorpayCheckout();
    expect(scripts()).toHaveLength(1);
    expect(mod.RAZORPAY_CHECKOUT_SCRIPT).toBe('https://checkout.razorpay.com/v1/checkout.js');
    const Fake = vi.fn();
    (window as { Razorpay?: unknown }).Razorpay = Fake;
    scripts()[0]!.dispatchEvent(new Event('load'));
    await expect(first).resolves.toBe(Fake);
    await expect(second).resolves.toBe(Fake);
    // already there: no new tag
    await expect(mod.loadRazorpayCheckout()).resolves.toBe(Fake);
    expect(scripts()).toHaveLength(1);
  });

  it('a script that cannot load is a CheckoutLoadError, and the next call tries again', async () => {
    const failed = mod.loadRazorpayCheckout();
    scripts()[0]!.dispatchEvent(new Event('error'));
    await expect(failed).rejects.toBeInstanceOf(mod.CheckoutLoadError);
    expect(scripts()).toHaveLength(0);
    void mod.loadRazorpayCheckout();
    expect(scripts()).toHaveLength(1);
  });
});

describe('razorpayOpener', () => {
  function fakeRazorpay() {
    const opened: Array<Record<string, unknown>> = [];
    class Fake {
      constructor(public options: Record<string, unknown>) {
        opened.push(options);
      }
      open() {}
      on() {}
    }
    (window as { Razorpay?: unknown }).Razorpay = Fake;
    return opened;
  }

  it('opens the order with the customer and recurring (ED-85); the handler resolves paid with checkout_id', async () => {
    const opened = fakeRazorpay();
    const outcome = mod.razorpayOpener(CHECKOUT);
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    const options = opened[0]!;
    expect(options).toMatchObject({
      key: 'rzp_EXAMPLEonlyKeyId',
      order_id: 'order_EXAMPLEonly0002',
      customer_id: 'cust_EXAMPLEonly0001',
      recurring: '1',
      amount: 412882,
      currency: 'INR',
      name: 'Asset Tracker',
      description: 'Starter plan, monthly',
      // a null prefill is left out
      prefill: { name: 'Alice Admin', contact: '+919000090000' },
      notes: CHECKOUT.notes,
      theme: { color: expect.stringMatching(/^#[0-9A-Fa-f]{6}$/) },
    });
    expect(options).not.toHaveProperty('subscription_id');
    (options.handler as (r: unknown) => void)({
      razorpay_payment_id: 'pay_EXAMPLEonly0001',
      razorpay_order_id: 'order_EXAMPLEonly0002',
      razorpay_signature: 'sig_EXAMPLEonly',
      razorpay_extra: 'ignored',
    });
    await expect(outcome).resolves.toEqual({
      status: 'paid',
      payment: {
        checkout_id: '0193c1a0-0000-7000-8000-000000000002',
        razorpay_payment_id: 'pay_EXAMPLEonly0001',
        razorpay_order_id: 'order_EXAMPLEonly0002',
        razorpay_signature: 'sig_EXAMPLEonly',
      },
    });
  });

  it('a checkout of 0.6.x without an order still opens its subscription', async () => {
    const opened = fakeRazorpay();
    const outcome = mod.razorpayOpener(LEGACY);
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    const options = opened[0]!;
    expect(options).toMatchObject({ subscription_id: 'sub_EXAMPLEonly0002' });
    expect(options).not.toHaveProperty('order_id');
    (options.handler as (r: unknown) => void)({
      razorpay_payment_id: 'pay_EXAMPLEonly0001',
      razorpay_subscription_id: 'sub_EXAMPLEonly0002',
      razorpay_signature: 'sig_EXAMPLEonly',
    });
    await expect(outcome).resolves.toEqual({
      status: 'paid',
      payment: {
        razorpay_payment_id: 'pay_EXAMPLEonly0001',
        razorpay_subscription_id: 'sub_EXAMPLEonly0002',
        razorpay_signature: 'sig_EXAMPLEonly',
      },
    });
  });

  it('closing the checkout resolves dismissed', async () => {
    const opened = fakeRazorpay();
    const outcome = mod.razorpayOpener(CHECKOUT);
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    (opened[0]!.modal as { ondismiss: () => void }).ondismiss();
    await expect(outcome).resolves.toEqual({ status: 'dismissed' });
  });

  it('openCheckout uses a stand-in when one is set', async () => {
    const stand = vi.fn().mockResolvedValue({ status: 'dismissed' });
    mod.setCheckoutOpener(stand);
    await expect(mod.openCheckout(CHECKOUT)).resolves.toEqual({ status: 'dismissed' });
    expect(stand).toHaveBeenCalledWith(CHECKOUT, { purpose: 'plan' });
    mod.setCheckoutOpener(null);
  });
});

describe('payAndRepeat (a paid creation)', () => {
  const PAID = {
    checkout_id: '0193c1a0-0000-7000-8000-000000000002',
    razorpay_payment_id: 'pay_EXAMPLEonly0001',
    razorpay_order_id: 'order_EXAMPLEonly0002',
    razorpay_signature: 'sig_EXAMPLEonly',
  };

  it('an answer that is not 202 is the answer (the fake provider): no checkout', async () => {
    const stand = vi.fn();
    mod.setCheckoutOpener(stand);
    const call = vi.fn().mockResolvedValue({ status: 'authenticated' });
    await expect(mod.payAndRepeat(call)).resolves.toEqual({ status: 'authenticated' });
    expect(call).toHaveBeenCalledTimes(1);
    expect(stand).not.toHaveBeenCalled();
  });

  it('202: opens the checkout, then the same call with the three values', async () => {
    mod.setCheckoutOpener(async () => ({ status: 'paid', payment: PAID }));
    const call = vi
      .fn()
      .mockResolvedValueOnce({ status: 'payment_required', checkout: CHECKOUT })
      .mockResolvedValueOnce({ status: 'authenticated' });
    await expect(mod.payAndRepeat(call)).resolves.toEqual({ status: 'authenticated' });
    expect(call.mock.calls).toEqual([[], [PAID]]);
  });

  it('dismissed: no second call', async () => {
    mod.setCheckoutOpener(async () => ({ status: 'dismissed' }));
    const call = vi.fn().mockResolvedValue({ status: 'payment_required', checkout: CHECKOUT });
    await expect(mod.payAndRepeat(call)).resolves.toBe('dismissed');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('a second 202 is an error, never a loop', async () => {
    mod.setCheckoutOpener(async () => ({ status: 'paid', payment: PAID }));
    const call = vi.fn().mockResolvedValue({ status: 'payment_required', checkout: CHECKOUT });
    await expect(mod.payAndRepeat(call)).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(2);
  });
});
