import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { signatureHeader } from '../../src/billing/paddle/signatures.js';

/**
 * A small fake Paddle Billing API for the payment e2e tests (ED-89). Its answers are the SHAPES of Paddle's API
 * reference (developer.paddle.com/api-reference, API version 1, read 2026-12-16): every entity wrapped in
 * `{ data, meta: { request_id } }`, errors `{ error: { type, code, detail, documentation_url }, meta }`; create and
 * fetch a transaction (`include=address`), its invoice link (completed only) and the PDF behind it, fetch, cancel and
 * update a subscription, create an adjustment (a refund: `pending_approval`), list, fetch and create products, list
 * event types. Ids are Paddle-shaped (`txn_` + 26 lowercase letters and digits) and amounts strings in the lowest
 * denomination; the values are made up. Authenticated by `Authorization: Bearer <API key>` (401 `invalid_token`
 * otherwise). The API key, client-side token and notification secret are generated at run time: nothing
 * realistic-looking is in the repository.
 *
 * The tests drive what Paddle does on its side: `complete(txn)` (the customer paid in Paddle's overlay: the transaction
 * `completed` with the customer's address, a captured card payment, an invoice number, and the subscription Paddle
 * creates for the recurring item), `renew(sub)` (Paddle billed the next period: a `subscription_recurring`
 * transaction, `completed`), `setStatus(sub, status)` (past due, cancelled, paused), `approve(adj)` and
 * `webhook(type, data)` (a signed event as Paddle posts it). Never calls Paddle.
 */

type Obj = Record<string, unknown>;

const id26 = () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (const b of randomBytes(26)) out += alphabet[b % alphabet.length];
  return out;
};
export const paddleId = (prefix: string) => `${prefix}_${id26()}`;

export class FakePaddle {
  readonly apiKey = `pdl_sdbx_apikey_${id26()}_${randomBytes(11).toString('hex')}`;
  readonly clientToken = `test_${randomBytes(14).toString('hex')}`;
  readonly webhookSecret = `pdl_ntfset_${id26()}_${randomBytes(16).toString('hex')}`;
  readonly transactions = new Map<string, Obj>();
  readonly subscriptions = new Map<string, Obj>();
  readonly adjustments = new Map<string, Obj>();
  readonly products = new Map<string, Obj>();
  /** Every request, for assertions (method, path, body). */
  readonly requests: Array<{ method: string; path: string; body: Obj | null; headers: Obj }> = [];
  /** The next N requests answer this status (a 5xx: retries; a 4xx: refused). */
  failNext: { status: number; count: number } | null = null;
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

  /** The billing period after `start` for the item's billing cycle. */
  private periodAfter(
    start: Date,
    cycle: Obj | null | undefined,
  ): { starts_at: string; ends_at: string } {
    const end = new Date(start);
    if ((cycle?.interval as string) === 'year') end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    return { starts_at: start.toISOString(), ends_at: end.toISOString() };
  }

  private totals(subtotal: number, currency: string, taxRate: number) {
    const tax = Math.round(subtotal * taxRate);
    return {
      subtotal: String(subtotal),
      discount: '0',
      tax: String(tax),
      total: String(subtotal + tax),
      credit: '0',
      balance: String(subtotal + tax),
      grand_total: String(subtotal + tax),
      fee: null,
      earnings: null,
      currency_code: currency,
    };
  }

