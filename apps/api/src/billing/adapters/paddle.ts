import { OutboundPolicy } from '../../outbound/index.js';
import { countryCode } from '../location.js';
import {
  PADDLE_BASE_URLS,
  PaddleApi,
  PaddleError,
  type PaddleSubscription,
  type PaddleTransaction,
} from '../paddle/paddle-api.js';
import { parseSignatureHeader, verifyPaddleSignature } from '../paddle/signatures.js';
import {
  type ChargeRequest,
  type ChargeResult,
  type CheckoutRequest,
  type CheckoutResponse,
  type CheckoutStart,
  type ExternalSubscription,
  type MandateResult,
  type ExternalBilling,
  type PaymentProviderAdapter,
  PROVIDER_CURRENCY_SUPPORT,
  type ProviderPayment,
  type RefundResult,
  VerificationError,
  type WebhookFact,
} from './adapter.js';

/** Our two paid plans, each one product at Paddle (prepared once by the connection test). */
export const PADDLE_PLANS = ['starter', 'pro'] as const;
export type PaddlePlan = (typeof PADDLE_PLANS)[number];
const PLAN_NAMES: Record<PaddlePlan, string> = { starter: 'Starter', pro: 'Pro' };

/**
 * Paddle's tax categories (https://developer.paddle.com/api-reference/products/create-product): "Selected tax category
 * must be enabled on your Paddle account." `saas` is ours by default; the operator may choose `standard`.
 */
export const PADDLE_TAX_CATEGORIES = [
  'saas',
  'standard',
  'digital-goods',
  'software-programming-services',
] as const;

export interface PaddleAdapterOptions {
  /** The API key (secret; `pdl_sdbx_apikey_...` / `pdl_live_apikey_...`). */
  apiKey: string;
  /** The client-side token (public: Paddle.js opens the checkout with it; `test_...` / `live_...`). */
  clientToken: string;
  /** The notification destination's secret key (`pdl_ntfset_...`): signs the webhooks. */
  webhookSecret: string;
  /** `test` = Paddle's sandbox, `live` = production. */
  mode: 'test' | 'live';
  /** Tests and the fake Paddle server only; unset: Paddle's own API of the mode. */
  baseUrl?: string | undefined;
  timeoutMs: number;
  outboundAllowlist?: string | undefined;
  /** The provider row's `settings.product_ids` (`{ starter, pro }`), set by the connection test. */
  productIds?: Partial<Record<PaddlePlan, string>> | null;
  /** The provider row's `settings.tax_category` (default `saas`). */
  taxCategory?: string | null;
  /** Tests: no pause between read retries. */
  retryDelayMs?: number;
  /** Unit tests: a stand-in answering recorded Paddle fixtures (no network). */
  api?: PaddleApi;
  /** Unit tests: the clock of the webhook timestamp check (ms). */
  now?: () => number;
}

/** Paddle's ids: a prefix, `_`, 26 lowercase letters and digits (`txn_01h...`, `sub_01h...`, `adj_01h...`). */
const PADDLE_ID = /^(txn|sub|adj|ctm|pro|pri|add|evt|ntf)_[a-z0-9]{10,40}$/;
/**
 * How far a webhook's `ts` may be from our clock. Paddle's SDKs use five seconds by default
 * (https://developer.paddle.com/webhooks/signature-verification); we allow five minutes for clock skew and slow
 * deliveries, because a replay inside the window is harmless: the event id is recorded once per provider and the
 * state is always fetched from Paddle before anything changes.
 */
const WEBHOOK_TOLERANCE_MS = 5 * 60_000;
const PAID = new Set(['paid', 'completed']);
const FAILED = new Set(['canceled']);

const int = (v: string | null | undefined): number | null => {
  if (typeof v !== 'string' || !/^\d{1,15}$/.test(v)) return null;
  return Number(v);
};
const date = (v: string | null | undefined): Date | null => {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const strings = (o: Record<string, unknown> | null | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o ?? {})) if (typeof v === 'string') out[k] = v;
  return out;
};

