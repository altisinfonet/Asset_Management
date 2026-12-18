import { OutboundError, type OutboundPolicy, outboundRequest } from '../../outbound/index.js';
import { ProviderError } from '../adapters/adapter.js';

/**
 * The parts of Stripe's REST API (https://docs.stripe.com/api) that the Stripe Billing integration uses (ED-99): the
 * account (the connection test: its country and default currency), products (the two of our plans, prepared once by
 * the connection test), Checkout Sessions in subscription mode (create, fetch, expire), invoices (fetch, with the
 * charge and the tax rates), subscriptions (fetch, update, cancel) and refunds. Every call goes through the outbound
 * client of ED-71 (`outboundRequest` under the SSRF policy: api.stripe.com is an ordinary public host), authenticated
 * by `Authorization: Bearer <secret key>` (https://docs.stripe.com/api/authentication), with the API version PINNED
 * by `Stripe-Version` (https://docs.stripe.com/api/versioning): the shapes this code reads never change under it when
 * the account's default version is upgraded. Request bodies are `application/x-www-form-urlencoded` with Stripe's
 * bracket notation (`line_items[0][price_data][currency]`); amounts are integers in the smallest unit, like ours;
 * currencies are lowercase at Stripe (we send and read uppercase ISO 4217 on our side).
 *
 * Retries: only reads (GET) are retried, twice, after a network failure, a time-out or a 5xx/429. A create, an update,
 * a cancel or a refund is never retried blindly; each POST carries an `Idempotency-Key` of OUR making
 * (https://docs.stripe.com/api/idempotent_requests), so a request repeated by our own records is recognised by Stripe.
 *
 * Errors never carry the key, the headers or Stripe's raw answer: a 4xx gives Stripe's own `error.message`
 * (`{ error: { type, code, message, param } }`, https://docs.stripe.com/api/errors), a 5xx or a network failure a
 * fixed sentence.
 */

/**
 * The API version this integration is written against. 2024-06-20 is the last version before the invoice and
 * subscription shapes changed in 2025-03-31.basil (an invoice's `charge`, `payment_intent` and `subscription`, a
 * subscription's `current_period_start` / `_end`); every version stays available through the header
 * (https://docs.stripe.com/upgrades). Moving to a newer one is a code change with its own tests (ED-99: Stripe's
 * Managed Payments needs basil or later).
 */
export const STRIPE_API_VERSION = '2024-06-20';
export const STRIPE_BASE_URL = 'https://api.stripe.com';

export interface StripeAccount {
  id: string;
  country?: string | null;
  default_currency?: string | null;
  charges_enabled?: boolean | null;
  business_profile?: { name?: string | null } | null;
}

export interface StripeProduct {
  id: string;
  name: string;
  active?: boolean;
  tax_code?: string | null;
  metadata?: Record<string, string> | null;
}

export interface StripeCharge {
  id: string;
  status?: string | null;
  amount?: number;
  amount_refunded?: number;
  currency?: string | null;
  payment_intent?: string | null;
  payment_method_details?: {
    type?: string | null;
    card?: { brand?: string | null; last4?: string | null; country?: string | null } | null;
  } | null;
  refunds?: { data?: StripeRefund[] } | null;
}

export interface StripeTaxAmount {
  amount: number;
  inclusive?: boolean;
  tax_rate?:
    | string
    | {
        id: string;
        display_name?: string | null;
        percentage?: number | null;
        country?: string | null;
        jurisdiction?: string | null;
      }
    | null;
}

export interface StripeInvoice {
  id: string;
  /** draft, open, paid, uncollectible, void */
  status?: string | null;
  customer?: string | null;
  subscription?: string | null;
  /** subscription_create, subscription_cycle, subscription_update, manual, ... */
  billing_reason?: string | null;
  currency?: string | null;
  subtotal?: number | null;
  tax?: number | null;
  total?: number | null;
  amount_paid?: number | null;
  number?: string | null;
  hosted_invoice_url?: string | null;
  charge?: string | StripeCharge | null;
  payment_intent?: string | { id: string; status?: string | null } | null;
  customer_address?: { country?: string | null } | null;
  total_tax_amounts?: StripeTaxAmount[] | null;
  subscription_details?: { metadata?: Record<string, string> | null } | null;
  lines?: {
    data?: Array<{ period?: { start: number; end: number } | null; proration?: boolean }>;
  } | null;
  /** Newer API versions only (2025-03-31.basil): tolerated when an event carries it. */
  parent?: { subscription_details?: { subscription?: string | null } | null } | null;
}

