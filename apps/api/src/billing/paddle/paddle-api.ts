import { OutboundError, type OutboundPolicy, outboundRequest } from '../../outbound/index.js';
import { ProviderError } from '../adapters/adapter.js';

/**
 * The parts of Paddle Billing's REST API (https://developer.paddle.com/api-reference/overview, API version 1) that the
 * Merchant of Record integration uses (ED-89): transactions (create one for a checkout, fetch it, its invoice PDF),
 * subscriptions (fetch, cancel, change the items), adjustments (a refund), products (the two of our plans, prepared
 * once by the connection test) and event types (the harmless read of the connection test). Every call goes through
 * the outbound client of ED-71 (`outboundRequest` under the SSRF policy: api.paddle.com and sandbox-api.paddle.com are
 * ordinary public hosts), authenticated by `Authorization: Bearer <API key>`
 * (https://developer.paddle.com/api-reference/about/authentication) with `Paddle-Version: 1`
 * (https://developer.paddle.com/api-reference/about/versioning), with a time limit and a size limit on the answer.
 * Amounts at Paddle are strings in the lowest denomination (cents), like ours.
 *
 * Retries: only reads (GET) are retried, twice, after a network failure, a time-out or a 5xx/429. A create, a cancel,
 * a change or a refund is never retried blindly: our own records decide what happens next.
 *
 * Errors never carry the API key, the headers or Paddle's raw answer: a 4xx gives Paddle's own `error.detail`
 * (https://developer.paddle.com/api-reference/about/errors: `{ error: { type, code, detail, documentation_url }, meta:
 * { request_id } }`), a 5xx or a network failure a fixed sentence.
 */

export const PADDLE_API_VERSION = '1';

/** Paddle's API per mode of the provider account: sandbox for `test`, production for `live`. */
export const PADDLE_BASE_URLS = {
  test: 'https://sandbox-api.paddle.com',
  live: 'https://api.paddle.com',
} as const;

export interface PaddleMoney {
  amount: string;
  currency_code: string;
}

export interface PaddleTransaction {
  id: string;
  /** draft, ready, billed, paid, completed, canceled, past_due */
  status: string;
  customer_id?: string | null;
  address_id?: string | null;
  subscription_id?: string | null;
  invoice_number?: string | null;
  /** api, subscription_charge, subscription_payment_method_change, subscription_recurring, subscription_update, web */
  origin?: string | null;
  currency_code?: string | null;
  custom_data?: Record<string, unknown> | null;
  billing_period?: { starts_at: string; ends_at: string } | null;
  details?: {
    totals?: {
      subtotal?: string | null;
      tax?: string | null;
      total?: string | null;
      grand_total?: string | null;
      currency_code?: string | null;
    } | null;
    line_items?: Array<{ id: string; price_id?: string | null; quantity?: number | null }> | null;
  } | null;
  payments?: Array<{
    status?: string | null;
    error_code?: string | null;
    method_details?: {
      type?: string | null;
      card?: { type?: string | null; last4?: string | null } | null;
    } | null;
  }> | null;
  checkout?: { url?: string | null } | null;
  /** With `include=address`. */
  address?: { id?: string; country_code?: string | null } | null;
}

export interface PaddleSubscription {
  id: string;
  /** active, canceled, past_due, paused, trialing */
  status: string;
  customer_id?: string | null;
  address_id?: string | null;
  currency_code?: string | null;
  current_billing_period?: { starts_at: string; ends_at: string } | null;
  next_billed_at?: string | null;
  scheduled_change?: { action: string; effective_at: string; resume_at?: string | null } | null;
  items?: Array<{
    quantity?: number;
    price?: { id?: string; product_id?: string | null } | null;
  }> | null;
  custom_data?: Record<string, unknown> | null;
  management_urls?: { update_payment_method?: string | null; cancel?: string | null } | null;
}

export interface PaddleAdjustment {
  id: string;
  action: string;
  transaction_id: string;
  /** pending_approval, approved, rejected, reversed */
  status: string;
}

export interface PaddleProduct {
  id: string;
  name: string;
  status?: string | null;
  tax_category?: string | null;
  custom_data?: Record<string, unknown> | null;
}

export interface PaddleApiOptions {
  baseUrl: string;
  apiKey: string;
  policy: OutboundPolicy;
  timeoutMs: number;
  /** Retries of a read after a transient failure (default 2). */
  readRetries?: number;
  /** Pause before a retry, in ms (default 300, doubled each time; tests set 0). */
  retryDelayMs?: number;
}

/** Paddle failed: `status` is Paddle's HTTP status (0 = no answer); `providerMessage` its own `detail`; `code` its code. */
export class PaddleError extends ProviderError {
  constructor(
    status: number,
    providerMessage: string,
    readonly code: string | null = null,
  ) {
    super(status, providerMessage);
  }
}

const MAX_BYTES = 1_000_000;
/** An invoice PDF may be larger than a JSON answer. */
const MAX_PDF_BYTES = 10_000_000;
const enc = encodeURIComponent;