/** A card's label as our mandates show it ("Visa ending 4242"), from Paddle's `method_details`. */
export function paddleMethodLabel(tx: PaddleTransaction): {
  method: MandateResult['method'];
  label: string | null;
} {
  const captured =
    (tx.payments ?? []).find((p) => p.status === 'captured') ?? (tx.payments ?? [])[0];
  const details = captured?.method_details;
  if (!details) return { method: 'unknown', label: null };
  if (details.type === 'card') {
    const brand = details.card?.type ? details.card.type.replace(/_/g, ' ') : 'Card';
    const name = brand.charAt(0).toUpperCase() + brand.slice(1);
    return {
      method: 'card',
      label: details.card?.last4 ? `${name} ending ${details.card.last4}` : name,
    };
  }
  return { method: 'unknown', label: details.type ? details.type.replace(/_/g, ' ') : null };
}

/** A Paddle subscription in our neutral shape. Pure, for the unit tests. */
export function externalSubscriptionOf(s: PaddleSubscription): ExternalSubscription {
  const status = (['active', 'past_due', 'paused', 'canceled', 'trialing'] as const).find(
    (x) => x === s.status,
  );
  const start = date(s.current_billing_period?.starts_at);
  const end = date(s.current_billing_period?.ends_at);
  return {
    id: s.id,
    // an unknown status is treated as active until Paddle says more (the webhook is fetched again on the next event)
    status: status ?? 'active',
    currency: s.currency_code ?? null,
    currentPeriod: start && end ? { start, end } : null,
    cancelScheduled: s.scheduled_change?.action === 'cancel',
    pauseScheduled: s.scheduled_change?.action === 'pause',
    customerId: s.customer_id ?? null,
    customData: strings(s.custom_data),
    updatePaymentUrl: s.management_urls?.update_payment_method ?? null,
  };
}

/** A Paddle transaction as the payment our engine records. Pure, for the unit tests. */
export function providerPaymentOf(tx: PaddleTransaction): ProviderPayment {
  const totals = tx.details?.totals ?? null;
  const subtotal = int(totals?.subtotal);
  const grand = int(totals?.grand_total ?? totals?.total);
  const paid = PAID.has(tx.status);
  const failed = FAILED.has(tx.status);
  const declined = (tx.payments ?? []).find((p) => p.status === 'error' || p.error_code);
  const { method, label } = paddleMethodLabel(tx);
  const start = date(tx.billing_period?.starts_at);
  const end = date(tx.billing_period?.ends_at);
  return {
    providerPaymentId: paid ? tx.id : null,
    providerOrderId: tx.id,
    status: paid ? 'paid' : failed ? 'failed' : 'pending',
    // our amounts are before tax (ED-88): Paddle's subtotal is the price we asked; its tax is added on top
    amount: subtotal,
    currency: tx.currency_code ?? totals?.currency_code ?? null,
    failureReason: failed
      ? 'The transaction was cancelled at Paddle.'
      : declined?.error_code
        ? `Paddle: ${declined.error_code}`
        : null,
    // the subscription Paddle created for the recurring item is our "mandate": the renewals are Paddle's
    mandate:
      paid && tx.subscription_id
        ? {
            customerId: tx.customer_id ?? null,
            tokenId: tx.subscription_id,
            method,
            label,
            status: 'active',
            international: null,
            cardCountry: null,
          }
        : null,
    // Paddle does not report the card's issuing country (not in its documented transaction entity)
    international: null,
    cardCountry: null,
    payerCountry: countryCode(tx.address?.country_code ?? null),
    invoiceNumber: tx.invoice_number ?? null,
    amountCharged: grand,
    external: {
      subscriptionId: tx.subscription_id ?? null,
      period: start && end ? { start, end } : null,
      origin: tx.origin ?? null,
      customData: strings(tx.custom_data),
    },
  };
}

