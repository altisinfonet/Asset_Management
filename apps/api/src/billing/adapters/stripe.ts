import { OutboundPolicy } from '../../outbound/index.js';
import { countryCode } from '../location.js';
import { verifyStripeSignature, parseStripeSignatureHeader } from '../stripe/signatures.js';
import {
  STRIPE_BASE_URL,
  StripeApi,
  type StripeCharge,
  type StripeCheckoutSession,
  StripeError,
  type StripeInvoice,
  type StripeSubscription,
} from '../stripe/stripe-api.js';
import {
  type ChargeRequest,
  type ChargeResult,
  type CheckoutRequest,
  type CheckoutResponse,
  type CheckoutStart,
  type ExternalBilling,
  type ExternalSubscription,
  type MandateResult,
  type PaymentProviderAdapter,
  PROVIDER_CURRENCY_SUPPORT,
  type ProviderPayment,
  type RefundResult,
  VerificationError,
  type WebhookFact,
} from './adapter.js';

/** Our two paid plans, each one product at Stripe (prepared once by the connection test). */
export const STRIPE_PLANS = ['starter', 'pro'] as const;
export type StripePlan = (typeof STRIPE_PLANS)[number];
const PLAN_NAMES: Record<StripePlan, string> = { starter: 'Starter', pro: 'Pro' };

/**
 * Stripe's product tax code of our plans: "Software as a service (SaaS) - business use"
 * (https://docs.stripe.com/tax/tax-codes). Stripe Tax reads it; without Stripe Tax it is only a label.
 */
export const STRIPE_SAAS_TAX_CODE = 'txcd_10103001';

/**
 * How far a webhook's timestamp may be from our clock: Stripe's own libraries use 300 seconds
 * (https://docs.stripe.com/webhooks#replay-attacks). A replay inside the window is harmless: the event id is recorded
 * once per provider and the state is always fetched from Stripe before anything changes.
 */
export const STRIPE_WEBHOOK_TOLERANCE_MS = 5 * 60_000;

/** Stripe's ids: a prefix, `_`, letters and digits (`cs_test_a1B2...`, `in_1Nx...`, `sub_1Nx...`, `evt_...`). */
const STRIPE_ID = /^[a-z]{2,6}_[A-Za-z0-9_]{6,250}$/;
const idOf = (v: unknown, prefix: string): string | null =>
  typeof v === 'string' && v.startsWith(prefix) && STRIPE_ID.test(v) ? v : null;
const unix = (v: number | null | undefined): Date | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? new Date(v * 1000) : null;
const upper = (v: string | null | undefined): string | null =>
  typeof v === 'string' && /^[a-z]{3}$/i.test(v) ? v.toUpperCase() : null;
const int = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;

export interface StripeAdapterOptions {
  /** The secret key (`sk_test_...` / `sk_live_...`) or a restricted key (`rk_test_...` / `rk_live_...`). */
  secretKey: string;
  /** The publishable key (public; `pk_test_...` / `pk_live_...`: it says the mode). Not used by Checkout's redirect. */
  publishableKey: string;
  /** The webhook endpoint's signing secret (`whsec_...`). */
  webhookSecret: string;
  mode: 'test' | 'live';
  /** Tests and the fake Stripe server only; unset: https://api.stripe.com (test and live share the host). */
  baseUrl?: string | undefined;
  timeoutMs: number;
  outboundAllowlist?: string | undefined;
  /** The provider row's `settings.product_ids` (`{ starter, pro }`), set by the connection test. */
  productIds?: Partial<Record<StripePlan, string>> | null;
  /**
   * The provider row's `settings.stripe_tax` (ED-99): Stripe Tax calculates and adds the customer's local tax for a
   * payment NOT in INR (`automatic_tax`). Off: our price is charged as it is (an export of services, no tax).
   */
  stripeTax?: boolean;
  /** Where Stripe Checkout sends the browser back (our web app; `result`: `paid`, or `failed` when the customer left Checkout). */
  returnUrl: (paymentId: string, owner: 'tenant' | 'signup', result: 'paid' | 'failed') => string;
  /** Tests: no pause between read retries. */
  retryDelayMs?: number;
  /** Unit tests: a stand-in answering recorded Stripe shapes (no network). */
  api?: StripeApi;
  /** Unit tests: the clock of the webhook timestamp check (ms). */
  now?: () => number;
}