  /**
   * The customer paid in Paddle's checkout: the transaction `completed` (or only `paid`), the customer and the address
   * (its `country_code`), a captured card, an invoice number; Paddle creates the subscription of the recurring item
   * (unless `noSubscription`: the transaction answered before Paddle linked it).
   */
  complete(
    txnId: string,
    opts: {
      country?: string;
      taxRate?: number;
      status?: 'completed' | 'paid';
      noSubscription?: boolean;
      card?: { type: string; last4: string };
    } = {},
  ): { transaction: Obj; subscription: Obj | null } {
    const tx = this.transactions.get(txnId);
    if (!tx) throw new Error(`fake Paddle: no transaction ${txnId}`);
    const item = (tx.items as Obj[])[0]!;
    const price = item.price as Obj;
    const subtotal = Number((price.unit_price as Obj).amount);
    const currency = tx.currency_code as string;
    const customerId = paddleId('ctm');
    const addressId = paddleId('add');
    const now = new Date();
    const period = this.periodAfter(now, price.billing_cycle as Obj);
    Object.assign(tx, {
      status: opts.status ?? 'completed',
      customer_id: customerId,
      address_id: addressId,
      address: {
        id: addressId,
        customer_id: customerId,
        country_code: opts.country ?? 'US',
        postal_code: '10001',
        status: 'active',
      },
      invoice_number: `${now.getUTCFullYear()}-${String(this.transactions.size).padStart(5, '0')}`,
      billed_at: now.toISOString(),
      billing_period: period,
      details: {
        ...(tx.details as Obj),
        totals: this.totals(subtotal, currency, opts.taxRate ?? 0.2),
      },
      payments: [
        {
          payment_attempt_id: randomBytes(8).toString('hex'),
          status: 'captured',
          error_code: null,
          method_details: {
            type: 'card',
            card: {
              type: opts.card?.type ?? 'visa',
              last4: opts.card?.last4 ?? '4242',
              expiry_month: 1,
              expiry_year: 2030,
              cardholder_name: 'Test Customer',
            },
          },
          created_at: now.toISOString(),
          captured_at: now.toISOString(),
        },
      ],
    });
    if (opts.noSubscription) return { transaction: tx, subscription: null };
    const sub: Obj = {
      id: paddleId('sub'),
      status: 'active',
      customer_id: customerId,
      address_id: addressId,
      currency_code: currency,
      created_at: now.toISOString(),
      started_at: now.toISOString(),
      first_billed_at: now.toISOString(),
      next_billed_at: period.ends_at,
      paused_at: null,
      canceled_at: null,
      collection_mode: 'automatic',
      current_billing_period: period,
      billing_cycle: price.billing_cycle,
      scheduled_change: null,
      items: [
        {
          status: 'active',
          quantity: 1,
          recurring: true,
          price: { ...price, id: paddleId('pri'), type: 'custom' },
        },
      ],
      custom_data: tx.custom_data,
      management_urls: {
        update_payment_method: `https://sandbox-buy.paddle.com/subscription/update?token=${randomBytes(8).toString('hex')}`,
        cancel: `https://sandbox-buy.paddle.com/subscription/cancel?token=${randomBytes(8).toString('hex')}`,
      },
    };
    this.subscriptions.set(sub.id as string, sub);
    tx.subscription_id = sub.id;
    return { transaction: tx, subscription: sub };
  }

  /** Paddle billed the next period of a subscription: a `subscription_recurring` transaction (completed or past due). */
  renew(subId: string, opts: { status?: 'completed' | 'past_due'; taxRate?: number } = {}): Obj {
    const sub = this.subscriptions.get(subId);
    if (!sub) throw new Error(`fake Paddle: no subscription ${subId}`);
    const item = (sub.items as Obj[])[0]!;
    const price = item.price as Obj;
    const subtotal = Number((price.unit_price as Obj).amount);
    const currency = sub.currency_code as string;
    const prev = sub.current_billing_period as { ends_at: string };
    const period = this.periodAfter(new Date(prev.ends_at), price.billing_cycle as Obj);
    const ok = (opts.status ?? 'completed') === 'completed';
    const tx: Obj = {
      id: paddleId('txn'),
      status: ok ? 'completed' : 'past_due',
      customer_id: sub.customer_id,
      address_id: sub.address_id,
      address: { id: sub.address_id, country_code: 'US' },
      subscription_id: subId,
      invoice_number: ok ? `R-${String(this.transactions.size).padStart(5, '0')}` : null,
      origin: 'subscription_recurring',
      collection_mode: 'automatic',
      currency_code: currency,
      custom_data: sub.custom_data,
      billing_period: period,
      items: [{ price, quantity: 1 }],
      details: {
        totals: this.totals(subtotal, currency, opts.taxRate ?? 0.2),
        line_items: [{ id: paddleId('txnitm'), price_id: price.id, quantity: 1 }],
      },
      payments: [
        {
          status: ok ? 'captured' : 'error',
          error_code: ok ? null : 'declined',
          method_details: { type: 'card', card: { type: 'visa', last4: '4242' } },
        },
      ],
      checkout: null,
    };
    this.transactions.set(tx.id as string, tx);
    if (ok) {
      sub.current_billing_period = period;
      sub.next_billed_at = period.ends_at;
      sub.status = 'active';
    } else {
      sub.status = 'past_due';
    }
    return tx;
  }

  setStatus(subId: string, status: 'active' | 'past_due' | 'paused' | 'canceled'): Obj {
    const sub = this.subscriptions.get(subId);
    if (!sub) throw new Error(`fake Paddle: no subscription ${subId}`);
    sub.status = status;
    if (status === 'canceled') {
      sub.canceled_at = new Date().toISOString();
      sub.current_billing_period = null;
      sub.scheduled_change = null;
    }
    return sub;
  }

