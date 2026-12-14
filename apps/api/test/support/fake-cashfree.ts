import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small fake Cashfree Subscriptions API for the payment e2e tests (ED-85, 0.7.1). Its answers are the RECORDED
 * SHAPES of Cashfree's API reference (cashfree.com/docs/api-reference/payments/latest/subscription, version
 * 2025-01-01: create and fetch a subscription, fetch a payment, raise a charge `POST /pg/subscriptions/pay`, manage
 * (CANCEL), create a refund; the error body `{ message, code, type }`), ids and amounts made up. Authenticated by
 * `x-client-id` / `x-client-secret` (401 otherwise) and `x-api-version` (400 without). The app id and secret key are
 * generated at run time: nothing realistic-looking is in the repository.
 *
 * The tests drive what Cashfree does on its side: `authorize(subscriptionId)` (the customer paid and approved the
 * mandate on Cashfree's hosted checkout: the authorisation payment SUCCESS, the subscription ACTIVE),
 * `settle(subscriptionId, paymentId, status)` (a charge debited or failed after the pre-debit notification) and
 * `webhook(type, data)` (a signed event as Cashfree posts it). Never calls Cashfree.
 */

type Obj = Record<string, unknown>;

const digits = () => String(Math.floor(10_000_000 + Math.random() * 89_999_999));

export class FakeCashfree {
  readonly appId = `TEST${randomBytes(10).toString('hex')}`;
  readonly secretKey = `cfsk_ma_test_${randomBytes(16).toString('hex')}`;
  readonly subscriptions = new Map<string, Obj>();
  /** Payments by `<subscription id>:<payment id>`. */
  readonly payments = new Map<string, Obj>();
  readonly refunds = new Map<string, Obj>();
  /** Every request, for assertions (method, path, body). */
  readonly requests: Array<{ method: string; path: string; body: Obj | null; headers: Obj }> = [];
  /** The next N requests answer this status (a 5xx: retries; a 4xx: refused). */
  failNext: { status: number; count: number } | null = null;
  /** A charge request answers this (a 4xx: Cashfree refused it). */
  failCharge: { status: number; message: string } | null = null;
  private server: Server | null = null;
  port = 0;

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}/pg`;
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

  /**
   * The customer authorised the mandate on the hosted checkout: the authorisation payment (the first payment, its
   * amount kept) SUCCESS, the subscription ACTIVE (or BANK_APPROVAL_PENDING). `amount` overrides what was charged.
   */
  authorize(
    subscriptionId: string,
    opts: {
      group?: 'card' | 'upi';
      amount?: number;
      status?: 'SUCCESS' | 'FAILED';
      bankPending?: boolean;
    } = {},
  ): Obj {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) throw new Error(`fake Cashfree: no subscription ${subscriptionId}`);
    const auth = sub.authorization_details as Obj;
    const paymentId = `ab-SUBV2${randomBytes(6).toString('hex')}-1`;
    const group = opts.group ?? 'card';
    const ok = (opts.status ?? 'SUCCESS') === 'SUCCESS';
    Object.assign(auth, {
      authorization_status: ok ? 'ACTIVE' : 'FAILED',
      authorization_time: new Date().toISOString(),
      payment_id: paymentId,
      payment_group: group,
      payment_method:
        group === 'card'
          ? { card: { channel: 'link', card_number: 'XXXXXXXXXXXX1111', card_network: 'VISA' } }
          : { upi: { channel: 'link', upi_id: 'success@upi' } },
    });
    sub.subscription_status = ok
      ? opts.bankPending
        ? 'BANK_APPROVAL_PENDING'
        : 'ACTIVE'
      : 'INITIALIZED';
    const payment = {
      cf_payment_id: digits(),
      cf_txn_id: digits(),
      cf_order_id: digits(),
      cf_subscription_id: sub.cf_subscription_id,
      payment_id: paymentId,
      subscription_id: subscriptionId,
      payment_type: 'AUTH',
      payment_amount: opts.amount ?? auth.authorization_amount,
      payment_currency: (sub.plan_details as Obj).plan_currency,
      payment_schedule_date: '',
      payment_initiated_date: new Date().toISOString(),
      payment_remarks: 'auth payment',
      retry_attempts: 0,
      failure_details: { failure_reason: ok ? '' : 'DEBIT HAS BEEN FAILED' },
      payment_status: opts.status ?? 'SUCCESS',
    };
    this.payments.set(`${subscriptionId}:${paymentId}`, payment);
    return payment;
  }

  /** A charge is debited (`SUCCESS`) or fails after the pre-debit notification. */
  settle(subscriptionId: string, paymentId: string, status: 'SUCCESS' | 'FAILED'): Obj {
    const p = this.payments.get(`${subscriptionId}:${paymentId}`);
    if (!p) throw new Error(`fake Cashfree: no payment ${subscriptionId}:${paymentId}`);
    p.payment_status = status;
    p.failure_details = {
      failure_reason: status === 'FAILED' ? 'Insufficient funds in account' : '',
    };
    return p;
  }

  /** A signed webhook as Cashfree posts it: `x-webhook-signature` = base64 HMAC-SHA256(timestamp + body). */
  webhook(type: string, data: Obj, at = Date.now()) {
    const body = JSON.stringify({ data, event_time: new Date(at).toISOString(), type });
    const timestamp = String(at);
    return {
      body,
      headers: {
        'content-type': 'application/json',
        'x-webhook-timestamp': timestamp,
        'x-webhook-signature': createHmac('sha256', this.secretKey)
          .update(timestamp + body)
          .digest('base64'),
        'x-webhook-version': '2025-01-01',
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
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    this.requests.push({ method, path, body, headers: { ...req.headers } });
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    const error = (status: number, message: string, code = 'request_failed') =>
      send(status, { message, code, type: 'invalid_request_error' });
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count -= 1;
      return error(this.failNext.status, 'injected failure', 'internal_error');
    }
    if (
      req.headers['x-client-id'] !== this.appId ||
      req.headers['x-client-secret'] !== this.secretKey
    ) {
      return error(401, 'authentication Failed', 'request_failed');
    }
    if (!req.headers['x-api-version']) return error(400, 'x-api-version is missing in the request');
    let m: RegExpExecArray | null;

    if (method === 'POST' && path === '/pg/subscriptions') {
      const id = body?.subscription_id as string;
      if (this.subscriptions.has(id)) return error(409, 'subscription_id already exists');
      const plan = (body?.plan_details ?? {}) as Obj;
      const auth = (body?.authorization_details ?? {}) as Obj;
      const sub = {
        cf_subscription_id: digits(),
        subscription_id: id,
        subscription_status: 'INITIALIZED',
        subscription_session_id: `subs_session_${randomBytes(12).toString('hex')}`,
        subscription_expiry_time: body?.subscription_expiry_time,
        subscription_first_charge_time: null,
        subscription_meta: body?.subscription_meta ?? null,
        subscription_tags: body?.subscription_tags ?? null,
        next_schedule_date: null,
        customer_details: body?.customer_details,
        plan_details: {
          plan_id: `plan_${randomBytes(4).toString('hex')}`,
          plan_name: plan.plan_name,
          plan_type: plan.plan_type,
          plan_max_cycles: 0,
          plan_recurring_amount: 0,
          plan_max_amount: plan.plan_max_amount,
          plan_interval_type: '',
          plan_intervals: 0,
          plan_currency: plan.plan_currency ?? 'INR',
          plan_note: plan.plan_note ?? '',
          plan_status: '',
        },
        authorization_details: {
          authorization_amount: auth.authorization_amount,
          authorization_amount_refund: auth.authorization_amount_refund,
          authorization_reference: '',
          authorization_time: '',
          authorization_status: 'INITIALIZED',
          payment_id: null,
          payment_group: null,
          payment_method: null,
        },
      };
      this.subscriptions.set(id, sub);
      return send(200, sub);
    }
    if (method === 'POST' && path === '/pg/subscriptions/pay') {
      if (this.failCharge) return error(this.failCharge.status, this.failCharge.message);
      const sub = this.subscriptions.get(body?.subscription_id as string);
      if (!sub) return error(404, 'subscription not found', 'subscription_not_found');
      if (sub.subscription_status !== 'ACTIVE') return error(400, 'subscription is not active');
      const max = (sub.plan_details as Obj).plan_max_amount as number;
      if ((body?.payment_amount as number) > max) {
        return error(400, 'payment_amount should be less than or equal to plan_max_amount');
      }
      const key = `${sub.subscription_id}:${body?.payment_id}`;
      if (this.payments.has(key)) return error(409, 'payment_id already exists');
      const p = {
        cf_payment_id: digits(),
        cf_subscription_id: sub.cf_subscription_id,
        payment_id: body?.payment_id,
        subscription_id: sub.subscription_id,
        payment_type: 'CHARGE',
        payment_amount: body?.payment_amount,
        payment_currency: (sub.plan_details as Obj).plan_currency,
        payment_schedule_date: body?.payment_schedule_date,
        payment_initiated_date: new Date().toISOString(),
        payment_remarks: body?.payment_remarks ?? '',
        retry_attempts: 0,
        failure_details: { failure_reason: '' },
        payment_status: 'INITIALIZED',
        payment_tags: body?.payment_tags ?? null,
      };
      this.payments.set(key, p);
      return send(200, { ...p, action: null, channel: null, data: null, payment_method: null });
    }
    if (method === 'GET' && (m = /^\/pg\/subscriptions\/([^/]+)\/payments\/([^/]+)$/.exec(path))) {
      const p = this.payments.get(`${decodeURIComponent(m[1]!)}:${decodeURIComponent(m[2]!)}`);
      if (!p) return error(404, 'payment not found', 'payment_not_found');
      const sub = this.subscriptions.get(p.subscription_id as string)!;
      return send(200, { ...p, authorization_details: sub.authorization_details });
    }
    if (method === 'POST' && (m = /^\/pg\/subscriptions\/([^/]+)\/manage$/.exec(path))) {
      const sub = this.subscriptions.get(decodeURIComponent(m[1]!));
      if (!sub) return error(404, 'subscription not found', 'subscription_not_found');
      if (body?.action !== 'CANCEL') return error(400, 'action not supported for ON_DEMAND');
      sub.subscription_status = 'CANCELLED';
      return send(200, sub);
    }
    if (method === 'POST' && (m = /^\/pg\/subscriptions\/([^/]+)\/refunds$/.exec(path))) {
      const sub = decodeURIComponent(m[1]!);
      const p = this.payments.get(`${sub}:${body?.payment_id}`);
      if (!p || p.payment_status !== 'SUCCESS') return error(400, 'payment is not refundable');
      const r = {
        payment_id: p.payment_id,
        cf_payment_id: p.cf_payment_id,
        refund_id: body?.refund_id,
        cf_refund_id: `SUB_${randomBytes(6).toString('hex')}`,
        refund_amount: body?.refund_amount,
        refund_note: body?.refund_note ?? '',
        refund_speed: body?.refund_speed ?? 'STANDARD',
        refund_status: 'SUCCESS',
      };
      this.refunds.set(body?.refund_id as string, r);
      return send(200, r);
    }
    if (method === 'GET' && (m = /^\/pg\/subscriptions\/([^/]+)$/.exec(path))) {
      const sub = this.subscriptions.get(decodeURIComponent(m[1]!));
      return sub ? send(200, sub) : error(404, 'subscription not found', 'subscription_not_found');
    }
    error(404, 'Not Found');
  }
}

/** The api settings of a server whose Cashfree providers call this fake (the provider itself is added in the console). */
export function cashfreeSettings(fake: FakeCashfree): Record<string, string> {
  return {
    CASHFREE_API_BASE_URL: fake.baseUrl,
    OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
  };
}
