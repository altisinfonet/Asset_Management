import type { components } from '@assettracker/api-client';
import { tokens } from '@assettracker/ui-tokens';
import { isPaymentRequired, type PaymentRequired } from './api';

/**
 * Razorpay Checkout in the browser (ED-79, plan decision 33). The API creates the Razorpay subscription and
 * answers a `ProviderCheckout` (the public key id, the subscription id, the texts); this module loads Razorpay's
 * `checkout.js` on demand (one script tag, once), opens the checkout with it and resolves with Razorpay's three
 * `razorpay_*` values once the payment went through, or `dismissed` when the person closed it. The page then
 * sends the three values to the API, which verifies the signature: nothing here is trusted on its own.
 *
 * No key is written in the code: the key id comes from the API's answer. The mock build and the tests never
 * reach razorpay.com: they install a stand-in opener with `setCheckoutOpener` (src/mocks/razorpay.ts).
 */
export type ProviderCheckout = components['schemas']['ProviderCheckout'];
export type CheckoutPayment = components['schemas']['PlanCheckoutConfirm'];

export type CheckoutOutcome =
  { status: 'paid'; payment: CheckoutPayment } | { status: 'dismissed' };

export type CheckoutOpener = (checkout: ProviderCheckout) => Promise<CheckoutOutcome>;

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
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  subscription_id: string;
  name: string;
  description: string;
  prefill: { name?: string; email?: string };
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

/** Opens Razorpay's own checkout with what the API answered. */
export const razorpayOpener: CheckoutOpener = async (checkout) => {
  const Razorpay = await loadRazorpayCheckout();
  return new Promise<CheckoutOutcome>((resolve) => {
    const instance = new Razorpay({
      key: checkout.key_id,
      subscription_id: checkout.subscription_id,
      name: checkout.name,
      description: checkout.description,
      prefill: {
        ...(checkout.prefill.name ? { name: checkout.prefill.name } : {}),
        ...(checkout.prefill.email ? { email: checkout.prefill.email } : {}),
      },
      notes: checkout.notes,
      theme: { color: tokens.color.light.primary.solid },
      handler: (response) =>
        resolve({
          status: 'paid',
          payment: {
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_subscription_id: response.razorpay_subscription_id,
            razorpay_signature: response.razorpay_signature,
          },
        }),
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

/** Opens the checkout of a `ProviderCheckout`: Razorpay's, or the stand-in of the mock build. */
export function openCheckout(checkout: ProviderCheckout): Promise<CheckoutOutcome> {
  return (opener ?? razorpayOpener)(checkout);
}

/**
 * A paid creation (ED-79): `POST /v1/signup/checkout` or `POST /v1/auth/new-organisation` on Starter or Pro.
 * With Razorpay the first call answers `202 payment_required` and creates nothing; the checkout opens, and the
 * SAME call is sent again with Razorpay's three values (`201` as before). `dismissed`: nothing was created.
 * Without Razorpay (the fake provider) the first answer is already the `201`.
 */
export async function payAndRepeat<T>(
  call: (payment?: CheckoutPayment) => Promise<T | PaymentRequired>,
): Promise<T | 'dismissed'> {
  const first = await call();
  if (!isPaymentRequired(first)) return first;
  const outcome = await openCheckout(first.checkout);
  if (outcome.status === 'dismissed') return 'dismissed';
  const second = await call(outcome.payment);
  if (isPaymentRequired(second)) throw new Error('The payment was not accepted.');
  return second;
}
