import { createHash, randomBytes } from 'node:crypto';
import { OutboundPolicy } from '../../outbound/index.js';
import {
  cardMandateWebhookHash,
  hashMatches,
  paiseOf,
  requestHash,
  rupees,
  upiMandateWebhookHash,
  verifyResponseHash,
} from '../payu/hashes.js';
import { PayuApi, PayuError, type PayuTransaction } from '../payu/payu-api.js';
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

export interface PayuAdapterOptions {
  merchantKey: string;
  salt: string;
  mode: 'test' | 'live';
  /** Tests only: one base URL for both the hosted checkout and the server API (a fake PayU). */
  baseUrl?: string | undefined;
  /** Where PayU sends the customer's browser back (surl and furl): our checkout-return URL of a payment. */
  returnUrl: (paymentId: string) => string;
  timeoutMs: number;
  outboundAllowlist?: string | undefined;
  /** RBI e-mandate limit of automatic debits in INR (minor units). */
  inrAutoDebitLimit: number;
  /** Restrict the checkout to cards or UPI (`enforce_paymethod`); unset = cards and UPI. */
  method?: 'card' | 'upi' | null;
  retryDelayMs?: number;
  /** Unit tests: a stand-in answering recorded PayU fixtures (no network). */
  api?: PayuApi;
  /** Unit tests: the clock. */
  now?: () => Date;
}

const HOUR = 3_600_000;
/** PayU: the pre-debit notification at least 48 hours before the debit (cards; UPI monthly and yearly). */
export const PAYU_PRE_DEBIT_LEAD_MS = 48 * HOUR;
const IST_OFFSET_MS = 5.5 * HOUR;
const TXNID = /^[A-Za-z0-9_-]{1,25}$/;
const MIHPAYID = /^[0-9]{1,30}$/;
/** The pending renewal debit's own reference until PayU gives a payment id (see `chargeMandate`). */
const SCHEDULED = /^si\.([0-9]{1,30})\.([0-9]{1,12})\.([0-9]{1,12})\.(card|upi|emandate|unknown)$/;

/** A date in India (`YYYY-MM-DD`), as PayU's mandate and debit dates are. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** NPCI asks for no UPI AutoPay execution at peak hours (10:00-13:00 and 17:00-21:30 India time). */
export function upiPeakHour(at: Date): boolean {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return (minutes >= 600 && minutes < 780) || (minutes >= 1020 && minutes < 1290);
}

