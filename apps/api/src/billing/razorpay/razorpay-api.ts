import { OutboundError, type OutboundPolicy, outboundRequest } from '../../outbound/index.js';
import { ProviderError } from '../adapters/adapter.js';

/**
 * The parts of Razorpay's REST API (v1, https://razorpay.com/docs/api/) that recurring payments use (ED-85; NOT
 * Razorpay Subscriptions or Plans any more): customers, orders (with a `token` object for the mandate of the first
 * payment), payments (fetch, recurring), customers' tokens (fetch, cancel), refunds. Every call goes through the
 * outbound client of ED-71 (`outboundRequest` under the SSRF policy: api.razorpay.com is an ordinary public host),
 * with HTTP Basic authentication by the key id and key secret, a time limit and a size limit on the answer.
 *
 * Retries: only reads (GET) are retried, twice, after a network failure, a time-out or a 5xx/429. A create, a charge
 * or a refund is never retried blindly (Razorpay takes no idempotency key on them): the caller sees a provider error
 * and our own records decide what happens next (the scheduler polls the order instead of charging again).
 *
 * Errors never carry the key secret, the Authorization header or Razorpay's raw answer: a 4xx gives Razorpay's own
 * `error.description`, a 5xx or a network failure a fixed sentence.
 */

export interface RazorpayCustomer {
  id: string;
  name?: string | null;
  email?: string | null;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: 'created' | 'attempted' | 'paid' | string;
  receipt?: string | null;
  customer_id?: string | null;
  notes?: Record<string, string> | unknown[];
}

export interface RazorpayPayment {
  id: string;
  order_id?: string | null;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed' | string;
  method?: string | null;
  customer_id?: string | null;
  token_id?: string | null;
  recurring?: boolean | null;
  error_code?: string | null;
  error_description?: string | null;
  card?: {
    last4?: string | null;
    network?: string | null;
    international?: boolean | null;
  } | null;
  /** The card or account was issued outside India (GST rule of 2026-12-15: an export). */
  international?: boolean | null;
  vpa?: string | null;
  notes?: Record<string, string> | unknown[];
}

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  currency?: string;
  status?: string;
}

export interface RazorpayToken {
  id: string;
  method?: string | null;
  recurring_details?: { status?: string | null; failure_reason?: string | null } | null;
}

export interface RazorpayApiOptions {
  baseUrl: string;
  keyId: string;
  keySecret: string;
  policy: OutboundPolicy;
  timeoutMs: number;
  /** Retries of a read after a transient failure (default 2). */
  readRetries?: number;
  /** Pause before a retry, in ms (default 300, doubled each time; tests set 0). */
  retryDelayMs?: number;
}

/** Razorpay failed: `status` is Razorpay's HTTP status (0 = no answer); `providerMessage` its own description. */
export class RazorpayError extends ProviderError {}

const MAX_BYTES = 1_000_000;

export class RazorpayApi {
  private readonly auth: string;
  private readonly base: string;

  constructor(private readonly opts: RazorpayApiOptions) {
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')}`;
    this.base = opts.baseUrl.replace(/\/+$/, '');
  }

  /** A customer for the mandate (`fail_existing: 0`: Razorpay answers the existing one of the same email/contact). */
  createCustomer(input: {
    name: string;
    email: string | null;
    contact?: string | null;
    notes: Record<string, string>;
  }): Promise<RazorpayCustomer> {
    return this.call<RazorpayCustomer>('POST', '/v1/customers', {
      name: input.name.slice(0, 50),
      ...(input.email ? { email: input.email } : {}),
      ...(input.contact ? { contact: input.contact } : {}),
      fail_existing: '0',
      notes: input.notes,
    });
  }

  /**
   * An order. With `token` (the first payment): Razorpay Checkout with `recurring` registers a mandate (card
   * e-mandate or UPI AutoPay) for up to `max_amount` a charge. Without (a renewal): the order a recurring payment
   * charges. `payment_capture: true` captures at once (no separate capture call).
   */
  createOrder(input: {
    amount: number;
    currency: string;
    receipt: string;
    customerId?: string | null;
    method?: 'card' | 'upi' | null;
    token?: { max_amount: number; expire_at: number; frequency: 'monthly' | 'yearly' } | null;
    notes: Record<string, string>;
  }): Promise<RazorpayOrder> {
    return this.call<RazorpayOrder>('POST', '/v1/orders', {
      amount: input.amount,
      currency: input.currency,
      receipt: input.receipt.slice(0, 40),
      payment_capture: true,
      ...(input.customerId ? { customer_id: input.customerId } : {}),
      ...(input.method ? { method: input.method } : {}),
      ...(input.token ? { token: input.token } : {}),
      notes: input.notes,
    });
  }