/** A card's label as our mandates show it ("Visa ending 4242"), its country, and the method. Pure. */
export function stripeMethodOf(charge: StripeCharge | null | undefined): {
  method: MandateResult['method'];
  label: string | null;
  cardCountry: string | null;
} {
  const d = charge?.payment_method_details;
  if (!d) return { method: 'unknown', label: null, cardCountry: null };
  if (d.type === 'card' && d.card) {
    const brand = d.card.brand ? d.card.brand.replace(/_/g, ' ') : 'card';
    const name = brand.charAt(0).toUpperCase() + brand.slice(1);
    return {
      method: 'card',
      label: d.card.last4 ? `${name} ending ${d.card.last4}` : name,
      cardCountry: countryCode(d.card.country ?? null),
    };
  }
  // UPI (Stripe India) is Indian by definition
  if (d.type === 'upi') return { method: 'upi', label: 'UPI', cardCountry: 'IN' };
  return { method: 'unknown', label: d.type ? d.type.replace(/_/g, ' ') : null, cardCountry: null };
}

/** The tax Stripe Tax added on top of our amount, with a label ("VAT 19% (DE)"). Pure. */
export function foreignTaxOf(inv: StripeInvoice): { amount: number; label: string } | null {
  const tax = int(inv.tax);
  if (!tax) return null;
  const labels = (inv.total_tax_amounts ?? [])
    .filter((t) => !t.inclusive && t.amount > 0)
    .map((t) => {
      const r = typeof t.tax_rate === 'object' && t.tax_rate ? t.tax_rate : null;
      if (!r) return 'Tax';
      const pct = typeof r.percentage === 'number' ? ` ${r.percentage}%` : '';
      const where = r.country
        ? ` (${r.country}${r.jurisdiction && r.jurisdiction !== r.country ? `, ${r.jurisdiction}` : ''})`
        : '';
      return `${r.display_name ?? 'Tax'}${pct}${where}`;
    });
  return { amount: tax, label: [...new Set(labels)].join(', ').slice(0, 200) || 'Tax' };
}

/** The subscription an invoice belongs to (2024-06-20: `subscription`; newer versions: `parent...`). */
export function subscriptionOfInvoice(inv: StripeInvoice): string | null {
  return (
    idOf(inv.subscription, 'sub_') ??
    idOf(inv.parent?.subscription_details?.subscription, 'sub_') ??
    null
  );
}

/**
 * An invoice of a Stripe subscription as the payment our engine records. `orderId`: OUR order of it (the Checkout
 * Session of a first payment; the invoice itself for a renewal). Pure, for the unit tests.
 */
