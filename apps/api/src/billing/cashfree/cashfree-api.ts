import { OutboundError, type OutboundPolicy, outboundRequest } from '../../outbound/index.js';
import { ProviderError } from '../adapters/adapter.js';

/**
 * The parts of Cashfree's Subscriptions API (Payment Gateway `/pg`, version `2025-01-01`,
 * https://www.cashfree.com/docs/api-reference/payments/latest/subscription) that our recurring payments use (ED-85):
 * subscriptions with an ON_DEMAND plan (the mandate: Cashfree runs NO billing schedule, every charge is raised by us),
 * their payments (fetch, raise a charge), manage (cancel) and refunds. Every call goes through the outbound client of
 * ED-71 (`outboundRequest` under the SSRF policy: sandbox.cashfree.com and api.cashfree.com are ordinary public
 * hosts), authenticated by the `x-client-id` (app id) and `x-client-secret` (secret key) headers, with a time limit and
 * a size limit on the answer. Amounts at Cashfree are in rupees (a number with up to 2 decimals), ours in paise: the
 * adapter converts.
 *
 * Retries: only reads (GET) are retried, twice, after a network failure, a time-out or a 5xx/429. A create, a charge,
 * a cancel or a refund is never retried blindly; it carries an `x-idempotency-key` (Cashfree answers the first result
 * again for a repeated key) and our own records decide what happens next.
 *
 * Errors never carry the secret key, the headers or Cashfree's raw answer: a 4xx gives Cashfree's own `message`, a
 * 5xx or a network failure a fixed sentence.
 */

export const CASHFREE_API_VERSION = '2025-01-01';

/** Cashfree's Payment Gateway API per mode of the provider account. */
export const CASHFREE_BASE_URLS = {
  test: 'https://sandbox.cashfree.com/pg',
  live: 'https://api.cashfree.com/pg',
} as const;

export interface CashfreeAuthorization {
  authorization_amount?: number | null;
  authorization_amount_refund?: boolean | null;
  authorization_status?: string | null;
  authorization_reference?: string | null;
  /** The id of the authorisation payment (Cashfree makes it, e.g. `ab-SUBV2...-1`). */
  payment_id?: string | null;
  payment_group?: string | null;
  payment_method?: Record<string, Record<string, unknown> | null> | null;
}

export interface CashfreeSubscription {
  cf_subscription_id?: string | null;
  subscription_id: string;
  /** INITIALIZED, BANK_APPROVAL_PENDING, ACTIVE, ON_HOLD, PAUSED, CUSTOMER_PAUSED, CANCELLED, CUSTOMER_CANCELLED, ... */
  subscription_status: string;
  subscription_session_id?: string | null;
  plan_details?: {
    plan_type?: string | null;
    plan_currency?: string | null;
    plan_max_amount?: number | null;
  } | null;
  authorization_details?: CashfreeAuthorization | null;
}

export interface CashfreePayment {
  cf_payment_id?: string | null;
  /** Ours for a charge (`at_<32 hex>`); Cashfree's own for the authorisation. */
  payment_id: string;
  subscription_id: string;
  cf_subscription_id?: string | null;
  payment_type?: 'AUTH' | 'CHARGE' | string | null;
  /** INITIALIZED, PENDING, SUCCESS, FAILED, CANCELLED, ... */
  payment_status: string;
  payment_amount?: number | null;
  payment_currency?: string | null;
  failure_details?: { failure_reason?: string | null } | null;
  authorization_details?: CashfreeAuthorization | null;
}

export interface CashfreeRefund {
  refund_id: string;
  cf_refund_id?: string | null;
  refund_amount?: number | null;
  /** INITIALIZED, PENDING, SUCCESS, FAILED, CANCEL */
  refund_status?: string | null;
}

export interface CashfreeApiOptions {
  baseUrl: string;
  appId: string;
  secretKey: string;
  policy: OutboundPolicy;
  timeoutMs: number;
  /** Retries of a read after a transient failure (default 2). */
  readRetries?: number;
  /** Pause before a retry, in ms (default 300, doubled each time; tests set 0). */
  retryDelayMs?: number;
}

/** Cashfree failed: `status` is Cashfree's HTTP status (0 = no answer); `providerMessage` its own message. */
export class CashfreeError extends ProviderError {}

const MAX_BYTES = 1_000_000;
const enc = encodeURIComponent;

export class CashfreeApi {
  private readonly base: string;

  constructor(private readonly opts: CashfreeApiOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
  }

