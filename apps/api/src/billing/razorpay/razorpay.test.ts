import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RazorpayAdapter } from '../adapters/razorpay.js';
import { VerificationError } from '../adapters/adapter.js';
import { RazorpayError, type RazorpayApi } from './razorpay-api.js';
import { signatureMatches, verifyOrderSignature, verifyWebhookSignature } from './signatures.js';

// secrets are made at run time (never a realistic-looking key in the repository)
const KEY_SECRET = randomBytes(18).toString('hex');
const WEBHOOK_SECRET = randomBytes(18).toString('hex');
const KEY_ID = `rzp_test_${randomBytes(7).toString('hex')}`;
const hmac = (data: string, secret = KEY_SECRET) =>
  createHmac('sha256', secret).update(data).digest('hex');

/**
 * Recorded shapes of Razorpay's answers (razorpay.com/docs/api: customers, orders, payments, recurring payments,
 * tokens, refunds; ids shortened), as the adapter reads them. No network: the API is a stand-in that answers these.
 */
const FIXTURES = {
  customer: {
    id: 'cust_Fix0001',
    entity: 'customer',
    name: 'Maria Lopez',
    email: 'maria@example.org',
  },
  order: (amount: number, id = 'order_Fix0001') => ({
    id,
    entity: 'order',
    amount,
    amount_paid: 0,
    amount_due: amount,
    currency: 'INR',
    receipt: 'r',
    status: 'created',
    attempts: 0,
    notes: {},
    created_at: 1765359000,
  }),
  capturedPayment: (amount: number, order = 'order_Fix0001') => ({
    id: 'pay_Fix0001',
    entity: 'payment',
    amount,
    currency: 'INR',
    status: 'captured',
    order_id: order,
    method: 'card',
    customer_id: 'cust_Fix0001',
    token_id: 'token_Fix0001',
    recurring: true,
    card: { last4: '1111', network: 'Visa' },
    error_code: null,
    error_description: null,
  }),
  failedPayment: (amount: number) => ({
    id: 'pay_Fix0002',
    entity: 'payment',
    amount,
    currency: 'INR',
    status: 'failed',
    order_id: 'order_Fix0002',
    method: 'card',
    error_code: 'BAD_REQUEST_ERROR',
    error_description: 'Payment failed due to insufficient balance',
  }),
  refund: {
    id: 'rfnd_Fix0001',
    entity: 'refund',
    payment_id: 'pay_Fix0001',
    amount: 412882,
    status: 'processed',
  },
};

function stubApi(over: Partial<Record<keyof RazorpayApi, (...a: never[]) => unknown>> = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const rec =
    (name: string, fn: (...a: unknown[]) => unknown) =>
    async (...args: unknown[]) => {
      calls.push({ name, args });
      return fn(...args);
    };
  const api = {
    createCustomer: rec('createCustomer', () => FIXTURES.customer),
    createOrder: rec('createOrder', (i) => FIXTURES.order((i as { amount: number }).amount)),
    fetchPayment: rec('fetchPayment', () => FIXTURES.capturedPayment(412882)),
    fetchOrderPayments: rec('fetchOrderPayments', () => [FIXTURES.capturedPayment(412882)]),
    createRecurringPayment: rec('createRecurringPayment', () => ({
      razorpay_payment_id: 'pay_Fix0003',
      razorpay_order_id: 'order_Fix0001',
    })),
    refundPayment: rec('refundPayment', () => FIXTURES.refund),
    cancelToken: rec('cancelToken', () => undefined),
    ping: rec('ping', () => undefined),
    ...Object.fromEntries(Object.entries(over).map(([k, fn]) => [k, rec(k, fn as never)])),
  };
  return { api: api as unknown as RazorpayApi, calls };
}

const adapter = (api: RazorpayApi, method: 'card' | 'upi' | null = null) =>
  new RazorpayAdapter({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    webhookSecret: WEBHOOK_SECRET,
    baseUrl: 'https://api.razorpay.com',
    timeoutMs: 1000,
    inrAutoDebitLimit: 1_500_000,
    method,
    api,
  });

describe('Razorpay signatures (ED-79, ED-85)', () => {
  it('checks a checkout signature over order_id|payment_id with OUR order id, in constant time', () => {
    const sig = hmac('order_A|pay_1');
    expect(verifyOrderSignature(KEY_SECRET, 'order_A', 'pay_1', sig)).toBe(true);
    expect(verifyOrderSignature(KEY_SECRET, 'order_B', 'pay_1', sig)).toBe(false);
    expect(verifyOrderSignature('another-secret', 'order_A', 'pay_1', sig)).toBe(false);
    expect(verifyOrderSignature(KEY_SECRET, 'order_A', 'pay_1', sig.toUpperCase())).toBe(true);
  });
  it('refuses malformed signatures without throwing', () => {
    for (const bad of [undefined, null, 42, '', 'abc', 'z'.repeat(64), ['a'], `${hmac('x')}00`]) {
      expect(signatureMatches(hmac('x'), bad)).toBe(false);
    }
  });
  it('checks a webhook signature over the exact raw body', () => {
    const body = '{"event":"payment.captured"}';
    expect(verifyWebhookSignature(WEBHOOK_SECRET, body, hmac(body, WEBHOOK_SECRET))).toBe(true);
    expect(verifyWebhookSignature(WEBHOOK_SECRET, `${body} `, hmac(body, WEBHOOK_SECRET))).toBe(
      false,
    );
  });
});