export function providerPaymentOfInvoice(
  inv: StripeInvoice,
  extra: { orderId?: string; payerCountry?: string | null } = {},
): ProviderPayment {
  const paid = inv.status === 'paid';
  const failed = inv.status === 'void' || inv.status === 'uncollectible';
  const charge = typeof inv.charge === 'object' && inv.charge ? inv.charge : null;
  const { method, label, cardCountry } = stripeMethodOf(charge);
  const currency = upper(inv.currency);
  const subscription = subscriptionOfInvoice(inv);
  const line =
    (inv.lines?.data ?? []).find((l) => !l.proration && l.period) ?? inv.lines?.data?.[0];
  const start = unix(line?.period?.start);
  const end = unix(line?.period?.end);
  const meta = inv.subscription_details?.metadata ?? {};
  // our first payment's reference only on the FIRST invoice (the subscription's metadata stays on every renewal)
  const customData: Record<string, string> = {};
  if (typeof meta.at_subscription === 'string') customData.at_subscription = meta.at_subscription;
  if (inv.billing_reason === 'subscription_create' && typeof meta.at_payment === 'string') {
    customData.at_payment = meta.at_payment;
  }
  const international = cardCountry ? cardCountry !== 'IN' : null;
  const foreignTax = currency === 'INR' ? null : foreignTaxOf(inv);
  return {
    providerPaymentId: paid ? inv.id : null,
    providerOrderId: extra.orderId ?? inv.id,
    status: paid ? 'paid' : failed ? 'failed' : 'pending',
    // our amounts: before Stripe Tax (it adds the customer's tax on top); for INR the GST is in our price
    amount: int(inv.subtotal),
    currency,
    failureReason: failed ? `Stripe: the invoice is ${inv.status}.` : null,
    mandate:
      paid && subscription
        ? {
            customerId: idOf(inv.customer, 'cus_'),
            tokenId: subscription,
            method,
            label,
            status: 'active',
            international,
            cardCountry,
          }
        : null,
    international,
    cardCountry,
    payerCountry: countryCode(extra.payerCountry ?? inv.customer_address?.country ?? null),
    invoiceNumber: null,
    amountCharged: int(inv.amount_paid) ?? int(inv.total),
    foreignTax,
    external: {
      subscriptionId: subscription,
      period: start && end ? { start, end } : null,
      origin: inv.billing_reason ?? null,
      customData,
    },
  };
}

/** A Checkout Session (subscription mode) as our first payment. Pure, for the unit tests. */
export function providerPaymentOfSession(s: StripeCheckoutSession): ProviderPayment {
  const inv = typeof s.invoice === 'object' && s.invoice ? s.invoice : null;
  const complete = s.status === 'complete' && s.payment_status === 'paid';
  const payerCountry = s.customer_details?.address?.country ?? null;
  if (complete && inv) {
    const p = providerPaymentOfInvoice(inv, { orderId: s.id, payerCountry });
    // the session's subscription when the invoice did not name it yet
    const sub = p.external?.subscriptionId ?? idOf(s.subscription, 'sub_');
    return {
      ...p,
      status: p.status === 'paid' ? 'paid' : 'pending',
      external: {
        ...p.external!,
        subscriptionId: sub,
        customData: {
          ...(s.metadata?.at_subscription ? { at_subscription: s.metadata.at_subscription } : {}),
          ...(s.metadata?.at_payment ? { at_payment: s.metadata.at_payment } : {}),
        },
      },
      mandate: p.mandate ?? null,
    };
  }
  return {
    providerPaymentId: null,
    providerOrderId: s.id,
    status: s.status === 'expired' ? 'failed' : 'pending',
    amount: int(s.amount_subtotal),
    currency: upper(s.currency),
    failureReason: s.status === 'expired' ? 'The Stripe Checkout session expired.' : null,
    mandate: null,
    international: null,
    cardCountry: null,
    payerCountry: countryCode(payerCountry),
    external: null,
  };
}

/** A Stripe subscription in our neutral shape. Pure, for the unit tests. */
export function externalSubscriptionOfStripe(s: StripeSubscription): ExternalSubscription {
  const item = s.items?.data?.[0];
  const start = unix(s.current_period_start ?? item?.current_period_start);
  const end = unix(s.current_period_end ?? item?.current_period_end);
  const status: ExternalSubscription['status'] =
    s.status === 'active'
      ? 'active'
      : s.status === 'trialing'
        ? 'trialing'
        : s.status === 'past_due' || s.status === 'unpaid' || s.status === 'incomplete'
          ? 'past_due'
          : s.status === 'paused'
            ? 'paused'
            : s.status === 'canceled' || s.status === 'incomplete_expired'
              ? 'canceled'
              : 'active';
  const latest = typeof s.latest_invoice === 'object' && s.latest_invoice ? s.latest_invoice : null;
  const meta = s.metadata ?? {};
  return {
    id: s.id,
    status,
    currency: upper(s.currency),
    currentPeriod: start && end ? { start, end } : null,
    cancelScheduled: s.cancel_at_period_end === true || typeof s.cancel_at === 'number',
    pauseScheduled: Boolean(s.pause_collection),
    customerId: idOf(s.customer, 'cus_'),
    customData:
      typeof meta.at_subscription === 'string' ? { at_subscription: meta.at_subscription } : {},
    // a renewal that failed or waits for the customer's authentication (RBI's additional factor for an Indian card
    // e-mandate above INR 15,000; 3-D Secure elsewhere): Stripe's hosted page of that invoice, where it is paid
    updatePaymentUrl:
      latest?.status === 'open' && typeof latest.hosted_invoice_url === 'string'
        ? latest.hosted_invoice_url
        : null,
  };
}

