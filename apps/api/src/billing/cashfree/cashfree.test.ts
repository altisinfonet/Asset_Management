import { randomBytes } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { OutboundPolicy } from '../../outbound/index.js';
import { VerificationError } from '../adapters/adapter.js';
import {
  CashfreeAdapter,
  cardCountryOf,
  cardInternational,
  cashfreePhone,
} from '../adapters/cashfree.js';
import { CASHFREE_API_VERSION, CashfreeApi, CashfreeError } from './cashfree-api.js';
import { timestampMs, verifyWebhookSignature, webhookSignature } from './signatures.js';

// secrets are made at run time (never a realistic-looking key in the repository)
const SECRET_KEY = randomBytes(20).toString('hex');
const APP_ID = `TEST${randomBytes(10).toString('hex')}`;
const NOW = Date.UTC(2026, 11, 14, 6, 30); // 2026-12-14 12:00 IST
const PAY_ID = '0193c1a0-0000-7000-8000-00000000000a';
const SUB_ID = 'at_0193c1a000007000800000000000000a';

/**
 * Recorded shapes of Cashfree's answers (cashfree.com/docs/api-reference/payments/latest/subscription: create and
 * fetch subscription, fetch a payment, raise a charge, create a refund, version 2025-01-01; the webhook payloads of
 * versions 2025-01-01 and 2026-01-01), ids made up. No network: the API is a stand-in that answers these.
 */
const FIXTURES = {
  createdSubscription: (id = SUB_ID) => ({
    cf_subscription_id: '23639858',
    subscription_id: id,
    subscription_status: 'INITIALIZED',
    subscription_session_id: 'subs_session_EXAMPLEonly',
    subscription_expiry_time: '2036-12-14T12:00:00+05:30',
    subscription_first_charge_time: null,
    subscription_meta: { return_url: '' },
    subscription_tags: null,
    next_schedule_date: null,
    customer_details: {
      customer_name: 'Maria Lopez',
      customer_email: 'maria@example.org',
      customer_phone: '9000090000',
    },
    plan_details: {
      plan_id: 'od-plan',
      plan_name: 'Starter plan, monthly',
      plan_type: 'ON_DEMAND',
      plan_max_cycles: 0,
      plan_recurring_amount: 0,
      plan_max_amount: 4128.82,
      plan_interval_type: '',
      plan_intervals: 0,
      plan_currency: 'INR',
    },
    authorization_details: {
      authorization_amount: 4128.82,
      authorization_amount_refund: false,
      authorization_status: 'INITIALIZED',
      payment_id: null,
    },
  }),
  activeSubscription: (
    opts: { group?: 'upi' | 'card'; status?: string; refund?: boolean } = {},
  ) => ({
    ...FIXTURES.createdSubscription(),
    subscription_status: opts.status ?? 'ACTIVE',
    authorization_details: {
      authorization_amount: 4128.82,
      authorization_amount_refund: opts.refund ?? false,
      authorization_reference: '',
      authorization_time: '2026-12-14T12:01:00+05:30',
      authorization_status: 'ACTIVE',
      payment_id: 'ab-SUBV2EXAMPLE-1',
      payment_group: opts.group ?? 'card',
      payment_method:
        (opts.group ?? 'card') === 'card'
          ? { card: { channel: 'link', card_number: 'XXXXXXXXXXXX1111', card_network: 'VISA' } }
          : { upi: { channel: 'link', upi_id: 'success@upi' } },
    },
  }),
  authPayment: (amount = 4128.82, status = 'SUCCESS', sub = SUB_ID) => ({
    cf_payment_id: '49988825',
    cf_txn_id: '4213159266',
    cf_order_id: '4519691525',
    cf_subscription_id: '23639858',
    payment_id: 'ab-SUBV2EXAMPLE-1',
    subscription_id: sub,
    payment_type: 'AUTH',
    payment_amount: amount,
    payment_currency: 'INR',
    payment_schedule_date: '',
    payment_initiated_date: '2026-12-14T12:00:30+05:30',
    payment_remarks: 'auth payment',
    retry_attempts: 0,
    failure_details: { failure_reason: status === 'FAILED' ? 'DEBIT HAS BEEN FAILED' : '' },
    payment_status: status,
  }),
  charge: (status = 'INITIALIZED', amount = 4128.82) => ({
    action: null,
    cf_payment_id: '49970855',
    channel: null,
    data: null,
    payment_amount: amount,
    payment_currency: 'INR',
    payment_id: 'at_0193c1a000007000800000000000000b',
    payment_method: null,
    payment_status: status,
    payment_tags: null,
    payment_type: 'CHARGE',
    subscription_id: SUB_ID,
    failure_details: status === 'FAILED' ? { failure_reason: 'Insufficient funds' } : null,
  }),
  refund: {
    payment_id: 'ab-SUBV2EXAMPLE-1',
    cf_payment_id: '49988825',
    refund_id: 'atr_x',
    cf_refund_id: 'SUB_ref_EXAMPLEonly',
    refund_amount: 4128.82,
    refund_note: 'Refund',
    refund_speed: 'STANDARD',
    refund_status: 'SUCCESS',
  },
};