describe('the Razorpay adapter: recurring payments, recorded fixtures (ED-85)', () => {
  it('a first payment: a customer, an order with the mandate token, the checkout for the browser', async () => {
    const { api, calls } = stubApi();
    const started = await adapter(api).createCheckout({
      paymentId: '0193c1a0-0000-7000-8000-00000000000a',
      subscriptionRef: 'sub_x',
      amount: 412882,
      currency: 'INR',
      description: 'Starter plan, monthly',
      payer: { name: 'Maria Lopez', email: 'maria@example.org' },
      mandate: { maxAmount: 412882, frequency: 'monthly', expireAt: 2_000_000_000 },
      customerId: null,
      notes: { subscription: 'sub_x' },
    });
    expect(started).toEqual({
      kind: 'browser',
      providerOrderId: 'order_Fix0001',
      customerId: 'cust_Fix0001',
      checkout: {
        keyId: KEY_ID,
        orderId: 'order_Fix0001',
        customerId: 'cust_Fix0001',
        recurring: true,
      },
    });
    const order = calls.find((c) => c.name === 'createOrder')!.args[0] as Record<string, unknown>;
    expect(order).toMatchObject({
      amount: 412882,
      currency: 'INR',
      customerId: 'cust_Fix0001',
      token: { max_amount: 412882, expire_at: 2_000_000_000, frequency: 'monthly' },
    });
  });

  it('the first payment by the method the customer chose (0.7.1): a recurring order carries ONE method', async () => {
    const orderMethod = async (
      setting: 'card' | 'upi' | null,
      chosen: 'card' | 'upi' | null | undefined,
      contact: string | null,
    ) => {
      const { api, calls } = stubApi();
      await adapter(api, setting).createCheckout({
        paymentId: '0193c1a0-0000-7000-8000-00000000000b',
        subscriptionRef: 'sub_y',
        amount: 412882,
        currency: 'INR',
        description: 'Starter plan, monthly',
        payer: { name: 'Maria Lopez', email: 'maria@example.org', contact },
        mandate: { maxAmount: 412882, frequency: 'monthly', expireAt: 2_000_000_000 },
        customerId: null,
        notes: {},
        ...(chosen !== undefined ? { method: chosen } : {}),
      });
      return (calls.find((c) => c.name === 'createOrder')!.args[0] as { method: unknown }).method;
    };
    // "Card or UPI" (no setting): the customer's choice goes on the order
    expect(await orderMethod(null, 'card', '+919000090000')).toBe('card');
    expect(await orderMethod(null, 'upi', '+919000090000')).toBe('upi');
    expect(await orderMethod(null, 'upi', null)).toBe('upi');
    // an older client without a choice: as in 0.7.0 (no method with a mobile number, else UPI AutoPay)
    expect(await orderMethod(null, undefined, '+919000090000')).toBeNull();
    expect(await orderMethod(null, null, null)).toBe('upi');
    // a restricted provider: its one method
    expect(await orderMethod('upi', undefined, '+919000090000')).toBe('upi');
    expect(await orderMethod('card', 'card', '+919000090000')).toBe('card');
    // the methods the page offers
    expect(adapter(stubApi().api).mandateMethods()).toEqual(['card', 'upi']);
    expect(adapter(stubApi().api, 'upi').mandateMethods()).toEqual(['upi']);
    expect(adapter(stubApi().api, 'card').mandateMethods()).toEqual(['card']);
  });

  it('verifies the browser answer: our order, the signature, then the payment fetched (amount, status, token)', async () => {
    const { api } = stubApi();
    const a = adapter(api);
    const expected = { providerOrderId: 'order_Fix0001', amount: 412882, currency: 'INR' };
    const paid = await a.verifyCheckout(expected, {
      razorpay_payment_id: 'pay_Fix0001',
      razorpay_order_id: 'order_Fix0001',
      razorpay_signature: hmac('order_Fix0001|pay_Fix0001'),
    });
    expect(paid).toMatchObject({
      status: 'paid',
      providerPaymentId: 'pay_Fix0001',
      mandate: {
        customerId: 'cust_Fix0001',
        tokenId: 'token_Fix0001',
        method: 'card',
        label: 'Visa ending 1111',
      },
    });
    // a signature over another order, another amount, another order id: refused
    await expect(
      a.verifyCheckout(expected, {
        razorpay_payment_id: 'pay_Fix0001',
        razorpay_signature: hmac('order_Other|pay_Fix0001'),
      }),
    ).rejects.toBeInstanceOf(VerificationError);
    await expect(
      a.verifyCheckout(
        { ...expected, amount: 100 },
        {
          razorpay_payment_id: 'pay_Fix0001',
          razorpay_signature: hmac('order_Fix0001|pay_Fix0001'),
        },
      ),
    ).rejects.toThrow(/amount_mismatch/);
    await expect(
      a.verifyCheckout(expected, {
        razorpay_payment_id: 'pay_Fix0001',
        razorpay_order_id: 'order_Other',
        razorpay_signature: hmac('order_Fix0001|pay_Fix0001'),
      }),
    ).rejects.toThrow(/order_mismatch/);
  });

  it('a renewal: an order, then a recurring payment on the token; pending until Razorpay debits', async () => {
    const { api, calls } = stubApi();
    const r = await adapter(api).chargeMandate({
      paymentId: 'p',
      subscriptionRef: 'sub_x',
      amount: 412882,
      currency: 'INR',
      description: 'Starter plan renewal',
      payer: { name: null, email: 'maria@example.org' },
      customerId: 'cust_Fix0001',
      tokenId: 'token_Fix0001',
      notes: {},
    });
    expect(r).toEqual({
      status: 'pending',
      providerOrderId: 'order_Fix0001',
      providerPaymentId: 'pay_Fix0003',
    });
    expect(calls.map((c) => c.name)).toEqual(['createOrder', 'createRecurringPayment']);
    const recurring = calls[1]!.args[0] as Record<string, unknown>;
    expect(recurring).toMatchObject({
      customerId: 'cust_Fix0001',
      tokenId: 'token_Fix0001',
      amount: 412882,
    });
  });

  it('a renewal Razorpay refuses (4xx) has failed; one whose answer was lost is polled, never charged again', async () => {
    const refused = stubApi({
      createRecurringPayment: () => {
        throw new RazorpayError(400, 'The token is not active');
      },
    });
    const base = {
      paymentId: 'p',
      subscriptionRef: 's',
      amount: 1,
      currency: 'INR',
      description: 'd',
      payer: { name: null, email: null },
      customerId: 'cust_Fix0001',
      tokenId: 'token_Fix0001',
      notes: {},
    };
    expect(await adapter(refused.api).chargeMandate(base)).toEqual({
      status: 'failed',
      providerOrderId: 'order_Fix0001',
      reason: 'The token is not active',
    });
    const lost = stubApi({
      createRecurringPayment: () => {
        throw new RazorpayError(0, 'timeout');
      },
    });
    expect(await adapter(lost.api).chargeMandate(base)).toEqual({
      status: 'pending',
      providerOrderId: 'order_Fix0001',
      providerPaymentId: null,
    });
    expect(await adapter(lost.api).chargeMandate({ ...base, tokenId: null })).toMatchObject({
      status: 'failed',
    });
  });

  it("reads a payment by order (the poll) and maps failed payments with Razorpay's reason", async () => {
    const { api } = stubApi({ fetchOrderPayments: () => [FIXTURES.failedPayment(100)] });
    expect(
      await adapter(api).fetchPayment({
        providerOrderId: 'order_Fix0002',
        providerPaymentId: null,
      }),
    ).toMatchObject({
      status: 'failed',
      failureReason: 'Payment failed due to insufficient balance',
    });
    const none = stubApi({ fetchOrderPayments: () => [] });
    expect(
      await adapter(none.api).fetchPayment({ providerOrderId: 'order_X', providerPaymentId: null }),
    ).toMatchObject({
      status: 'pending',
    });
  });

  it('AUDIT B.102: paid only when captured; authorised is pending, refunded before confirmation failed; the card country', async () => {
    const answer = {
      razorpay_payment_id: 'pay_Fix0001',
      razorpay_order_id: 'order_Fix0001',
      razorpay_signature: hmac('order_Fix0001|pay_Fix0001'),
    };
    const expected = { providerOrderId: 'order_Fix0001', amount: 412882, currency: 'INR' };
    for (const [status, reason] of [
      ['refunded', /status_refunded/],
      ['authorized', /status_authorized/],
    ] as const) {
      const { api } = stubApi({
        fetchPayment: () => ({ ...FIXTURES.capturedPayment(412882), status }),
      });
      await expect(adapter(api).verifyCheckout(expected, answer)).rejects.toThrow(reason);
    }
    const authorised = stubApi({
      fetchOrderPayments: () => [{ ...FIXTURES.capturedPayment(412882), status: 'authorized' }],
    });
    expect(
      await adapter(authorised.api).fetchPayment({
        providerOrderId: 'order_Fix0001',
        providerPaymentId: null,
      }),
    ).toMatchObject({ status: 'pending' });
    const refunded = stubApi({
      fetchPayment: () => ({ ...FIXTURES.capturedPayment(412882), status: 'refunded' }),
    });
    expect(
      await adapter(refunded.api).fetchPayment({
        providerOrderId: null,
        providerPaymentId: 'pay_Fix0001',
      }),
    ).toMatchObject({ status: 'failed' });
    // GST rule of 2026-12-15: Razorpay's `international` is the card's country (outside India: an export)
    const foreign = stubApi({
      fetchPayment: () => ({ ...FIXTURES.capturedPayment(412882), international: true }),
    });
    const paid = await adapter(foreign.api).verifyCheckout(expected, answer);
    expect(paid).toMatchObject({ international: true, mandate: { international: true } });
    const { api } = stubApi();
    // the fixture says nothing: null (treated as Indian)
    expect((await adapter(api).verifyCheckout(expected, answer)).international).toBeNull();
  });

  it('AUDIT B.102: the token state is asked of Razorpay (a mandate webhook is checked against it)', async () => {
    const states: Record<string, string> = {};
    const { api } = stubApi({
      fetchToken: (_c: never, t: never) => ({
        id: t,
        recurring_details: { status: states[t as unknown as string] },
      }),
    });
    const a = adapter(api);
    for (const [s, want] of [
      ['confirmed', 'active'],
      ['cancelled', 'cancelled'],
      ['paused', 'paused'],
      ['rejected', 'rejected'],
      ['initiated', 'pending'],
    ] as const) {
      states.token_Fix0001 = s;
      expect(await a.fetchMandate({ customerId: 'cust_Fix0001', tokenId: 'token_Fix0001' })).toBe(
        want,
      );
    }
    expect(await a.fetchMandate({ customerId: null, tokenId: 'token_Fix0001' })).toBeNull();
  });

  it('webhooks: signature first, event id per header, payment, token and refund events reduced', () => {
    const a = adapter(stubApi().api);
    const body = JSON.stringify({
      entity: 'event',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: 'pay_Fix0001', order_id: 'order_Fix0001', token_id: 'token_Fix0001' },
        },
      },
    });
    const fact = a.parseWebhook(body, {
      'x-razorpay-signature': hmac(body, WEBHOOK_SECRET),
      'x-razorpay-event-id': 'evt_Fix0001',
    });
    expect(fact).toMatchObject({
      eventId: 'evt_Fix0001',
      kind: 'payment',
      providerPaymentId: 'pay_Fix0001',
      providerOrderId: 'order_Fix0001',
    });
    expect(() => a.parseWebhook(body, { 'x-razorpay-signature': hmac(body) })).toThrow(
      VerificationError,
    );
    const token = JSON.stringify({
      event: 'token.cancelled',
      payload: { token: { entity: { id: 'token_Fix0001' } } },
    });
    expect(
      a.parseWebhook(token, { 'x-razorpay-signature': hmac(token, WEBHOOK_SECRET) }),
    ).toMatchObject({
      kind: 'mandate',
      tokenId: 'token_Fix0001',
      mandateStatus: 'cancelled',
    });
    const other = JSON.stringify({ event: 'invoice.paid', payload: {} });
    const f = a.parseWebhook(other, { 'x-razorpay-signature': hmac(other, WEBHOOK_SECRET) });
    expect(f.kind).toBe('ignored');
    expect(f.eventId).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('refunds and cancels mandates (UPI by the cancel call, cards by deleting the token); tests the keys', async () => {
    const { api, calls } = stubApi();
    const a = adapter(api);
    expect(await a.refund('pay_Fix0001', 412882, {})).toEqual({
      refundId: 'rfnd_Fix0001',
      status: 'processed',
    });
    await a.cancelMandate({ customerId: 'cust_Fix0001', tokenId: 'token_Fix0001', method: 'upi' });
    expect(calls.at(-1)).toEqual({
      name: 'cancelToken',
      args: ['cust_Fix0001', 'token_Fix0001', 'upi'],
    });
    expect(await a.testConnection()).toEqual({ ok: true });
    const bad = stubApi({
      ping: () => {
        throw new RazorpayError(401, 'Authentication failed');
      },
    });
    expect(await adapter(bad.api).testConnection()).toEqual({
      ok: false,
      error: 'Razorpay refused the key id or key secret.',
    });
    expect(a.autoDebitLimit('INR')).toBe(1_500_000);
    expect(a.autoDebitLimit('USD')).toBeNull();
  });
});
