import type { CheckoutOutcome, CheckoutPayment, ProviderCheckout } from './razorpay-checkout';
import { CheckoutLoadError } from './razorpay-checkout';

/**
 * Paddle's overlay checkout in the browser (ED-89, 0.8.3). Paddle is the Merchant of Record for customers outside
 * India: the API creates a Paddle transaction at our price and answers a `ProviderCheckout` with `provider: 'paddle'`,
 * the client-side token (`key_id`, public: it can only open checkouts), the transaction (`order_id`) and the
 * `environment`. This module loads Paddle.js v2 from cdn.paddle.com on demand (one script tag, once), sets the
 * sandbox when asked (`Paddle.Environment.set`), initialises it once per page (`Paddle.Initialize`, its
 * `eventCallback` routed to the checkout that is open) and opens the overlay with the transaction
 * (`Paddle.Checkout.open({ transactionId })`, https://developer.paddle.com/paddlejs/methods/paddle-checkout-open).
 *
 * `checkout.completed` resolves `paid` with our `checkout_id` alone: the page sends it to the API, which FETCHES the
 * transaction from Paddle with the API key (nothing here is trusted on its own). `checkout.closed` before that
 * resolves `dismissed`: nothing changes. Paddle may still be finishing the transaction when its overlay says
 * "completed": `confirmPaddle` asks the API again a few times before telling the customer that the plan changes once
 * Paddle confirms (its signed webhook completes it). The mock build and the tests never reach paddle.com
 * (`setCheckoutOpener`, src/mocks/razorpay.ts).
 */

/** Paddle.js v2; the web's CSP allows its hosts (security-headers.mjs). */
export const PADDLE_JS_SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';

export interface PaddleEvent {
  name?: string;
  data?: unknown;
}

export interface PaddleGlobal {
  Environment: { set(environment: 'sandbox' | 'production'): void };
  Initialize(options: { token: string; eventCallback?: (event: PaddleEvent) => void }): void;
  Checkout: {
    open(options: {
      transactionId: string;
      settings?: { displayMode?: 'overlay' | 'inline'; locale?: string };
      customer?: { email: string };
    }): void;
    close?(): void;
  };
}

type PaddleWindow = Window & { Paddle?: PaddleGlobal };

let loading: Promise<PaddleGlobal> | null = null;
/** The token Paddle.js was initialised with on this page ("Only one call per page"). */
let initialisedWith: string | null = null;
/** The checkout that is open: Paddle's events go to it. */
let listener: ((event: PaddleEvent) => void) | null = null;

/** Loads Paddle.js once; a failed load can be tried again. */
export function loadPaddle(doc: Document = document): Promise<PaddleGlobal> {
  const ready = (doc.defaultView as PaddleWindow | null)?.Paddle;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<PaddleGlobal>((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = PADDLE_JS_SCRIPT;
    script.async = true;
    script.onload = () => {
      const loaded = (doc.defaultView as PaddleWindow | null)?.Paddle;
      if (loaded) resolve(loaded);
      else fail();
    };
    const fail = () => {
      script.remove();
      loading = null;
      reject(new CheckoutLoadError());
    };
    script.onerror = fail;
    doc.head.appendChild(script);
  });
  return loading;
}

/** Tests: forget the page's Paddle.js state. */
export function resetPaddleForTests(): void {
  loading = null;
  initialisedWith = null;
  listener = null;
}

/** What the API is sent back: our checkout id alone (the API fetches the transaction from Paddle). */
export function paddlePaymentOf(checkout: ProviderCheckout): CheckoutPayment {
  return { checkout_id: checkout.checkout_id };
}

/**
 * Paddle's checkout locales we use (its `settings.locale`); others fall back to English. Paddle's documented list
 * (developer.paddle.com, `Paddle.Checkout.open()`, checked 2026-12-22) has no Bengali (`bn`), so Paddle shows English
 * for it.
 */
const PADDLE_LOCALES = new Set(['en', 'hi', 'es', 'fr', 'de', 'ar']);

/** Opens Paddle's overlay checkout with the transaction and waits for it to complete or close. */
export async function paddleOpener(
  checkout: ProviderCheckout,
  opts: { language?: string; doc?: Document } = {},
): Promise<CheckoutOutcome> {
  if (!checkout.order_id || !checkout.key_id) throw new CheckoutLoadError();
  const Paddle = await loadPaddle(opts.doc);
  if (initialisedWith === null) {
    if (checkout.environment === 'sandbox') Paddle.Environment.set('sandbox');
    Paddle.Initialize({
      token: checkout.key_id,
      eventCallback: (event) => listener?.(event),
    });
    initialisedWith = checkout.key_id;
  }
  const language = opts.language && PADDLE_LOCALES.has(opts.language) ? opts.language : 'en';
  return new Promise<CheckoutOutcome>((resolve) => {
    let done = false;
    listener = (event) => {
      if (done) return;
      if (event.name === 'checkout.completed') {
        done = true;
        listener = null;
        resolve({ status: 'paid', payment: paddlePaymentOf(checkout) });
      } else if (event.name === 'checkout.closed') {
        done = true;
        listener = null;
        resolve({ status: 'dismissed' });
      }
    };
    Paddle.Checkout.open({
      transactionId: checkout.order_id!,
      settings: { displayMode: 'overlay', locale: language },
      ...(checkout.prefill.email ? { customer: { email: checkout.prefill.email } } : {}),
    });
  });
}

/** The plan did not change yet: Paddle took the payment, the API has not seen it completed; its webhook will. */
export class PaddlePendingError extends Error {
  constructor() {
    super('Paddle has not confirmed the payment yet.');
    this.name = 'PaddlePendingError';
  }
}

const isVerificationFailure = (err: unknown) =>
  (err as { code?: unknown } | null)?.code === 'payment-verification-failed';

/**
 * Sends Paddle's completed checkout to the API, asking again while the API answers `400 payment-verification-failed`
 * (Paddle still finishing the transaction), then `PaddlePendingError`: the plan changes when Paddle's webhook arrives.
 */
export async function confirmPaddle<T>(
  confirm: (payment: CheckoutPayment) => Promise<T>,
  payment: CheckoutPayment,
  opts: { attempts?: number; delayMs?: number } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 5;
  const delayMs = opts.delayMs ?? 2000;
  for (let i = 1; ; i++) {
    try {
      return await confirm(payment);
    } catch (err) {
      if (!isVerificationFailure(err)) throw err;
      if (i >= attempts) throw new PaddlePendingError();
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