export interface StripeCheckoutSession {
  id: string;
  /** open, complete, expired */
  status?: string | null;
  /** paid, unpaid, no_payment_required */
  payment_status?: string | null;
  mode?: string | null;
  url?: string | null;
  currency?: string | null;
  amount_subtotal?: number | null;
  amount_total?: number | null;
  customer?: string | null;
  client_reference_id?: string | null;
  subscription?: string | null;
  invoice?: string | StripeInvoice | null;
  metadata?: Record<string, string> | null;
  customer_details?: { address?: { country?: string | null } | null } | null;
}

export interface StripeSubscription {
  id: string;
  /** incomplete, incomplete_expired, trialing, active, past_due, canceled, unpaid, paused */
  status: string;
  customer?: string | null;
  currency?: string | null;
  current_period_start?: number | null;
  current_period_end?: number | null;
  cancel_at_period_end?: boolean | null;
  cancel_at?: number | null;
  pause_collection?: { behavior?: string | null } | null;
  metadata?: Record<string, string> | null;
  items?: {
    data?: Array<{
      id: string;
      price?: { id?: string; product?: string | null; recurring?: { interval?: string } | null };
      current_period_start?: number | null;
      current_period_end?: number | null;
    }>;
  } | null;
  latest_invoice?: string | StripeInvoice | null;
}

export interface StripeRefund {
  id: string;
  /** pending, requires_action, succeeded, failed, canceled */
  status?: string | null;
  amount?: number;
  charge?: string | null;
  metadata?: Record<string, string> | null;
}

export interface StripeApiOptions {
  baseUrl: string;
  secretKey: string;
  policy: OutboundPolicy;
  timeoutMs: number;
  readRetries?: number;
  retryDelayMs?: number;
}

/** Stripe failed: `status` is Stripe's HTTP status (0 = no answer); `providerMessage` its own `message`. */
export class StripeError extends ProviderError {
  constructor(
    status: number,
    providerMessage: string,
    readonly code: string | null = null,
    readonly type: string | null = null,
  ) {
    super(status, providerMessage);
  }
}

const MAX_BYTES = 1_000_000;
const enc = encodeURIComponent;

type FormValue = string | number | boolean | null | undefined | FormObject | FormValue[];
interface FormObject {
  [key: string]: FormValue;
}

/**
 * Stripe's form encoding (bracket notation): `{ a: { b: [ { c: 1 } ] } }` = `a[b][0][c]=1`; `undefined` and `null`
 * are left out, booleans are `true` / `false`. Pure, for the unit tests.
 */
export function formEncode(body: FormObject): string {
  const parts: string[] = [];
  const walk = (prefix: string, value: FormValue) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(`${prefix}[${i}]`, v));
      return;
    }
    if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(prefix ? `${prefix}[${k}]` : k, v);
      return;
    }
    parts.push(`${enc(prefix)}=${enc(String(value))}`);
  };
  walk('', body);
  return parts.join('&');
}

export class StripeApi {
  private readonly base: string;

  constructor(private readonly opts: StripeApiOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
  }

  /** https://docs.stripe.com/api/accounts/retrieve: the account of the key (its country and default currency). */
  account() {
    return this.call<StripeAccount>('GET', '/v1/account');
  }

  /** Active products, first page (ours are two). The Search API is not offered to accounts in India: a list. */
  listProducts() {
    return this.call<{ data: StripeProduct[] }>('GET', '/v1/products?active=true&limit=100');
  }

  fetchProduct(id: string) {
    return this.call<StripeProduct>('GET', `/v1/products/${enc(id)}`);
  }

  createProduct(body: FormObject, idempotencyKey: string) {
    return this.call<StripeProduct>('POST', '/v1/products', body, idempotencyKey);
  }

