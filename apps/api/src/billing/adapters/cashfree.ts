import { createHash, randomBytes } from 'node:crypto';
import { OutboundPolicy } from '../../outbound/index.js';
import { problem } from '../../platform/index.js';
import {
  CASHFREE_BASE_URLS,
  CashfreeApi,
  CashfreeError,
  type CashfreePayment,
  type CashfreeSubscription,
} from '../cashfree/cashfree-api.js';
import { timestampMs, verifyWebhookSignature } from '../cashfree/signatures.js';
import { countryCode } from '../location.js';
import {
  type ChargeRequest,
  type ChargeResult,
  type CheckoutRequest,
  type CheckoutResponse,
  type CheckoutStart,
  type MandateResult,
  type PaymentProviderAdapter,
  type ProviderPayment,
  ProviderError,
  type RefundResult,
  VerificationError,
  type WebhookFact,
  PROVIDER_CURRENCY_SUPPORT,
} from './adapter.js';

export interface CashfreeAdapterOptions {
  /** The app id (public; `x-client-id`). */
  appId: string;
  /** The secret key (`x-client-secret`; also signs the webhooks). */
  secretKey: string;
  /** The provider account's mode: `test` = Cashfree's sandbox, `live` = production. */
  mode: 'test' | 'live';
  /** Tests and the fake Cashfree server only; unset: Cashfree's own API of the mode. */
  baseUrl?: string | undefined;
  timeoutMs: number;
  outboundAllowlist?: string | undefined;
  /** RBI e-mandate limit of automatic debits in INR (minor units); above it every renewal is approved by the customer. */
  inrAutoDebitLimit: number;
  /** Restrict the first payment to one method (`card` or `upi`); unset = cards and UPI AutoPay. */
  method?: 'card' | 'upi' | null;
  /** Tests: no pause between read retries. */
  retryDelayMs?: number;
  /** Unit tests: a stand-in answering recorded Cashfree fixtures (no network). */
  api?: CashfreeApi;
  /** Unit tests: the clock of the webhook timestamp check. */
  now?: () => number;
}

/** Cashfree's ids (merchant and Cashfree made): letters, digits, `_`, `.`, `-`. */
const CF_ID = /^[A-Za-z0-9_.-]{1,120}$/;
/** Our composite reference `<subscription id>:<payment id>` (a charge's order, any payment's id). */
const COMPOSITE = /^([A-Za-z0-9_.-]{1,120}):([A-Za-z0-9_.-]{1,120})$/;
/** Cashfree's webhook timestamp may be this far from our clock (Cashfree recommends 5 minutes). */
const WEBHOOK_TOLERANCE_MS = 5 * 60_000;
const PAID = new Set(['SUCCESS']);
const FAILED = new Set(['FAILED', 'CANCELLED', 'DECLINED', 'VOID']);
const IST_OFFSET_MS = 330 * 60_000;

/** Paise to rupees as Cashfree takes them (a number with at most 2 decimals). */
const major = (minor: number) => Math.round(minor) / 100;
/** Rupees from Cashfree to paise. */
const minor = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) : null;
const hex = (uuid: string) => uuid.replace(/-/g, '').toLowerCase();