/**
 * Paddle Billing as a MERCHANT OF RECORD for customers outside India (ED-89; INTERNATIONAL-PLAN 2.4, plan decision 37).
 * Unlike our other providers, Paddle SELLS to the customer: it runs the subscription and its renewals and retries,
 * charges and files the customer's VAT or sales tax, and issues the invoice. Our subscription follows it:
 *
 *  1. Checkout: `POST /transactions` with one item at a NON-CATALOG price (our price list stays the only source of
 *     prices, ED-88; https://developer.paddle.com/build/transactions/bill-create-custom-items-prices-products) for the
 *     plan's product (`product_id`, prepared once by the connection test; else an inline product), the billing cycle
 *     (month or year), `tax_mode: external` (our prices are before tax; Paddle adds the local tax), the currency, and
 *     OUR references in `custom_data` (copied to the subscription Paddle creates). No customer or address: the
 *     transaction is `draft` and Paddle.js's overlay checkout collects them (`Paddle.Checkout.open({ transactionId })`,
 *     https://developer.paddle.com/paddlejs/methods/paddle-checkout-open).
 *  2. Verification: the transaction is fetched with its address (`include=address`): `paid` or `completed`, our
 *     currency, its `subtotal` = our amount. "When ... an automatically-collected transaction is completed, Paddle
 *     automatically creates a related subscription": its `subscription_id` is our mandate's token.
 *  3. Renewals, retries and dunning are Paddle's: `chargeMandate` is never called (our renewal job skips a
 *     `billed_externally` subscription); each renewal arrives as `transaction.completed` with the subscription id and
 *     its billing period, and `subscription.*` events move our subscription (fetched first, always).
 *  4. Cancel, change of plan: `POST /subscriptions/{id}/cancel`, `PATCH /subscriptions/{id}` (proration by Paddle,
 *     `prorated_next_billing_period`). Refund: `POST /adjustments` (`action: refund`; Paddle approves it and issues the
 *     credit note). The customer's invoice: Paddle's PDF (`GET /transactions/{id}/invoice`).
 *
 * Our references: a payment's order and payment id are both the transaction id (`txn_...`); the mandate's token is
 * Paddle's subscription id (`sub_...`); a refund's id is the adjustment id (`adj_...`).
 */
export class PaddleAdapter implements PaymentProviderAdapter {
  readonly kind = 'paddle' as const;
  readonly api: PaddleApi;
  readonly externalBilling: ExternalBilling;
  private readonly now: () => number;

  constructor(private readonly opts: PaddleAdapterOptions) {
    this.api =
      opts.api ??
      new PaddleApi({
        baseUrl: opts.baseUrl ?? PADDLE_BASE_URLS[opts.mode],
        apiKey: opts.apiKey,
        policy: new OutboundPolicy(opts.outboundAllowlist),
        timeoutMs: Math.min(opts.timeoutMs, 15_000),
        ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
      });
    this.now = opts.now ?? Date.now;
    this.externalBilling = {
      fetchSubscription: async (id) => externalSubscriptionOf(await this.api.fetchSubscription(id)),
      cancelSubscription: (id, when) => this.cancel(id, when),
      changeSubscription: (id, change) => this.change(id, change),
      invoicePdf: (id: string) => this.invoicePdf(id),
    };
  }

  private get taxCategory(): string {
    const t = this.opts.taxCategory;
    return t && (PADDLE_TAX_CATEGORIES as readonly string[]).includes(t) ? t : 'saas';
  }

  /** The checkout needs no mobile number: Paddle's own checkout asks what it needs (email, country, postcode). */
  requiresPhone(): boolean {
    return false;
  }

  /** Paddle's checkout offers its own methods (cards, PayPal, wallets...): no choice in our page. */
  mandateMethods(): readonly [] {
    return [];
  }

  supportedCurrencies(): readonly string[] | 'any' {
    return PROVIDER_CURRENCY_SUPPORT.paddle;
  }

  /** No automatic debit of ours ever: Paddle renews (the limit is never asked). */
  autoDebitLimit(): number | null {
    return null;
  }

