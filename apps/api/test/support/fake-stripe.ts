import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { stripeSignatureHeader } from '../../src/billing/stripe/signatures.js';

/**
 * A small fake Stripe API for the payment e2e tests (ED-99). Its answers are the SHAPES of Stripe's API reference
 * (https://docs.stripe.com/api, API version 2024-06-20, read 2026-12-18): objects as they are (no envelope), lists
 * `{ object: 'list', data, has_more }`, errors `{ error: { type, code, message } }`, form-encoded requests in bracket
 * notation, lowercase currencies, amounts in the smallest unit, ids with Stripe's prefixes. Authenticated by
 * `Authorization: Bearer <secret key>` (401 otherwise); an `Idempotency-Key` repeated answers the first answer again.
 * Implemented: the account, products (list, fetch, create, update), Checkout Sessions (create, fetch with the invoice,
 * its charge and tax rates expanded, expire), invoices (fetch), subscriptions (fetch with the latest invoice, update:
 * `cancel_at_period_end` and the item's `price_data`; cancel), refunds (create). The keys and the signing secret are
 * generated at run time: nothing realistic-looking is in the repository.
 *
 * The tests drive what Stripe does on its side: `complete(session)` (the customer paid on Stripe Checkout: a customer,
 * an active subscription, its first invoice paid with a card charge, the session complete), `renew(sub)` (Stripe
 * billed the next period: an invoice paid, or open after a failed payment with the subscription past due),
 * `setStatus(sub, status)`, `refundStatus(re, status)` and `webhook(type, object)` (a signed event as Stripe posts it).
 * Never calls Stripe.
 */

type Obj = Record<string, unknown>;

const rand = (n: number) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (const b of randomBytes(n)) out += alphabet[b % alphabet.length];
  return out;
};
export const stripeId = (prefix: string) => `${prefix}_${rand(24)}`;

/** Stripe's form encoding read back into objects (`a[b][0][c]=1`); numeric keys become arrays. */
export function parseForm(raw: string): Obj {
  const root: Obj = {};
  for (const pair of raw.split('&')) {
    if (!pair) continue;
    const [k, v = ''] = pair.split('=');
    const key = decodeURIComponent(k!.replace(/\+/g, ' '));
    const value = decodeURIComponent(v.replace(/\+/g, ' '));
    const parts = key.replace(/\]/g, '').split('[');
    let node: Obj = root;
    parts.forEach((p, i) => {
      if (i === parts.length - 1) node[p] = value;
      else node = (node[p] ??= {}) as Obj;
    });
  }
  const arrays = (o: unknown): unknown => {
    if (!o || typeof o !== 'object') return o;
    const entries = Object.entries(o as Obj).map(([k, v]) => [k, arrays(v)] as const);
    if (entries.length > 0 && entries.every(([k]) => /^\d+$/.test(k))) {
      return entries.sort(([a], [b]) => Number(a) - Number(b)).map(([, v]) => v);
    }
    return Object.fromEntries(entries);
  };
  return arrays(root) as Obj;
}

export class FakeStripe {
  readonly secretKey = `sk_test_${rand(40)}`;
  readonly publishableKey = `pk_test_${rand(40)}`;
  readonly webhookSecret = `whsec_${rand(32)}`;
  /** The account Test connection reads. */
  account: Obj = {
    id: stripeId('acct'),
    object: 'account',
    country: 'IN',
    default_currency: 'inr',
    charges_enabled: true,
  };
  readonly products = new Map<string, Obj>();
  readonly sessions = new Map<string, Obj>();
  readonly invoices = new Map<string, Obj>();
  readonly subscriptions = new Map<string, Obj>();
  readonly charges = new Map<string, Obj>();
  readonly refunds = new Map<string, Obj>();
  readonly requests: Array<{ method: string; path: string; body: Obj | null; headers: Obj }> = [];
  failNext: { status: number; count: number } | null = null;
  private readonly idempotent = new Map<string, { status: number; body: Obj }>();
  private server: Server | null = null;
  port = 0;

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server!.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  private periodAfter(startSec: number, interval: string): { start: number; end: number } {
    const end = new Date(startSec * 1000);
    if (interval === 'year') end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    return { start: startSec, end: Math.floor(end.getTime() / 1000) };
  }

