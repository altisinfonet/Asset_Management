import { ApiProblem } from '../../platform/index.js';

/**
 * The payment provider adapter (ED-85, plan decision 36). Providers ONLY receive payments (and give them back for a
 * refund): our system owns the plans, prices, subscriptions, renewal dates, dunning, grace and invoices. An adapter
 * turns our requests into the provider's API calls and the provider's answers and webhooks into a few neutral facts.
 *
 * Built: `razorpay` (recurring payments: a customer, an order with a token for the mandate, Razorpay Checkout,
 * subsequent payments on the token; NOT Razorpay Subscriptions), `cashfree` (Subscriptions with an ON_DEMAND plan: the
 * authorisation takes the first payment, we raise every renewal charge; `cashfree.ts`), `payu` (standing instructions:
 * hosted checkout by a form POST, our pre-debit notification and the debit on the mandate; `payu.ts`) and `fake`
 * (development, tests, the mock). Phase 2: `stripe` slots in by implementing this interface (see `phase2.ts`).
 */

export type ProviderKind = 'razorpay' | 'stripe' | 'cashfree' | 'payu' | 'fake';
export const PROVIDER_KINDS: readonly ProviderKind[] = [
  'razorpay',
  'stripe',
  'cashfree',
  'payu',
  'fake',
];
/** The kinds an operator can add today; `fake` only outside production. */
export const BUILT_KINDS: readonly ProviderKind[] = ['razorpay', 'cashfree', 'payu', 'fake'];

/** The credentials of a provider account: the public part is stored as is, the secrets encrypted. */
export interface ProviderCredentials {
  /** Public (shown in the browser's checkout): Razorpay `rzp_test_...` / `rzp_live_...`. */
  keyId: string | null;
  /** Secret fields by name (`key_secret`, `webhook_secret`); never logged, never answered. */
  secrets: Record<string, string>;
}

/** Who pays, as the provider is told (for its own receipts and the pre-debit notifications it sends). */
export interface Payer {
  name: string | null;
  email: string | null;
  /** A mobile number (Razorpay needs one for a card e-mandate; without it the first payment offers UPI AutoPay only). */
  contact?: string | null;
}

/**
 * How the customer pays the first payment of a mandate (0.7.1): a card (card e-mandate) or UPI AutoPay. Razorpay's
 * recurring order carries ONE method (an order without one offers cards only), so where the provider allows both the
 * customer chooses in our page before the order is created.
 */
export type MandateMethod = 'card' | 'upi';
export const MANDATE_METHODS: readonly MandateMethod[] = ['card', 'upi'];

/** The currency of UPI AutoPay (and of India's e-mandates): a payment in any other currency is by card only (0.8.2). */
export const UPI_CURRENCY = 'INR';

/**
 * The currencies each kind of provider can take for RECURRING payments (a mandate and the renewals on it), from the
 * providers' own documentation (0.8.2; docs/engineering/payments.md, "Currencies a provider accepts"); `any`: whatever
 * the account is set up for. The operator's "Currencies accepted" of a provider (`settings.currencies`, INR by
 * default) can only name currencies of this list.
 *
 *  - Razorpay: cards in its supported international currencies once International payments is activated on the
 *    account ("Enable this to accept recurring payments via cards for your subscriptions in any of our supported
 *    international currencies"); UPI and e-mandates INR only ("Only INR is supported").
 *  - Cashfree Subscriptions: INR (its plans and limits are in rupees; international cards pay in INR).
 *  - PayU standing instructions: INR ("Transaction currency is INR", SI on international cards).
 *  - Stripe (phase 2, not built): any. The fake provider (development and tests): any.
 */
export const PROVIDER_CURRENCY_SUPPORT: Readonly<Record<ProviderKind, readonly string[] | 'any'>> =
  {
    razorpay: 'any',
    cashfree: ['INR'],
    payu: ['INR'],
    stripe: 'any',
    fake: 'any',
  };

/** "Currencies accepted" of a provider the operator did not set: INR (the 0.7.x behaviour). */
export const DEFAULT_ACCEPTED_CURRENCIES: readonly string[] = ['INR'];

export interface MandateTerms {
  /** The most one automatic charge may take (minor units). */
  maxAmount: number;
  frequency: 'monthly' | 'yearly';
  /** When the mandate stops (unix seconds). */
  expireAt: number;
}

