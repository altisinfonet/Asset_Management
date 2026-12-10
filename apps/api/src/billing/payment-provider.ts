import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config/env.js';
import { paymentProviderName } from '../config/env.js';
import type { CardPlanKey } from '../control-plane/index.js';
import { ApiProblem } from '../platform/index.js';

/** How often a card plan is paid (ED-79). */
export type BillingInterval = 'monthly' | 'yearly';
export const BILLING_INTERVALS: readonly BillingInterval[] = ['monthly', 'yearly'];

/** A price of a card plan as the payment provider holds it: minor units (paise) and an ISO currency. */
export interface PlanPrice {
  amount: number;
  currency: string;
}

/** The price of each card plan and interval; `null` = no price set yet (F-23): that one cannot be bought. */
export type PlanPrices = Record<CardPlanKey, Record<BillingInterval, PlanPrice | null>>;

export const NO_PRICES: PlanPrices = {
  starter: { monthly: null, yearly: null },
  pro: { monthly: null, yearly: null },
};

/**
 * What the browser needs to open the provider's hosted checkout (Razorpay Checkout, ED-79): the PUBLIC key id only
 * (never the key secret), the subscription this server created, what to show, and who pays (prefill). The plan
 * changes only after the payment was verified on the server (`POST /v1/plan/checkout/confirm`, the sign-up's
 * `razorpay_*` fields, or a signed webhook): never on the browser's word.
 */
export interface ProviderCheckout {
  provider: 'razorpay';
  key_id: string;
  subscription_id: string;
  plan: CardPlanKey;
  interval: BillingInterval;
  name: string;
  description: string;
  prefill: { name: string | null; email: string | null };
  notes: Record<string, string>;
}

/** Who a checkout is for: an organisation (the plan page) or a sign-up that has no organisation yet. */
export interface CheckoutInput {
  plan: CardPlanKey;
  interval: BillingInterval;
  tenantId?: string;
  signupId?: string;
  email?: string;
  name?: string;
  /** Who started it (an email or `signup`), for the record. */
  createdBy: string;
  /** The subscription this one replaces (Change plan): cancelled once this one is paid. */
  replaces?: string;
}

/**
 * What a checkout gives back. `paid`: the plan can change now (the fake provider). `pending`: the browser must pay at
 * the provider first (`checkout`), and the plan changes when that payment is verified.
 */
export type CheckoutResult =
  | { status: 'paid'; provider: 'fake'; reference: string }
  | { status: 'pending'; provider: 'razorpay'; reference: string; checkout: ProviderCheckout };

/**
 * The seam of the payment provider (M6-BILL-01, ED-77, ED-79). Razorpay (plan decision 33) is the real one
 * ({@link import('./razorpay/razorpay-provider.js').RazorpayPaymentProvider}); the built-in
 * {@link FakePaymentProvider} lets card plans be tested end to end in development and tests, and
 * {@link NoPaymentProvider} refuses every checkout. The entitlement source never asks the provider anything: a verified
 * payment writes the plan row (`payment = 'card'`), and from then on a card plan is read exactly like an operator-set
 * one (the parity tests, M6-BILL-04).
 */
export interface PaymentProvider {
  readonly name: 'none' | 'fake' | 'razorpay';
  /** Whether a checkout can be made at all on this server. */
  readonly available: boolean;
  /** A stand-in that takes no payment (the screens say so). */
  readonly placeholder: boolean;
  /** The price of each card plan and interval (`null` = not set yet). */
  prices(): Promise<PlanPrices>;
  /**
   * Starts paying for `plan`: the fake provider "pays" at once; Razorpay creates a subscription and answers what the
   * browser opens. Throws `403 checkout-unavailable` without a provider or without a price for the plan.
   */
  checkout(input: CheckoutInput): Promise<CheckoutResult>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export function checkoutUnavailable(
  detail = 'Online payment is not available yet. Contact us to change your plan.',
): ApiProblem {
  return new ApiProblem({ code: 'checkout-unavailable', detail });
}

/** No price is set for this plan and interval yet (F-23). */
export function pricesNotSet(): ApiProblem {
  return checkoutUnavailable('Prices are not set yet, so this plan cannot be bought online yet.');
}

/**
 * Development and tests only (refused at start-up when NODE_ENV=production): "pays" at once, with a made-up
 * reference, so the card path (sign-up on a paid plan, Upgrade on the billing page) can be used and tested.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  readonly available = true;
  readonly placeholder = true;

  async prices(): Promise<PlanPrices> {
    return NO_PRICES;
  }

  async checkout(): Promise<CheckoutResult> {
    return { status: 'paid', provider: 'fake', reference: `fake_${randomUUID()}` };
  }
}

/** No provider: every checkout answers `403 checkout-unavailable`. */
export class NoPaymentProvider implements PaymentProvider {
  readonly name = 'none' as const;
  readonly available = false;
  readonly placeholder = false;

  async prices(): Promise<PlanPrices> {
    return NO_PRICES;
  }

  async checkout(): Promise<CheckoutResult> {
    throw checkoutUnavailable();
  }
}

/** The fake or none provider; Razorpay is built by the billing module (it needs the sign-in pool). */
export function createPaymentProvider(config: AppConfig): PaymentProvider {
  return paymentProviderName(config) === 'fake'
    ? new FakePaymentProvider()
    : new NoPaymentProvider();
}