  private taxRate(country: string, rate: number): Obj {
    return {
      id: stripeId('txr'),
      object: 'tax_rate',
      display_name: 'VAT',
      percentage: Math.round(rate * 1000) / 10,
      country,
      jurisdiction: country,
      inclusive: false,
    };
  }

  private charge(
    amount: number,
    currency: string,
    card: { brand?: string; last4?: string; country?: string },
  ): Obj {
    const ch: Obj = {
      id: stripeId('ch'),
      object: 'charge',
      status: 'succeeded',
      amount,
      amount_refunded: 0,
      currency,
      payment_intent: stripeId('pi'),
      payment_method_details: {
        type: 'card',
        card: {
          brand: card.brand ?? 'visa',
          last4: card.last4 ?? '4242',
          country: card.country ?? 'US',
        },
      },
    };
    this.charges.set(ch.id as string, ch);
    return ch;
  }

  private invoice(input: {
    sub: Obj;
    reason: string;
    period: { start: number; end: number };
    subtotal: number;
    taxRate: number;
    paid: boolean;
    card: { brand?: string; last4?: string; country?: string };
    country: string;
  }): Obj {
    const currency = input.sub.currency as string;
    const tax = Math.round(input.subtotal * input.taxRate);
    const total = input.subtotal + tax;
    const charge = input.paid ? this.charge(total, currency, input.card) : null;
    const inv: Obj = {
      id: stripeId('in'),
      object: 'invoice',
      status: input.paid ? 'paid' : 'open',
      customer: input.sub.customer,
      subscription: input.sub.id,
      billing_reason: input.reason,
      currency,
      subtotal: input.subtotal,
      tax,
      total,
      amount_paid: input.paid ? total : 0,
      amount_due: total,
      number: `FAKE-${String(this.invoices.size + 1).padStart(4, '0')}`,
      hosted_invoice_url: `https://invoice.stripe.com/i/acct_fake/test_${rand(20)}`,
      charge: charge ? charge.id : null,
      payment_intent: charge ? charge.payment_intent : stripeId('pi'),
      customer_address: { country: input.country },
      total_tax_amounts:
        tax > 0
          ? [
              {
                amount: tax,
                inclusive: false,
                tax_rate: this.taxRate(input.country, input.taxRate),
              },
            ]
          : [],
      subscription_details: { metadata: { ...(input.sub.metadata as Obj) } },
      lines: {
        object: 'list',
        data: [
          { id: stripeId('il'), period: input.period, proration: false, amount: input.subtotal },
        ],
      },
    };
    this.invoices.set(inv.id as string, inv);
    return inv;
  }

  /** The invoice with its charge and tax rates expanded (as `expand[]=charge&expand[]=total_tax_amounts.tax_rate`). */
  private expanded(inv: Obj): Obj {
    const charge = inv.charge ? (this.charges.get(inv.charge as string) ?? inv.charge) : null;
    return { ...inv, charge };
  }