function stubApi(over: Partial<Record<keyof CashfreeApi, (...a: never[]) => unknown>> = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const rec =
    (name: string, fn: (...a: unknown[]) => unknown) =>
    async (...args: unknown[]) => {
      calls.push({ name, args });
      return fn(...args);
    };
  const api = {
    createSubscription: rec('createSubscription', (b) =>
      FIXTURES.createdSubscription((b as { subscription_id: string }).subscription_id),
    ),
    fetchSubscription: rec('fetchSubscription', () => FIXTURES.activeSubscription()),
    fetchPayment: rec('fetchPayment', () => FIXTURES.authPayment()),
    raiseCharge: rec('raiseCharge', () => FIXTURES.charge()),
    cancelSubscription: rec('cancelSubscription', () => undefined),
    createRefund: rec('createRefund', () => FIXTURES.refund),
    ping: rec('ping', () => undefined),
    ...Object.fromEntries(Object.entries(over).map(([k, fn]) => [k, rec(k, fn as never)])),
  };
  return { api: api as unknown as CashfreeApi, calls };
}

const adapter = (api: CashfreeApi, now = NOW) =>
  new CashfreeAdapter({
    appId: APP_ID,
    secretKey: SECRET_KEY,
    mode: 'test',
    timeoutMs: 1000,
    inrAutoDebitLimit: 1_500_000,
    api,
    now: () => now,
  });

const checkoutReq = {
  paymentId: PAY_ID,
  subscriptionRef: 'sub_x',
  amount: 412882,
  currency: 'INR',
  description: 'Starter plan, monthly',
  payer: { name: 'Maria Lopez', email: 'maria@example.org', contact: '+91 90000 90000' },
  mandate: { maxAmount: 412882, frequency: 'monthly' as const, expireAt: 2_000_000_000 },
  customerId: null,
  notes: { subscription: 'sub_x', payment: PAY_ID },
};

const expected = { providerOrderId: SUB_ID, amount: 412882, currency: 'INR' };

function signed(body: unknown, at = NOW, secret = SECRET_KEY) {
  const raw = JSON.stringify(body);
  const ts = String(at);
  return {
    raw,
    headers: {
      'x-webhook-timestamp': ts,
      'x-webhook-signature': webhookSignature(secret, ts, raw),
    } as Record<string, string>,
  };
}

const webhookBody = (type: string, data: Record<string, unknown>) => ({
  data,
  event_time: '2026-12-14T12:01:00+05:30',
  type,
});

