import { goToHostedCheckout, goToRedirectCheckout } from '@/lib/plan/hosted-checkout';
import { paddlePaymentOf } from '@/lib/plan/paddle-checkout';
import {
  CheckoutLoadError,
  paymentOf,
  type CheckoutOpener,
  type CheckoutOutcome,
} from '@/lib/plan/razorpay-checkout';

/**
 * Stand-in for Razorpay Checkout in the mock build and the tests (ED-79, ED-85): nothing reaches razorpay.com. The
 * mock "payment" of the checkout's order succeeds at once with Razorpay-shaped values the mock API accepts
 * (`mockSignature`), unless a test or the developer sets `localStorage['at-mock-razorpay']`:
 *
 *   "dismiss"         the person closes the payment page (nothing changes)
 *   "bad-signature"   the payment comes back with a signature that does not verify (`400`)
 *   "load-error"      checkout.js cannot be loaded
 *
 * Every id here is an obvious example (`pay_EXAMPLEonly...`), never a real Razorpay value. Mock-only.
 */
export const MOCK_RAZORPAY_KEY = 'at-mock-razorpay';

/** The signature the mock API accepts for an order (the real one is an HMAC of `order_id|payment_id`). */
export function mockSignature(orderId: string): string {
  return `sig_EXAMPLEonly_${orderId}`;
}

function mode(): string | null {
  try {
    return globalThis.localStorage?.getItem(MOCK_RAZORPAY_KEY) ?? null;
  } catch {
    return null;
  }
}

let payments = 0;

export const mockRazorpayOpener: CheckoutOpener = async (
  checkout,
  context,
): Promise<CheckoutOutcome> => {
  // PayU (a hosted checkout): the real way out, with the mock's stand-in for the form POST (src/mocks/payu.ts)
  if (checkout.form) {
    return goToHostedCheckout(checkout, context?.purpose ?? 'plan', context?.resume);
  }
  // ED-99: Stripe Checkout, the real way out too (tests replace the navigation, `setNavigator`)
  if (checkout.provider === 'stripe' && checkout.redirect_url) {
    return goToRedirectCheckout(checkout, context?.purpose ?? 'plan', context?.resume);
  }
  const how = mode();
  if (how === 'load-error') throw new CheckoutLoadError();
  if (how === 'dismiss') return { status: 'dismissed' };
  // ED-89: Paddle's overlay "completes": the page confirms with our checkout id (the mock API plays Paddle)
  if (checkout.provider === 'paddle') return { status: 'paid', payment: paddlePaymentOf(checkout) };
  payments += 1;
  const reference = checkout.order_id ?? checkout.subscription_id;
  return {
    status: 'paid',
    payment: paymentOf(checkout, {
      razorpay_payment_id: `pay_EXAMPLEonly${String(payments).padStart(4, '0')}`,
      ...(checkout.order_id
        ? { razorpay_order_id: checkout.order_id }
        : { razorpay_subscription_id: checkout.subscription_id }),
      razorpay_signature:
        how === 'bad-signature' ? 'sig_EXAMPLEonly_tampered' : mockSignature(reference),
    }),
  };
};