/** A unique PayU txnid (25 characters at most): ours, never reused (a renewal attempt or a checkout gets a new one). */
export function newTxnid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${randomBytes(7).toString('hex')}`.slice(0, 25);
}

/** PayU accepts only `A-Z a-z 0-9 - _ @ / . space` in productinfo, names and the like. */
function clean(value: string | null | undefined, max: number, fallback: string): string {
  const v = (value ?? '')
    .replace(/[^A-Za-z0-9\-_@/. ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
  return v || fallback;
}

function methodOf(mode: string | null | undefined): MandateResult['method'] {
  const m = (mode ?? '').toUpperCase();
  if (m === 'CC' || m === 'DC' || m === 'CREDITCARD' || m === 'DEBITCARD') return 'card';
  if (m === 'UPI') return 'upi';
  if (m === 'ENACH' || m === 'NB' || m === 'NETBANKING') return 'emandate';
  return 'unknown';
}

/**
 * PayU India (ED-85, payments phase 2) through STANDING INSTRUCTIONS: PayU only receives the money; our system owns
 * the plans, prices, subscriptions, renewals, retries, grace and invoices.
 *
 *  1. First payment = the registration: PayU's hosted checkout is a form POST (`_payment`) the browser submits with
 *     `api_version=7`, `si=1` and `si_details` (billing amount = the renewal amount as the most a debit may take,
 *     monthly or yearly, start today, end in 10 years), the hash computed HERE (the salt never reaches the browser).
 *     PayU charges the first payment at once and registers the card standing instruction or the UPI AutoPay mandate;
 *     its `mihpayid` is the mandate's `authpayuid`. PayU posts the browser back to our checkout-return URL (surl and
 *     furl); we check its reverse hash, then ask PayU (`verify_payment` of OUR txnid: success, our amount) before
 *     anything changes. A mandate is asked for only within the limit of automatic debits (INR 15,000): above it every
 *     renewal is approved by the customer anyway, and UPI AutoPay refuses such mandates.
 *  2. Renewal = our scheduler's request 48 hours (BILLING_DEBIT_LEAD_HOURS) ahead: PayU requires OUR pre-debit
 *     notification call (`pre_debit_SI`, which PayU relays to the customer) at least 48 hours before the debit, so
 *     `chargeMandate` sends it with the debit date and answers `pending`. The debit itself (`si_transaction`, a new
 *     unique txnid that doubles as the card invoice number) is made by the polling of pending payments
 *     (`fetchPayment`) once those 48 hours have passed (UPI: never at NPCI's peak hours). The result comes by
 *     `verify_payment` (polling) or PayU's webhook.
 *  3. Webhooks: PayU posts the same form fields as the browser callback, with the same reverse hash (no header);
 *     mandate webhooks (JSON) carry their own hash. Refund webhooks carry none: they are only noted.
 *
 * The saved mandate's provider customer id holds its method (`card`, `upi`, `emandate`): a renewal needs it (the
 * card invoice number, the UPI revoke) and PayU has no customer object.
 */
export class PayuAdapter implements PaymentProviderAdapter {
  readonly kind = 'payu' as const;
  readonly api: PayuApi;
  private readonly paymentUrl: string;
  private readonly now: () => Date;

  constructor(private readonly opts: PayuAdapterOptions) {
    const base = opts.baseUrl?.replace(/\/+$/, '');
    this.paymentUrl = base
      ? `${base}/_payment`
      : opts.mode === 'live'
        ? 'https://secure.payu.in/_payment'
        : 'https://test.payu.in/_payment';
    const postserviceUrl = base
      ? `${base}/merchant/postservice.php?form=2`
      : opts.mode === 'live'
        ? 'https://info.payu.in/merchant/postservice.php?form=2'
        : 'https://test.payu.in/merchant/postservice.php?form=2';
    this.now = opts.now ?? (() => new Date());
    this.api =
      opts.api ??
      new PayuApi({
        postserviceUrl,
        key: opts.merchantKey,
        salt: opts.salt,
        policy: new OutboundPolicy(opts.outboundAllowlist),
        timeoutMs: Math.min(opts.timeoutMs, 15_000),
        ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
      });
  }

  /** The currencies of its recurring payments (0.8.2, `PROVIDER_CURRENCY_SUPPORT`). */
  supportedCurrencies(): readonly string[] | 'any' {
    return PROVIDER_CURRENCY_SUPPORT.payu;
  }

  autoDebitLimit(currency: string): number | null {
    return currency === 'INR' ? this.opts.inrAutoDebitLimit : null;
  }

  /** Card or UPI AutoPay, chosen in our page (0.7.1); the operator's card-only or UPI-only setting leaves one. */
  mandateMethods(): readonly MandateMethod[] {
    return this.opts.method ? [this.opts.method] : MANDATE_METHODS;
  }

  /** PayU marks the customer's mobile number mandatory on its checkout (and its UPI AutoPay needs one). */
  requiresPhone(): boolean {
    return true;
  }

  /** PayU debits only after OUR pre-debit notification (`pre_debit_SI`), at least 48 hours before. */
  preDebitNoticeHours(): number {
    return PAYU_PRE_DEBIT_LEAD_MS / HOUR;
  }

  async testConnection(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.api.ping(newTxnid('atping'));
      return { ok: true };
    } catch (err) {
      if (err instanceof PayuError && err.status === 401) {
        return { ok: false, error: 'PayU refused the merchant key or salt.' };
      }
      if (err instanceof PayuError && err.status > 0) {
        return { ok: false, error: `PayU answered: ${err.providerMessage}` };
      }
      return { ok: false, error: 'PayU could not be reached.' };
    }
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutStart> {
    if (req.currency !== 'INR') throw new ProviderError(400, 'PayU takes payments in INR only');
    if (!req.payer.email) throw new ProviderError(400, 'PayU needs the payer email address');
    const txnid = newTxnid('at');
    const now = this.now();
    // a standing instruction only where renewals may be debited automatically (UPI AutoPay refuses above INR 15,000)
    const si = req.mandate !== null && req.mandate.maxAmount <= this.opts.inrAutoDebitLimit;
    const siDetails = si
      ? JSON.stringify({
          billingAmount: rupees(req.mandate!.maxAmount),
          billingCurrency: 'INR',
          billingCycle: req.mandate!.frequency === 'yearly' ? 'YEARLY' : 'MONTHLY',
          billingInterval: 1,
          paymentStartDate: istDate(now),
          paymentEndDate: istDate(new Date(req.mandate!.expireAt * 1000)),
        })
      : undefined;
    const fields: Record<string, string> = {
      key: this.opts.merchantKey,
      txnid,
      amount: rupees(req.amount),
      productinfo: clean(req.description, 100, 'Asset Tracker plan'),
      firstname: clean(req.payer.name ?? req.payer.email.split('@')[0], 60, 'Customer'),
      email: req.payer.email.slice(0, 50),
      udf1: req.paymentId,
      udf2: req.subscriptionRef,
      surl: this.opts.returnUrl(req.paymentId),
      furl: this.opts.returnUrl(req.paymentId),
    };
    const phone = (req.payer.contact ?? '').replace(/[^0-9]/g, '').slice(-10);
    if (phone) fields.phone = phone;
    // the customer's choice in our page (checked by the engine against mandateMethods(), a card only with a mobile
    // number), else the operator's restriction; a standing instruction without a mobile number: UPI AutoPay only
    const method = req.method ?? this.opts.method ?? (si && !phone ? 'upi' : null);
    if (method === 'card') fields.enforce_paymethod = 'creditcard|debitcard';
    else if (method === 'upi') fields.enforce_paymethod = 'upi';
    else if (si) fields.enforce_paymethod = 'creditcard|debitcard|upi';
    if (si) {
      fields.api_version = '7';
      fields.si = '1';
      fields.si_details = siDetails!;
    }
    fields.hash = requestHash(this.opts.salt, {
      key: fields.key!,
      txnid,
      amount: fields.amount!,
      productinfo: fields.productinfo!,
      firstname: fields.firstname!,
      email: fields.email!,
      udf1: fields.udf1!,
      udf2: fields.udf2!,
      ...(si ? { si_details: siDetails! } : {}),
    });
    return {
      kind: 'browser',
      providerOrderId: txnid,
      customerId: null,
      checkout: {
        keyId: this.opts.merchantKey,
        orderId: txnid,
        customerId: null,
        recurring: si,
        form: { action: this.paymentUrl, method: 'POST', fields },
      },
    };
  }

  async verifyCheckout(
    expected: { providerOrderId: string; amount: number; currency: string },
    response: CheckoutResponse,
  ): Promise<ProviderPayment> {
    if (!response.hash || !response.txnid) throw new VerificationError('signature');
    if (response.txnid !== expected.providerOrderId) throw new VerificationError('order_mismatch');
    if (response.key !== this.opts.merchantKey) throw new VerificationError('order_mismatch');
    if (!verifyResponseHash(this.opts.salt, response)) throw new VerificationError('signature');
    if (expected.currency !== 'INR' || paiseOf(response.amount) !== expected.amount) {
      throw new VerificationError('amount_mismatch');
    }
    // the browser's word is never enough: PayU itself reports the transaction of OUR txnid
    const t = await this.api.verifyPayment(expected.providerOrderId);
    if (!t) throw new VerificationError('status_not_found');
    if (response.mihpayid && t.mihpayid && String(t.mihpayid) !== response.mihpayid) {
      throw new VerificationError('payment_id');
    }
    if (paiseOf(t.amt ?? t.transaction_amount) !== expected.amount) {
      throw new VerificationError('amount_mismatch');
    }
    const mapped = this.map(t, expected.providerOrderId, response);
    if (mapped.status !== 'paid') {
      throw new VerificationError(
        mapped.status === 'pending' ? 'status_pending' : 'status_failure',
      );
    }
    return mapped;
  }

  /**
   * A renewal: PayU's pre-debit notification now, the debit after 48 hours (made by `fetchPayment` when the pending
   * payment is polled). The answer is `pending` with a reference of the scheduled debit
   * (`si.<authpayuid>.<paise>.<debit time>.<method>`) until PayU gives the payment id.
   */
  async chargeMandate(req: ChargeRequest): Promise<ChargeResult> {
    if (!req.tokenId || !MIHPAYID.test(req.tokenId)) {
      return { status: 'failed', providerOrderId: null, reason: 'No saved payment method.' };
    }
    if (req.currency !== 'INR') {
      return { status: 'failed', providerOrderId: null, reason: 'PayU takes INR only.' };
    }
    const method: MandateResult['method'] =
      req.customerId === 'card' || req.customerId === 'upi' || req.customerId === 'emandate'
        ? req.customerId
        : 'unknown';
    const txnid = newTxnid('atr');
    const executeAt = new Date(this.now().getTime() + PAYU_PRE_DEBIT_LEAD_MS);
    if (method !== 'emandate') {
      try {
        const sent = await this.api.preDebit({
          authpayuid: req.tokenId,
          requestId: txnid,
          debitDate: istDate(executeAt),
          amount: rupees(req.amount),
          invoiceDisplayNumber: txnid,
        });
        if (!sent.ok) return { status: 'failed', providerOrderId: txnid, reason: sent.message };
      } catch (err) {
        if (err instanceof PayuError && err.status >= 400 && err.status < 500) {
          return { status: 'failed', providerOrderId: txnid, reason: err.providerMessage };
        }
        // it may have reached PayU: the debit is tried at its time; without the notification PayU refuses it
      }
    }
    return {
      status: 'pending',
      providerOrderId: txnid,
      providerPaymentId: `si.${req.tokenId}.${req.amount}.${Math.floor(executeAt.getTime() / 1000)}.${method}`,
    };
  }

  async fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment> {
    const txnid = ref.providerOrderId;
    if (!txnid || !TXNID.test(txnid)) throw new ProviderError(400, 'no PayU txnid to look up');
    const pending: ProviderPayment = {
      providerPaymentId: null,
      providerOrderId: txnid,
      status: 'pending',
      amount: null,
      currency: null,
      failureReason: null,
      mandate: null,
    };
    const t = await this.api.verifyPayment(txnid);
    if (t) return this.map(t, txnid, null);
    const scheduled = SCHEDULED.exec(ref.providerPaymentId ?? '');
    if (!scheduled) return pending;
    // a renewal debit not made yet: its time has come (48 hours after the pre-debit notification)?
    const [, authpayuid, paise, at, method] = scheduled;
    const now = this.now();
    if (now.getTime() < Number(at) * 1000) return pending;
    if (method === 'upi' && upiPeakHour(now)) return pending;
    let debit;
    try {
      debit = await this.api.siTransaction({
        authpayuid: authpayuid!,
        invoiceDisplayNumber: txnid,
        amount: rupees(Number(paise)),
        txnid,
        phone: '',
        email: '',
      });
    } catch (err) {
      if (err instanceof PayuError && err.status >= 400 && err.status < 500) {
        return { ...pending, status: 'failed', failureReason: err.providerMessage.slice(0, 300) };
      }
      throw err;
    }
    const s = (debit.status ?? '').toLowerCase();
    if (s === 'failed' || s === 'failure' || s === '') {
      return {
        ...pending,
        status: 'failed',
        amount: Number(paise),
        currency: 'INR',
        failureReason: (debit.field9 ?? 'The debit failed.').slice(0, 300),
      };
    }
    // captured (cards, usually at once) or in progress (UPI, net banking): PayU's own record decides
    const after = await this.api.verifyPayment(txnid).catch(() => null);
    return after ? { ...this.map(after, txnid, null), mandate: null } : pending;
  }

  private map(
    t: PayuTransaction,
    txnid: string,
    callback: Record<string, string> | null,
  ): ProviderPayment {
    const st = (t.status ?? '').toLowerCase();
    const status =
      st === 'success' ? 'paid' : st === 'failure' || st === 'failed' ? 'failed' : 'pending';
    const mihpayid = t.mihpayid !== null && t.mihpayid !== undefined ? String(t.mihpayid) : null;
    const mode = t.mode ?? callback?.mode ?? null;
    const source = (t.payment_source ?? callback?.payment_source ?? '').toLowerCase();
    const method = methodOf(mode);
    const last4 = /([0-9]{4})\s*$/.exec(t.card_no ?? t.cardnum ?? callback?.cardnum ?? '')?.[1];
    // GST rule of 2026-12-15: PayU's `cardCategory` (`domestic` / `international`); UPI and net banking are Indian
    const category = String(
      t.cardCategory ?? t.card_category ?? callback?.cardCategory ?? callback?.card_category ?? '',
    ).toLowerCase();
    const international =
      method === 'upi' || method === 'emandate'
        ? false
        : category.startsWith('international')
          ? true
          : category.startsWith('domestic')
            ? false
            : null;
    // 0.8.3: PayU names no country; a domestic card, UPI or a bank mandate is Indian
    const cardCountry = international === false ? 'IN' : null;
    const mandate: MandateResult | null =
      status === 'paid' && source === 'sist' && mihpayid && MIHPAYID.test(mihpayid)
        ? {
            customerId: method,
            tokenId: mihpayid,
            method,
            label:
              method === 'card'
                ? `Card ending ${last4 ?? '****'}`
                : method === 'upi'
                  ? 'UPI AutoPay'
                  : method === 'emandate'
                    ? 'Bank mandate'
                    : null,
            status: 'active',
            international,
            cardCountry,
          }
        : null;
    return {
      providerPaymentId: mihpayid && MIHPAYID.test(mihpayid) ? mihpayid : null,
      providerOrderId: txnid,
      status,
      amount: paiseOf(t.amt ?? t.transaction_amount),
      currency: 'INR',
      failureReason:
        status === 'failed'
          ? (t.error_Message ?? t.field9 ?? t.unmappedstatus ?? 'failed').slice(0, 300)
          : null,
      mandate,
      international,
      cardCountry,
    };
  }

  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact {
    const type = String(headers['content-type'] ?? '').toLowerCase();
    const trimmed = rawBody.trim();
    if (!type.includes('json') && !trimmed.startsWith('{')) {
      return this.paymentWebhook(Object.fromEntries(new URLSearchParams(rawBody)));
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new VerificationError('not_json');
    }
    if (!body || typeof body !== 'object') throw new VerificationError('not_json');
    const s = (v: unknown, max = 100) =>
      typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '';
    // a card mandate changed at the bank (modification, cancellation, token deletion)
    if (typeof body.notificationType === 'string' && typeof body.hash === 'string') {
      if (!hashMatches(cardMandateWebhookHash(this.opts.salt, body), body.hash)) {
        throw new VerificationError('webhook_signature');
      }
      const token = s(body.authPayuId ?? body.authpayuid);
      const type = s(body.notificationType);
      return {
        eventId: `payu:mandate:${token}:${type}:${s(body.eventDate, 30)}`.slice(0, 100),
        event: `mandate.${type.toLowerCase()}`.slice(0, 100),
        kind: /CANCELLATION|DELETION/.test(type) ? 'mandate' : 'ignored',
        providerPaymentId: null,
        providerOrderId: null,
        tokenId: MIHPAYID.test(token) ? token : null,
        mandateStatus: /CANCELLATION|DELETION/.test(type) ? 'cancelled' : null,
      };
    }
    // a UPI AutoPay mandate paused, resumed or revoked by the customer
    if (
      typeof body.action === 'string' &&
      /^MANDATE_/i.test(body.action) &&
      typeof body.hash === 'string'
    ) {
      if (!hashMatches(upiMandateWebhookHash(this.opts.salt, body), body.hash)) {
        throw new VerificationError('webhook_signature');
      }
      const token = s(body.authpayuid ?? body.authPayuId);
      const action = s(body.action).toUpperCase();
      const mandateStatus = /REVOKE/.test(action)
        ? ('cancelled' as const)
        : /UNPAUSE|RESUME/.test(action)
          ? ('active' as const)
          : /PAUSE/.test(action)
            ? ('paused' as const)
            : null;
      return {
        eventId: `payu:upi:${token}:${action}:${s(body.dateTime, 30)}`.slice(0, 100),
        event: `mandate.${action.toLowerCase()}`.slice(0, 100),
        kind: mandateStatus ? 'mandate' : 'ignored',
        providerPaymentId: null,
        providerOrderId: null,
        tokenId: MIHPAYID.test(token) ? token : null,
        mandateStatus,
      };
    }
    // refund and eNACH notifications carry no hash (AUDIT B.102): never acted on, and kept only when they name a refund
    // we issued (our `atr...` reference, sent to PayU as the refund's token)
    const digest = `sha256:${createHash('sha256').update(rawBody).digest('hex').slice(0, 64)}`;
    const ours = [
      body.token,
      body.refund_token,
      body.merchant_refund_id,
      body.request_id,
      body.requestId,
    ]
      .map((v) => s(v, 40))
      .find((v) => /^atr[0-9a-f]{20}$/.test(v));
    return {
      eventId: digest,
      event: body.action === 'refund' ? 'refund' : 'unsigned',
      kind: body.action === 'refund' ? 'refund' : 'ignored',
      providerPaymentId: null,
      providerOrderId: null,
      tokenId: null,
      mandateStatus: null,
      refundReference: ours ?? null,
      signed: false,
    };
  }

  /**
   * AUDIT B.102: a renewal's debit is made by US 48 hours after the pre-debit notification (`si_transaction` when the
   * pending payment is polled), so until then it is stopped by never making it: `cancelled` when PayU knows no
   * transaction of the txnid yet; once it does (or PayU cannot be asked), `not_cancellable`.
   */
  async cancelCharge(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<'cancelled' | 'not_cancellable'> {
    const txnid = ref.providerOrderId;
    if (!txnid || !TXNID.test(txnid) || !SCHEDULED.test(ref.providerPaymentId ?? '')) {
      return 'not_cancellable';
    }
    try {
      return (await this.api.verifyPayment(txnid)) ? 'not_cancellable' : 'cancelled';
    } catch {
      return 'not_cancellable';
    }
  }

  /** The payment webhook: the browser callback's fields and reverse hash. */
  private paymentWebhook(f: Record<string, string>): WebhookFact {
    if (f.key !== this.opts.merchantKey || !verifyResponseHash(this.opts.salt, f)) {
      throw new VerificationError('webhook_signature');
    }
    const status = (f.status ?? 'unknown')
      .toLowerCase()
      .replace(/[^a-z_]/g, '')
      .slice(0, 30);
    const mihpayid = f.mihpayid && MIHPAYID.test(f.mihpayid) ? f.mihpayid : null;
    const txnid = f.txnid && TXNID.test(f.txnid) ? f.txnid : null;
    return {
      eventId: `payu:${mihpayid ?? txnid ?? 'none'}:${status}`.slice(0, 100),
      event: `payment.${status}`,
      kind: txnid || mihpayid ? 'payment' : 'ignored',
      providerPaymentId: mihpayid,
      providerOrderId: txnid,
      tokenId: null,
      mandateStatus: null,
    };
  }

  async refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RefundResult> {
    // 0.7.2: OUR refund reference (an operator's refund, 23 characters) is the token PayU keeps unique; else a new one
    const token =
      notes.refund && /^[A-Za-z0-9]{1,23}$/.test(notes.refund)
        ? notes.refund
        : newTxnid('rf').slice(0, 23);
    const r = await this.api.refund(providerPaymentId, token, rupees(amount));
    return { refundId: (r.requestId ?? token).slice(0, 100), status: 'pending' };
  }

  async cancelMandate(m: {
    customerId: string | null;
    tokenId: string | null;
    method?: string | null;
  }): Promise<void> {
    if (!m.tokenId) return;
    const upi = (m.method ?? m.customerId) === 'upi';
    const r = await this.api.revokeMandate(m.tokenId, newTxnid('atc'), upi);
    // already revoked, expired or never active: nothing more to stop
    if (!r.ok && !/not active|revoked|appropriate state|not found|expired/i.test(r.message)) {
      throw new PayuError(400, r.message);
    }
  }
}