/**
 * Stripe Billing (ED-99, founder decision 2026-12-18). Stripe RUNS the subscription (like Paddle: Stripe Checkout
 * in subscription mode, its renewals, Smart Retries and dunning), but unlike Paddle it is NOT a Merchant of Record:
 * WE are the seller, so every payment gets OUR invoice (GST for a customer in India, an export otherwise) and a refund
 * our credit note. Our subscription is `billed_externally` and follows its webhooks:
 *
 *  1. Checkout: `POST /v1/checkout/sessions` (`mode: subscription`) with one line item at OUR price as inline
 *     `price_data` (our price list stays the only source of prices, ED-88; the product of the plan, prepared once by
 *     the connection test), the customer's email, `billing_address_collection: required` (Stripe India requires the
 *     name and address of a customer abroad; the country is location evidence), OUR references in the metadata of the
 *     session and of the subscription it creates, and the success / cancel URLs of our page. For INR our price
 *     includes the GST (we invoice it). Outside INR, with Stripe Tax on (`stripe_tax`), `automatic_tax` adds the
 *     customer's tax on top of our price (`tax_behavior: exclusive`); our invoice shows it.
 *  2. Verification: the session is fetched with its first invoice and charge: `complete` and `paid`, our currency,
 *     the subtotal = our amount. The card's country (`payment_method_details.card.country`) is the location evidence of
 *     0.8.3 (an Indian card outside INR is refused and refunded).
 *  3. Renewals, retries and dunning are Stripe's: `chargeMandate` is never called. Each renewal arrives as
 *     `invoice.paid`, recorded as our renewal payment of the invoice's period with OUR invoice; `customer.subscription.*`
 *     moves our subscription (fetched first, always): `past_due` starts our grace, `canceled` ends ours.
 *  4. Cancel: `cancel_at_period_end`; at once: `DELETE /v1/subscriptions/{id}`. Change plan (same billing period):
 *     the subscription item at the new price, `proration_behavior: create_prorations` (Stripe adds the difference to
 *     the next invoice). Refund: `POST /v1/refunds` on the invoice's charge with OUR reference.
 *
 * Our references: a first payment's order is the Checkout Session (`cs_...`), a renewal's the invoice (`in_...`);
 * every payment id is the invoice (`in_...`); the mandate's token is the Stripe subscription (`sub_...`); a refund's
 * id is Stripe's `re_...`.
 */
export class StripeAdapter implements PaymentProviderAdapter {
  readonly kind = 'stripe' as const;
  readonly api: StripeApi;
  readonly externalBilling: ExternalBilling;
  private readonly now: () => number;

  constructor(private readonly opts: StripeAdapterOptions) {
    this.api =
      opts.api ??
      new StripeApi({
        baseUrl: opts.baseUrl ?? STRIPE_BASE_URL,
        secretKey: opts.secretKey,
        policy: new OutboundPolicy(opts.outboundAllowlist),
        timeoutMs: Math.min(opts.timeoutMs, 15_000),
        ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
      });
    this.now = opts.now ?? Date.now;
    this.externalBilling = {
      fetchSubscription: async (id) =>
        externalSubscriptionOfStripe(await this.api.fetchSubscription(id)),
      cancelSubscription: (id, when) => this.cancel(id, when),
      changeSubscription: (id, change) => this.change(id, change),
    };
  }