export class PaddleApi {
  private readonly base: string;

  constructor(private readonly opts: PaddleApiOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
  }

  /**
   * A transaction for a checkout (https://developer.paddle.com/api-reference/transactions/create-transaction): items
   * with a NON-CATALOG price (https://developer.paddle.com/build/transactions/bill-create-custom-items-prices-products),
   * no customer or address: it is created `draft` and Paddle's checkout collects them.
   */
  createTransaction(body: Record<string, unknown>) {
    return this.call<PaddleTransaction>('POST', '/transactions', body);
  }

  /** https://developer.paddle.com/api-reference/transactions/get-transaction, with the address (its country). */
  fetchTransaction(id: string) {
    return this.call<PaddleTransaction>('GET', `/transactions/${enc(id)}?include=address`);
  }

  /**
   * The invoice PDF's temporary link (https://developer.paddle.com/api-reference/transactions/get-transaction-invoice:
   * "not a permanent link. It expires after an hour"), for a `completed` transaction.
   */
  invoiceUrl(id: string) {
    return this.call<{ url: string }>(
      'GET',
      `/transactions/${enc(id)}/invoice?disposition=attachment`,
    );
  }

  /** Downloads the PDF behind an invoice link (Paddle's own storage); at most 10 MB. */
  async download(url: string): Promise<Buffer> {
    let res;
    try {
      res = await outboundRequest(this.opts.policy, url, {
        method: 'GET',
        headers: { accept: 'application/pdf' },
        timeoutMs: this.opts.timeoutMs,
        maxBytes: MAX_PDF_BYTES,
      });
    } catch (err) {
      throw new PaddleError(0, err instanceof OutboundError ? err.kind : 'network');
    }
    if (res.status !== 200)
      throw new PaddleError(502, `the invoice PDF answered HTTP ${res.status}`);
    return res.body;
  }

  /** https://developer.paddle.com/api-reference/subscriptions/get-subscription */
  fetchSubscription(id: string) {
    return this.call<PaddleSubscription>('GET', `/subscriptions/${enc(id)}`);
  }

  /**
   * https://developer.paddle.com/api-reference/subscriptions/cancel-subscription: `effective_from`
   * `next_billing_period` (a scheduled change; "Its status remains active until after the effective date") or
   * `immediately`.
   */
  cancelSubscription(id: string, effectiveFrom: 'next_billing_period' | 'immediately') {
    return this.call<PaddleSubscription>('POST', `/subscriptions/${enc(id)}/cancel`, {
      effective_from: effectiveFrom,
    });
  }

  /** https://developer.paddle.com/api-reference/subscriptions/update-subscription */
  updateSubscription(id: string, body: Record<string, unknown>) {
    return this.call<PaddleSubscription>('PATCH', `/subscriptions/${enc(id)}`, body);
  }

  /** https://developer.paddle.com/api-reference/adjustments/create-adjustment (`action: refund`). */
  createAdjustment(body: Record<string, unknown>) {
    return this.call<PaddleAdjustment>('POST', '/adjustments', body);
  }

  /** https://developer.paddle.com/api-reference/products/create-product */
  createProduct(body: Record<string, unknown>) {
    return this.call<PaddleProduct>('POST', '/products', body);
  }

  fetchProduct(id: string) {
    return this.call<PaddleProduct>('GET', `/products/${enc(id)}`);
  }

  /** Active products, first page (ours are two; https://developer.paddle.com/api-reference/products/list-products). */
  listProducts() {
    return this.call<PaddleProduct[]>('GET', '/products?status=active&per_page=200');
  }

  /**
   * A harmless authenticated read: the event types (`GET /event-types`, the example of
   * https://developer.paddle.com/api-reference/about/versioning). A wrong key answers 401 (`invalid_token`) or 403
   * (`forbidden`: the key lacks a permission).
   */
  async ping(): Promise<void> {
    await this.call('GET', '/event-types');
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'PATCH',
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
          !(err instanceof PaddleError) ||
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
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let res;
    try {
      res = await outboundRequest(this.opts.policy, `${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.opts.apiKey}`,
          'paddle-version': PADDLE_API_VERSION,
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
      throw new PaddleError(0, err instanceof OutboundError ? err.kind : 'network');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body.toString('utf8'));
    } catch {
      parsed = undefined;
    }
    if (res.status < 200 || res.status >= 300) {
      const error = (parsed as { error?: { detail?: unknown; code?: unknown } } | undefined)?.error;
      throw new PaddleError(
        res.status,
        typeof error?.detail === 'string' && res.status < 500
          ? error.detail.slice(0, 300)
          : `HTTP ${res.status}`,
        typeof error?.code === 'string' ? error.code.slice(0, 80) : null,
      );
    }
    const data = (parsed as { data?: unknown } | undefined)?.data;
    if (data === undefined || data === null || typeof data !== 'object') {
      throw new PaddleError(502, 'the answer was not a Paddle entity');
    }
    return data as T;
  }
}