  /**
   * The customer paid on Stripe Checkout: a customer with the address (`country`), an active subscription with OUR
   * metadata, its first invoice paid with a card (`cardCountry`), Stripe Tax on top when the session asked for it.
   */
  complete(
    sessionId: string,
    opts: {
      country?: string;
      cardCountry?: string;
      taxRate?: number;
      brand?: string;
      last4?: string;
      /** The session completes but its invoice is not linked yet (the invoice event came first). */
    } = {},
  ): { session: Obj; subscription: Obj; invoice: Obj } {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`fake Stripe: no session ${sessionId}`);
    const line = ((s.line_items as Obj[]) ?? [])[0] as Obj;
    const pd = line.price_data as Obj;
    const subtotal = Number(pd.unit_amount);
    const interval = (pd.recurring as Obj).interval as string;
    const taxed = String((s.automatic_tax as Obj | undefined)?.enabled) === 'true';
    const now = Math.floor(Date.now() / 1000);
    const period = this.periodAfter(now, interval);
    const customer = stripeId('cus');
    const country = opts.country ?? 'US';
    const sub: Obj = {
      id: stripeId('sub'),
      object: 'subscription',
      status: 'active',
      customer,
      currency: pd.currency,
      current_period_start: period.start,
      current_period_end: period.end,
      cancel_at_period_end: false,
      cancel_at: null,
      pause_collection: null,
      metadata: { ...((s.subscription_data as Obj | undefined)?.metadata as Obj) },
      items: {
        object: 'list',
        data: [
          {
            id: stripeId('si'),
            price: {
              id: stripeId('price'),
              product: pd.product,
              unit_amount: subtotal,
              currency: pd.currency,
              recurring: { interval },
            },
          },
        ],
      },
      latest_invoice: null,
      automatic_tax: { enabled: taxed },
      taxRate: taxed ? (opts.taxRate ?? 0.19) : 0,
      card: { brand: opts.brand, last4: opts.last4, country: opts.cardCountry ?? country },
      country,
    };
    const inv = this.invoice({
      sub,
      reason: 'subscription_create',
      period,
      subtotal,
      taxRate: sub.taxRate as number,
      paid: true,
      card: sub.card as Obj,
      country,
    });
    sub.latest_invoice = inv.id;
    this.subscriptions.set(sub.id as string, sub);
    Object.assign(s, {
      status: 'complete',
      payment_status: 'paid',
      customer,
      subscription: sub.id,
      invoice: inv.id,
      amount_total: inv.total,
      customer_details: { email: s.customer_email ?? null, address: { country } },
    });
    return { session: s, subscription: sub, invoice: inv };
  }

  /** Stripe billed the next period: paid (the period moves), or failed (open invoice, subscription past due). */
  renew(subId: string, opts: { fail?: boolean } = {}): Obj {
    const sub = this.subscriptions.get(subId);
    if (!sub) throw new Error(`fake Stripe: no subscription ${subId}`);
    const item = ((sub.items as Obj).data as Obj[])[0]!;
    const price = item.price as Obj;
    const period = this.periodAfter(
      sub.current_period_end as number,
      (price.recurring as Obj).interval as string,
    );
    const inv = this.invoice({
      sub,
      reason: 'subscription_cycle',
      period,
      subtotal: Number(price.unit_amount) + Number(sub.pendingProration ?? 0),
      taxRate: sub.taxRate as number,
      paid: !opts.fail,
      card: sub.card as Obj,
      country: sub.country as string,
    });
    sub.pendingProration = 0;
    sub.latest_invoice = inv.id;
    if (opts.fail) sub.status = 'past_due';
    else {
      sub.current_period_start = period.start;
      sub.current_period_end = period.end;
      sub.status = 'active';
    }
    return inv;
  }

  setStatus(subId: string, status: string): Obj {
    const sub = this.subscriptions.get(subId);
    if (!sub) throw new Error(`fake Stripe: no subscription ${subId}`);
    sub.status = status;
    return sub;
  }

  refundStatus(id: string, status: string): Obj {
    const r = this.refunds.get(id);
    if (!r) throw new Error(`fake Stripe: no refund ${id}`);
    r.status = status;
    return r;
  }

  /** A subscription as an API answer (the latest invoice expanded). */
  subscriptionView(subId: string): Obj {
    const sub = this.subscriptions.get(subId)!;
    const latest = sub.latest_invoice ? this.invoices.get(sub.latest_invoice as string) : null;
    const { taxRate: _t, card: _c, country: _co, pendingProration: _p, ...rest } = sub;
    return { ...rest, latest_invoice: latest ?? null };
  }

  /**
   * A signed event as Stripe posts it (`Stripe-Signature: t=...,v1=...`): the object as `data.object`. `secrets`:
   * several `v1` (a secret being rolled), `ts` the timestamp (ms).
   */
  webhook(
    type: string,
    object: Obj,
    opts: { ts?: number; secrets?: string[]; eventId?: string } = {},
  ): { body: string; headers: Record<string, string>; eventId: string } {
    const eventId = opts.eventId ?? stripeId('evt');
    const clean =
      object.object === 'subscription' ? this.subscriptionView(object.id as string) : object;
    const body = JSON.stringify({
      id: eventId,
      object: 'event',
      api_version: '2024-06-20',
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      type,
      data: { object: clean },
    });
    return {
      body,
      eventId,
      headers: {
        'content-type': 'application/json',
        'stripe-signature': stripeSignatureHeader(
          opts.secrets ?? this.webhookSecret,
          body,
          opts.ts ?? Date.now(),
        ),
      },
    };
  }

  // ------------------------------------------------------------------------------------------ the API

  private send(res: ServerResponse, status: number, body: Obj): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_${rand(14)}` });
    res.end(text);
  }

  private error(res: ServerResponse, status: number, type: string, message: string, code?: string) {
    this.send(res, status, { error: { type, message, ...(code ? { code } : {}) } });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? parseForm(raw) : null;
    const url = new URL(req.url ?? '/', 'http://fake');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    this.requests.push({ method, path, body, headers: req.headers as Obj });
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      const status = this.failNext.status;
      if (this.failNext.count === 0) this.failNext = null;
      return this.error(res, status, 'api_error', "Something went wrong on Stripe's end.");
    }
    if (req.headers.authorization !== `Bearer ${this.secretKey}`) {
      return this.error(res, 401, 'invalid_request_error', 'Invalid API Key provided.');
    }
    const key = req.headers['idempotency-key'];
    const idemKey = typeof key === 'string' ? `${method} ${path} ${key}` : null;
    if (idemKey && this.idempotent.has(idemKey)) {
      const seen = this.idempotent.get(idemKey)!;
      return this.send(res, seen.status, seen.body);
    }
    const answer = (status: number, out: Obj) => {
      if (idemKey && status < 500) this.idempotent.set(idemKey, { status, body: out });
      this.send(res, status, out);
    };
    const notFound = () =>
      this.error(
        res,
        404,
        'invalid_request_error',
        `No such object: '${path.split('/').pop()}'`,
        'resource_missing',
      );
    let m: RegExpMatchArray | null;

    if (method === 'GET' && path === '/v1/account') return answer(200, this.account);

    if (path === '/v1/products' && method === 'GET') {
      return answer(200, {
        object: 'list',
        data: [...this.products.values()].filter((p) => p.active),
        has_more: false,
      });
    }
    if (path === '/v1/products' && method === 'POST') {
      const p: Obj = { id: stripeId('prod'), object: 'product', active: true, ...body };
      this.products.set(p.id as string, p);
      return answer(200, p);
    }
    if ((m = path.match(/^\/v1\/products\/([^/]+)$/))) {
      const p = this.products.get(m[1]!);
      if (!p) return notFound();
      if (method === 'POST') Object.assign(p, body);
      return answer(200, p);
    }

    if (path === '/v1/checkout/sessions' && method === 'POST') {
      const b = body ?? {};
      const line = ((b.line_items as Obj[]) ?? [])[0] as Obj | undefined;
      const pd = line?.price_data as Obj | undefined;
      if (
        b.mode !== 'subscription' ||
        !pd ||
        !pd.product ||
        !this.products.has(pd.product as string)
      ) {
        return this.error(
          res,
          400,
          'invalid_request_error',
          'Missing or unknown line item product.',
          'parameter_invalid',
        );
      }
      const id = `cs_test_${rand(58)}`;
      const s: Obj = {
        ...b,
        id,
        object: 'checkout.session',
        status: 'open',
        payment_status: 'unpaid',
        url: `https://checkout.stripe.com/c/pay/${id}`,
        currency: pd.currency,
        amount_subtotal: Number(pd.unit_amount),
        amount_total: Number(pd.unit_amount),
        subscription: null,
        invoice: null,
        customer: null,
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
      };
      this.sessions.set(id, s);
      return answer(200, s);
    }
    if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/)) && method === 'POST') {
      const s = this.sessions.get(m[1]!);
      if (!s) return notFound();
      if (s.status !== 'open') {
        return this.error(res, 400, 'invalid_request_error', 'Only open sessions can be expired.');
      }
      s.status = 'expired';
      return answer(200, s);
    }
    if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)$/)) && method === 'GET') {
      const s = this.sessions.get(m[1]!);
      if (!s) return notFound();
      const inv = s.invoice ? this.invoices.get(s.invoice as string) : null;
      return answer(200, { ...s, invoice: inv ? this.expanded(inv) : null });
    }

    if ((m = path.match(/^\/v1\/invoices\/([^/]+)$/)) && method === 'GET') {
      const inv = this.invoices.get(m[1]!);
      if (!inv) return notFound();
      return answer(200, this.expanded(inv));
    }

    if ((m = path.match(/^\/v1\/subscriptions\/([^/]+)$/))) {
      const sub = this.subscriptions.get(m[1]!);
      if (!sub) return notFound();
      if (method === 'DELETE') {
        if (sub.status === 'canceled') {
          return this.error(
            res,
            400,
            'invalid_request_error',
            'The subscription is already canceled.',
          );
        }
        sub.status = 'canceled';
        return answer(200, this.subscriptionView(sub.id as string));
      }
      if (method === 'POST') {
        const b = body ?? {};
        if (sub.status === 'canceled') {
          return this.error(
            res,
            400,
            'invalid_request_error',
            'A canceled subscription can only update its cancellation_details and metadata.',
          );
        }
        if (b.cancel_at_period_end !== undefined)
          sub.cancel_at_period_end = b.cancel_at_period_end === 'true';
        if (Array.isArray(b.items)) {
          const it = (b.items as Obj[])[0]!;
          const item = ((sub.items as Obj).data as Obj[])[0]!;
          if (it.id !== item.id) {
            return this.error(res, 400, 'invalid_request_error', 'No such subscription item.');
          }
          const pd = it.price_data as Obj;
          const old = Number((item.price as Obj).unit_amount);
          item.price = {
            id: stripeId('price'),
            product: pd.product,
            unit_amount: Number(pd.unit_amount),
            currency: pd.currency,
            recurring: pd.recurring,
          };
          // the difference waits for the next invoice (create_prorations): kept simple, half a period
          if (b.proration_behavior === 'create_prorations') {
            sub.pendingProration = Math.round((Number(pd.unit_amount) - old) / 2);
          }
        }
        if (b.metadata) sub.metadata = { ...(sub.metadata as Obj), ...(b.metadata as Obj) };
        return answer(200, this.subscriptionView(sub.id as string));
      }
      return answer(200, this.subscriptionView(sub.id as string));
    }

    if (path === '/v1/refunds' && method === 'POST') {
      const b = body ?? {};
      const ch = this.charges.get(b.charge as string);
      if (!ch)
        return this.error(res, 400, 'invalid_request_error', 'No such charge.', 'resource_missing');
      const left = Number(ch.amount) - Number(ch.amount_refunded);
      const amount = b.amount !== undefined ? Number(b.amount) : left;
      if (amount > left) {
        return this.error(
          res,
          400,
          'invalid_request_error',
          'Refund amount is greater than unrefunded amount on charge.',
          'amount_too_large',
        );
      }
      ch.amount_refunded = Number(ch.amount_refunded) + amount;
      const r: Obj = {
        id: stripeId('re'),
        object: 'refund',
        status: 'pending',
        amount,
        charge: ch.id,
        currency: ch.currency,
        reason: b.reason ?? null,
        metadata: b.metadata ?? {},
      };
      this.refunds.set(r.id as string, r);
      return answer(200, r);
    }
    return notFound();
  }
}

/** The API settings that point the app at a fake Stripe. */
export function stripeSettings(fake: FakeStripe): Record<string, string> {
  return {
    STRIPE_API_BASE_URL: fake.baseUrl,
    OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
  };
}
