import type { components } from '@assettracker/api-client';
import { tokens } from '@assettracker/ui-tokens';
import { isPaymentRequired, type PaymentRequired } from './api';
import { cashfreeOpener } from './cashfree-checkout';
import {
  goToHostedCheckout,
  goToRedirectCheckout,
  type HostedCheckoutStash,
  type HostedResume,
} from './hosted-checkout';
import { paddleOpener } from './paddle-checkout';

/**
 * Razorpay Checkout in the browser (ED-79, ED-85). The API records our subscription and its first payment and
 * answers a `ProviderCheckout`: the public key id, Razorpay's `order_id` and `customer_id`, `recurring` (the payment
 * also saves the card e-mandate or UPI AutoPay our renewals charge), our `checkout_id` and the texts. This module
 * loads Razorpay's `checkout.js` on demand (one script tag, once), opens the checkout with it and resolves with
 * `checkout_id` and Razorpay's `razorpay_payment_id`, `razorpay_order_id` and `razorpay_signature` once the payment
 * went through, or `dismissed` when the person closed it. The page then sends them to the API, which verifies the
 * signature against its own order: nothing here is trusted on its own. A checkout of 0.6.x (a Razorpay
 * subscription, no `order_id`) still opens the old way.
 *
 * No key is written in the code: the key id comes from the API's answer. The mock build and the tests never
 * reach razorpay.com: they install a stand-in opener with `setCheckoutOpener` (src/mocks/razorpay.ts).
 *
 * PayU (ED-85 phase 2) is a HOSTED checkout: the answer carries `form` and the browser leaves for PayU's page by a
 * form POST (`hosted-checkout.ts`); the result comes back on Settings > Plan and billing (or the sign-up's payment
 * return), so its promise never settles here.
 */
export type ProviderCheckout = components['schemas']['ProviderCheckout'];
export type CheckoutPayment = components['schemas']['PlanCheckoutConfirm'];

export type CheckoutOutcome =
  { status: 'paid'; payment: CheckoutPayment } | { status: 'dismissed' };

/** What the page is doing, for a hosted checkout's way back (`hosted-checkout.ts`). */
export interface CheckoutContext {
  purpose: HostedCheckoutStash['purpose'];
  resume?: HostedResume;
}

export type CheckoutOpener = (
  checkout: ProviderCheckout,
  context?: CheckoutContext,
) => Promise<CheckoutOutcome>;

/** Razorpay's script; the edge headers allow it (security-headers.mjs, ED-79). */
export const RAZORPAY_CHECKOUT_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

/** `checkout.js` could not be loaded (offline, blocked by an extension or a network filter). */
export class CheckoutLoadError extends Error {
  constructor() {
    super('The payment page could not be loaded.');
    this.name = 'CheckoutLoadError';
  }
}

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  /** ED-85: an order (with `customer_id` and `recurring` for the saved payment method). */
  order_id?: string;
  customer_id?: string;
  /** Razorpay's recurring payments take the string "1". */
  recurring?: '1';
  amount?: number;
  currency?: string;
  /** 0.6.x: a Razorpay subscription. */
  subscription_id?: string;
  name: string;
  description: string;
  prefill: { name?: string; email?: string; contact?: string };
  notes: Record<string, string>;
  theme: { color: string };
  handler: (response: RazorpayResponse) => void;
  modal: { ondismiss: () => void };
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', handler: (response: unknown) => void): void;
}

type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

let loading: Promise<RazorpayConstructor> | null = null;