describe('Cashfree webhook signature (ED-85)', () => {
  it('is base64 HMAC-SHA256 of the timestamp and the raw body under the secret key', () => {
    const raw = '{"type":"SUBSCRIPTION_PAYMENT_SUCCESS"}';
    const sig = webhookSignature(SECRET_KEY, '1617695238078', raw);
    expect(verifyWebhookSignature(SECRET_KEY, '1617695238078', raw, sig)).toBe(true);
    expect(verifyWebhookSignature(SECRET_KEY, '1617695238079', raw, sig)).toBe(false);
    expect(verifyWebhookSignature(SECRET_KEY, '1617695238078', `${raw} `, sig)).toBe(false);
    expect(verifyWebhookSignature('another', '1617695238078', raw, sig)).toBe(false);
  });
  it('refuses malformed headers without throwing', () => {
    const raw = '{}';
    const sig = webhookSignature(SECRET_KEY, '1617695238078', raw);
    for (const ts of [undefined, '', 'abc', ['1617695238078'], 42]) {
      expect(verifyWebhookSignature(SECRET_KEY, ts, raw, sig)).toBe(false);
    }
    for (const bad of [undefined, '', 'abc', sig.slice(0, -2), ['x'], `${sig}x`]) {
      expect(verifyWebhookSignature(SECRET_KEY, '1617695238078', raw, bad)).toBe(false);
    }
  });
  it('reads the timestamp in milliseconds (Cashfree) or seconds', () => {
    expect(timestampMs('1617695238078')).toBe(1617695238078);
    expect(timestampMs('1617695238')).toBe(1617695238000);
  });
});

