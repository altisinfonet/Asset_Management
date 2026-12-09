import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config/env.js';
import { paymentProviderName } from '../config/env.js';
import type { CardPlanKey } from '../control-plane/index.js';
import { ApiProblem } from '../platform/index.js';

/** What a successful checkout gives back: who took the payment and their reference for it. */
export interface CheckoutResult {
  provider: 'fake';
  reference: string;
}

/**
 * The seam of the payment provider (M6-BILL-01, ED-77). Stripe, Razorpay or both (founder decision F-17) will come
 * behind this interface; until then the built-in {@link FakePaymentProvider} lets "card" plans be tested end to end in
 * development and tests, and {@link NoPaymentProvider} (production) refuses every checkout. The entitlement source
 * never asks the provider anything: a successful checkout writes the plan row (`payment = 'card'`), and from then on a
 * card plan is read exactly like an operator-set one (the parity tests, M6-BILL-04).
 */
export interface PaymentProvider {
  readonly name: 'none' | 'fake';
  /** Whether a checkout can be made at all on this server. */
  readonly available: boolean;
  /** A stand-in that takes no payment (the screens say so). */
  readonly placeholder: boolean;
  /**
   * Takes the payment for `plan` (a real provider: a hosted checkout and its confirmation). Throws
   * `403 checkout-unavailable` when there is no provider.
   */
  checkout(input: {
    plan: CardPlanKey;
    tenantId?: string;
    email?: string;
  }): Promise<CheckoutResult>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export function checkoutUnavailable(
  detail = 'Online payment is not available yet. Contact us to change your plan.',
): ApiProblem {
  return new ApiProblem({ code: 'checkout-unavailable', detail });
}

/**
 * Development and tests only (refused at start-up when NODE_ENV=production): "pays" at once, with a made-up
 * reference, so the card path (sign-up on a paid plan, Upgrade on the billing page) can be used and tested.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  readonly available = true;
  readonly placeholder = true;

  async checkout(): Promise<CheckoutResult> {
    return { provider: 'fake', reference: `fake_${randomUUID()}` };
  }
}

/** No provider (production until F-17): every checkout answers `403 checkout-unavailable`. */
export class NoPaymentProvider implements PaymentProvider {
  readonly name = 'none' as const;
  readonly available = false;
  readonly placeholder = false;

  async checkout(): Promise<CheckoutResult> {
    throw checkoutUnavailable();
  }
}

export function createPaymentProvider(config: AppConfig): PaymentProvider {
  return paymentProviderName(config) === 'fake'
    ? new FakePaymentProvider()
    : new NoPaymentProvider();
}
