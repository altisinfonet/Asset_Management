import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small fake Razorpay API for the payment e2e tests (M6-BILL-01, ED-79). Its answers are RECORDED SHAPES: the
 * objects Razorpay's test mode returned for these calls (2026-12-10, through scripts/razorpay-live-test.mjs; ids,
 * names and amounts replaced), and Razorpay's published API reference (razorpay.com/docs/api): plans
 * (`{ id: plan_..., entity: 'plan', interval, period, item: { amount, currency, ... }, notes, created_at }`),
 * subscriptions (`{ id: sub_..., entity: 'subscription', plan_id, status, current_start, current_end, ended_at,
 * quantity, notes, charge_at, start_at, end_at, auth_attempts, total_count, paid_count, customer_notify, created_at,
 * short_url, has_scheduled_changes, source, remaining_count }`, unix seconds or null), invoices (a collection
 * `{ entity: 'collection', count, items }` of `{ id: inv_..., entity: 'invoice', subscription_id, payment_id, status,
 * amount, amount_paid, currency, date, issued_at, paid_at, billing_start, billing_end, short_url, notes: [] }`), the
 * error body `{ error: { code: 'BAD_REQUEST_ERROR', description, field } }` and the 404 of an unknown route. HTTP
 * Basic authentication with the configured key id and secret (401 otherwise).
 *
 * The tests drive what Razorpay would do on its side: `pay()` (Checkout succeeded: the subscription becomes active, a
 * paid invoice, and Razorpay's handler values with a real signature), `setStatus()` (a failed renewal, a halt, the end
 * of a cancelled subscription), and `webhook()` (a signed event body as Razorpay posts it). Never calls Razorpay.
 */

type Obj = Record<string, unknown>;