describe('the Cashfree adapter: Subscriptions with an ON_DEMAND plan, recorded fixtures (ED-85)', () => {
  it('a first payment: a subscription with an ON_DEMAND plan whose authorisation takes the first payment', async () => {
    const { api, calls } = stubApi();
    const started = await adapter(api).createCheckout(checkoutReq);
    expect(started).toEqual({
      kind: 'browser',
      providerOrderId: SUB_ID,
      customerId: '23639858',
      checkout: {
        keyId: APP_ID,
        orderId: SUB_ID,
        customerId: '23639858',
        recurring: true,
        sessionId: 'subs_session_EXAMPLEonly',
        environment: 'sandbox',
      },
    });
    const [body, key] = calls[0]!.args as [Record<string, any>, string]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(calls[0]!.name).toBe('createSubscription');
    expect(key).toBe(SUB_ID);
    expect(body.subscription_id).toBe(SUB_ID);
    // Cashfree runs no schedule: ON_DEMAND, no interval, no first charge time
    expect(body.plan_details).toMatchObject({
      plan_type: 'ON_DEMAND',
      plan_currency: 'INR',
      plan_max_amount: 4128.82,
    });
    expect(body.plan_details.plan_interval_type).toBeUndefined();
    expect(body.subscription_first_charge_time).toBeUndefined();
    // rupees, kept (the first period is paid at once), cards and UPI AutoPay only
    expect(body.authorization_details).toEqual({
      authorization_amount: 4128.82,
      authorization_amount_refund: false,
      payment_methods: ['card', 'upi'],
    });
    expect(body.customer_details).toEqual({
      customer_name: 'Maria Lopez',
      customer_email: 'maria@example.org',
      customer_phone: '9000090000',
    });
    expect(body.subscription_expiry_time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+05:30$/);
    expect(body.subscription_tags.psp_note).toBe('Starter plan, monthly');
  });

  it('a first payment restricted to UPI, and the production checkout of a live account', async () => {
    const { api, calls } = stubApi();
    const live = new CashfreeAdapter({
      appId: APP_ID,
      secretKey: SECRET_KEY,
      mode: 'live',
      timeoutMs: 1000,
      inrAutoDebitLimit: 1_500_000,
      method: 'upi',
      api,
    });
    const started = await live.createCheckout(checkoutReq);
    expect(started.kind === 'browser' && started.checkout.environment).toBe('production');
    expect(
      (calls[0]!.args[0] as { authorization_details: unknown }).authorization_details,
    ).toMatchObject({
      payment_methods: ['upi'],
    });
  });

  it("needs the payer's email and mobile number (Cashfree requires both)", async () => {
    const { api, calls } = stubApi();
    await expect(
      adapter(api).createCheckout({
        ...checkoutReq,
        payer: { ...checkoutReq.payer, contact: null },
      }),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      adapter(api).createCheckout({ ...checkoutReq, payer: { ...checkoutReq.payer, email: null } }),
    ).rejects.toMatchObject({ code: 'validation' });
    expect(calls).toHaveLength(0);
    expect(cashfreePhone('+919000090000')).toBe('9000090000');
    expect(cashfreePhone('09000090000')).toBe('9000090000');
    expect(cashfreePhone('12')).toBeNull();
  });

  it('verifies a paid checkout by fetching OUR subscription and its authorisation payment', async () => {
    const { api, calls } = stubApi();
    const paid = await adapter(api).verifyCheckout(expected, { subscription_id: SUB_ID });
    expect(calls.map((c) => c.name)).toEqual(['fetchSubscription', 'fetchPayment']);
    expect(calls[0]!.args).toEqual([SUB_ID]);
    expect(calls[1]!.args).toEqual([SUB_ID, 'ab-SUBV2EXAMPLE-1']);
    expect(paid).toEqual({
      providerPaymentId: `${SUB_ID}:ab-SUBV2EXAMPLE-1`,
      providerOrderId: SUB_ID,
      status: 'paid',
      amount: 412882,
      currency: 'INR',
      failureReason: null,
      mandate: {
        customerId: '23639858',
        tokenId: SUB_ID,
        method: 'card',
        label: 'Visa ending 1111',
        status: 'active',
        international: null,
        cardCountry: null,
      },
      international: null,
      cardCountry: null,
    });
  });

  it('a UPI AutoPay mandate the bank has not approved yet is saved as pending', async () => {
    const { api } = stubApi({
      fetchSubscription: () =>
        FIXTURES.activeSubscription({ group: 'upi', status: 'BANK_APPROVAL_PENDING' }),
    });
    const paid = await adapter(api).verifyCheckout(expected, {});
    expect(paid.mandate).toMatchObject({ method: 'upi', label: 'UPI AutoPay', status: 'pending' });
  });

  it('refuses another subscription, an amount mismatch, an unpaid or refunded authorisation', async () => {
    const reason = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'resolved';
      } catch (err) {
        return err instanceof VerificationError ? err.reason : String(err);
      }
    };
    // the page names another subscription
    expect(
      await reason(
        adapter(stubApi().api).verifyCheckout(expected, { subscription_id: 'at_other' }),
      ),
    ).toBe('order_mismatch');
    // Cashfree charged another amount (the page cannot change what the fetch says)
    expect(
      await reason(
        adapter(stubApi({ fetchPayment: () => FIXTURES.authPayment(1) }).api).verifyCheckout(
          expected,
          {},
        ),
      ),
    ).toBe('amount_mismatch');
    expect(
      await reason(
        adapter(
          stubApi({ fetchPayment: () => ({ ...FIXTURES.authPayment(), payment_currency: 'USD' }) })
            .api,
        ).verifyCheckout(expected, {}),
      ),
    ).toBe('amount_mismatch');
    // the payment belongs to another subscription
    expect(
      await reason(
        adapter(
          stubApi({ fetchPayment: () => FIXTURES.authPayment(4128.82, 'SUCCESS', 'at_other') }).api,
        ).verifyCheckout(expected, {}),
      ),
    ).toBe('order_mismatch');
    // not authorised yet, or failed
    expect(
      await reason(
        adapter(
          stubApi({ fetchSubscription: () => FIXTURES.createdSubscription() }).api,
        ).verifyCheckout(expected, {}),
      ),
    ).toBe('status_pending');
    expect(
      await reason(
        adapter(
          stubApi({ fetchPayment: () => FIXTURES.authPayment(4128.82, 'FAILED') }).api,
        ).verifyCheckout(expected, {}),
      ),
    ).toBe('status_failed');
    expect(
      await reason(
        adapter(
          stubApi({ fetchSubscription: () => FIXTURES.activeSubscription({ refund: true }) }).api,
        ).verifyCheckout(expected, {}),
      ),
    ).toBe('authorization_refunded');
    // a subscription Cashfree does not know
    expect(
      await reason(
        adapter(
          stubApi({
            fetchSubscription: () => {
              throw new CashfreeError(404, 'subscription not found');
            },
          }).api,
        ).verifyCheckout(expected, {}),
      ),
    ).toBe('order_mismatch');
  });

  it('a renewal: a CHARGE on the mandate two days ahead (pending until the debit)', async () => {
    const { api, calls } = stubApi();
    const result = await adapter(api).chargeMandate({
      paymentId: '0193c1a0-0000-7000-8000-00000000000b',
      subscriptionRef: 'sub_x',
      amount: 412882,
      currency: 'INR',
      description: 'Starter plan renewal',
      payer: { name: null, email: 'maria@example.org' },
      customerId: '23639858',
      tokenId: SUB_ID,
      notes: { subscription: 'sub_x' },
    });
    const ref = `${SUB_ID}:at_0193c1a000007000800000000000000b`;
    expect(result).toEqual({ status: 'pending', providerOrderId: ref, providerPaymentId: ref });
    const [body, key] = calls[0]!.args as [Record<string, unknown>, string];
    expect(key).toBe('at_0193c1a000007000800000000000000b');
    expect(body).toMatchObject({
      subscription_id: SUB_ID,
      payment_id: 'at_0193c1a000007000800000000000000b',
      payment_type: 'CHARGE',
      payment_amount: 4128.82,
      // 2026-12-14 12:00 IST + 2 days
      payment_schedule_date: '2026-12-16T00:00:00+05:30',
    });
  });

  it('a renewal charge Cashfree refuses or fails at once, and one whose answer was lost', async () => {
    const req = {
      paymentId: '0193c1a0-0000-7000-8000-00000000000b',
      subscriptionRef: 'sub_x',
      amount: 412882,
      currency: 'INR',
      description: 'Starter plan renewal',
      payer: { name: null, email: null },
      customerId: null,
      tokenId: SUB_ID,
      notes: {},
    };
    const refused = await adapter(
      stubApi({
        raiseCharge: () => {
          throw new CashfreeError(400, 'subscription is not active');
        },
      }).api,
    ).chargeMandate(req);
    expect(refused).toMatchObject({ status: 'failed', reason: 'subscription is not active' });
    const failed = await adapter(
      stubApi({ raiseCharge: () => FIXTURES.charge('FAILED') }).api,
    ).chargeMandate(req);
    expect(failed).toMatchObject({ status: 'failed', reason: 'Insufficient funds' });
    const lost = await adapter(
      stubApi({
        raiseCharge: () => {
          throw new CashfreeError(0, 'timeout');
        },
      }).api,
    ).chargeMandate(req);
    // never charged again: the payment is polled
    expect(lost).toEqual({
      status: 'pending',
      providerOrderId: `${SUB_ID}:at_0193c1a000007000800000000000000b`,
      providerPaymentId: null,
    });
    expect(await adapter(stubApi().api).chargeMandate({ ...req, tokenId: null })).toMatchObject({
      status: 'failed',
      reason: 'No saved payment method.',
    });
  });

  it('fetches a renewal charge: paid, failed, and not at Cashfree (pending)', async () => {
    const order = `${SUB_ID}:at_0193c1a000007000800000000000000b`;
    const paid = await adapter(
      stubApi({ fetchPayment: () => FIXTURES.charge('SUCCESS') }).api,
    ).fetchPayment({
      providerOrderId: order,
      providerPaymentId: null,
    });
    expect(paid).toMatchObject({
      status: 'paid',
      amount: 412882,
      providerOrderId: order,
      mandate: null,
    });
    const failed = await adapter(
      stubApi({ fetchPayment: () => FIXTURES.charge('FAILED') }).api,
    ).fetchPayment({
      providerOrderId: order,
      providerPaymentId: order,
    });
    expect(failed).toMatchObject({ status: 'failed', failureReason: 'Insufficient funds' });
    const missing = await adapter(
      stubApi({
        fetchPayment: () => {
          throw new CashfreeError(404, 'payment not found');
        },
      }).api,
    ).fetchPayment({ providerOrderId: order, providerPaymentId: null });
    expect(missing).toMatchObject({ status: 'pending', providerOrderId: order });
    // a first payment by its subscription
    const first = await adapter(stubApi().api).fetchPayment({
      providerOrderId: SUB_ID,
      providerPaymentId: null,
    });
    expect(first).toMatchObject({ status: 'paid', providerOrderId: SUB_ID, amount: 412882 });
  });

  it('reads signed webhooks (2025-01-01 and 2026-01-01 payloads) and refuses bad or stale ones', () => {
    const a = adapter(stubApi().api);
    const auth = signed(
      webhookBody('SUBSCRIPTION_AUTH_STATUS', {
        ...FIXTURES.authPayment(),
        subscription_details: { subscription_id: SUB_ID, subscription_status: 'ACTIVE' },
      }),
    );
    expect(a.parseWebhook(auth.raw, auth.headers)).toMatchObject({
      event: 'SUBSCRIPTION_AUTH_STATUS',
      kind: 'payment',
      providerOrderId: SUB_ID,
      providerPaymentId: `${SUB_ID}:ab-SUBV2EXAMPLE-1`,
      tokenId: SUB_ID,
    });
    const charge = signed(webhookBody('SUBSCRIPTION_PAYMENT_SUCCESS', FIXTURES.charge('SUCCESS')));
    const fact = a.parseWebhook(charge.raw, charge.headers);
    expect(fact).toMatchObject({
      kind: 'payment',
      providerOrderId: `${SUB_ID}:at_0193c1a000007000800000000000000b`,
    });
    expect(fact.eventId).toMatch(/^sha256:[0-9a-f]{64}$/);
    // the same delivery again is the same event
    expect(a.parseWebhook(charge.raw, charge.headers).eventId).toBe(fact.eventId);
    const failed = signed(webhookBody('SUBSCRIPTION_PAYMENT_FAILED', FIXTURES.charge('FAILED')));
    expect(a.parseWebhook(failed.raw, failed.headers).kind).toBe('payment');
    const cancelled = signed(
      webhookBody('SUBSCRIPTION_STATUS_CHANGED', {
        subscription_details: {
          subscription_id: SUB_ID,
          subscription_status: 'CUSTOMER_CANCELLED',
        },
      }),
    );
    expect(a.parseWebhook(cancelled.raw, cancelled.headers)).toMatchObject({
      kind: 'mandate',
      tokenId: SUB_ID,
      mandateStatus: 'cancelled',
    });
    const bankPending = signed(
      webhookBody('SUBSCRIPTION_STATUS_CHANGED', {
        subscription_details: {
          subscription_id: SUB_ID,
          subscription_status: 'BANK_APPROVAL_PENDING',
        },
      }),
    );
    expect(a.parseWebhook(bankPending.raw, bankPending.headers).kind).toBe('ignored');
    const notice = signed(
      webhookBody('SUBSCRIPTION_PAYMENT_NOTIFICATION_INITIATED', FIXTURES.charge()),
    );
    expect(a.parseWebhook(notice.raw, notice.headers).kind).toBe('ignored');
    const refund = signed(webhookBody('SUBSCRIPTION_REFUND_STATUS', FIXTURES.refund));
    expect(a.parseWebhook(refund.raw, refund.headers).kind).toBe('refund');

    const reason = (fn: () => unknown) => {
      try {
        fn();
        return 'parsed';
      } catch (err) {
        return err instanceof VerificationError ? err.reason : String(err);
      }
    };
    // another key, a changed body, no signature
    const forged = signed(
      webhookBody('SUBSCRIPTION_PAYMENT_SUCCESS', FIXTURES.charge('SUCCESS')),
      NOW,
      'x'.repeat(40),
    );
    expect(reason(() => a.parseWebhook(forged.raw, forged.headers))).toBe('webhook_signature');
    expect(reason(() => a.parseWebhook(`${charge.raw} `, charge.headers))).toBe(
      'webhook_signature',
    );
    expect(reason(() => a.parseWebhook(charge.raw, {}))).toBe('webhook_signature');
    // a correctly signed delivery older (or newer) than 5 minutes: a replay
    const old = signed(
      webhookBody('SUBSCRIPTION_PAYMENT_SUCCESS', FIXTURES.charge('SUCCESS')),
      NOW - 6 * 60_000,
    );
    expect(reason(() => a.parseWebhook(old.raw, old.headers))).toBe('webhook_stale');
    const future = signed(
      webhookBody('SUBSCRIPTION_PAYMENT_SUCCESS', FIXTURES.charge('SUCCESS')),
      NOW + 6 * 60_000,
    );
    expect(reason(() => a.parseWebhook(future.raw, future.headers))).toBe('webhook_stale');
    const recent = signed(
      webhookBody('SUBSCRIPTION_PAYMENT_SUCCESS', FIXTURES.charge('SUCCESS')),
      NOW - 4 * 60_000,
    );
    expect(reason(() => a.parseWebhook(recent.raw, recent.headers))).toBe('parsed');
  });

  it('refunds a payment under its subscription, and cancels a mandate', async () => {
    const { api, calls } = stubApi();
    const r = await adapter(api).refund(`${SUB_ID}:ab-SUBV2EXAMPLE-1`, 412882, {
      reason: 'unfinished sign-up',
    });
    expect(r).toEqual({ refundId: 'SUB_ref_EXAMPLEonly', status: 'processed' });
    const [sub, body] = calls[0]!.args as [string, Record<string, unknown>];
    expect(sub).toBe(SUB_ID);
    expect(body).toMatchObject({
      payment_id: 'ab-SUBV2EXAMPLE-1',
      refund_amount: 4128.82,
      refund_speed: 'STANDARD',
    });
    expect(body.refund_id).toMatch(/^atr_[0-9a-f]{24}$/);
    await expect(adapter(api).refund('pay_razorpay', 1, {})).rejects.toThrow(
      /not a Cashfree payment/,
    );
    await adapter(api).cancelMandate({ customerId: '23639858', tokenId: SUB_ID });
    expect(calls.at(-1)).toEqual({ name: 'cancelSubscription', args: [SUB_ID] });
    // nothing to cancel without a mandate
    const before = calls.length;
    await adapter(api).cancelMandate({ customerId: null, tokenId: null });
    expect(calls.length).toBe(before);
  });

  it('AUDIT B.102: an expired checkout cancels its subscription; the card country decides an export (GST rule)', async () => {
    const { api, calls } = stubApi();
    await adapter(api).expireCheckout(SUB_ID);
    expect(calls.at(-1)).toEqual({ name: 'cancelSubscription', args: [SUB_ID] });
    expect(
      cardInternational({
        payment_group: 'card',
        payment_method: { card: { card_country: 'US' } },
      }),
    ).toBe(true);
    expect(
      cardInternational({
        payment_group: 'card',
        payment_method: { card: { card_country: 'IN' } },
      }),
    ).toBe(false);
    expect(cardInternational({ payment_group: 'card', payment_method: { card: {} } })).toBeNull();
    expect(cardInternational({ payment_group: 'upi', payment_method: { upi: {} } })).toBe(false);
    expect(cardInternational(null)).toBeNull();
    // 0.8.3: the country itself is location evidence (India's alpha-3 read as IN; UPI is Indian)
    expect(
      cardCountryOf({ payment_group: 'card', payment_method: { card: { card_country: 'US' } } }),
    ).toBe('US');
    expect(
      cardCountryOf({ payment_group: 'card', payment_method: { card: { card_country: 'IND' } } }),
    ).toBe('IN');
    expect(cardCountryOf({ payment_group: 'upi', payment_method: { upi: {} } })).toBe('IN');
    expect(cardCountryOf({ payment_group: 'card', payment_method: { card: {} } })).toBeNull();
  });

  it('tests the connection and keeps the RBI automatic-debit limit for INR only', async () => {
    expect(await adapter(stubApi().api).testConnection()).toEqual({ ok: true });
    const refused = await adapter(
      stubApi({
        ping: () => {
          throw new CashfreeError(401, 'authentication Failed');
        },
      }).api,
    ).testConnection();
    expect(refused).toEqual({
      ok: false,
      error: 'Cashfree refused the app id or secret key (sandbox).',
    });
    const down = await adapter(
      stubApi({
        ping: () => {
          throw new CashfreeError(0, 'timeout');
        },
      }).api,
    ).testConnection();
    expect(down).toEqual({ ok: false, error: 'Cashfree could not be reached.' });
    expect(adapter(stubApi().api).autoDebitLimit('INR')).toBe(1_500_000);
    expect(adapter(stubApi().api).autoDebitLimit('USD')).toBeNull();
  });
});