  /** Stripe Checkout asks what it needs (email, card, billing address): no mobile number of ours. */
  requiresPhone(): boolean {
    return false;
  }

  /** Stripe Checkout offers the methods the account has on for the currency (cards; UPI on Stripe India): no choice here. */
  mandateMethods(): readonly [] {
    return [];
  }

  supportedCurrencies(): readonly string[] | 'any' {
    return PROVIDER_CURRENCY_SUPPORT.stripe;
  }

  /** No automatic debit of ours ever: Stripe renews (and asks the customer to authenticate where the bank needs it). */
  autoDebitLimit(): number | null {
    return null;
  }

  /**
   * The keys against the account (`GET /v1/account`: its country and default currency; the mode of the secret key
   * must be the publishable key's), then the two products of our plans, once: found by our metadata
   * (`asset_tracker_plan`) or created, and brought up to date (name, SaaS tax code). Their ids and the account's
   * country and currency are kept in the provider's settings.
   */
  async testConnection(): Promise<
    { ok: true; settings?: Record<string, unknown> } | { ok: false; error: string }
  > {
    const keyMode = /^(sk|rk)_live_/.test(this.opts.secretKey) ? 'live' : 'test';
    if (keyMode !== this.opts.mode) {
      return {
        ok: false,
        error: `The secret key is a ${keyMode} key but the publishable key is a ${this.opts.mode} key: use keys of the same mode.`,
      };
    }
    try {
      let country: string | null = null;
      let currency: string | null = null;
      try {
        const account = await this.api.account();
        country = countryCode(account.country ?? null);
        currency = upper(account.default_currency);
      } catch (err) {
        // a restricted key without "Account: read" cannot read the account: the products tell whether the key works
        if (!(err instanceof StripeError && err.status === 403)) throw err;
      }
      const ids: Partial<Record<StripePlan, string>> = {};
      let listed: Awaited<ReturnType<StripeApi['listProducts']>> | null = null;
      for (const plan of STRIPE_PLANS) {
        const want = {
          name: `Asset Tracker ${PLAN_NAMES[plan]}`,
          tax_code: STRIPE_SAAS_TAX_CODE,
        };
        const known = this.opts.productIds?.[plan];
        let product = known
          ? await this.api.fetchProduct(known).catch((err) => {
              if (err instanceof StripeError && err.status === 404) return null;
              throw err;
            })
          : null;
        if (!product || product.active === false) {
          listed ??= await this.api.listProducts();
          product =
            (listed.data ?? []).find((p) => p.metadata?.asset_tracker_plan === plan) ?? null;
        }
        if (!product) {
          product = await this.api.createProduct(
            {
              ...want,
              description: `The ${PLAN_NAMES[plan]} plan of Asset Tracker (asset management, SaaS).`,
              metadata: { asset_tracker_plan: plan },
            },
            `at-product-${plan}-${this.opts.mode}`,
          );
        } else if (product.name !== want.name || product.tax_code !== want.tax_code) {
          product = await this.api.updateProduct(product.id, want);
        }
        ids[plan] = product.id;
      }
      return {
        ok: true,
        settings: { product_ids: ids, account_country: country, account_currency: currency },
      };
    } catch (err) {
      const where = this.opts.mode === 'live' ? 'live mode' : 'test mode';
      if (err instanceof StripeError && (err.status === 401 || err.status === 403)) {
        return {
          ok: false,
          error: `Stripe refused the secret key (${where}): ${err.providerMessage}`,
        };
      }
      if (err instanceof StripeError && err.status > 0) {
        return { ok: false, error: `Stripe answered ${err.status}: ${err.providerMessage}` };
      }
      return { ok: false, error: 'Stripe could not be reached.' };
    }
  }