  updateProduct(id: string, body: FormObject) {
    return this.call<StripeProduct>('POST', `/v1/products/${enc(id)}`, body);
  }

  /** https://docs.stripe.com/api/checkout/sessions/create (`mode: subscription`). */
  createCheckoutSession(body: FormObject, idempotencyKey: string) {
    return this.call<StripeCheckoutSession>('POST', '/v1/checkout/sessions', body, idempotencyKey);
  }

  /** The session with its first invoice, the invoice's charge and its tax rates (one call). */
  fetchCheckoutSession(id: string) {
    return this.call<StripeCheckoutSession>(
      'GET',
      `/v1/checkout/sessions/${enc(id)}?expand[]=invoice.charge&expand[]=invoice.total_tax_amounts.tax_rate`,
    );
  }

  /** https://docs.stripe.com/api/checkout/sessions/expire: an open session can no longer be paid. */
  expireCheckoutSession(id: string) {
    return this.call<StripeCheckoutSession>('POST', `/v1/checkout/sessions/${enc(id)}/expire`, {});
  }

  /** An invoice with its charge and its tax rates. */
  fetchInvoice(id: string) {
    return this.call<StripeInvoice>(
      'GET',
      `/v1/invoices/${enc(id)}?expand[]=charge&expand[]=total_tax_amounts.tax_rate`,
    );
  }

  /** A subscription with its latest invoice (its hosted page, to pay a failed or unauthenticated renewal). */
  fetchSubscription(id: string) {
    return this.call<StripeSubscription>(
      'GET',
      `/v1/subscriptions/${enc(id)}?expand[]=latest_invoice`,
    );
  }

  /** https://docs.stripe.com/api/subscriptions/update */
  updateSubscription(id: string, body: FormObject, idempotencyKey?: string) {
    return this.call<StripeSubscription>(
      'POST',
      `/v1/subscriptions/${enc(id)}`,
      body,
      idempotencyKey,
    );
  }

  /** https://docs.stripe.com/api/subscriptions/cancel: at once. */
  cancelSubscription(id: string) {
    return this.call<StripeSubscription>('DELETE', `/v1/subscriptions/${enc(id)}`);
  }

  /** https://docs.stripe.com/api/refunds/create */
  createRefund(body: FormObject, idempotencyKey: string) {
    return this.call<StripeRefund>('POST', '/v1/refunds', body, idempotencyKey);
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: FormObject,
    idempotencyKey?: string,
  ): Promise<T> {
    const retries = method === 'GET' ? (this.opts.readRetries ?? 2) : 0;
    let delay = this.opts.retryDelayMs ?? 300;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(method, path, body, idempotencyKey);
      } catch (err) {
        const transient =
          !(err instanceof StripeError) ||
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
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: FormObject,
    idempotencyKey?: string,
  ): Promise<T> {
    const payload = body === undefined ? undefined : formEncode(body);
    let res;
    try {
      res = await outboundRequest(this.opts.policy, `${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.opts.secretKey}`,
          'stripe-version': STRIPE_API_VERSION,
          accept: 'application/json',
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
          ...(payload !== undefined
            ? {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
        body: payload,
        timeoutMs: this.opts.timeoutMs,
        maxBytes: MAX_BYTES,
      });
    } catch (err) {
      throw new StripeError(0, err instanceof OutboundError ? err.kind : 'network');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body.toString('utf8'));
    } catch {
      parsed = undefined;
    }
    if (res.status < 200 || res.status >= 300) {
      const error = (
        parsed as { error?: { message?: unknown; code?: unknown; type?: unknown } } | undefined
      )?.error;
      throw new StripeError(
        res.status,
        typeof error?.message === 'string' && res.status < 500
          ? error.message.slice(0, 300)
          : `HTTP ${res.status}`,
        typeof error?.code === 'string' ? error.code.slice(0, 80) : null,
        typeof error?.type === 'string' ? error.type.slice(0, 80) : null,
      );
    }
    if (parsed === undefined || parsed === null || typeof parsed !== 'object') {
      throw new StripeError(502, 'the answer was not a Stripe object');
    }
    return parsed as T;
  }
}