describe('the Cashfree API client (a local stand-in server)', () => {
  async function serve(answer: (path: string, headers: IncomingHttpHeaders) => [number, unknown]) {
    const seen: Array<{
      method: string;
      path: string;
      headers: IncomingHttpHeaders;
      body: string;
    }> = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ method: req.method!, path: req.url!, headers: req.headers, body });
        const [status, json] = answer(req.url!, req.headers);
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(json));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const api = new CashfreeApi({
      baseUrl: `http://127.0.0.1:${port}/pg`,
      appId: APP_ID,
      secretKey: SECRET_KEY,
      policy: new OutboundPolicy(`127.0.0.1:${port}`),
      timeoutMs: 2000,
      retryDelayMs: 0,
    });
    return { api, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
  }

  it('sends the app id, secret key, API version and idempotency key; maps errors without the raw answer', async () => {
    const s = await serve((path) =>
      path.endsWith('/payments/missing')
        ? [
            404,
            {
              message: 'payment not found',
              code: 'payment_not_found',
              type: 'invalid_request_error',
            },
          ]
        : path.endsWith('/at-connection-check')
          ? [404, { message: 'subscription not found' }]
          : path === '/pg/subscriptions/pay'
            ? [500, { message: 'internal detail that must not leak' }]
            : [200, FIXTURES.createdSubscription()],
    );
    try {
      await s.api.createSubscription({ subscription_id: SUB_ID }, SUB_ID);
      expect(s.seen[0]).toMatchObject({ method: 'POST', path: '/pg/subscriptions' });
      expect(s.seen[0]!.headers['x-client-id']).toBe(APP_ID);
      expect(s.seen[0]!.headers['x-client-secret']).toBe(SECRET_KEY);
      expect(s.seen[0]!.headers['x-api-version']).toBe(CASHFREE_API_VERSION);
      expect(s.seen[0]!.headers['x-idempotency-key']).toBe(SUB_ID);
      await expect(s.api.fetchPayment(SUB_ID, 'missing')).rejects.toMatchObject({
        status: 404,
        providerMessage: 'payment not found',
      });
      // a 404 read is not retried; the connection check treats it as accepted keys
      await s.api.ping();
      // a failed charge is never retried, and a 5xx says nothing of Cashfree's answer
      const before = s.seen.length;
      const err = await s.api.raiseCharge({}, 'k').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CashfreeError);
      expect((err as CashfreeError).message).not.toContain('internal detail');
      expect(s.seen.length).toBe(before + 1);
    } finally {
      await s.close();
    }
  });

  it('retries a read after a 5xx', async () => {
    let n = 0;
    const s = await serve(() =>
      ++n < 3 ? [503, { message: 'busy' }] : [200, FIXTURES.activeSubscription()],
    );
    try {
      const sub = await s.api.fetchSubscription(SUB_ID);
      expect(sub.subscription_status).toBe('ACTIVE');
      expect(s.seen).toHaveLength(3);
    } finally {
      await s.close();
    }
  });
});