/** Loads `checkout.js` once; a failed load can be tried again. */
export function loadRazorpayCheckout(doc: Document = document): Promise<RazorpayConstructor> {
  const ready = (doc.defaultView as (Window & { Razorpay?: RazorpayConstructor }) | null)?.Razorpay;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = RAZORPAY_CHECKOUT_SCRIPT;
    script.async = true;
    script.onload = () => {
      const loaded = (doc.defaultView as (Window & { Razorpay?: RazorpayConstructor }) | null)
        ?.Razorpay;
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

/** Razorpay Checkout's options for what the API answered (an order since ED-85; a subscription before). */
export function razorpayOptions(
  checkout: ProviderCheckout,
): Omit<RazorpayOptions, 'handler' | 'modal'> {
  const order = checkout.order_id
    ? {
        order_id: checkout.order_id,
        ...(checkout.customer_id ? { customer_id: checkout.customer_id } : {}),
        ...(checkout.recurring ? { recurring: '1' as const } : {}),
        amount: checkout.amount,
        currency: checkout.currency,
      }
    : { subscription_id: checkout.subscription_id };
  return {
    key: checkout.key_id,
    ...order,
    name: checkout.name,
    description: checkout.description,
    prefill: {
      ...(checkout.prefill.name ? { name: checkout.prefill.name } : {}),
      ...(checkout.prefill.email ? { email: checkout.prefill.email } : {}),
      ...(checkout.prefill.contact ? { contact: checkout.prefill.contact } : {}),
    },
    notes: checkout.notes,
    theme: { color: tokens.color.light.primary.solid },
  };
}

/** What the API is sent back after a payment: our checkout id with Razorpay's values. */
export function paymentOf(checkout: ProviderCheckout, response: RazorpayResponse): CheckoutPayment {
  if (checkout.order_id) {
    return {
      ...(checkout.checkout_id ? { checkout_id: checkout.checkout_id } : {}),
      razorpay_payment_id: response.razorpay_payment_id,
      razorpay_order_id: response.razorpay_order_id ?? checkout.order_id,
      razorpay_signature: response.razorpay_signature,
    };
  }
  return {
    razorpay_payment_id: response.razorpay_payment_id,
    razorpay_subscription_id: response.razorpay_subscription_id ?? checkout.subscription_id,
    razorpay_signature: response.razorpay_signature,
  };
}

/** Opens Razorpay's own checkout with what the API answered. */
export const razorpayOpener: CheckoutOpener = async (checkout) => {
  const Razorpay = await loadRazorpayCheckout();
  return new Promise<CheckoutOutcome>((resolve) => {
    const instance = new Razorpay({
      ...razorpayOptions(checkout),
      handler: (response) => resolve({ status: 'paid', payment: paymentOf(checkout, response) }),
      // closing the checkout (also after a failed attempt) changes nothing
      modal: { ondismiss: () => resolve({ status: 'dismissed' }) },
    });
    instance.open();
  });
};

let opener: CheckoutOpener | null = null;

/** The mock build and tests put a stand-in here (null: Razorpay's own checkout again). */
export function setCheckoutOpener(next: CheckoutOpener | null): void {
  opener = next;
}

/**
 * The real opener: PayU's hosted page (a form POST, the page leaves), Stripe Checkout (the page goes there),
 * Cashfree's checkout (a new tab), Paddle's overlay, or Razorpay Checkout.
 */
export const providerOpener: CheckoutOpener = (checkout, context) =>
  checkout.form
    ? goToHostedCheckout(checkout, context?.purpose ?? 'plan', context?.resume)
    : checkout.provider === 'stripe'
      ? // ED-99: Stripe Checkout, Stripe's page the browser goes to (and comes back from)
        goToRedirectCheckout(checkout, context?.purpose ?? 'plan', context?.resume)
      : checkout.provider === 'cashfree'
        ? cashfreeOpener(checkout)
        : checkout.provider === 'paddle'
          ? // ED-89: Paddle's overlay (Merchant of Record), in the page's language
            paddleOpener(checkout, { language: document.documentElement.lang || 'en' })
          : razorpayOpener(checkout);

/** Opens the checkout of a `ProviderCheckout`: the provider's own, or the mock build's stand-in. */
export function openCheckout(
  checkout: ProviderCheckout,
  context: CheckoutContext = { purpose: 'plan' },
): Promise<CheckoutOutcome> {
  return (opener ?? providerOpener)(checkout, context);
}

/**
 * A paid creation (ED-79, ED-85): `POST /v1/signup/checkout` or `POST /v1/auth/new-organisation` on Starter or Pro.
 * With Razorpay the first call answers `202 payment_required` and creates nothing; the checkout opens, and the
 * SAME call is sent again with `checkout_id` and Razorpay's values (`201` as before). `dismissed`: nothing was created.
 * Without Razorpay (the fake provider) the first answer is already the `201`. With PayU the page leaves for PayU's
 * hosted page and `resume` says what to send again on the way back (`/signup/payment-return/`).
 */
export async function payAndRepeat<T>(
  call: (payment?: CheckoutPayment) => Promise<T | PaymentRequired>,
  resume?: HostedResume,
): Promise<T | 'dismissed'> {
  const first = await call();
  if (!isPaymentRequired(first)) return first;
  const outcome = await openCheckout(first.checkout, {
    purpose: 'creation',
    ...(resume ? { resume } : {}),
  });
  if (outcome.status === 'dismissed') return 'dismissed';
  const second = await call(outcome.payment);
  if (isPaymentRequired(second)) throw new Error('The payment was not accepted.');
  return second;
}