/** An ISO time in India's time zone (`2026-12-14T10:20:12+05:30`), as Cashfree stores and shows it. */
function istIso(ms: number): string {
  return `${new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;
}

/** A mobile number as Cashfree takes it: the 10 digits of an Indian number, else the digits as given. */
export function cashfreePhone(contact: string | null | undefined): string | null {
  if (!contact) return null;
  const digits = contact.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/**
 * GST rule of 2026-12-15: whether the authorised card was issued outside India, from Cashfree's
 * `payment_method.card.card_country` (ISO alpha-2 or alpha-3); UPI is Indian; no country reported: null (Indian).
 */
export function cardInternational(
  auth: {
    payment_group?: string | null;
    payment_method?: Record<string, Record<string, unknown> | null> | null;
  } | null,
): boolean | null {
  if (!auth) return null;
  if ((auth.payment_group ?? '').toLowerCase() === 'upi' || auth.payment_method?.upi) return false;
  const country = auth.payment_method?.card?.card_country;
  if (typeof country !== 'string' || !/^[A-Za-z]{2,3}$/.test(country)) return null;
  return !['IN', 'IND'].includes(country.toUpperCase());
}

/**
 * 0.8.3 (location evidence): the authorised card's issuing country as Cashfree names it (`card_country`, alpha-2 or
 * alpha-3; India's alpha-3 is read as IN), `IN` for UPI; null when not named or another alpha-3 code.
 */
export function cardCountryOf(
  auth: {
    payment_group?: string | null;
    payment_method?: Record<string, Record<string, unknown> | null> | null;
  } | null,
): string | null {
  if (!auth) return null;
  if ((auth.payment_group ?? '').toLowerCase() === 'upi' || auth.payment_method?.upi) return 'IN';
  return countryCode(auth.payment_method?.card?.card_country as string | undefined);
}

/**
 * Cashfree through its SUBSCRIPTIONS API with an ON_DEMAND plan (ED-85; cashfree.com/docs/payments/subscription).
 * Cashfree only receives the money: it runs no billing schedule (an ON_DEMAND plan has no interval and no
 * `next_schedule_date`); our scheduler raises every renewal charge itself.
 *
 *  1. First payment = the mandate's authorisation: `POST /pg/subscriptions` with our subscription id
 *     (`at_<our payment id>`), the customer, an inline ON_DEMAND plan (`plan_max_amount` = the most one charge may
 *     take), `authorization_details` with `authorization_amount` = the first payment and `authorization_amount_refund:
 *     false` (the amount is kept: the first period is paid at once) and `payment_methods` card and UPI (no eNACH: it
 *     authorises with 0 and takes days). The browser opens Cashfree's hosted checkout (cashfree.js
 *     `subscriptionsCheckout` with `subscription_session_id`).
 *  2. Verification: Cashfree's subscription checkout hands the page NO signed answer (cashfree.js only redirects), so
 *     the server fetches the subscription and its authorisation payment from Cashfree with the secret key, by OUR
 *     subscription id (never the browser's word): `SUCCESS`, our amount and currency, the amount not refunded.
 *  3. Renewal = `POST /pg/subscriptions/pay` with `payment_type: CHARGE`, our payment id (`at_<32 hex>`, also the
 *     idempotency key) and `payment_schedule_date` two days ahead (cards need T+2; our scheduler asks 48 hours before
 *     the renewal date). Cashfree sends the pre-debit notification and debits on that day; the result comes by the
 *     signed webhook (`SUBSCRIPTION_PAYMENT_SUCCESS` / `_FAILED`) or by our polling of the payment.
 *  4. Above the RBI limit of automatic debits (INR 15,000) the scheduler does not charge the mandate: the customer
 *     approves the renewal (a new checkout and a new mandate) instead.
 *
 * Our references: a first payment's order is Cashfree's subscription id; a charge's order is
 * `<subscription id>:<payment id>`; every payment id is `<subscription id>:<Cashfree payment_id>` (a payment and a
 * refund are addressed under their subscription at Cashfree). The mandate's token is the subscription id.
 */
export class CashfreeAdapter implements PaymentProviderAdapter {
  readonly kind = 'cashfree' as const;
  readonly api: CashfreeApi;
  private readonly now: () => number;

  constructor(private readonly opts: CashfreeAdapterOptions) {
    this.api =
      opts.api ??
      new CashfreeApi({
        baseUrl: opts.baseUrl ?? CASHFREE_BASE_URLS[opts.mode],
        appId: opts.appId,
        secretKey: opts.secretKey,
        policy: new OutboundPolicy(opts.outboundAllowlist),
        timeoutMs: Math.min(opts.timeoutMs, 15_000),
        ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
      });
    this.now = opts.now ?? Date.now;
  }

  /** Cashfree requires the customer's mobile number for every subscription checkout (card or UPI AutoPay). */
  requiresPhone(): boolean {
    return true;
  }

  /** The currencies of its recurring payments (0.8.2, `PROVIDER_CURRENCY_SUPPORT`). */
  supportedCurrencies(): readonly string[] | 'any' {
    return PROVIDER_CURRENCY_SUPPORT.cashfree;
  }

  autoDebitLimit(currency: string): number | null {
    // RBI's e-mandate rules are for Indian cards and UPI in INR
    return currency === 'INR' ? this.opts.inrAutoDebitLimit : null;
  }

  async testConnection(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.api.ping();
      return { ok: true };
    } catch (err) {
      if (err instanceof CashfreeError && (err.status === 401 || err.status === 403)) {
        return {
          ok: false,
          error: `Cashfree refused the app id or secret key (${this.opts.mode === 'live' ? 'production' : 'sandbox'}).`,
        };
      }
      if (err instanceof CashfreeError && err.status > 0) {
        return { ok: false, error: `Cashfree answered ${err.status}: ${err.providerMessage}` };
      }
      return { ok: false, error: 'Cashfree could not be reached.' };
    }
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutStart> {
    // Cashfree requires both for a subscription (its notifications and the UPI AutoPay mandate): asked before any call
    const phone = cashfreePhone(req.payer.contact);
    if (!req.payer.email || !phone) {
      throw problem.validation(
        [
          ...(!phone
            ? [
                {
                  pointer: '/phone',
                  code: 'required',
                  message:
                    'Enter your mobile number: the payment provider needs it for the saved payment method (card or UPI AutoPay). You can also add it in Billing details.',
                },
              ]
            : []),
          ...(!req.payer.email
            ? [
                {
                  pointer: '/email',
                  code: 'required',
                  message: 'An email address is needed for the payment.',
                },
              ]
            : []),
        ],
        "The payment provider needs the payer's mobile number and email address.",
      );
    }
    const subscriptionId = `at_${hex(req.paymentId)}`;
    const now = this.now();
    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.notes).slice(0, 9))
      tags[k.slice(0, 50)] = String(v).slice(0, 250);
    tags.psp_note = req.description.slice(0, 255) || 'Subscription';
    const created = await this.api.createSubscription(
      {
        subscription_id: subscriptionId,
        customer_details: {
          customer_name: (req.payer.name ?? req.payer.email).slice(0, 100),
          customer_email: req.payer.email,
          customer_phone: phone,
        },
        plan_details: {
          plan_name: req.description.slice(0, 40),
          plan_type: 'ON_DEMAND',
          plan_currency: req.currency,
          plan_max_amount: major(req.mandate?.maxAmount ?? req.amount),
          plan_note: `${req.subscriptionRef} ${req.mandate?.frequency ?? ''}`.trim().slice(0, 100),
        },
        authorization_details: {
          authorization_amount: major(req.amount),
          authorization_amount_refund: false,
          payment_methods: this.opts.method ? [this.opts.method] : ['card', 'upi'],
        },
        subscription_meta: { notification_channel: ['EMAIL', 'SMS'] },
        subscription_expiry_time: istIso(
          (req.mandate?.expireAt ?? Math.floor(now / 1000) + 10 * 365 * 86_400) * 1000,
        ),
        subscription_tags: tags,
      },
      subscriptionId,
    );
    if (created.subscription_id !== subscriptionId || !created.subscription_session_id) {
      throw new ProviderError(502, 'the subscription came back without its checkout session');
    }
    return {
      kind: 'browser',
      providerOrderId: subscriptionId,
      customerId: created.cf_subscription_id ?? null,
      checkout: {
        keyId: this.opts.appId,
        orderId: subscriptionId,
        customerId: created.cf_subscription_id ?? null,
        recurring: true,
        sessionId: created.subscription_session_id,
        environment: this.opts.mode === 'live' ? 'production' : 'sandbox',
      },
    };
  }

  async verifyCheckout(
    expected: { providerOrderId: string; amount: number; currency: string },
    response: CheckoutResponse,
  ): Promise<ProviderPayment> {
    // the page may say which subscription it paid; it must be ours (the fetch below never uses its word)
    const said = response.subscription_id ?? response.cf_subscriptionId;
    if (said !== undefined && said !== expected.providerOrderId) {
      throw new VerificationError('order_mismatch');
    }
    if (!CF_ID.test(expected.providerOrderId)) throw new VerificationError('order_mismatch');
    let sub: CashfreeSubscription;
    try {
      sub = await this.api.fetchSubscription(expected.providerOrderId);
    } catch (err) {
      if (err instanceof CashfreeError && err.status === 404) {
        throw new VerificationError('order_mismatch');
      }
      throw err;
    }
    if (sub.subscription_id !== expected.providerOrderId) {
      throw new VerificationError('order_mismatch');
    }
    const authId = sub.authorization_details?.payment_id;
    if (!authId || !CF_ID.test(authId)) throw new VerificationError('status_pending');
    if (sub.authorization_details?.authorization_amount_refund === true) {
      throw new VerificationError('authorization_refunded');
    }
    const p = await this.api.fetchPayment(sub.subscription_id, authId);
    const mapped = this.map(p, sub);
    if (p.subscription_id !== expected.providerOrderId) {
      throw new VerificationError('order_mismatch');
    }
    if (mapped.amount !== expected.amount || mapped.currency !== expected.currency) {
      throw new VerificationError('amount_mismatch');
    }
    if (mapped.status !== 'paid') {
      throw new VerificationError(`status_${p.payment_status.toLowerCase().slice(0, 30)}`);
    }
    return mapped;
  }

  async chargeMandate(req: ChargeRequest): Promise<ChargeResult> {
    if (!req.tokenId || !CF_ID.test(req.tokenId)) {
      return { status: 'failed', providerOrderId: null, reason: 'No saved payment method.' };
    }
    const paymentId = `at_${hex(req.paymentId)}`;
    const ref = `${req.tokenId}:${paymentId}`;
    // cards need the debit at least two days after the request (T+2); our scheduler asks 48 hours ahead
    const scheduleDay = new Date(this.now() + IST_OFFSET_MS + 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    try {
      const p = await this.api.raiseCharge(
        {
          subscription_id: req.tokenId,
          payment_id: paymentId,
          payment_type: 'CHARGE',
          payment_amount: major(req.amount),
          payment_schedule_date: `${scheduleDay}T00:00:00+05:30`,
          payment_remarks: req.description.slice(0, 100),
          payment_tags: Object.fromEntries(
            Object.entries(req.notes)
              .slice(0, 15)
              .map(([k, v]) => [k.slice(0, 50), String(v).slice(0, 250)]),
          ),
        },
        paymentId,
      );
      const status = this.status(p.payment_status);
      if (status === 'failed') {
        return {
          status: 'failed',
          providerOrderId: ref,
          reason: (p.failure_details?.failure_reason || p.payment_status).slice(0, 300),
        };
      }
      // INITIALIZED: the pre-debit notification goes out, the debit follows on the schedule date
      return { status: 'pending', providerOrderId: ref, providerPaymentId: ref };
    } catch (err) {
      if (
        err instanceof CashfreeError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 409
      ) {
        return { status: 'failed', providerOrderId: ref, reason: err.providerMessage };
      }
      // the request may or may not have reached Cashfree: never charge again, poll the payment instead
      return { status: 'pending', providerOrderId: ref, providerPaymentId: null };
    }
  }

  async fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment> {
    const charge = ref.providerOrderId ? COMPOSITE.exec(ref.providerOrderId) : null;
    if (charge) return this.fetchOne(charge[1]!, charge[2]!, ref.providerOrderId);
    if (ref.providerOrderId && CF_ID.test(ref.providerOrderId)) {
      // a first payment: the subscription's authorisation payment
      const sub = await this.api.fetchSubscription(ref.providerOrderId);
      const authId = sub.authorization_details?.payment_id;
      if (!authId || !CF_ID.test(authId)) return this.pendingOf(ref.providerOrderId);
      return this.map(await this.api.fetchPayment(sub.subscription_id, authId), sub);
    }
    const byId = ref.providerPaymentId ? COMPOSITE.exec(ref.providerPaymentId) : null;
    if (byId) return this.fetchOne(byId[1]!, byId[2]!, null);
    throw new ProviderError(400, 'no subscription or payment to look up');
  }

  private async fetchOne(
    subscriptionId: string,
    paymentId: string,
    orderRef: string | null,
  ): Promise<ProviderPayment> {
    try {
      return this.map(await this.api.fetchPayment(subscriptionId, paymentId));
    } catch (err) {
      // a charge whose request never reached Cashfree: still pending here (never charged twice; dunning decides)
      if (err instanceof CashfreeError && err.status === 404 && orderRef) {
        return this.pendingOf(orderRef);
      }
      throw err;
    }
  }

  private pendingOf(orderRef: string): ProviderPayment {
    return {
      providerPaymentId: null,
      providerOrderId: orderRef,
      status: 'pending',
      amount: null,
      currency: null,
      failureReason: null,
      mandate: null,
    };
  }

  private status(s: string | null | undefined): 'paid' | 'failed' | 'pending' {
    const v = (s ?? '').toUpperCase();
    return PAID.has(v) ? 'paid' : FAILED.has(v) ? 'failed' : 'pending';
  }

  private map(p: CashfreePayment, sub?: CashfreeSubscription): ProviderPayment {
    const status = this.status(p.payment_status);
    const isCharge = (p.payment_type ?? '').toUpperCase() === 'CHARGE';
    const auth = sub?.authorization_details ?? p.authorization_details ?? null;
    let mandate: MandateResult | null = null;
    if (!isCharge && status === 'paid') {
      const group = (auth?.payment_group ?? '').toLowerCase();
      const card = auth?.payment_method?.card ?? null;
      const cardNumber = typeof card?.card_number === 'string' ? card.card_number : '';
      const last4 = /(\d{4})$/.exec(cardNumber)?.[1] ?? null;
      const network = typeof card?.card_network === 'string' ? card.card_network : null;
      const subStatus = (sub?.subscription_status ?? '').toUpperCase();
      mandate = {
        customerId: p.cf_subscription_id ?? sub?.cf_subscription_id ?? null,
        tokenId: p.subscription_id,
        method:
          group === 'upi'
            ? 'upi'
            : group === 'card'
              ? 'card'
              : group === 'enach'
                ? 'emandate'
                : 'unknown',
        label:
          group === 'card'
            ? last4
              ? `${network ? network[0]!.toUpperCase() + network.slice(1).toLowerCase() : 'Card'} ending ${last4}`.slice(
                  0,
                  100,
                )
              : 'Card'
            : group === 'upi'
              ? 'UPI AutoPay'
              : null,
        // BANK_APPROVAL_PENDING: authorised, the bank has not confirmed yet (a STATUS_CHANGED webhook activates it)
        status: subStatus === 'BANK_APPROVAL_PENDING' ? 'pending' : 'active',
      };
    }
    return {
      providerPaymentId: `${p.subscription_id}:${p.payment_id}`,
      providerOrderId: isCharge ? `${p.subscription_id}:${p.payment_id}` : p.subscription_id,
      status,
      amount: minor(p.payment_amount),
      currency: p.payment_currency ?? sub?.plan_details?.plan_currency ?? 'INR',
      failureReason:
        status === 'failed'
          ? (p.failure_details?.failure_reason || p.payment_status || 'failed').slice(0, 300)
          : null,
      mandate: mandate
        ? { ...mandate, international: cardInternational(auth), cardCountry: cardCountryOf(auth) }
        : null,
      international: cardInternational(auth),
      cardCountry: cardCountryOf(auth),
    };
  }

  /**
   * AUDIT B.102: a charge raised for the renewal is cancelled before its schedule date where Cashfree still allows it
   * (`POST /subscriptions/{id}/payments/{payment_id}/manage`, `CANCEL`); after the debit started (or an unknown
   * answer): not cancellable, and the engine refunds the debit when it comes.
   */
  async cancelCharge(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<'cancelled' | 'not_cancellable'> {
    const m =
      COMPOSITE.exec(ref.providerOrderId ?? '') ?? COMPOSITE.exec(ref.providerPaymentId ?? '');
    if (!m) return 'not_cancellable';
    try {
      await this.api.cancelPayment(m[1]!, m[2]!);
      const p = await this.api.fetchPayment(m[1]!, m[2]!);
      return this.status(p.payment_status) === 'failed' ||
        (p.payment_status ?? '').toUpperCase() === 'CANCELLED'
        ? 'cancelled'
        : 'not_cancellable';
    } catch {
      return 'not_cancellable';
    }
  }

  /** AUDIT B.102: an expired, unpaid first checkout: its Cashfree subscription is cancelled (it can no longer be authorised). */
  async expireCheckout(providerOrderId: string): Promise<void> {
    if (!CF_ID.test(providerOrderId)) return;
    await this.api.cancelSubscription(providerOrderId);
  }

  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact {
    const timestamp = headers['x-webhook-timestamp'];
    if (
      !verifyWebhookSignature(
        this.opts.secretKey,
        timestamp,
        rawBody,
        headers['x-webhook-signature'],
      )
    ) {
      throw new VerificationError('webhook_signature');
    }
    if (Math.abs(this.now() - timestampMs(timestamp as string)) > WEBHOOK_TOLERANCE_MS) {
      throw new VerificationError('webhook_stale');
    }
    let body: {
      type?: unknown;
      data?: {
        subscription_id?: unknown;
        payment_id?: unknown;
        payment_type?: unknown;
        subscription_details?: { subscription_id?: unknown; subscription_status?: unknown };
        subscription_status?: unknown;
        refund_id?: unknown;
        cf_refund_id?: unknown;
        refund_status?: unknown;
        refund_details?: { refund_id?: unknown; cf_refund_id?: unknown; refund_status?: unknown };
      };
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new VerificationError('not_json');
    }
    const str = (v: unknown) => (typeof v === 'string' && CF_ID.test(v) ? v : null);
    const data = body.data ?? {};
    const event = typeof body.type === 'string' ? body.type.slice(0, 100) : 'unknown';
    const sub = str(data.subscription_id) ?? str(data.subscription_details?.subscription_id);
    const pid = str(data.payment_id);
    const isCharge =
      typeof data.payment_type === 'string' && data.payment_type.toUpperCase() === 'CHARGE';
    const header = headers['x-webhook-id'];
    const fact: WebhookFact = {
      // a delivery repeated by Cashfree is the same body: the same id
      eventId:
        typeof header === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(header)
          ? header
          : `sha256:${createHash('sha256').update(rawBody).digest('hex').slice(0, 64)}`,
      event,
      kind: 'ignored',
      providerPaymentId: sub && pid ? `${sub}:${pid}` : null,
      providerOrderId: sub ? (isCharge && pid ? `${sub}:${pid}` : sub) : null,
      tokenId: sub,
      mandateStatus: null,
    };
    if (
      /^SUBSCRIPTION_(AUTH_STATUS|PAYMENT_SUCCESS|PAYMENT_FAILED|PAYMENT_CANCELLED)$/.test(event)
    ) {
      fact.kind = 'payment';
    } else if (event === 'SUBSCRIPTION_STATUS_CHANGED') {
      const raw = data.subscription_details?.subscription_status ?? data.subscription_status;
      const s = typeof raw === 'string' ? raw.toUpperCase() : '';
      const mapped =
        s === 'ACTIVE'
          ? 'active'
          : s === 'PAUSED' || s === 'CUSTOMER_PAUSED'
            ? 'paused'
            : ['CANCELLED', 'CUSTOMER_CANCELLED', 'EXPIRED', 'COMPLETED', 'LINK_EXPIRED'].includes(
                  s,
                )
              ? 'cancelled'
              : null;
      if (mapped) {
        fact.kind = 'mandate';
        fact.mandateStatus = mapped;
      }
    } else if (event === 'SUBSCRIPTION_REFUND_STATUS') {
      fact.kind = 'refund';
      fact.providerOrderId = null;
      // 0.7.2: our refund_id (an operator's refund sends ours) and its state, from the signed event
      const r = data.refund_details ?? data;
      fact.refundId = str(r.refund_id) ?? str(data.refund_id) ?? str(r.cf_refund_id);
      const rs = typeof r.refund_status === 'string' ? r.refund_status.toUpperCase() : '';
      fact.refundStatus =
        rs === 'SUCCESS'
          ? 'processed'
          : ['FAILED', 'CANCELLED', 'USER_ABORTED'].includes(rs)
            ? 'failed'
            : rs
              ? 'pending'
              : null;
    }
    return fact;
  }

  async refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RefundResult> {
    const m = COMPOSITE.exec(providerPaymentId);
    if (!m) throw new ProviderError(400, 'not a Cashfree payment reference');
    // 0.7.2: OUR refund reference (an operator's refund) is the refund_id and the idempotency key; else a new one
    const refundId =
      notes.refund && CF_ID.test(notes.refund)
        ? notes.refund
        : `atr_${randomBytes(12).toString('hex')}`;
    const r = await this.api.createRefund(
      m[1]!,
      {
        payment_id: m[2]!,
        refund_id: refundId,
        refund_amount: major(amount),
        refund_note: (notes.reason ?? notes.payment ?? 'Refund').slice(0, 100),
        // UPI refunds only at the standard speed
        refund_speed: 'STANDARD',
      },
      refundId,
    );
    return {
      refundId: (r.cf_refund_id ?? r.refund_id ?? refundId).slice(0, 100),
      status: (r.refund_status ?? '').toUpperCase() === 'SUCCESS' ? 'processed' : 'pending',
    };
  }

  async cancelMandate(m: {
    customerId: string | null;
    tokenId: string | null;
    method?: string | null;
  }): Promise<void> {
    if (!m.tokenId || !CF_ID.test(m.tokenId)) return;
    await this.api.cancelSubscription(m.tokenId);
  }
}