  /** The inline price of a plan's item (checkout and change of plan). */
  private priceData(input: {
    plan: string;
    interval: 'monthly' | 'yearly';
    amount: number;
    currency: string;
  }): Record<string, string | number | Record<string, string>> {
    const plan = (STRIPE_PLANS as readonly string[]).includes(input.plan)
      ? (input.plan as StripePlan)
      : null;
    const productId = plan ? this.opts.productIds?.[plan] : undefined;
    if (!productId) {
      throw new StripeError(
        409,
        'The plans are not prepared at Stripe yet: test the connection in the operator console first.',
      );
    }
    return {
      currency: input.currency.toLowerCase(),
      product: productId,
      unit_amount: Math.round(input.amount),
      recurring: { interval: input.interval === 'yearly' ? 'year' : 'month' },
      // INR: our price already holds the GST (we invoice it). Elsewhere: before tax; Stripe Tax adds any on top
      tax_behavior: 'exclusive',
    };
  }

  private taxed(currency: string): boolean {
    return this.opts.stripeTax === true && currency !== 'INR';
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutStart> {
    const interval =
      req.mandate?.frequency ?? (req.notes.interval === 'yearly' ? 'yearly' : 'monthly');
    const owner = req.notes.tenant_id ? 'tenant' : 'signup';
    const meta = {
      at_subscription: req.subscriptionRef,
      at_payment: req.paymentId,
      ...(req.notes.tenant_id ? { at_tenant: req.notes.tenant_id } : {}),
    };
    const session = await this.api.createCheckoutSession(
      {
        mode: 'subscription',
        line_items: [
          {
            quantity: 1,
            price_data: this.priceData({
              plan: req.notes.plan ?? '',
              interval,
              amount: req.amount,
              currency: req.currency,
            }),
          },
        ],
        client_reference_id: req.paymentId,
        customer_email: req.payer.email ?? undefined,
        billing_address_collection: 'required',
        automatic_tax: this.taxed(req.currency) ? { enabled: true } : undefined,
        metadata: meta,
        subscription_data: {
          metadata: { at_subscription: req.subscriptionRef, at_payment: req.paymentId },
          // ED-99: Stripe's invoice objects are payment records only; OUR invoice is the tax invoice (its own number,
          // in the customer's Settings > Plan and billing). Said on any Stripe page that shows one (the hosted page
          // of a failed renewal), with Stripe's invoice and receipt emails turned off in its Dashboard (FOUNDER-TODO)
          description:
            `Asset Tracker ${req.description}. Payment record only: the tax invoice is issued by Asset Tracker in Settings > Plan and billing.`.slice(
              0,
              500,
            ),
        },
        success_url: this.opts.returnUrl(req.paymentId, owner, 'paid'),
        cancel_url: this.opts.returnUrl(req.paymentId, owner, 'failed'),
      },
      // OUR key: a repeated request for the same payment is the same session at Stripe
      `at-checkout-${req.paymentId}`,
    );
    const id = idOf(session.id, 'cs_');
    if (!id || typeof session.url !== 'string' || !/^https?:\/\//.test(session.url)) {
      throw new StripeError(502, 'Stripe answered no Checkout Session');
    }
    return {
      kind: 'browser',
      providerOrderId: id,
      customerId: null,
      checkout: {
        // the publishable key (public); the page only needs the hosted page's address
        keyId: this.opts.publishableKey,
        orderId: id,
        customerId: null,
        recurring: true,
        environment: this.opts.mode === 'live' ? 'production' : 'sandbox',
        redirectUrl: session.url,
      },
    };
  }

  /**
   * Back from Stripe Checkout, the page confirms with our checkout id: the session is fetched with the secret key
   * (never the browser's word) and must be ours, complete and paid, in our currency, for our amount before Stripe Tax.
   */
  async verifyCheckout(
    expected: { providerOrderId: string; amount: number; currency: string },
    _response: CheckoutResponse,
  ): Promise<ProviderPayment> {
    const s = await this.api.fetchCheckoutSession(expected.providerOrderId);
    if (s.id !== expected.providerOrderId) throw new VerificationError('order_mismatch');
    const p = providerPaymentOfSession(s);
    if (p.status === 'pending') throw new VerificationError('status_pending');
    if (p.status === 'failed') throw new VerificationError('status_failure');
    if (p.currency !== expected.currency) throw new VerificationError('currency_mismatch');
    if (p.amount !== expected.amount) throw new VerificationError('amount_mismatch');
    return p;
  }

  /** Never: Stripe renews its own subscriptions (our renewal job skips them). */
  async chargeMandate(_req: ChargeRequest): Promise<ChargeResult> {
    return {
      status: 'failed',
      providerOrderId: null,
      reason: 'Stripe renews its own subscriptions: nothing is charged by us.',
    };
  }

  async fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment> {
    const order = ref.providerOrderId ?? ref.providerPaymentId;
    if (!order) throw new VerificationError('no_order');
    if (order.startsWith('cs_')) {
      return providerPaymentOfSession(await this.api.fetchCheckoutSession(order));
    }
    return providerPaymentOfInvoice(await this.api.fetchInvoice(order));
  }

  /**
   * `Stripe-Signature` over the raw body (constant time; any `v1`), its `t` within 5 minutes, then the event reduced
   * to what we act on (https://docs.stripe.com/api/events/types): a Checkout Session or an invoice (a payment: its
   * state is fetched), a subscription (fetched), a refund (its status from the signed event).
   */
  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact {
    const header = headers['stripe-signature'];
    if (!verifyStripeSignature(this.opts.webhookSecret, header, rawBody)) {
      throw new VerificationError('webhook_signature');
    }
    const t = Number(parseStripeSignatureHeader(header)!.t) * 1000;
    if (Math.abs(this.now() - t) > STRIPE_WEBHOOK_TOLERANCE_MS) {
      throw new VerificationError('webhook_stale');
    }
    let body: { id?: unknown; type?: unknown; data?: { object?: Record<string, unknown> } };
    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      throw new VerificationError('webhook_body');
    }
    const eventId = idOf(body.id, 'evt_');
    const event = typeof body.type === 'string' ? body.type.slice(0, 80) : '';
    if (!eventId || !event) throw new VerificationError('webhook_body');
    const obj = body.data?.object ?? {};
    const base: WebhookFact = {
      eventId,
      event,
      kind: 'ignored',
      providerPaymentId: null,
      providerOrderId: null,
      tokenId: null,
      mandateStatus: null,
    };
    if (event.startsWith('checkout.session.')) {
      const id = idOf(obj.id, 'cs_');
      if (id && obj.mode === 'subscription')
        return { ...base, kind: 'payment', providerOrderId: id };
      return base;
    }
    if (
      [
        'invoice.paid',
        'invoice.payment_succeeded',
        'invoice.payment_failed',
        'invoice.payment_action_required',
        'invoice.voided',
        'invoice.marked_uncollectible',
      ].includes(event)
    ) {
      const id = idOf(obj.id, 'in_');
      if (!id) return base;
      return {
        ...base,
        kind: 'payment',
        providerOrderId: id,
        providerPaymentId: id,
        subscriptionId: subscriptionOfInvoice(obj as unknown as StripeInvoice),
      };
    }
    if (event.startsWith('customer.subscription.')) {
      const id = idOf(obj.id, 'sub_');
      if (id) return { ...base, kind: 'subscription', subscriptionId: id, tokenId: id };
      return base;
    }
    const refundFact = (r: Record<string, unknown>): WebhookFact => {
      const status = r.status;
      const meta = (r.metadata ?? {}) as Record<string, unknown>;
      return {
        ...base,
        kind: 'refund',
        refundId: idOf(r.id, 're_') ?? idOf(r.id, 'pyr_'),
        refundReference: typeof meta.at_refund === 'string' ? meta.at_refund.slice(0, 40) : null,
        refundStatus:
          status === 'succeeded'
            ? 'processed'
            : status === 'failed' || status === 'canceled'
              ? 'failed'
              : 'pending',
      };
    };
    if (
      ['refund.created', 'refund.updated', 'refund.failed', 'charge.refund.updated'].includes(event)
    ) {
      return refundFact(obj);
    }
    if (event === 'charge.refunded') {
      // the charge; its newest refund when the event carries the list (older API versions do)
      const refunds = (obj.refunds as { data?: Array<Record<string, unknown>> } | undefined)?.data;
      const newest = refunds?.[0];
      return newest ? refundFact(newest) : base;
    }
    return base;
  }