export const FAKE_KEY_ID = 'rzp_FAKEkeyForTests01';
export const FAKE_KEY_SECRET = 'fake-key-secret-for-tests-only';
export const FAKE_WEBHOOK_SECRET = 'fake-webhook-secret-for-tests-only';

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${randomBytes(7).toString('hex').slice(0, 14)}`;
const MONTH = 30 * 86_400;
const YEAR = 365 * 86_400;

export class FakeRazorpay {
  readonly plans = new Map<string, Obj>();
  readonly subscriptions = new Map<string, Obj>();
  readonly invoices = new Map<string, Obj>();
  /** Refunds by payment id (ED-81: the sweep of paid but unfinished sign-ups). */
  readonly refunds = new Map<string, Obj>();
  /** Every request, for assertions (method and path). */
  readonly requests: Array<{ method: string; path: string; body: Obj | null }> = [];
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

  /** A plan as `billing:razorpay-sync-plans` would have made it. */
  addPlan(period: 'monthly' | 'yearly', amount: number, currency = 'INR'): string {
    const plan = this.planObject(period, amount, currency, 'Test plan', {});
    this.plans.set(plan.id as string, plan);
    return plan.id as string;
  }

  private planObject(
    period: string,
    amount: number,
    currency: string,
    name: string,
    notes: Obj,
  ): Obj {
    const at = now();
    return {
      id: id('plan'),
      entity: 'plan',
      interval: 1,
      period,
      item: {
        id: id('item'),
        active: true,
        name,
        description: null,
        amount,
        unit_amount: amount,
        currency,
        type: 'plan',
        unit: null,
        tax_inclusive: false,
        hsn_code: null,
        sac_code: null,
        tax_rate: null,
        tax_id: null,
        tax_group_id: null,
        created_at: at,
        updated_at: at,
      },
      notes,
      created_at: at,
    };
  }

  /** Razorpay Checkout succeeded: the subscription is active and paid; Razorpay's three handler values. */
  pay(subscriptionId: string): {
    razorpay_payment_id: string;
    razorpay_subscription_id: string;
    razorpay_signature: string;
  } {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) throw new Error(`no subscription ${subscriptionId}`);
    const paymentId = id('pay');
    const plan = this.plans.get(sub.plan_id as string)!;
    const start = now();
    const end = start + (plan.period === 'yearly' ? YEAR : MONTH);
    Object.assign(sub, {
      status: 'active',
      current_start: start,
      current_end: end,
      charge_at: end,
      paid_count: (sub.paid_count as number) + 1,
      remaining_count: (sub.total_count as number) - (sub.paid_count as number) - 1,
      auth_attempts: 0,
    });
    this.addInvoice(sub, plan, paymentId, 'paid', start, end);
    return {
      razorpay_payment_id: paymentId,
      razorpay_subscription_id: subscriptionId,
      razorpay_signature: signCheckout(paymentId, subscriptionId),
    };
  }

  /** What happens on Razorpay's side: `pending` (a renewal failed), `halted`, `cancelled`, `completed`, `active`. */
  setStatus(subscriptionId: string, status: string, extra: Obj = {}): Obj {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) throw new Error(`no subscription ${subscriptionId}`);
    Object.assign(sub, { status, ...extra });
    if (status === 'cancelled' || status === 'completed') sub.ended_at = sub.ended_at ?? now();
    return sub;
  }

  /** A signed webhook as Razorpay posts it: the raw body and the headers. */
  webhook(
    event: string,
    subscriptionId: string,
    opts: { eventId?: string; createdAt?: number; secret?: string; payment?: Obj } = {},
  ): { body: string; headers: Record<string, string> } {
    const sub = this.subscriptions.get(subscriptionId) ?? { id: subscriptionId };
    const payload: Obj = { subscription: { entity: { ...sub } } };
    if (opts.payment) payload.payment = { entity: opts.payment };
    const body = JSON.stringify({
      entity: 'event',
      account_id: 'acc_FAKEaccount01',
      event,
      contains: Object.keys(payload),
      payload,
      created_at: opts.createdAt ?? now(),
    });
    return {
      body,
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': createHmac('sha256', opts.secret ?? FAKE_WEBHOOK_SECRET)
          .update(body)
          .digest('hex'),
        'x-razorpay-event-id': opts.eventId ?? id('evt'),
      },
    };
  }

  private addInvoice(
    sub: Obj,
    plan: Obj,
    paymentId: string | null,
    status: string,
    start: number,
    end: number,
  ) {
    const amount = (plan.item as Obj).amount as number;
    const inv: Obj = {
      id: id('inv'),
      entity: 'invoice',
      receipt: null,
      invoice_number: null,
      customer_id: null,
      order_id: id('order'),
      subscription_id: sub.id,
      payment_id: paymentId,
      status,
      issued_at: start,
      paid_at: status === 'paid' ? start : null,
      date: start,
      amount,
      amount_paid: status === 'paid' ? amount : 0,
      amount_due: status === 'paid' ? 0 : amount,
      currency: (plan.item as Obj).currency,
      notes: [],
      short_url: `https://rzp.io/i/${(sub.id as string).slice(4, 12)}`,
      billing_start: start,
      billing_end: end,
      type: 'invoice',
      created_at: start,
    };
    this.invoices.set(inv.id as string, inv);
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
    this.requests.push({ method: req.method ?? 'GET', path, body });
    const send = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const badRequest = (description: string, field?: string) =>
      send(400, { error: { code: 'BAD_REQUEST_ERROR', description, ...(field ? { field } : {}) } });
    const expected = `Basic ${Buffer.from(`${FAKE_KEY_ID}:${FAKE_KEY_SECRET}`).toString('base64')}`;
    if (req.headers.authorization !== expected) {
      send(401, {
        error: { code: 'BAD_REQUEST_ERROR', description: 'The api key provided is invalid' },
      });
      return;
    }
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      const status = this.failNext.status;
      if (this.failNext.count === 0) this.failNext = null;
      send(status, {
        error: { code: 'SERVER_ERROR', description: 'The server encountered an error.' },
      });
      return;
    }
    let m: RegExpExecArray | null;
    if (req.method === 'POST' && path === '/v1/plans') {
      const item = (body?.item ?? {}) as Obj;
      if (!['daily', 'weekly', 'monthly', 'yearly'].includes(String(body?.period)))
        return badRequest('The period field is invalid.', 'period');
      if (!Number.isInteger(item.amount) || (item.amount as number) < 100)
        return badRequest('The amount must be atleast INR 1.00', 'amount');
      const plan = this.planObject(
        String(body!.period),
        item.amount as number,
        String(item.currency ?? 'INR'),
        String(item.name ?? 'plan'),
        (body?.notes ?? {}) as Obj,
      );
      this.plans.set(plan.id as string, plan);
      return send(200, plan);
    }
    if (req.method === 'GET' && (m = /^\/v1\/plans\/([^/]+)$/.exec(path))) {
      const plan = this.plans.get(m[1]!);
      return plan ? send(200, plan) : badRequest('The id provided does not exist', 'id');
    }
    if (req.method === 'POST' && path === '/v1/subscriptions') {
      const plan = this.plans.get(String(body?.plan_id));
      if (!plan) return badRequest('The id provided does not exist', 'plan_id');
      if (!Number.isInteger(body?.total_count))
        return badRequest('The total count field is required.', 'total_count');
      const sid = id('sub');
      const sub: Obj = {
        id: sid,
        entity: 'subscription',
        plan_id: plan.id,
        customer_id: null,
        status: 'created',
        current_start: null,
        current_end: null,
        ended_at: null,
        quantity: body?.quantity ?? 1,
        notes: body?.notes ?? [],
        charge_at: null,
        start_at: body?.start_at ?? null,
        end_at: null,
        auth_attempts: 0,
        total_count: body!.total_count,
        paid_count: 0,
        customer_notify: body?.customer_notify === 1 || body?.customer_notify === true,
        created_at: now(),
        expire_by: null,
        short_url: `https://rzp.io/i/${sid.slice(4, 12)}`,
        has_scheduled_changes: false,
        change_scheduled_at: null,
        source: 'api',
        remaining_count: (body!.total_count as number) - 1,
      };
      this.subscriptions.set(sid, sub);
      // Razorpay issues the first invoice at once (seen in test mode)
      this.addInvoice(sub, plan, null, 'issued', now(), now());
      return send(200, sub);
    }
    if (req.method === 'GET' && (m = /^\/v1\/subscriptions\/([^/]+)$/.exec(path))) {
      const sub = this.subscriptions.get(m[1]!);
      return sub ? send(200, sub) : send(404, { message: 'no Route matched with those values' });
    }
    if (req.method === 'POST' && (m = /^\/v1\/subscriptions\/([^/]+)\/cancel$/.exec(path))) {
      const sub = this.subscriptions.get(m[1]!);
      if (!sub) return badRequest('The id provided does not exist', 'id');
      if (['cancelled', 'completed', 'expired'].includes(sub.status as string))
        return badRequest(
          `Subscription is not cancellable in ${String(sub.status)} status.`,
          'status',
        );
      const atEnd = body?.cancel_at_cycle_end === 1 || body?.cancel_at_cycle_end === true;
      if (atEnd) {
        Object.assign(sub, { has_scheduled_changes: false, end_at: sub.current_end });
      } else {
        Object.assign(sub, { status: 'cancelled', ended_at: now() });
      }
      return send(200, sub);
    }
    if (req.method === 'POST' && (m = /^\/v1\/payments\/([^/]+)\/refund$/.exec(path))) {
      // a full refund (razorpay.com/docs/api/refunds/create-normal): the payment must exist (a paid invoice of it)
      const paymentId = m[1]!;
      const inv = [...this.invoices.values()].find((i) => i.payment_id === paymentId);
      if (!inv) return badRequest('The id provided does not exist', 'payment_id');
      if (this.refunds.has(paymentId))
        return badRequest('The payment has been fully refunded already', 'payment_id');
      const refund: Obj = {
        id: id('rfnd'),
        entity: 'refund',
        amount: inv.amount,
        currency: inv.currency ?? 'INR',
        payment_id: paymentId,
        notes: body?.notes ?? [],
        receipt: null,
        acquirer_data: { arn: null },
        created_at: now(),
        batch_id: null,
        status: 'processed',
        speed_processed: 'normal',
        speed_requested: body?.speed ?? 'normal',
      };
      this.refunds.set(paymentId, refund);
      return send(200, refund);
    }
    if (req.method === 'GET' && path === '/v1/invoices') {
      const subId = url.searchParams.get('subscription_id');
      const items = [...this.invoices.values()]
        .filter((i) => !subId || i.subscription_id === subId)
        .sort((a, b) => (b.created_at as number) - (a.created_at as number));
      return send(200, { entity: 'collection', count: items.length, items });
    }
    if (req.method === 'GET' && (m = /^\/v1\/invoices\/([^/]+)$/.exec(path))) {
      const inv = this.invoices.get(m[1]!);
      return inv ? send(200, inv) : badRequest('The id provided does not exist', 'id');
    }
    send(404, { message: 'no Route matched with those values' });
  }
}

