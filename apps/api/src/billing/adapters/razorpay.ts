import { createHash } from 'node:crypto';
import { OutboundPolicy } from '../../outbound/index.js';
import { RazorpayApi, RazorpayError, type RazorpayPayment } from '../razorpay/razorpay-api.js';
import { verifyOrderSignature, verifyWebhookSignature } from '../razorpay/signatures.js';
import {
  type ChargeRequest,
  type ChargeResult,
  type CheckoutRequest,
  type CheckoutResponse,
  type CheckoutStart,
  MANDATE_METHODS,
  type MandateMethod,
  type MandateResult,
  type PaymentProviderAdapter,
  type ProviderPayment,
  ProviderError,
  type RefundResult,
  VerificationError,
  type WebhookFact,
  PROVIDER_CURRENCY_SUPPORT,
} from './adapter.js';

export interface RazorpayAdapterOptions {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl: string;
  timeoutMs: number;
  outboundAllowlist?: string | undefined;
  /** RBI e-mandate limit of automatic debits in INR (minor units); above it every renewal is approved by the customer. */
  inrAutoDebitLimit: number;
  /** Restrict the first payment to one method (`card` or `upi`); unset = Razorpay Checkout offers what the account allows. */
  method?: 'card' | 'upi' | null;
  /** Tests: no pause between read retries. */
  retryDelayMs?: number;
  /** Unit tests: a stand-in answering recorded Razorpay fixtures (no network). */
  api?: RazorpayApi;
}

const PAYMENT_ID = /^pay_[A-Za-z0-9]{1,40}$/;
const ORDER_ID = /^order_[A-Za-z0-9]{1,40}$/;

/**
 * Razorpay through RECURRING PAYMENTS (ED-85; razorpay.com/docs/payments/recurring-payments). Razorpay only receives
 * the money: there are no Razorpay Subscriptions or Plans any more.
 *
 *  1. First payment = the authorisation transaction: a Razorpay customer (`POST /v1/customers`), an order with a
 *     `token` object (`max_amount` = the renewal amount, `expire_at`, `frequency` monthly or yearly), Razorpay
 *     Checkout with `order_id`, `customer_id`, `recurring` (the customer pays and approves the card e-mandate or the
 *     UPI AutoPay mandate). The handler's `razorpay_signature` is HMAC-SHA256 of `order_id|payment_id` under the key
 *     secret; the payment is then fetched (captured or authorised, our order, our amount) and its `token_id` is the
 *     mandate.
 *  2. Renewal = a subsequent payment our scheduler asks for: an order (`payment_capture: true`), then
 *     `POST /v1/payments/create/recurring` with the customer and the token. Razorpay sends the pre-debit notification
 *     and debits after it (about 24 to 36 hours); the result comes by webhook (`payment.captured`, `payment.failed`)
 *     or by our polling of the order.
 *  3. Above the RBI limit of automatic debits (INR 15,000) the scheduler does not charge the mandate: the customer
 *     approves the renewal (a new Checkout payment) instead.
 */
export class RazorpayAdapter implements PaymentProviderAdapter {
  readonly kind = 'razorpay' as const;
  readonly api: RazorpayApi;

  constructor(private readonly opts: RazorpayAdapterOptions) {
    this.api =
      opts.api ??
      new RazorpayApi({
        baseUrl: opts.baseUrl,
        keyId: opts.keyId,
        keySecret: opts.keySecret,
        policy: new OutboundPolicy(opts.outboundAllowlist),
        timeoutMs: Math.min(opts.timeoutMs, 15_000),
        ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
      });
  }

  /** The currencies of its recurring payments (0.8.2, `PROVIDER_CURRENCY_SUPPORT`). */
  supportedCurrencies(): readonly string[] | 'any' {
    return PROVIDER_CURRENCY_SUPPORT.razorpay;
  }

  autoDebitLimit(currency: string): number | null {
    // RBI's e-mandate rules are for Indian cards and UPI in INR; international cards have no such limit
    return currency === 'INR' ? this.opts.inrAutoDebitLimit : null;
  }