  /**
   * `GET /event-types` with the API key, then the two products of our plans, once: found by our `custom_data`
   * (`asset_tracker_plan`) or created (`POST /products`, the tax category of the settings). Their ids are kept in the
   * provider's settings (`product_ids`); a later test checks they still exist.
   */
  async testConnection(): Promise<
    { ok: true; settings?: Record<string, unknown> } | { ok: false; error: string }
  > {
    const where = this.opts.mode === 'live' ? 'production' : 'sandbox';
    try {
      await this.api.ping();
      const ids: Partial<Record<PaddlePlan, string>> = {};
      let listed: Awaited<ReturnType<PaddleApi['listProducts']>> | null = null;
      for (const plan of PADDLE_PLANS) {
        const known = this.opts.productIds?.[plan];
        if (known) {
          const p = await this.api.fetchProduct(known).catch((err) => {
            if (err instanceof PaddleError && err.status === 404) return null;
            throw err;
          });
          if (p && p.status !== 'archived') {
            ids[plan] = p.id;
            continue;
          }
        }
        listed ??= await this.api.listProducts();
        const found = (Array.isArray(listed) ? listed : []).find(
          (p) => p.custom_data?.asset_tracker_plan === plan,
        );
        ids[plan] =
          found?.id ??
          (
            await this.api.createProduct({
              name: `Asset Tracker ${PLAN_NAMES[plan]}`,
              tax_category: this.taxCategory,
              description: `The ${PLAN_NAMES[plan]} plan of Asset Tracker (asset management, SaaS).`,
              custom_data: { asset_tracker_plan: plan },
            })
          ).id;
      }
      return { ok: true, settings: { product_ids: ids } };
    } catch (err) {
      if (err instanceof PaddleError && (err.status === 401 || err.status === 403)) {
        return {
          ok: false,
          error: `Paddle refused the API key (${where}): ${err.code ?? err.status}.`,
        };
      }
      if (err instanceof PaddleError && err.status > 0) {
        return { ok: false, error: `Paddle answered ${err.status}: ${err.providerMessage}` };
      }
      return { ok: false, error: 'Paddle could not be reached.' };
    }
  }