  fetchOrder(id: string): Promise<RazorpayOrder> {
    return this.call<RazorpayOrder>('GET', `/v1/orders/${encodeURIComponent(id)}`);
  }

  async fetchOrderPayments(orderId: string): Promise<RazorpayPayment[]> {
    const page = await this.call<{ items?: RazorpayPayment[] }>(
      'GET',
      `/v1/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return Array.isArray(page.items) ? page.items : [];
  }

  fetchPayment(id: string): Promise<RazorpayPayment> {
    return this.call<RazorpayPayment>('GET', `/v1/payments/${encodeURIComponent(id)}`);
  }

  /** A subsequent payment on a confirmed token (`POST /v1/payments/create/recurring`). */
  createRecurringPayment(input: {
    email: string;
    contact: string | null;
    amount: number;
    currency: string;
    orderId: string;
    customerId: string;
    tokenId: string;
    description: string;
    notes: Record<string, string>;
  }): Promise<{ razorpay_payment_id?: string; razorpay_order_id?: string }> {
    return this.call('POST', '/v1/payments/create/recurring', {
      email: input.email,
      ...(input.contact ? { contact: input.contact } : {}),
      amount: input.amount,
      currency: input.currency,
      order_id: input.orderId,
      customer_id: input.customerId,
      token: input.tokenId,
      recurring: true,
      description: input.description.slice(0, 250),
      notes: input.notes,
    });
  }

  fetchToken(customerId: string, tokenId: string): Promise<RazorpayToken> {
    return this.call<RazorpayToken>(
      'GET',
      `/v1/customers/${encodeURIComponent(customerId)}/tokens/${encodeURIComponent(tokenId)}`,
    );
  }

  /** Cancels a mandate: UPI tokens by the cancel call, card tokens by deleting the token (Razorpay's FAQ). */
  async cancelToken(customerId: string, tokenId: string, method: string | null): Promise<void> {
    const path = `/v1/customers/${encodeURIComponent(customerId)}/tokens/${encodeURIComponent(tokenId)}`;
    if (method === 'upi') await this.call('PUT', `${path}/cancel`, {});
    else await this.call('DELETE', path);
  }

  /** A refund (full or partial). Never retried blindly: a second call after a lost answer is refused by Razorpay. */
  refundPayment(
    paymentId: string,
    amount: number,
    notes: Record<string, string>,
  ): Promise<RazorpayRefund> {
    return this.call<RazorpayRefund>(
      'POST',
      `/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      { amount, speed: 'normal', notes },
    );
  }

  /** A harmless authenticated read: the newest order (the connection test). */
  async ping(): Promise<void> {
    await this.call('GET', '/v1/orders?count=1');
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const retries = method === 'GET' ? (this.opts.readRetries ?? 2) : 0;
    let delay = this.opts.retryDelayMs ?? 300;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(method, path, body);
      } catch (err) {
        const transient =
          !(err instanceof RazorpayError) || err.status >= 500 || err.status === 429;
        if (!transient || attempt >= retries) throw err;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        delay *= 2;
      }
    }
  }

  private async once<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let res;
    try {
      res = await outboundRequest(this.opts.policy, `${this.base}${path}`, {
        method,
        headers: {
          authorization: this.auth,
          accept: 'application/json',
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
      throw new RazorpayError(0, err instanceof OutboundError ? err.kind : 'network');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body.toString('utf8'));
    } catch {
      parsed = undefined;
    }
    if (res.status < 200 || res.status >= 300) {
      const description = (parsed as { error?: { description?: unknown } } | undefined)?.error
        ?.description;
      throw new RazorpayError(
        res.status,
        typeof description === 'string' ? description.slice(0, 300) : `HTTP ${res.status}`,
      );
    }
    if (parsed === undefined || parsed === null || typeof parsed !== 'object') {
      throw new RazorpayError(502, 'the answer was not JSON');
    }
    return parsed as T;
  }
}