  /**
   * A refund of the invoice's charge (https://docs.stripe.com/api/refunds/create) with OUR reference in the metadata and
   * as the idempotency key. Our amount is before Stripe Tax: the whole payment is refunded in full (Stripe gives back
   * everything charged, its tax included); a part with its tax in proportion (amount x total / subtotal).
   */
  async refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RefundResult> {
    const inv = await this.api.fetchInvoice(providerPaymentId);
    const charge =
      typeof inv.charge === 'string' ? inv.charge : (inv.charge as StripeCharge | null)?.id;
    if (!charge) throw new StripeError(422, 'The invoice has no charge to refund.');
    const subtotal = int(inv.subtotal) ?? 0;
    const total = int(inv.amount_paid) ?? int(inv.total) ?? subtotal;
    const full = amount >= subtotal;
    const ref = notes.refund ?? `auto-${providerPaymentId}-${amount}`;
    const r = await this.api.createRefund(
      {
        charge,
        amount: full ? undefined : subtotal > 0 ? Math.round((amount * total) / subtotal) : amount,
        reason: 'requested_by_customer',
        metadata: {
          at_refund: ref.slice(0, 40),
          ...(notes.reason ? { at_reason: notes.reason.slice(0, 450) } : {}),
        },
      },
      `at-refund-${ref}`,
    );
    if (r.status === 'failed' || r.status === 'canceled') {
      throw new StripeError(402, `Stripe did not make the refund (${r.status}).`);
    }
    return { refundId: r.id, status: r.status === 'succeeded' ? 'processed' : 'pending' };
  }