  /** The non-catalog price of a plan's item (checkout and change of plan). */
  private priceOf(input: {
    plan: string;
    interval: 'monthly' | 'yearly';
    amount: number;
    currency: string;
    description: string;
  }): Record<string, unknown> {
    const plan = (PADDLE_PLANS as readonly string[]).includes(input.plan)
      ? (input.plan as PaddlePlan)
      : null;
    const productId = plan ? this.opts.productIds?.[plan] : undefined;
    return {
      description: input.description.slice(0, 500),
      name: input.description.slice(0, 150),
      billing_cycle: { interval: input.interval === 'yearly' ? 'year' : 'month', frequency: 1 },
      // our price list is before tax (ED-88): Paddle adds the customer's VAT or sales tax on top
      tax_mode: 'external',
      unit_price: { amount: String(Math.round(input.amount)), currency_code: input.currency },
      ...(productId
        ? { product_id: productId }
        : {
            product: {
              name: `Asset Tracker ${plan ? PLAN_NAMES[plan] : 'plan'}`,
              tax_category: this.taxCategory,
            },
          }),
    };
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutStart> {
    const interval =
      req.mandate?.frequency ?? (req.notes.interval === 'yearly' ? 'yearly' : 'monthly');
    const tx = await this.api.createTransaction({
      items: [
        {
          quantity: 1,
          price: this.priceOf({
            plan: req.notes.plan ?? '',
            interval,
            amount: req.amount,
            currency: req.currency,
            description: `Asset Tracker ${req.description}`,
          }),
        },
      ],
      currency_code: req.currency,
      collection_mode: 'automatic',
      // OUR references, back on every webhook of the transaction and copied to the subscription Paddle creates
      custom_data: {
        at_subscription: req.subscriptionRef,
        at_payment: req.paymentId,
        ...(req.notes.tenant_id ? { at_tenant: req.notes.tenant_id } : {}),
      },
    });
    if (!PADDLE_ID.test(tx.id)) throw new PaddleError(502, 'Paddle answered no transaction id');
    return {
      kind: 'browser',
      providerOrderId: tx.id,
      customerId: null,
      checkout: {
        // the CLIENT-SIDE token (public; "Limited to opening checkouts"): Paddle.Initialize({ token })
        keyId: this.opts.clientToken,
        orderId: tx.id,
        customerId: null,
        recurring: true,
        environment: this.opts.mode === 'live' ? 'production' : 'sandbox',
      },
    };
  }

  /**
   * After Paddle.js's `checkout.completed`, the page confirms with our checkout id: the transaction is fetched with
   * the API key (never the browser's word) and must be ours, paid, in our currency, for our amount before tax.
   */
  async verifyCheckout(
    expected: { providerOrderId: string; amount: number; currency: string },
    _response: CheckoutResponse,
  ): Promise<ProviderPayment> {
    const tx = await this.api.fetchTransaction(expected.providerOrderId);
    if (tx.id !== expected.providerOrderId) throw new VerificationError('order_mismatch');
    const p = providerPaymentOf(tx);
    if (p.status === 'pending') throw new VerificationError('status_pending');
    if (p.status === 'failed') throw new VerificationError('status_failure');
    if (p.currency !== expected.currency) throw new VerificationError('currency_mismatch');
    if (p.amount !== expected.amount) throw new VerificationError('amount_mismatch');
    return p;
  }

  /** Never: Paddle renews its own subscriptions (our renewal job skips them). */
  async chargeMandate(_req: ChargeRequest): Promise<ChargeResult> {
    return {
      status: 'failed',
      providerOrderId: null,
      reason: 'Paddle renews its own subscriptions: nothing is charged by us.',
    };
  }

  async fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment> {
    const id = ref.providerOrderId ?? ref.providerPaymentId;
    if (!id) throw new VerificationError('no_order');
    return providerPaymentOf(await this.api.fetchTransaction(id));
  }

  /**
   * `Paddle-Signature` over the raw body (constant time), its `ts` within the tolerance, then the event reduced to
   * what we act on (https://developer.paddle.com/webhooks/overview): `transaction.completed` / `.paid` /
   * `.payment_failed` (a payment: its state is fetched), `subscription.*` (the subscription: fetched),
   * `adjustment.created` / `.updated` of a refund (its status from the signed event).
   */
  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact {
    const header = headers['paddle-signature'];
    if (!verifyPaddleSignature(this.opts.webhookSecret, header, rawBody)) {
      throw new VerificationError('webhook_signature');
    }
    const ts = Number(parseSignatureHeader(header)!.ts) * 1000;
    if (Math.abs(this.now() - ts) > WEBHOOK_TOLERANCE_MS) {
      throw new VerificationError('webhook_stale');
    }
    let body: {
      event_id?: unknown;
      event_type?: unknown;
      data?: {
        id?: unknown;
        subscription_id?: unknown;
        action?: unknown;
        status?: unknown;
        transaction_id?: unknown;
      };
    };
    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      throw new VerificationError('webhook_body');
    }
    const eventId = typeof body.event_id === 'string' ? body.event_id : null;
    const event = typeof body.event_type === 'string' ? body.event_type.slice(0, 80) : '';
    if (!eventId || !/^evt_[a-z0-9]{10,40}$/.test(eventId) || !event) {
      throw new VerificationError('webhook_body');
    }
    const id =
      typeof body.data?.id === 'string' && PADDLE_ID.test(body.data.id) ? body.data.id : null;
    const base: WebhookFact = {
      eventId,
      event,
      kind: 'ignored',
      providerPaymentId: null,
      providerOrderId: null,
      tokenId: null,
      mandateStatus: null,
    };
    if (
      [
        'transaction.completed',
        'transaction.paid',
        'transaction.payment_failed',
        'transaction.past_due',
      ].includes(event) &&
      id?.startsWith('txn_')
    ) {
      const sub = body.data?.subscription_id;
      return {
        ...base,
        kind: 'payment',
        providerOrderId: id,
        providerPaymentId: id,
        subscriptionId: typeof sub === 'string' && PADDLE_ID.test(sub) ? sub : null,
      };
    }
    if (event.startsWith('subscription.') && id?.startsWith('sub_')) {
      return { ...base, kind: 'subscription', subscriptionId: id, tokenId: id };
    }
    if (
      (event === 'adjustment.created' || event === 'adjustment.updated') &&
      id?.startsWith('adj_') &&
      body.data?.action === 'refund'
    ) {
      const status = body.data.status;
      return {
        ...base,
        kind: 'refund',
        refundId: id,
        refundStatus:
          status === 'approved'
            ? 'processed'
            : status === 'rejected' || status === 'reversed'
              ? 'failed'
              : 'pending',
      };
    }
    return base;
  }