  /**
   * A subscription with an ON_DEMAND plan given inline (no plan object of ours at Cashfree): the customer authorises
   * the mandate (card or UPI AutoPay) on Cashfree's hosted checkout opened with `subscription_session_id`; the
   * authorisation amount is the first payment, kept (`authorization_amount_refund: false`).
   */
  createSubscription(body: Record<string, unknown>, idempotencyKey: string) {
    return this.call<CashfreeSubscription>('POST', '/subscriptions', body, idempotencyKey);
  }

  fetchSubscription(subscriptionId: string) {
    return this.call<CashfreeSubscription>('GET', `/subscriptions/${enc(subscriptionId)}`);
  }

  fetchPayment(subscriptionId: string, paymentId: string) {
    return this.call<CashfreePayment>(
      'GET',
      `/subscriptions/${enc(subscriptionId)}/payments/${enc(paymentId)}`,
    );
  }

  /** A charge on an active mandate (`payment_type: CHARGE`); Cashfree sends the pre-debit notification. */
  raiseCharge(body: Record<string, unknown>, idempotencyKey: string) {
    return this.call<CashfreePayment>('POST', '/subscriptions/pay', body, idempotencyKey);
  }

  /** `CANCEL` stops the mandate at the bank or UPI app. */
  async cancelSubscription(subscriptionId: string): Promise<void> {
    await this.call(
      'POST',
      `/subscriptions/${enc(subscriptionId)}/manage`,
      { subscription_id: subscriptionId, action: 'CANCEL' },
      `cancel-${subscriptionId}`,
    );
  }

  /** AUDIT B.102: `CANCEL` of a charge raised on the mandate, before its schedule date. */
  async cancelPayment(subscriptionId: string, paymentId: string): Promise<void> {
    await this.call(
      'POST',
      `/subscriptions/${enc(subscriptionId)}/payments/${enc(paymentId)}/manage`,
      { subscription_id: subscriptionId, payment_id: paymentId, action: 'CANCEL' },
      `cancel-${paymentId}`,
    );
  }

  createRefund(subscriptionId: string, body: Record<string, unknown>, idempotencyKey: string) {
    return this.call<CashfreeRefund>(
      'POST',
      `/subscriptions/${enc(subscriptionId)}/refunds`,
      { subscription_id: subscriptionId, ...body },
      idempotencyKey,
    );
  }

  /**
   * A harmless authenticated read: a subscription that cannot exist. Cashfree answers `404` once the app id and secret
   * key are accepted, `401`/`403` when they are not.
   */
  async ping(): Promise<void> {
    try {
      await this.call('GET', '/subscriptions/at-connection-check');
    } catch (err) {
      if (err instanceof CashfreeError && err.status === 404) return;
      throw err;
    }
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    const retries = method === 'GET' ? (this.opts.readRetries ?? 2) : 0;
    let delay = this.opts.retryDelayMs ?? 300;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(method, path, body, idempotencyKey);
      } catch (err) {
        const transient =
          !(err instanceof CashfreeError) ||
          err.status === 0 ||
          err.status >= 500 ||
          err.status === 429;
        if (!transient || attempt >= retries) throw err;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        delay *= 2;
      }
    }
  }

  private async once<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let res;
    try {
      res = await outboundRequest(this.opts.policy, `${this.base}${path}`, {
        method,
        headers: {
          'x-client-id': this.opts.appId,
          'x-client-secret': this.opts.secretKey,
          'x-api-version': CASHFREE_API_VERSION,
          accept: 'application/json',
          ...(idempotencyKey ? { 'x-idempotency-key': idempotencyKey.slice(0, 100) } : {}),
          ...(payload
            ? {
                'content-type': 'application/json',
                'content-length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
        body: payload,
        timeoutMs: this.opts.timeoutMs,
        maxBytes: MAX_BYTES,
      });
    } catch (err) {
      throw new CashfreeError(0, err instanceof OutboundError ? err.kind : 'network');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body.toString('utf8'));
    } catch {
      parsed = undefined;
    }
    if (res.status < 200 || res.status >= 300) {
      const message = (parsed as { message?: unknown } | undefined)?.message;
      throw new CashfreeError(
        res.status,
        typeof message === 'string' && res.status < 500
          ? message.slice(0, 300)
          : `HTTP ${res.status}`,
      );
    }
    if (parsed === undefined || parsed === null || typeof parsed !== 'object') {
      throw new CashfreeError(502, 'the answer was not JSON');
    }
    return parsed as T;
  }
}