  approve(adjId: string, status: 'approved' | 'rejected' = 'approved'): Obj {
    const adj = this.adjustments.get(adjId);
    if (!adj) throw new Error(`fake Paddle: no adjustment ${adjId}`);
    adj.status = status;
    return adj;
  }

  /** A signed notification as Paddle posts it (`Paddle-Signature: ts=...;h1=...`); `ts` and the secret can be changed. */
  webhook(
    eventType: string,
    data: Obj,
    opts: { ts?: number; secret?: string; eventId?: string } = {},
  ): { body: string; headers: Record<string, string>; eventId: string } {
    const eventId = opts.eventId ?? paddleId('evt');
    const body = JSON.stringify({
      event_id: eventId,
      event_type: eventType,
      occurred_at: new Date().toISOString(),
      notification_id: paddleId('ntf'),
      data,
    });
    const ts = opts.ts ?? Date.now();
    return {
      body,
      eventId,
      headers: {
        'content-type': 'application/json',
        'paddle-signature': signatureHeader(opts.secret ?? this.webhookSecret, body, ts),
      },
    };
  }

  // ------------------------------------------------------------------------------------------ the API

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body: Obj | null = null;
    try {
      body = raw ? (JSON.parse(raw) as Obj) : null;
    } catch {
      body = null;
    }
    const url = new URL(req.url ?? '/', 'http://fake');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    this.requests.push({ method, path, body, headers: req.headers as Obj });
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data, meta: { request_id: randomBytes(8).toString('hex') } }));
    };
    const error = (status: number, code: string, detail: string) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            type: 'request_error',
            code,
            detail,
            documentation_url: `https://developer.paddle.com/errors/shared/${code}`,
          },
          meta: { request_id: randomBytes(8).toString('hex') },
        }),
      );
    };
    // the invoice PDF lives in Paddle's own storage: a plain GET of the temporary link
    let m: RegExpExecArray | null;
    if (method === 'GET' && (m = /^\/invoice-pdfs\/(txn_[a-z0-9]+)\.pdf$/.exec(path))) {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end(Buffer.from(`%PDF-1.4\n% fake Paddle invoice ${m[1]}\n%%EOF\n`, 'utf8'));
      return;
    }
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      const status = this.failNext.status;
      if (this.failNext.count === 0) this.failNext = null;
      return error(status, status >= 500 ? 'internal_error' : 'bad_request', 'Failure on purpose.');
    }
    if (req.headers.authorization !== `Bearer ${this.apiKey}`) {
      return error(401, 'invalid_token', 'Authentication token passed is invalid.');
    }
    if (method === 'GET' && path === '/event-types') {
      return send(200, [
        {
          name: 'transaction.completed',
          description: 'Occurs when a transaction is completed.',
          group: 'Transaction',
          available_versions: [1],
        },
      ]);
    }
    if (method === 'GET' && path === '/products') return send(200, [...this.products.values()]);
    if (method === 'POST' && path === '/products') {
      if (!body?.name || !body.tax_category) return error(400, 'bad_request', 'Invalid request.');
      const p = {
        id: paddleId('pro'),
        name: body.name,
        tax_category: body.tax_category,
        description: body.description ?? null,
        type: 'standard',
        status: 'active',
        custom_data: body.custom_data ?? null,
        created_at: new Date().toISOString(),
      };
      this.products.set(p.id, p);
      return send(201, p);
    }
    if (method === 'GET' && (m = /^\/products\/([a-z0-9_]+)$/.exec(path))) {
      const p = this.products.get(m[1]!);
      return p ? send(200, p) : error(404, 'not_found', `Entity ${m[1]} not found`);
    }
    if (method === 'POST' && path === '/transactions') {
      const items = Array.isArray(body?.items) ? (body!.items as Obj[]) : [];
      const price = items[0]?.price as Obj | undefined;
      const unit = price?.unit_price as Obj | undefined;
      if (
        !price ||
        !unit ||
        typeof unit.amount !== 'string' ||
        unit.currency_code !== body?.currency_code ||
        !price.description
      ) {
        return error(400, 'bad_request', 'Invalid request.');
      }
      if (!price.product_id && !(price.product as Obj | undefined)?.tax_category) {
        return error(400, 'bad_request', 'A non-catalog price needs a product.');
      }
      const id = paddleId('txn');
      const tx: Obj = {
        id,
        status: 'draft',
        customer_id: null,
        address_id: null,
        business_id: null,
        custom_data: body?.custom_data ?? null,
        origin: 'api',
        collection_mode: body?.collection_mode ?? 'automatic',
        subscription_id: null,
        invoice_id: null,
        invoice_number: null,
        billing_details: null,
        billing_period: null,
        currency_code: body?.currency_code,
        discount_id: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        billed_at: null,
        items: items.map((it) => ({
          price: { ...(it.price as Obj), id: paddleId('pri'), type: 'custom' },
          quantity: it.quantity ?? 1,
        })),
        details: {
          totals: this.totals(Number(unit.amount), body!.currency_code as string, 0),
          line_items: [{ id: paddleId('txnitm'), price_id: null, quantity: 1 }],
        },
        payments: [],
        checkout: { url: `https://example.test/pay?_ptxn=${id}` },
      };
      this.transactions.set(id, tx);
      return send(201, tx);
    }
    if (method === 'GET' && (m = /^\/transactions\/(txn_[a-z0-9]+)\/invoice$/.exec(path))) {
      const tx = this.transactions.get(m[1]!);
      if (!tx) return error(404, 'not_found', `Entity ${m[1]} not found`);
      if (tx.status !== 'completed')
        return error(400, 'transaction_status_not_completed', 'The transaction is not completed.');
      return send(200, { url: `${this.baseUrl}/invoice-pdfs/${tx.id}.pdf` });
    }
    if (method === 'GET' && (m = /^\/transactions\/(txn_[a-z0-9]+)$/.exec(path))) {
      const tx = this.transactions.get(m[1]!);
      if (!tx) return error(404, 'not_found', `Entity ${m[1]} not found`);
      const include = url.searchParams.get('include') ?? '';
      const { address, ...rest } = tx;
      return send(200, include.includes('address') ? { ...rest, address: address ?? null } : rest);
    }
    if ((m = /^\/subscriptions\/(sub_[a-z0-9]+)(\/cancel)?$/.exec(path))) {
      const sub = this.subscriptions.get(m[1]!);
      if (!sub) return error(404, 'not_found', `Entity ${m[1]} not found`);
      if (method === 'GET' && !m[2]) return send(200, sub);
      if (method === 'POST' && m[2]) {
        if (sub.status === 'canceled')
          return error(400, 'subscription_locked_canceled', 'The subscription is canceled.');
        if (body?.effective_from === 'immediately') {
          this.setStatus(sub.id as string, 'canceled');
        } else {
          const period = sub.current_billing_period as { ends_at: string } | null;
          sub.scheduled_change = {
            action: 'cancel',
            effective_at: period?.ends_at ?? new Date().toISOString(),
            resume_at: null,
          };
        }
        return send(200, sub);
      }
      if (method === 'PATCH' && !m[2]) {
        if (sub.status === 'past_due' && !(body && 'scheduled_change' in body)) {
          return error(400, 'subscription_update_when_past_due', 'The subscription is past due.');
        }
        if (body?.items) {
          if (!body.proration_billing_mode)
            return error(400, 'bad_request', 'proration_billing_mode is required.');
          const items = body.items as Obj[];
          const price = items[0]?.price as Obj | undefined;
          if (!price?.product_id)
            return error(
              400,
              'bad_request',
              'A non-catalog price on a subscription needs product_id.',
            );
          sub.items = items.map((it) => ({
            status: 'active',
            quantity: it.quantity ?? 1,
            recurring: true,
            price: { ...(it.price as Obj), id: paddleId('pri'), type: 'custom' },
          }));
        }
        if (body && 'scheduled_change' in body && body.scheduled_change === null)
          sub.scheduled_change = null;
        return send(200, sub);
      }
    }
    if (method === 'POST' && path === '/adjustments') {
      const tx = this.transactions.get(body?.transaction_id as string);
      if (!tx || body?.action !== 'refund' || !body.reason)
        return error(400, 'bad_request', 'Invalid request.');
      if (tx.status !== 'completed')
        return error(
          400,
          'transaction_status_not_completed',
          'Refunds need a completed transaction.',
        );
      if (body.type !== 'full' && !Array.isArray(body.items))
        return error(400, 'bad_request', 'A partial refund needs items.');
      const adj = {
        id: paddleId('adj'),
        action: 'refund',
        type: body.type ?? 'partial',
        transaction_id: tx.id,
        subscription_id: tx.subscription_id ?? null,
        customer_id: tx.customer_id,
        reason: body.reason,
        currency_code: tx.currency_code,
        status: 'pending_approval',
        items: body.items ?? [],
        created_at: new Date().toISOString(),
      };
      this.adjustments.set(adj.id, adj);
      return send(201, adj);
    }
    error(404, 'not_found', 'Not Found');
  }
}

/** The api settings of a server whose Paddle providers call this fake (the provider itself is added in the console). */
export function paddleSettings(fake: FakePaddle): Record<string, string> {
  return {
    PADDLE_API_BASE_URL: fake.baseUrl,
    OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
  };
}