  /** An unpaid first checkout expired at our end: its Checkout Session can no longer be paid. Best effort. */
  async expireCheckout(providerOrderId: string): Promise<void> {
    if (!providerOrderId.startsWith('cs_')) return;
    await this.api.expireCheckoutSession(providerOrderId).catch(() => undefined);
  }

  /** A refused, replaced or lapsed subscription: Stripe's ends at once (nothing renews). */
  async cancelMandate(mandate: { tokenId: string | null }): Promise<void> {
    if (!mandate.tokenId) return;
    await this.cancel(mandate.tokenId, 'now');
  }

  private async cancel(id: string, when: 'period_end' | 'now'): Promise<void> {
    const sub = await this.api.fetchSubscription(id);
    if (sub.status === 'canceled' || sub.status === 'incomplete_expired') return;
    if (when === 'now') {
      await this.api.cancelSubscription(id);
      return;
    }
    if (sub.cancel_at_period_end) return;
    await this.api.updateSubscription(id, { cancel_at_period_end: true });
  }

  /**
   * Another plan on the same Stripe subscription and billing period: its one item at our price for the plan's product,
   * `proration_behavior: create_prorations` (the difference goes on the next invoice: nothing is charged now, so
   * nothing can fail now). Another billing period is refused here: Stripe would start a new period and invoice it at
   * once (the engine starts a new checkout instead).
   */
  private async change(
    id: string,
    change: {
      plan: string;
      interval: 'monthly' | 'yearly';
      amount: number;
      currency: string;
      description: string;
    },
  ): Promise<ExternalSubscription> {
    const sub = await this.api.fetchSubscription(id);
    const item = sub.items?.data?.[0];
    if (!item) throw new StripeError(422, 'The subscription has no item to change.');
    const current = item.price?.recurring?.interval === 'year' ? 'yearly' : 'monthly';
    if (current !== change.interval) {
      throw new StripeError(409, 'Stripe changes the billing period with a new checkout.');
    }
    const updated = await this.api.updateSubscription(id, {
      items: [{ id: item.id, price_data: this.priceData(change) }],
      proration_behavior: 'create_prorations',
      metadata: { at_plan: change.plan },
    });
    return externalSubscriptionOfStripe(updated);
  }
}