/** Razorpay Checkout's signature of a subscription payment: HMAC-SHA256 of `payment_id|subscription_id`. */
export function signCheckout(
  paymentId: string,
  subscriptionId: string,
  secret = FAKE_KEY_SECRET,
): string {
  return createHmac('sha256', secret).update(`${paymentId}|${subscriptionId}`).digest('hex');
}

/** The api settings of a server that pays through this fake. */
export function razorpaySettings(
  fake: FakeRazorpay,
  plans: Partial<Record<'starterMonthly' | 'starterYearly' | 'proMonthly' | 'proYearly', string>>,
): Record<string, string> {
  return {
    PAYMENT_PROVIDER: 'razorpay',
    RAZORPAY_KEY_ID: FAKE_KEY_ID,
    RAZORPAY_KEY_SECRET: FAKE_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: FAKE_WEBHOOK_SECRET,
    RAZORPAY_API_BASE_URL: fake.baseUrl,
    OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
    ...(plans.starterMonthly ? { RAZORPAY_PLAN_STARTER_MONTHLY: plans.starterMonthly } : {}),
    ...(plans.starterYearly ? { RAZORPAY_PLAN_STARTER_YEARLY: plans.starterYearly } : {}),
    ...(plans.proMonthly ? { RAZORPAY_PLAN_PRO_MONTHLY: plans.proMonthly } : {}),
    ...(plans.proYearly ? { RAZORPAY_PLAN_PRO_YEARLY: plans.proYearly } : {}),
  };
}
