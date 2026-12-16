import { ApiError } from '@assettracker/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaddleEvent } from './paddle-checkout';
import type { ProviderCheckout } from './razorpay-checkout';

/**
 * Paddle's overlay checkout in the browser (ED-89): Paddle.js is loaded once and on demand, the sandbox set when the
 * account is one, `Initialize` called once per page with the client-side token from the API (no key in the code), the
 * overlay opened with the transaction; `checkout.completed` answers our checkout id alone (the API fetches the
 * transaction), `checkout.closed` changes nothing. A confirmation refused while Paddle finishes is asked again.
 * Nothing here reaches paddle.com: the script tag never loads in jsdom and `window.Paddle` is a double.
 */
type Mod = typeof import('./paddle-checkout');

/** MOCK values only (never a real token or transaction). */
const CHECKOUT: ProviderCheckout = {
  provider: 'paddle',
  provider_id: '0190a6b2-0000-7000-8000-00000000fa14',
  key_id: 'test_EXAMPLEonlyClientToken',
  checkout_id: '0193c1a0-0000-7000-8000-000000000004',
  order_id: 'txn_examplemock00000000004',
  customer_id: null,
  recurring: true,
  environment: 'sandbox',
  amount: 10000,
  currency: 'USD',
  subscription_id: 'sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e04',
  plan: 'starter',
  interval: 'monthly',
  name: 'Asset Tracker',
  description: 'Starter plan, monthly',
  prefill: { name: 'Alice Admin', email: 'alice@example.org', contact: null },
  notes: {},
};

let mod: Mod;
let callback: ((event: PaddleEvent) => void) | undefined;
const paddle = {
  Environment: { set: vi.fn() },
  Initialize: vi.fn((options: { eventCallback?: (event: PaddleEvent) => void }) => {
    callback = options.eventCallback;
  }),
  Checkout: { open: vi.fn() },
};

beforeEach(async () => {
  vi.resetModules();
  mod = await import('./paddle-checkout');
  mod.resetPaddleForTests();
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  paddle.Environment.set.mockClear();
  paddle.Initialize.mockClear();
  paddle.Checkout.open.mockClear();
  callback = undefined;
  (window as { Paddle?: unknown }).Paddle = paddle;
});
afterEach(() => {
  delete (window as { Paddle?: unknown }).Paddle;
});

describe('Paddle checkout (ED-89)', () => {
  it('sets the sandbox, initialises once with the token, opens the overlay; completed answers our checkout id', async () => {
    const outcome = mod.paddleOpener(CHECKOUT, { language: 'de' });
    await vi.waitFor(() => expect(paddle.Checkout.open).toHaveBeenCalled());
    expect(paddle.Environment.set).toHaveBeenCalledWith('sandbox');
    expect(paddle.Initialize).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'test_EXAMPLEonlyClientToken' }),
    );
    expect(paddle.Checkout.open).toHaveBeenCalledWith({
      transactionId: 'txn_examplemock00000000004',
      settings: { displayMode: 'overlay', locale: 'de' },
      customer: { email: 'alice@example.org' },
    });
    callback?.({ name: 'checkout.loaded' });
    callback?.({ name: 'checkout.completed', data: {} });
    await expect(outcome).resolves.toEqual({
      status: 'paid',
      payment: { checkout_id: '0193c1a0-0000-7000-8000-000000000004' },
    });
    // a second checkout on the same page: Paddle.js is not initialised again
    const again = mod.paddleOpener({ ...CHECKOUT, environment: 'production' });
    await vi.waitFor(() => expect(paddle.Checkout.open).toHaveBeenCalledTimes(2));
    expect(paddle.Initialize).toHaveBeenCalledTimes(1);
    callback?.({ name: 'checkout.closed' });
    await expect(again).resolves.toEqual({ status: 'dismissed' });
  });

  it('production sets no environment; an unknown language opens in English; no email, no customer', async () => {
    const outcome = mod.paddleOpener(
      { ...CHECKOUT, environment: 'production', prefill: { name: null, email: null } },
      { language: 'xx' },
    );
    await vi.waitFor(() => expect(paddle.Checkout.open).toHaveBeenCalled());
    expect(paddle.Environment.set).not.toHaveBeenCalled();
    expect(paddle.Checkout.open).toHaveBeenCalledWith({
      transactionId: CHECKOUT.order_id,
      settings: { displayMode: 'overlay', locale: 'en' },
    });
    callback?.({ name: 'checkout.closed' });
    await expect(outcome).resolves.toEqual({ status: 'dismissed' });
  });

  it('loads Paddle.js from cdn.paddle.com when it is not there yet; a failed load can be tried again', async () => {
    delete (window as { Paddle?: unknown }).Paddle;
    const loading = mod.loadPaddle();
    const script = document.head.querySelector('script');
    expect(script?.src).toBe('https://cdn.paddle.com/paddle/v2/paddle.js');
    script?.dispatchEvent(new Event('error'));
    await expect(loading).rejects.toMatchObject({ name: 'CheckoutLoadError' });
    expect(document.head.querySelector('script')).toBeNull();
    const second = mod.loadPaddle();
    (window as { Paddle?: unknown }).Paddle = paddle;
    document.head.querySelector('script')?.dispatchEvent(new Event('load'));
    await expect(second).resolves.toBe(paddle);
  });

  it('without a transaction or token it cannot open', async () => {
    await expect(mod.paddleOpener({ ...CHECKOUT, order_id: null })).rejects.toMatchObject({
      name: 'CheckoutLoadError',
    });
  });

  it('a confirmation refused while Paddle finishes is asked again, then the customer is told to wait', async () => {
    const refused = new ApiError('x', 400, { code: 'payment-verification-failed' });
    const confirm = vi
      .fn()
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce({ plan: { key: 'starter' } });
    await expect(
      mod.confirmPaddle(confirm, { checkout_id: 'c' }, { attempts: 3, delayMs: 0 }),
    ).resolves.toEqual({ plan: { key: 'starter' } });
    expect(confirm).toHaveBeenCalledTimes(2);
    const never = vi.fn().mockRejectedValue(refused);
    await expect(
      mod.confirmPaddle(never, { checkout_id: 'c' }, { attempts: 3, delayMs: 0 }),
    ).rejects.toBeInstanceOf(mod.PaddlePendingError);
    expect(never).toHaveBeenCalledTimes(3);
    // another problem is not asked again
    const other = vi.fn().mockRejectedValue(new ApiError('x', 409, { code: 'conflict' }));
    await expect(mod.confirmPaddle(other, { checkout_id: 'c' })).rejects.toBeInstanceOf(ApiError);
    expect(other).toHaveBeenCalledTimes(1);
  });
});
