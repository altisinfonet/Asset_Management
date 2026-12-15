import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small fake Razorpay API for the payment e2e tests (ED-85: recurring payments, NOT Razorpay Subscriptions). Its
 * answers are the RECORDED SHAPES of Razorpay's API reference (razorpay.com/docs/api: customers, orders with a
 * `token` object, payments, `POST /v1/payments/create/recurring`, customers' tokens, refunds; the error body
 * `{ error: { code: 'BAD_REQUEST_ERROR', description, field } }`), ids and amounts made up. HTTP Basic authentication
 * with this instance's key id and secret (401 otherwise). The key id, key secret and webhook secret are generated at
 * run time: nothing realistic-looking is in the repository.
 *
 * The tests drive what Razorpay does on its side: `pay(orderId)` (Checkout succeeded: a captured payment with a
 * confirmed token for an order that asked for one, and the handler's three values with a real signature),
 * `settle(paymentId, status)` (a subsequent payment debited or failed after the pre-debit notification), and
 * `webhook(event, entities)` (a signed event body as Razorpay posts it). Never calls Razorpay.
 */

type Obj = Record<string, unknown>;

const nowS = () => Math.floor(Date.now() / 1000);
const rid = (prefix: string) => `${prefix}_${randomBytes(7).toString('hex').slice(0, 14)}`;

export class FakeRazorpay {
  readonly keyId = `rzp_test_${randomBytes(7).toString('hex')}`;
  readonly keySecret = randomBytes(16).toString('hex');
  readonly webhookSecret = randomBytes(16).toString('hex');
  readonly customers = new Map<string, Obj>();
  readonly orders = new Map<string, Obj>();
  readonly payments = new Map<string, Obj>();
  readonly tokens = new Map<string, Obj>();
  readonly refunds = new Map<string, Obj>();
  /** Every request, for assertions (method and path). */
  readonly requests: Array<{ method: string; path: string; body: Obj | null }> = [];
  /** The next N requests answer this status (a 5xx: retries; a 4xx: refused). */
  failNext: { status: number; count: number } | null = null;
  /** A recurring payment request answers this (a 4xx: Razorpay refused it). */
  failRecurring: { status: number; description: string } | null = null;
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

  /** Razorpay Checkout succeeded for an order: a captured payment (and a confirmed token when the order asked for one). */
  pay(
    orderId: string,
    opts: { method?: 'card' | 'upi'; amount?: number; international?: boolean } = {},
  ) {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`fake Razorpay: no order ${orderId}`);
    const method = opts.method ?? (order.method === 'upi' ? 'upi' : 'card');
    let tokenId: string | null = null;
    if (order.token) {
      tokenId = rid('token');
      this.tokens.set(tokenId, {
        id: tokenId,
        entity: 'token',
        method,
        customer_id: order.customer_id,
        recurring: true,
        recurring_details: { status: 'confirmed', failure_reason: null },
        max_amount: (order.token as Obj).max_amount,
        created_at: nowS(),
      });
    }
    const payment = {
      id: rid('pay'),
      entity: 'payment',
      amount: opts.amount ?? order.amount,
      currency: order.currency,
      status: 'captured',
      order_id: orderId,
      invoice_id: null,
      international: opts.international ?? false,
      method,
      amount_refunded: 0,
      refund_status: null,
      captured: true,
      description: null,
      card:
        method === 'card'
          ? {
              last4: '1111',
              network: 'Visa',
              type: 'credit',
              international: opts.international ?? false,
            }
          : null,
      vpa: method === 'upi' ? 'success@razorpay' : null,
      email: 'payer@example.org',
      contact: '+919000090000',
      customer_id: order.customer_id ?? null,
      token_id: tokenId,
      recurring: Boolean(order.token),
      notes: order.notes ?? {},
      error_code: null,
      error_description: null,
      created_at: nowS(),
    };
    this.payments.set(payment.id, payment);
    order.status = 'paid';
    order.amount_paid = payment.amount;
    return {
      razorpay_payment_id: payment.id,
      razorpay_order_id: orderId,
      razorpay_signature: signOrder(orderId, payment.id, this.keySecret),
    };
  }

  /** A subsequent payment is debited (`captured`) or fails after the pre-debit notification. */
  settle(paymentId: string, status: 'captured' | 'failed'): Obj {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`fake Razorpay: no payment ${paymentId}`);
    p.status = status;
    if (status === 'failed') {
      p.error_code = 'BAD_REQUEST_ERROR';
      p.error_description = 'Payment failed due to insufficient balance';
    } else {
      const order = this.orders.get(p.order_id as string);
      if (order) order.status = 'paid';
    }
    return p;
  }

  /** A signed webhook as Razorpay posts it (`X-Razorpay-Signature`, `X-Razorpay-Event-Id`). */
  webhook(event: string, entities: Obj, opts: { eventId?: string; secret?: string } = {}) {
    const body = JSON.stringify({
      entity: 'event',
      account_id: 'acc_FakeAccount01',
      event,
      contains: Object.keys(entities),
      payload: Object.fromEntries(Object.entries(entities).map(([k, v]) => [k, { entity: v }])),
      created_at: nowS(),
    });
    return {
      body,
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': createHmac('sha256', opts.secret ?? this.webhookSecret)
          .update(body)
          .digest('hex'),
        'x-razorpay-event-id': opts.eventId ?? rid('evt'),
      },
    };
  }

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
    this.requests.push({ method, path, body });
    const send = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const badRequest = (description: string, field?: string) =>
      send(400, { error: { code: 'BAD_REQUEST_ERROR', description, ...(field ? { field } : {}) } });
    const expected = `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`;
    if (req.headers.authorization !== expected) {
      return send(401, {
        error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' },
      });
    }
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      const status = this.failNext.status;
      if (this.failNext.count === 0) this.failNext = null;
      return send(status, {
        error: { code: 'SERVER_ERROR', description: 'The server encountered an error.' },
      });
    }
    let m: RegExpExecArray | null;
    if (method === 'POST' && path === '/v1/customers') {
      const existing = [...this.customers.values()].find(
        (c) => body?.email && c.email === body.email,
      );
      if (existing && body?.fail_existing === '0') return send(200, existing);
      const c = {
        id: rid('cust'),
        entity: 'customer',
        name: body?.name,
        email: body?.email ?? null,
        contact: body?.contact ?? null,
        gstin: null,
        notes: body?.notes ?? {},
        created_at: nowS(),
      };
      this.customers.set(c.id, c);
      return send(200, c);
    }
    if (method === 'POST' && path === '/v1/orders') {
      if (!Number.isInteger(body?.amount) || (body!.amount as number) < 100) {
        return badRequest('The amount must be atleast INR 1.00', 'amount');
      }
      const token = body?.token as Obj | undefined;
      // recorded from test mode (2026-12-14): a card mandate needs the customer's contact number
      const customer = this.customers.get(String(body?.customer_id));
      if (token && body?.method !== 'upi' && !customer?.contact) {
        return badRequest('The contact field is required for recurring links', 'contact');
      }
      if (
        token &&
        (!Number.isInteger(token.max_amount) ||
          (token.max_amount as number) < (body!.amount as number))
      ) {
        return badRequest(
          'The order amount cannot be greater than the token max amount',
          'token.max_amount',
        );
      }
      const o = {
        id: rid('order'),
        entity: 'order',
        amount: body!.amount,
        amount_paid: 0,
        amount_due: body!.amount,
        currency: body?.currency ?? 'INR',
        receipt: body?.receipt ?? null,
        offer_id: null,
        status: 'created',
        attempts: 0,
        notes: body?.notes ?? {},
        customer_id: body?.customer_id ?? null,
        method: body?.method ?? null,
        token: token ?? null,
        payment_capture: body?.payment_capture ?? null,
        created_at: nowS(),
      };
      this.orders.set(o.id, o);
      return send(200, o);
    }
    if (method === 'GET' && path === '/v1/orders') {
      const items = [...this.orders.values()].slice(-Number(url.searchParams.get('count') ?? 10));
      return send(200, { entity: 'collection', count: items.length, items });
    }
    if (method === 'GET' && (m = /^\/v1\/orders\/([^/]+)\/payments$/.exec(path))) {
      const items = [...this.payments.values()].filter((p) => p.order_id === m![1]);
      return send(200, { entity: 'collection', count: items.length, items });
    }
    if (method === 'GET' && (m = /^\/v1\/orders\/([^/]+)$/.exec(path))) {
      const o = this.orders.get(m[1]!);
      return o ? send(200, o) : badRequest('The id provided does not exist', 'id');
    }
    if (method === 'POST' && path === '/v1/payments/create/recurring') {
      if (this.failRecurring) {
        const f = this.failRecurring;
        return send(f.status, { error: { code: 'BAD_REQUEST_ERROR', description: f.description } });
      }
      const order = this.orders.get(String(body?.order_id));
      const token = this.tokens.get(String(body?.token));
      if (!order) return badRequest('The id provided does not exist', 'order_id');
      if (!token || token.customer_id !== body?.customer_id)
        return badRequest('The token is invalid', 'token');
      if ((token.recurring_details as Obj).status !== 'confirmed')
        return badRequest('The token is not confirmed', 'token');
      if (body?.amount !== order.amount)
        return badRequest('The amount does not match the order', 'amount');
      if ((body?.amount as number) > (token.max_amount as number)) {
        return badRequest('Amount exceeds maximum amount allowed', 'amount');
      }
      const p = {
        id: rid('pay'),
        entity: 'payment',
        amount: order.amount,
        currency: order.currency,
        status: 'created',
        order_id: order.id,
        method: token.method,
        customer_id: body?.customer_id,
        token_id: token.id,
        recurring: true,
        card: token.method === 'card' ? { last4: '1111', network: 'Visa' } : null,
        notes: body?.notes ?? {},
        error_code: null,
        error_description: null,
        created_at: nowS(),
      };
      this.payments.set(p.id, p);
      order.status = 'attempted';
      return send(200, {
        razorpay_payment_id: p.id,
        razorpay_order_id: order.id,
        razorpay_signature: signOrder(order.id as string, p.id, this.keySecret),
      });
    }
    if (method === 'POST' && (m = /^\/v1\/payments\/([^/]+)\/refund$/.exec(path))) {
      const p = this.payments.get(m[1]!);
      if (!p) return badRequest('The id provided does not exist', 'id');
      if (this.refunds.has(p.id as string))
        return badRequest('The payment has been fully refunded already');
      const r = {
        id: rid('rfnd'),
        entity: 'refund',
        amount: body?.amount ?? p.amount,
        currency: p.currency,
        payment_id: p.id,
        notes: body?.notes ?? {},
        receipt: null,
        acquirer_data: { arn: null },
        created_at: nowS(),
        batch_id: null,
        status: 'processed',
        speed_processed: 'normal',
        speed_requested: body?.speed ?? 'normal',
      };
      this.refunds.set(p.id as string, r);
      p.amount_refunded = r.amount;
      p.refund_status = 'full';
      return send(200, r);
    }
    if (method === 'GET' && (m = /^\/v1\/payments\/([^/]+)$/.exec(path))) {
      const p = this.payments.get(m[1]!);
      return p ? send(200, p) : badRequest('The id provided does not exist', 'id');
    }
    if ((m = /^\/v1\/customers\/([^/]+)\/tokens\/([^/]+)(\/cancel)?$/.exec(path))) {
      const t = this.tokens.get(m[2]!);
      if (!t || t.customer_id !== m[1]) return badRequest('The id provided does not exist', 'id');
      if (method === 'GET' && !m[3]) return send(200, t);
      if (method === 'DELETE' && !m[3]) {
        (t.recurring_details as Obj).status = 'cancelled';
        return send(200, { deleted: true });
      }
      if (method === 'PUT' && m[3]) {
        (t.recurring_details as Obj).status = 'cancelled';
        return send(200, { status: 'cancellation_initiated' });
      }
    }
    send(404, { message: 'no Route matched with those values' });
  }
}

/** Razorpay Checkout's signature of an order payment: HMAC-SHA256 of `order_id|payment_id` under the key secret. */
export function signOrder(orderId: string, paymentId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

/** The api settings of a server whose Razorpay providers call this fake (the provider itself is added in the console). */
export function razorpaySettings(fake: FakeRazorpay): Record<string, string> {
  return {
    RAZORPAY_API_BASE_URL: fake.baseUrl,
    OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
  };
}