/** Starting a payment the customer makes in the browser (first payment, or an approved renewal). */
export interface CheckoutRequest {
  /** Our payment id (uuid): the provider's receipt / notes carry it. */
  paymentId: string;
  /** Our subscription reference (`sub_...`). */
  subscriptionRef: string;
  amount: number;
  currency: string;
  description: string;
  payer: Payer;
  /** Ask the customer to set up a mandate (card e-mandate or UPI AutoPay) for the renewals. */
  mandate: MandateTerms | null;
  /** An existing provider customer of this subscription (a renewal's approval). */
  customerId: string | null;
  notes: Record<string, string>;
  /**
   * The method the customer chose for the first payment of the mandate (one of {@link PaymentProviderAdapter.mandateMethods},
   * checked by the engine), or null/absent: the adapter's own default.
   */
  method?: MandateMethod | null;
}

/** What the browser needs to open the provider's checkout. Neutral fields, plus the provider's own. */
export interface BrowserCheckout {
  keyId: string | null;
  orderId: string | null;
  customerId: string | null;
  recurring: boolean;
  /**
   * A hosted checkout the browser reaches by a form POST (PayU): the provider's page and every field to post, the
   * hash computed on the server (the secret never reaches the browser). Absent for a script checkout (Razorpay).
   */
  form?: { action: string; method: 'POST'; fields: Record<string, string> };
  /** Cashfree: the `subscription_session_id` its hosted checkout (cashfree.js `subscriptionsCheckout`) opens. */
  sessionId?: string | null;
  /** Cashfree: the cashfree.js `mode` of the provider account (`sandbox` for a test account). */
  environment?: 'sandbox' | 'production' | null;
}

export type CheckoutStart =
  /** Paid at once (the fake provider): the mandate is in place too when one was asked for. */
  | {
      kind: 'paid';
      providerOrderId: string | null;
      providerPaymentId: string;
      mandate: MandateResult | null;
      /** GST rule of 2026-12-15: as {@link ProviderPayment.international}. */
      international?: boolean | null;
      /** 0.8.3: as {@link ProviderPayment.cardCountry}. */
      cardCountry?: string | null;
    }
  /** The browser must pay at the provider; the server verifies the answer before anything changes. */
  | {
      kind: 'browser';
      providerOrderId: string;
      checkout: BrowserCheckout;
      customerId: string | null;
    };

export interface MandateResult {
  customerId: string | null;
  tokenId: string | null;
  method: 'card' | 'upi' | 'emandate' | 'unknown';
  label: string | null;
  status: 'pending' | 'active';
  /**
   * GST rule of 2026-12-15: the saved card was issued outside India (true), in India (false), or the provider did not
   * say (null/absent: treated as Indian). The renewals on this mandate follow it.
   */
  international?: boolean | null;
  /** 0.8.3: the saved card's issuing country when the provider names it (`IN` for UPI); see ProviderPayment. */
  cardCountry?: string | null;
}

/** The browser's answer after paying, as the provider's checkout handed it over (Razorpay: three `razorpay_*`). */
export type CheckoutResponse = Record<string, string>;

/** A payment as the provider reports it NOW (never the browser's or a webhook payload's word). */
export interface ProviderPayment {
  providerPaymentId: string | null;
  providerOrderId: string | null;
  status: 'pending' | 'paid' | 'failed';
  amount: number | null;
  currency: string | null;
  failureReason: string | null;
  mandate: MandateResult | null;
  /**
   * GST rule of 2026-12-15: the provider reports the payer's card or account as issued outside India (true: an export,
   * no GST), in India (false), or does not say (null/absent: treated as Indian, GST charged).
   */
  international?: boolean | null;
  /**
   * 0.8.3 (location evidence, ED-88 amendment): the issuing country of the card when the provider names it (Cashfree's
   * `card_country`), `IN` for UPI, an Indian card or account; null/absent when not named. Read with `international`.
   */
  cardCountry?: string | null;
}

export interface ChargeRequest {
  paymentId: string;
  subscriptionRef: string;
  amount: number;
  currency: string;
  description: string;
  payer: Payer;
  customerId: string | null;
  tokenId: string | null;
  notes: Record<string, string>;
}

export type ChargeResult =
  | { status: 'paid'; providerOrderId: string | null; providerPaymentId: string }
  /** Requested: the provider notifies the customer and debits later; the result comes by webhook or polling. */
  | { status: 'pending'; providerOrderId: string | null; providerPaymentId: string | null }
  | { status: 'failed'; providerOrderId: string | null; reason: string };