  async testConnection(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.api.ping();
      return { ok: true };
    } catch (err) {
      if (err instanceof RazorpayError && (err.status === 401 || err.status === 403)) {
        return { ok: false, error: 'Razorpay refused the key id or key secret.' };
      }
      if (err instanceof RazorpayError && err.status > 0) {
        return { ok: false, error: `Razorpay answered ${err.status}: ${err.providerMessage}` };
      }
      return { ok: false, error: 'Razorpay could not be reached.' };
    }
  }

  /** One method when the operator restricted the first payment, else both (the customer chooses before the order). */
  mandateMethods(): readonly MandateMethod[] {
    return this.opts.method ? [this.opts.method] : MANDATE_METHODS;
  }

  /**
   * A card e-mandate needs the payer's mobile number ("The contact field is required for recurring links"); UPI
   * AutoPay works without. No method chosen: the console's card-only setting makes it a card.
   */
  requiresPhone(method: MandateMethod | null): boolean {
    return (method ?? this.opts.method) === 'card';
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutStart> {
    let customerId = req.customerId;
    if (!customerId && req.mandate) {
      const customer = await this.api.createCustomer({
        name: req.payer.name ?? req.payer.email ?? 'Customer',
        email: req.payer.email,
        contact: req.payer.contact ?? null,
        notes: { subscription: req.subscriptionRef },
      });
      customerId = customer.id;
    }
    const order = await this.api.createOrder({
      amount: req.amount,
      currency: req.currency,
      receipt: req.paymentId,
      customerId,
      // A recurring order carries ONE method: without `method` Razorpay Checkout offers cards only, so the customer
      // chooses card or UPI AutoPay in our page first (`req.method`, checked by the engine against mandateMethods()).
      // A card e-mandate needs the customer's mobile number (Razorpay: "The contact field is required for recurring
      // links"): without one and without a choice, UPI AutoPay only.
      method: req.mandate
        ? (req.method ?? this.opts.method ?? (req.payer.contact ? null : 'upi'))
        : null,
      token: req.mandate
        ? {
            max_amount: req.mandate.maxAmount,
            expire_at: req.mandate.expireAt,
            frequency: req.mandate.frequency,
          }
        : null,
      notes: req.notes,
    });
    if (order.amount !== req.amount || order.currency !== req.currency) {
      throw new ProviderError(502, 'the order does not carry the amount asked for');
    }
    return {
      kind: 'browser',
      providerOrderId: order.id,
      customerId,
      checkout: {
        keyId: this.opts.keyId,
        orderId: order.id,
        customerId,
        recurring: req.mandate !== null,
      },
    };
  }

  async verifyCheckout(
    expected: { providerOrderId: string; amount: number; currency: string },
    response: CheckoutResponse,
  ): Promise<ProviderPayment> {
    const paymentId = response.razorpay_payment_id;
    if (!paymentId || !PAYMENT_ID.test(paymentId)) throw new VerificationError('payment_id');
    if (response.razorpay_order_id && response.razorpay_order_id !== expected.providerOrderId) {
      throw new VerificationError('order_mismatch');
    }
    if (
      !verifyOrderSignature(
        this.opts.keySecret,
        expected.providerOrderId,
        paymentId,
        response.razorpay_signature,
      )
    ) {
      throw new VerificationError('signature');
    }
    const p = await this.api.fetchPayment(paymentId);
    const mapped = this.map(p);
    if (p.order_id !== expected.providerOrderId) throw new VerificationError('order_mismatch');
    if (p.amount !== expected.amount || p.currency !== expected.currency) {
      throw new VerificationError('amount_mismatch');
    }
    if (mapped.status !== 'paid') throw new VerificationError(`status_${p.status}`);
    return mapped;
  }

  async chargeMandate(req: ChargeRequest): Promise<ChargeResult> {
    if (!req.customerId || !req.tokenId) {
      return { status: 'failed', providerOrderId: null, reason: 'No saved payment method.' };
    }
    const order = await this.api.createOrder({
      amount: req.amount,
      currency: req.currency,
      receipt: req.paymentId,
      notes: req.notes,
    });
    try {
      const created = await this.api.createRecurringPayment({
        email: req.payer.email ?? '',
        contact: req.payer.contact ?? null,
        amount: req.amount,
        currency: req.currency,
        orderId: order.id,
        customerId: req.customerId,
        tokenId: req.tokenId,
        description: req.description,
        notes: req.notes,
      });
      const pid = created.razorpay_payment_id;
      return {
        status: 'pending',
        providerOrderId: order.id,
        providerPaymentId: pid && PAYMENT_ID.test(pid) ? pid : null,
      };
    } catch (err) {
      if (err instanceof RazorpayError && err.status >= 400 && err.status < 500) {
        return { status: 'failed', providerOrderId: order.id, reason: err.providerMessage };
      }
      // the request may or may not have reached Razorpay: never charge again, poll the order instead
      return { status: 'pending', providerOrderId: order.id, providerPaymentId: null };
    }
  }

  async fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment> {
    if (ref.providerPaymentId) return this.map(await this.api.fetchPayment(ref.providerPaymentId));
    if (!ref.providerOrderId) throw new ProviderError(400, 'no order or payment to look up');
    const payments = await this.api.fetchOrderPayments(ref.providerOrderId);
    // AUDIT B.102: only a captured payment is paid (orders capture automatically: an authorised one is still pending)
    const paid =
      payments.find((p) => p.status === 'captured') ??
      payments.find((p) => p.status === 'authorized');
    const chosen = paid ?? payments[payments.length - 1];
    if (!chosen) {
      return {
        providerPaymentId: null,
        providerOrderId: ref.providerOrderId,
        status: 'pending',
        amount: null,
        currency: null,
        failureReason: null,
        mandate: null,
      };
    }
    return this.map(chosen);
  }

  private map(p: RazorpayPayment): ProviderPayment {
    // AUDIT B.102: paid only when CAPTURED. Our orders capture automatically (`payment_capture: true`), so an
    // `authorized` payment is still pending (the capture or Razorpay's automatic refund follows, with its webhook); a
    // payment `refunded` before we confirmed it is no payment.
    const status =
      p.status === 'captured'
        ? 'paid'
        : p.status === 'failed' || p.status === 'refunded'
          ? 'failed'
          : 'pending';
    // GST rule of 2026-12-15: Razorpay's `international` (the card or account was issued outside India)
    const international =
      typeof p.international === 'boolean'
        ? p.international
        : typeof p.card?.international === 'boolean'
          ? p.card.international
          : null;
    // 0.8.3: Razorpay names no country, only whether the card or account is international; UPI is Indian
    const cardCountry = p.method === 'upi' || international === false ? 'IN' : null;
    const mandate: MandateResult | null = p.token_id
      ? {
          customerId: p.customer_id ?? null,
          tokenId: p.token_id,
          method: p.method === 'upi' ? 'upi' : p.method === 'card' ? 'card' : 'unknown',
          label:
            p.method === 'card' && p.card?.last4
              ? `${p.card.network ?? 'Card'} ending ${p.card.last4}`.slice(0, 100)
              : p.method === 'upi'
                ? 'UPI AutoPay'
                : null,
          status: 'active',
          international,
          cardCountry,
        }
      : null;
    return {
      providerPaymentId: p.id,
      providerOrderId: p.order_id ?? null,
      status,
      amount: p.amount,
      currency: p.currency,
      failureReason:
        status === 'failed'
          ? p.status === 'refunded'
            ? 'The payment was refunded.'
            : (p.error_description ?? p.error_code ?? 'failed').slice(0, 300)
          : null,
      mandate,
      international,
      cardCountry,
    };
  }

  /** AUDIT B.102: the token's recurring state as Razorpay reports it now (a token webhook is checked against it). */
  async fetchMandate(m: {
    customerId: string | null;
    tokenId: string;
  }): Promise<'active' | 'paused' | 'cancelled' | 'rejected' | 'pending' | null> {
    if (!m.customerId) return null;
    const token = await this.api.fetchToken(m.customerId, m.tokenId);
    const s = (token.recurring_details?.status ?? '').toLowerCase();
    return s === 'confirmed'
      ? 'active'
      : s === 'cancelled' || s === 'rejected' || s === 'paused'
        ? s
        : s === 'initiated'
          ? 'pending'
          : null;
  }

  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact {
    if (
      !verifyWebhookSignature(this.opts.webhookSecret, rawBody, headers['x-razorpay-signature'])
    ) {
      throw new VerificationError('webhook_signature');
    }
    let body: {
      event?: unknown;
      payload?: {
        payment?: { entity?: { id?: unknown; order_id?: unknown; token_id?: unknown } };
        order?: { entity?: { id?: unknown } };
        token?: { entity?: { id?: unknown; recurring_details?: { status?: unknown } } };
        refund?: { entity?: { id?: unknown; payment_id?: unknown; notes?: { refund?: unknown } } };
      };
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new VerificationError('not_json');
    }
    const header = headers['x-razorpay-event-id'];
    const eventId =
      typeof header === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(header)
        ? header
        : `sha256:${createHash('sha256').update(rawBody).digest('hex').slice(0, 64)}`;
    const event = typeof body.event === 'string' ? body.event.slice(0, 100) : 'unknown';
    const str = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : null);
    const pay = body.payload?.payment?.entity;
    const token = body.payload?.token?.entity;
    const fact: WebhookFact = {
      eventId,
      event,
      kind: 'ignored',
      providerPaymentId:
        str(pay?.id, PAYMENT_ID) ?? str(body.payload?.refund?.entity?.payment_id, PAYMENT_ID),
      providerOrderId:
        str(pay?.order_id, ORDER_ID) ?? str(body.payload?.order?.entity?.id, ORDER_ID),
      tokenId:
        str(pay?.token_id, /^token_[A-Za-z0-9]{1,40}$/) ??
        str(token?.id, /^token_[A-Za-z0-9]{1,40}$/),
      mandateStatus: null,
    };
    if (/^payment\.(captured|failed|authorized)$/.test(event) || event === 'order.paid') {
      fact.kind = 'payment';
    } else if (/^token\.(confirmed|rejected|paused|cancelled)$/.test(event)) {
      fact.kind = 'mandate';
      fact.mandateStatus = (
        {
          confirmed: 'active',
          rejected: 'rejected',
          paused: 'paused',
          cancelled: 'cancelled',
        } as const
      )[event.slice('token.'.length) as 'confirmed' | 'rejected' | 'paused' | 'cancelled'];
    } else if (/^refund\.(processed|failed|created)$/.test(event)) {
      fact.kind = 'refund';
      // 0.7.2: the refund's id and its new state, from the signed event (an operator's refund follows it)
      fact.refundId = str(body.payload?.refund?.entity?.id, /^rfnd_[A-Za-z0-9]{1,40}$/);
      fact.refundReference = str(body.payload?.refund?.entity?.notes?.refund, /^atr[0-9a-f]{20}$/);
      fact.refundStatus =
        event === 'refund.processed'
          ? 'processed'
          : event === 'refund.failed'
            ? 'failed'
            : 'pending';
    }
    return fact;
  }

  async refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RefundResult> {
    const r = await this.api.refundPayment(providerPaymentId, amount, notes);
    return {
      refundId: r.id.slice(0, 100),
      status: r.status === 'processed' ? 'processed' : 'pending',
    };
  }

  async cancelMandate(m: {
    customerId: string | null;
    tokenId: string | null;
    method?: string | null;
  }): Promise<void> {
    if (!m.customerId || !m.tokenId) return;
    await this.api.cancelToken(m.customerId, m.tokenId, m.method ?? null);
  }
}
