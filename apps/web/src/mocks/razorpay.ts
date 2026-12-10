import {
  CheckoutLoadError,
  type CheckoutOpener,
  type CheckoutOutcome,
} from '@/lib/plan/razorpay-checkout';

/**
 * Stand-in for Razorpay Checkout in the mock build and the tests (ED-79): nothing reaches razorpay.com. The
 * mock "payment" succeeds at once with Razorpay-shaped values the mock API accepts (`mockSignature`), unless a
 * test or the developer sets `localStorage['at-mock-razorpay']`:
 *
 *   "dismiss"         the person closes the payment page (nothing changes)
 *   "bad-signature"   the payment comes back with a signature that does not verify (`400`)
 *   "load-error"      checkout.js cannot be loaded
 *
 * Every id here is an obvious example (`pay_EXAMPLEonly...`), never a real Razorpay value. Mock-only.
 */
export const MOCK_RAZORPAY_KEY = 'at-mock-razorpay';

/** The signature the mock API accepts for a subscription (the real one is an HMAC under the key secret). */
export function mockSignature(subscriptionId: string): string {
  return `sig_EXAMPLEonly_${subscriptionId}`;
}

function mode(): string | null {
  try {
    return globalThis.localStorage?.getItem(MOCK_RAZORPAY_KEY) ?? null;
  } catch {
    return null;
  }
}

let payments = 0;

export const mockRazorpayOpener: CheckoutOpener = async (checkout): Promise<CheckoutOutcome> => {
  const how = mode();
  if (how === 'load-error') throw new CheckoutLoadError();
  if (how === 'dismiss') return { status: 'dismissed' };
  payments += 1;
  return {
    status: 'paid',
    payment: {
      razorpay_payment_id: `pay_EXAMPLEonly${String(payments).padStart(4, '0')}`,
      razorpay_subscription_id: checkout.subscription_id,
      razorpay_signature:
        how === 'bad-signature'
          ? 'sig_EXAMPLEonly_tampered'
          : mockSignature(checkout.subscription_id),
    },
  };
};