/** A verified webhook, reduced to what we act on. The ids only say what to look at: the state is fetched. */
export interface WebhookFact {
  eventId: string;
  event: string;
  kind: 'payment' | 'mandate' | 'refund' | 'ignored';
  providerPaymentId: string | null;
  providerOrderId: string | null;
  tokenId: string | null;
  /** For a mandate event: its new state as the provider reported it. */
  mandateStatus: 'active' | 'paused' | 'cancelled' | 'rejected' | null;
  /**
   * For a refund event (0.7.2): the refund's id as the provider knows it (ours where the provider takes ours, e.g.
   * Cashfree's `refund_id`) and its new state, from the SIGNED event; null/absent when the event does not say.
   */
  refundId?: string | null;
  /** OUR refund reference when the event carries it (Razorpay: the refund's `notes.refund`). */
  refundReference?: string | null;
  refundStatus?: 'pending' | 'processed' | 'failed' | null;
  /**
   * AUDIT B.102: false for a notice the provider sends without a signature (PayU's refund notices). It is never stored
   * unless it names a refund we issued (`refundReference`), and it never changes a state.
   */
  signed?: boolean;
}

export interface RefundResult {
  refundId: string;
  status: 'pending' | 'processed';
}

export interface PaymentProviderAdapter {
  readonly kind: ProviderKind;
  /** The largest charge of a mandate without the customer's own authentication (minor units), or null: no limit. */
  autoDebitLimit(currency: string): number | null;
  /**
   * The currencies this provider can take for recurring payments (0.8.2, {@link PROVIDER_CURRENCY_SUPPORT}); `any`:
   * whatever the account is set up for. What a provider row is offered for is the operator's "Currencies accepted"
   * within this list.
   */
  supportedCurrencies(): readonly string[] | 'any';
  /** Checks the credentials against the provider (a harmless authenticated read). */
  testConnection(): Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * The methods the customer may choose for the first payment of a mandate, asked in OUR page before the checkout is
   * created (`CheckoutRequest.method`). Absent or empty: the provider's own checkout offers what it allows (no choice).
   * The engine offers UPI AutoPay only for a payment in INR ({@link methodsForCurrency}, 0.8.2).
   */
  mandateMethods?(): readonly MandateMethod[];
  /**
   * Whether the first payment needs the payer's mobile number (0.7.2) for this method (`null`: the customer chose
   * none, the adapter's default). Cashfree requires one for every subscription checkout and PayU marks it mandatory:
   * always true; Razorpay only for a card e-mandate (UPI AutoPay works without). Absent: only `card` needs one. The
   * engine refuses a checkout without it (`422 phone-required` at `/phone`) before anything is recorded, and the
   * sign-up step answers it as `phone_required`.
   */
  requiresPhone?(method: MandateMethod | null): boolean;
  /**
   * Hours between our charge request and the actual debit that the provider needs for a pre-debit notification it
   * makes US send first (PayU: `pre_debit_SI` at least 48 hours before `si_transaction`), or null/absent: the provider
   * debits within the usual lead (Razorpay and Cashfree notify on their own). The scheduler asks such a provider that
   * much earlier, so its debit still lands `BILLING_DEBIT_LEAD_HOURS` before the renewal date.
   */
  preDebitNoticeHours?(): number | null;
  createCheckout(req: CheckoutRequest): Promise<CheckoutStart>;
  /**
   * The browser's answer, checked on the server: the provider's signature over OUR order id, then the payment
   * fetched from the provider (paid, the amount and order we asked for). Throws `payment-verification-failed`.
   */
  verifyCheckout(
    expected: { providerOrderId: string; amount: number; currency: string },
    response: CheckoutResponse,
  ): Promise<ProviderPayment>;
  /** Charges a mandate (a renewal). Never retried blindly by the adapter. */
  chargeMandate(req: ChargeRequest): Promise<ChargeResult>;
  /** The payment of an order or a payment id, as the provider reports it now. */
  fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment>;
  /** Verifies the signature over the RAW body (constant time) and reduces the event; throws on a bad signature. */
  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact;
  /**
   * Refunds `amount` (minor units, full or partial) of a paid payment. `notes.refund` (0.7.2): OUR refund reference
   * (`atr` + 32 hex, unique per refund): the adapter sends it where the provider takes a reference of ours (Cashfree's
   * `refund_id` and idempotency key, PayU's token, Razorpay's `receipt`), so a repeated request is recognised by the
   * provider too. Never retried blindly.
   */
  refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RefundResult>;
  /**
   * AUDIT B.102: stops a renewal charge we already asked for (the customer cancelled inside the debit window), where the
   * provider still allows it: `cancelled` (nothing will be debited) or `not_cancellable` (the debit may still come; the
   * engine refunds it when it does). Absent: never cancellable (Razorpay's recurring payment exists at once).
   */
  cancelCharge?(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<'cancelled' | 'not_cancellable'>;
  /**
   * AUDIT B.102: an unpaid first checkout expired (`BILLING_CHECKOUT_EXPIRY_HOURS`): the provider's own checkout is
   * stopped where it can be (Cashfree: the subscription is cancelled, so it can no longer be authorised). Best effort.
   * Absent: nothing to stop (a payment arriving later is refunded by the engine).
   */
  expireCheckout?(providerOrderId: string): Promise<void>;
  /**
   * AUDIT B.102: the mandate's state as the provider reports it NOW (a mandate webhook is checked against it: the
   * event id header of a webhook is not signed). Absent: the webhook's word, but never from cancelled back to active.
   */
  fetchMandate?(mandate: {
    customerId: string | null;
    tokenId: string;
  }): Promise<'active' | 'paused' | 'cancelled' | 'rejected' | 'pending' | null>;
  /** Stops a mandate at the provider (cancel, change of plan). Best effort: the caller logs a failure. */
  cancelMandate(mandate: {
    customerId: string | null;
    tokenId: string | null;
    method?: string | null;
  }): Promise<void>;
}

/** Thrown by an adapter when the provider failed (unreachable, 5xx) or refused (4xx). */
export class ProviderError extends Error {
  constructor(
    readonly status: number,
    readonly providerMessage: string,
  ) {
    super(`payment provider ${status || 'unreachable'}: ${providerMessage}`);
  }
}

/**
 * `502 payment-provider-error` for a failure of the provider. AUDIT B.102: the customer gets a generic text only; the
 * provider's own message (it may name accounts, settings or internals) goes to the log for the operators.
 */
export function providerProblem(err: unknown, log?: { warn(message: string): void }): ApiProblem {
  if (err instanceof ApiProblem) return err;
  const refused = err instanceof ProviderError && err.status >= 400 && err.status < 500;
  if (err instanceof ProviderError) {
    log?.warn(
      `payment provider ${err.status || 'unreachable'}: ${err.providerMessage.slice(0, 300)}`,
    );
  }
  const detail = refused
    ? 'The payment provider refused the request. Try again, or choose another way to pay; if it happens again, contact us.'
    : 'The payment provider could not be reached. Try again in a minute.';
  return new ApiProblem({ code: 'payment-provider-error', detail });
}

/** The answer of a checkout could not be verified; nothing changes. */
export class VerificationError extends Error {
  constructor(readonly reason: string) {
    super(`payment verification failed: ${reason}`);
  }
}

const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * The currencies a provider row is offered for (0.8.2): the operator's "Currencies accepted" (`settings.currencies`;
 * not set or empty: INR) that the kind can take ({@link PROVIDER_CURRENCY_SUPPORT}), in the operator's order, each
 * once. Pure, for the unit tests.
 */
export function acceptedCurrencies(
  kind: ProviderKind,
  settings: Record<string, unknown> | null | undefined,
): string[] {
  const raw = Array.isArray(settings?.currencies) ? settings.currencies : [];
  const set = raw.filter((c): c is string => typeof c === 'string' && CURRENCY_CODE.test(c));
  const wanted = set.length > 0 ? set : DEFAULT_ACCEPTED_CURRENCIES;
  const support = PROVIDER_CURRENCY_SUPPORT[kind];
  return [...new Set(wanted)].filter((c) => support === 'any' || support.includes(c));
}

/** The methods of the first payment in `currency` (0.8.2): UPI AutoPay only in INR, so elsewhere a card only. Pure. */
export function methodsForCurrency(
  methods: readonly MandateMethod[],
  currency: string | null | undefined,
): MandateMethod[] {
  if (!currency || currency === UPI_CURRENCY) return [...methods];
  return methods.filter((m) => m !== 'upi');
}

/** The last 4 characters of a secret, the only part ever shown again. */
export function lastFour(secret: string): string {
  return secret.length <= 4 ? '****' : secret.slice(-4);
}