  /**
   * A refund is an ADJUSTMENT (https://developer.paddle.com/api-reference/adjustments/create-adjustment): "Must be
   * approved by Paddle in most cases" (pending until then; sandbox approves "every ten minutes"), and Paddle issues
   * the credit note. Our amount is before tax: the whole payment is `type: full` (Paddle gives back the grand total,
   * its tax included); a part is a partial refund of the line item, its tax in proportion (amount x grand total /
   * subtotal).
   */
  async refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RefundResult> {
    const tx = await this.api.fetchTransaction(providerPaymentId);
    const subtotal = int(tx.details?.totals?.subtotal) ?? 0;
    const grand = int(tx.details?.totals?.grand_total ?? tx.details?.totals?.total) ?? subtotal;
    const item = tx.details?.line_items?.[0]?.id;
    const full = amount >= subtotal;
    if (!full && !item) throw new PaddleError(422, 'The transaction has no line item to refund.');
    const adj = await this.api.createAdjustment({
      action: 'refund',
      transaction_id: providerPaymentId,
      reason: (notes.reason ?? 'refund').slice(0, 300) || 'refund',
      ...(full
        ? { type: 'full' }
        : {
            type: 'partial',
            items: [
              {
                item_id: item,
                type: 'partial',
                amount: String(subtotal > 0 ? Math.round((amount * grand) / subtotal) : amount),
              },
            ],
          }),
    });
    return { refundId: adj.id, status: adj.status === 'approved' ? 'processed' : 'pending' };
  }

  /** A refused or abandoned purchase: Paddle's subscription ends at once (nothing renews). */
  async cancelMandate(mandate: { tokenId: string | null }): Promise<void> {
    if (!mandate.tokenId) return;
    await this.cancel(mandate.tokenId, 'now');
  }

  private async cancel(id: string, when: 'period_end' | 'now'): Promise<void> {
    const sub = await this.api.fetchSubscription(id);
    // "You can't reinstate a canceled subscription": already over, nothing to do
    if (sub.status === 'canceled') return;
    if (when === 'period_end' && sub.scheduled_change?.action === 'cancel') return;
    // a paused subscription "can only be canceled with immediately"
    await this.api.cancelSubscription(
      id,
      when === 'now' || sub.status === 'paused' ? 'immediately' : 'next_billing_period',
    );
  }

  /**
   * Another plan or period on the same Paddle subscription: the complete list of items ("If you omit items, they're
   * removed"), one item at our non-catalog price for the plan's product (Paddle requires a product for a non-catalog
   * price on a subscription), `proration_billing_mode: prorated_next_billing_period`: the prorated difference is
   * billed with the next renewal (no charge now, so nothing can fail now; Paddle's invoice shows it).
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
    const plan = change.plan as PaddlePlan;
    if (!this.opts.productIds?.[plan]) {
      throw new PaddleError(
        409,
        'The plans are not prepared at Paddle yet: test the connection in the operator console first.',
      );
    }
    const updated = await this.api.updateSubscription(id, {
      items: [
        {
          quantity: 1,
          price: this.priceOf({ ...change, description: `Asset Tracker ${change.description}` }),
        },
      ],
      proration_billing_mode: 'prorated_next_billing_period',
    });
    return externalSubscriptionOf(updated);
  }

  /** Paddle's invoice of a completed transaction, as a PDF (its temporary link fetched at once). */
  private async invoicePdf(transactionId: string): Promise<Buffer> {
    const { url } = await this.api.invoiceUrl(transactionId);
    if (typeof url !== 'string') throw new PaddleError(502, 'Paddle answered no invoice link');
    // Paddle's own storage over https; the fake Paddle of the tests serves it over http on 127.0.0.1
    if (!url.startsWith('https://') && !this.opts.baseUrl) {
      throw new PaddleError(502, 'The invoice link is not https');
    }
    return this.api.download(url);
  }
}
