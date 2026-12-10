import { OutboundError, type OutboundPolicy, outboundRequest } from '../../outbound/index.js';
import { ApiProblem } from '../../platform/index.js';

/**
 * The parts of Razorpay's REST API (v1, https://razorpay.com/docs/api/) that card plans use (ED-79): plans,
 * subscriptions (create, fetch, cancel) and invoices. Every call goes through the outbound client of ED-71
 * (`outboundRequest` under the SSRF policy: api.razorpay.com is an ordinary public host, nothing is allow-listed for it),
 * with HTTP Basic authentication by the key id and key secret, a time limit, and a size limit on the answer.
 *
 * Retries: only reads (GET) are retried, twice, after a network failure, a time-out or a 5xx/429 (they change nothing).
 * A create or a cancel is never retried blindly: Razorpay takes no idempotency key on these, so a second POST after a
 * lost answer could make a second subscription; the caller sees `502 payment-provider-error` and the person tries again
 * (an unused subscription in state `created` charges nothing and expires).
 *
 * Errors never carry the key secret, the Authorization header or Razorpay's raw answer: a 4xx gives Razorpay's own
 * `error.description` (a sentence about the request, e.g. "The id provided does not exist"), a 5xx or a network failure
 * a fixed sentence.
 */

export type RazorpayPeriod = 'monthly' | 'yearly';

export interface RazorpayPlan {
  id: string;
  period: string;
  interval: number;
  item: { name?: string; amount: number; currency: string };
  notes?: Record<string, string> | unknown[];
}

export type RazorpaySubscriptionStatus =
  | 'created'
  | 'authenticated'
  | 'active'
  | 'pending'
  | 'halted'
  | 'cancelled'
  | 'completed'
  | 'expired'
  | 'paused';

export interface RazorpaySubscription {
  id: string;
  plan_id: string;
  status: RazorpaySubscriptionStatus;
  current_start: number | null;
  current_end: number | null;
  ended_at?: number | null;
  charge_at?: number | null;
  total_count?: number;
  paid_count?: number;
  short_url?: string | null;
  notes?: Record<string, string> | unknown[];
  created_at?: number;
}

export interface RazorpayInvoice {
  id: string;
  status: string;
  amount: number;
  amount_paid?: number;
  currency: string;
  date?: number | null;
  issued_at?: number | null;
  paid_at?: number | null;
  billing_start?: number | null;
  billing_end?: number | null;
  short_url?: string | null;
  subscription_id?: string | null;
  payment_id?: string | null;
}

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  currency?: string;
  status?: string;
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
export class RazorpayError extends Error {
  constructor(
    readonly status: number,
    readonly providerMessage: string,
  ) {
    super(`Razorpay ${status || 'unreachable'}: ${providerMessage}`);
  }
}

const MAX_BYTES = 1_000_000;

/** `502 payment-provider-error` for a failure of Razorpay (never with a secret or the raw answer). */
export function providerProblem(err: unknown): ApiProblem {
  const detail =
    err instanceof RazorpayError && err.status >= 400 && err.status < 500
      ? `The payment provider refused the request: ${err.providerMessage}`
      : 'The payment provider could not be reached. Try again in a minute.';
  return new ApiProblem({ code: 'payment-provider-error', detail });
}

export class RazorpayApi {
  private readonly auth: string;
  private readonly base: string;

  constructor(private readonly opts: RazorpayApiOptions) {
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')}`;
    this.base = opts.baseUrl.replace(/\/+$/, '');
  }

  createPlan(input: {
    period: RazorpayPeriod;
    amount: number;
    currency: 'INR';
    name: string;
    description: string;
    notes: Record<string, string>;
  }): Promise<RazorpayPlan> {
    return this.call<RazorpayPlan>('POST', '/v1/plans', {
      period: input.period,
      interval: 1,
      item: {
        name: input.name,
        amount: input.amount,
        currency: input.currency,
        description: input.description,
      },
      notes: input.notes,
    });
  }

  fetchPlan(id: string): Promise<RazorpayPlan> {
    return this.call<RazorpayPlan>('GET', `/v1/plans/${encodeURIComponent(id)}`);
  }

  createSubscription(input: {
    planId: string;
    totalCount: number;
    notes: Record<string, string>;
    startAt?: number;
  }): Promise<RazorpaySubscription> {
    return this.call<RazorpaySubscription>('POST', '/v1/subscriptions', {
      plan_id: input.planId,
      total_count: input.totalCount,
      quantity: 1,
      // Razorpay mails its own receipts and payment-failure notices to the customer
      customer_notify: 1,
      ...(input.startAt ? { start_at: input.startAt } : {}),
      notes: input.notes,
    });
  }

  fetchSubscription(id: string): Promise<RazorpaySubscription> {
    return this.call<RazorpaySubscription>('GET', `/v1/subscriptions/${encodeURIComponent(id)}`);
  }

  cancelSubscription(id: string, atCycleEnd: boolean): Promise<RazorpaySubscription> {
    return this.call<RazorpaySubscription>(
      'POST',
      `/v1/subscriptions/${encodeURIComponent(id)}/cancel`,
      { cancel_at_cycle_end: atCycleEnd ? 1 : 0 },
    );
  }

  /**
   * A full refund of a payment (ED-81: a paid but unfinished sign-up). Never retried blindly (a POST): a second call
   * after a lost answer is refused by Razorpay as "fully refunded already", which the caller reads as a task for the
   * operators.
   */
  refundPayment(paymentId: string, notes: Record<string, string>): Promise<RazorpayRefund> {
    return this.call<RazorpayRefund>(
      'POST',
      `/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      {
        speed: 'normal',
        notes,
      },
    );
  }

  fetchInvoice(id: string): Promise<RazorpayInvoice> {
    return this.call<RazorpayInvoice>('GET', `/v1/invoices/${encodeURIComponent(id)}`);
  }

  async listInvoices(subscriptionId: string): Promise<RazorpayInvoice[]> {
    const page = await this.call<{ items?: RazorpayInvoice[] }>(
      'GET',
      `/v1/invoices?subscription_id=${encodeURIComponent(subscriptionId)}&count=50`,
    );
    return Array.isArray(page.items) ? page.items : [];
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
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

  private async once<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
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
