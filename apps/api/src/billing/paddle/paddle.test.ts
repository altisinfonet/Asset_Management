import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OutboundPolicy } from '../../outbound/index.js';
import { acceptedCurrencies, isMerchantOfRecord, VerificationError } from '../adapters/adapter.js';
import {
  externalSubscriptionOf,
  PaddleAdapter,
  paddleMethodLabel,
  providerPaymentOf,
} from '../adapters/paddle.js';
import { CREDENTIAL_FIELDS, modeOfKeyId } from '../adapters/phase2.js';
import { preferMerchantOfRecord } from '../providers.service.js';
import {
  PaddleApi,
  PaddleError,
  type PaddleSubscription,
  type PaddleTransaction,
} from './paddle-api.js';
import {
  paddleSignature,
  parseSignatureHeader,
  signatureHeader,
  verifyPaddleSignature,
} from './signatures.js';

/**
 * Paddle Billing (ED-89) on RECORDED FIXTURES: the shapes of Paddle's API reference (developer.paddle.com, read
 * 2026-12-16: the transaction of create-transaction and get-transaction, the subscription of get-subscription, the
 * adjustment of create-adjustment, the webhook envelope of webhooks/overview and the signature of
 * webhooks/signature-verification), with made-up ids and amounts. No network: the adapter talks to a stand-in API.
 */

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);
// generated per run: nothing realistic-looking in the repository
const SECRET = `pdl_ntfset_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;

/** A completed transaction of a recurring item, as `GET /transactions/{id}?include=address` answers it. */
const completed = (over: Partial<PaddleTransaction> = {}): PaddleTransaction => ({
  id: 'txn_01hv8wptq8987qeep44cyrewp9',
  status: 'completed',
  customer_id: 'ctm_01hv8wpts7nhjkdrcmvsp0ksx2',
  address_id: 'add_01hv8wpts9xa2ce2c9d1qv7tbx',
  subscription_id: 'sub_01hv8x29kz0t586xy6zn1a62ny',
  invoice_number: '325-10566',
  origin: 'web',
  currency_code: 'USD',
  custom_data: {
    at_subscription: `sub_${'a'.repeat(32)}`,
    at_payment: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
  },
  billing_period: { starts_at: '2026-12-16T10:00:00.000Z', ends_at: '2027-01-16T10:00:00.000Z' },
  details: {
    totals: {
      subtotal: '10000',
      tax: '2000',
      total: '12000',
      grand_total: '12000',
      currency_code: 'USD',
    },
    line_items: [
      {
        id: 'txnitm_01hv8wt98jahpbm1t1tzr06z6n',
        price_id: 'pri_01hv8wt98jahpbm1t1tzr06z6p',
        quantity: 1,
      },
    ],
  },
  payments: [
    {
      status: 'captured',
      error_code: null,
      method_details: { type: 'card', card: { type: 'visa', last4: '3184' } },
    },
  ],
  checkout: { url: 'https://example.test/pay?_ptxn=txn_01hv8wptq8987qeep44cyrewp9' },
  address: { id: 'add_01hv8wpts9xa2ce2c9d1qv7tbx', country_code: 'US' },
  ...over,
});

const subscription = (over: Partial<PaddleSubscription> = {}): PaddleSubscription => ({
  id: 'sub_01hv8x29kz0t586xy6zn1a62ny',
  status: 'active',
  customer_id: 'ctm_01hv8wpts7nhjkdrcmvsp0ksx2',
  address_id: 'add_01hv8wpts9xa2ce2c9d1qv7tbx',
  currency_code: 'USD',
  current_billing_period: {
    starts_at: '2026-12-16T10:00:00.000Z',
    ends_at: '2027-01-16T10:00:00.000Z',
  },
  next_billed_at: '2027-01-16T10:00:00.000Z',
  scheduled_change: null,
  items: [
    {
      quantity: 1,
      price: { id: 'pri_01hv8wt98jahpbm1t1tzr06z6p', product_id: 'pro_01hv8wt7f1yjwy8ka1v2bd3xpe' },
    },
  ],
  custom_data: { at_subscription: `sub_${'a'.repeat(32)}` },
  management_urls: {
    update_payment_method: 'https://sandbox-buy.paddle.com/subscription/update?token=x',
    cancel: 'https://sandbox-buy.paddle.com/subscription/cancel?token=x',
  },
  ...over,
});

/** A stand-in for the API: answers the fixtures and records every call. */
function stubApi(answers: Partial<Record<keyof PaddleApi, unknown>> = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const api = new Proxy(
    {},
    {
      get:
        (_t, name: string) =>
        async (...args: unknown[]) => {
          calls.push({ name, args });
          const a = answers[name as keyof PaddleApi];
          if (a instanceof Error) throw a;
          return typeof a === 'function' ? (a as (...x: unknown[]) => unknown)(...args) : a;
        },
    },
  ) as PaddleApi;
  return { api, calls };
}

const adapter = (
  api: PaddleApi,
  over: Partial<ConstructorParameters<typeof PaddleAdapter>[0]> = {},
) =>
  new PaddleAdapter({
    apiKey: 'pdl_sdbx_apikey_unit',
    clientToken: 'test_unitclienttoken',
    webhookSecret: SECRET,
    mode: 'test',
    timeoutMs: 1000,
    api,
    now: () => NOW,
    productIds: { starter: 'pro_starter000000000000000001', pro: 'pro_pro00000000000000000000001' },
    ...over,
  });

describe('Paddle webhook signature (developer.paddle.com/webhooks/signature-verification)', () => {
  const body =
    '{"event_id":"evt_01h8441jx8x1q971q9ksksqh82","event_type":"transaction.completed","data":{}}';

  it('h1 is the hex HMAC-SHA256 of ts:body; verified in constant time; any h1 may match (secret rotation)', () => {
    const header = signatureHeader(SECRET, body, NOW);
    expect(header).toMatch(/^ts=\d{10};h1=[0-9a-f]{64}$/);
    expect(verifyPaddleSignature(SECRET, header, body)).toBe(true);
    expect(verifyPaddleSignature(SECRET, header, `${body} `)).toBe(false);
    expect(verifyPaddleSignature('another-secret', header, body)).toBe(false);
    const ts = String(Math.floor(NOW / 1000));
    const rotated = `ts=${ts};h1=${'0'.repeat(64)};h1=${paddleSignature(SECRET, ts, body)}`;
    expect(verifyPaddleSignature(SECRET, rotated, body)).toBe(true);
    expect(parseSignatureHeader(rotated)?.h1).toHaveLength(2);
  });

  it('a malformed header is refused', () => {
    for (const h of [
      undefined,
      '',
      'h1=abc',
      `ts=abc;h1=${'a'.repeat(64)}`,
      'ts=1671552777',
      ['x'],
    ]) {
      expect(verifyPaddleSignature(SECRET, h, body)).toBe(false);
    }
  });
});

describe('Paddle webhooks reduced to facts', () => {
  const a = adapter(stubApi().api);
  const post = (type: string, data: Record<string, unknown>, ts = NOW) => {
    const body = JSON.stringify({
      event_id: 'evt_01h8441jx8x1q971q9ksksqh82',
      event_type: type,
      occurred_at: '2026-12-16T10:00:00.000Z',
      notification_id: 'ntf_01h8441jx8x1q971q9ksksqh83',
      data,
    });
    return a.parseWebhook(body, { 'paddle-signature': signatureHeader(SECRET, body, ts) });
  };

  it('transaction.completed / .paid / .payment_failed / .past_due: a payment (its state fetched)', () => {
    for (const type of [
      'transaction.completed',
      'transaction.paid',
      'transaction.payment_failed',
      'transaction.past_due',
    ]) {
      expect(post(type, completed() as unknown as Record<string, unknown>)).toMatchObject({
        eventId: 'evt_01h8441jx8x1q971q9ksksqh82',
        event: type,
        kind: 'payment',
        providerOrderId: 'txn_01hv8wptq8987qeep44cyrewp9',
        subscriptionId: 'sub_01hv8x29kz0t586xy6zn1a62ny',
      });
    }
  });

  it('subscription.*: the subscription (fetched)', () => {
    for (const type of [
      'subscription.created',
      'subscription.activated',
      'subscription.updated',
      'subscription.canceled',
      'subscription.past_due',
      'subscription.paused',
      'subscription.resumed',
    ]) {
      expect(post(type, subscription() as unknown as Record<string, unknown>)).toMatchObject({
        kind: 'subscription',
        subscriptionId: 'sub_01hv8x29kz0t586xy6zn1a62ny',
      });
    }
  });

  it('adjustment.created / .updated of a refund: its status; other actions ignored', () => {
    const adj = {
      id: 'adj_01hvgf2s84dr6reszzg29zbvcm',
      action: 'refund',
      transaction_id: 'txn_01hv8wptq8987qeep44cyrewp9',
    };
    expect(post('adjustment.created', { ...adj, status: 'pending_approval' })).toMatchObject({
      kind: 'refund',
      refundId: adj.id,
      refundStatus: 'pending',
    });
    expect(post('adjustment.updated', { ...adj, status: 'approved' })).toMatchObject({
      refundStatus: 'processed',
    });
    expect(post('adjustment.updated', { ...adj, status: 'rejected' })).toMatchObject({
      refundStatus: 'failed',
    });
    expect(
      post('adjustment.updated', { ...adj, action: 'chargeback', status: 'approved' }).kind,
    ).toBe('ignored');
    expect(post('customer.created', { id: 'ctm_01hv8wpts7nhjkdrcmvsp0ksx2' }).kind).toBe('ignored');
  });

  it('a stale or future timestamp (over 5 minutes), a wrong signature, a body without an event id: refused', () => {
    expect(() => post('transaction.completed', {}, NOW - 6 * 60_000)).toThrow(VerificationError);
    expect(() => post('transaction.completed', {}, NOW + 6 * 60_000)).toThrow(VerificationError);
    expect(() =>
      a.parseWebhook('{}', { 'paddle-signature': signatureHeader('wrong', '{}', NOW) }),
    ).toThrow(VerificationError);
    expect(() =>
      a.parseWebhook('{}', { 'paddle-signature': signatureHeader(SECRET, '{}', NOW) }),
    ).toThrow('webhook_body');
  });
});

describe('Paddle entities as our neutral facts', () => {
  it("a completed transaction: paid, our amount before tax, Paddle's total, its country and invoice, the subscription as the mandate", () => {
    expect(providerPaymentOf(completed())).toMatchObject({
      providerPaymentId: 'txn_01hv8wptq8987qeep44cyrewp9',
      providerOrderId: 'txn_01hv8wptq8987qeep44cyrewp9',
      status: 'paid',
      amount: 10_000,
      currency: 'USD',
      amountCharged: 12_000,
      payerCountry: 'US',
      invoiceNumber: '325-10566',
      international: null,
      cardCountry: null,
      mandate: {
        tokenId: 'sub_01hv8x29kz0t586xy6zn1a62ny',
        method: 'card',
        label: 'Visa ending 3184',
        status: 'active',
      },
      external: {
        subscriptionId: 'sub_01hv8x29kz0t586xy6zn1a62ny',
        origin: 'web',
        period: {
          start: new Date('2026-12-16T10:00:00.000Z'),
          end: new Date('2027-01-16T10:00:00.000Z'),
        },
      },
    });
    expect(providerPaymentOf(completed({ status: 'paid' })).status).toBe('paid');
  });

  it('draft, ready, billed, past due: pending; canceled: failed; no mandate before Paddle linked the subscription', () => {
    for (const status of ['draft', 'ready', 'billed', 'past_due']) {
      const p = providerPaymentOf(completed({ status }));
      expect([p.status, p.providerPaymentId, p.mandate]).toEqual(['pending', null, null]);
    }
    expect(providerPaymentOf(completed({ status: 'canceled' })).status).toBe('failed');
    expect(providerPaymentOf(completed({ subscription_id: null })).mandate).toBeNull();
    expect(providerPaymentOf(completed({ address: null })).payerCountry).toBeNull();
  });

  it('the payment method label from method_details', () => {
    expect(paddleMethodLabel(completed()).label).toBe('Visa ending 3184');
    expect(
      paddleMethodLabel(
        completed({ payments: [{ status: 'captured', method_details: { type: 'paypal' } }] }),
      ),
    ).toEqual({ method: 'unknown', label: 'paypal' });
    expect(paddleMethodLabel(completed({ payments: [] }))).toEqual({
      method: 'unknown',
      label: null,
    });
  });

  it('a subscription: status, period, scheduled cancellation or pause, our references, the update link', () => {
    expect(externalSubscriptionOf(subscription())).toMatchObject({
      id: 'sub_01hv8x29kz0t586xy6zn1a62ny',
      status: 'active',
      cancelScheduled: false,
      currentPeriod: { end: new Date('2027-01-16T10:00:00.000Z') },
      customData: { at_subscription: `sub_${'a'.repeat(32)}` },
      updatePaymentUrl: 'https://sandbox-buy.paddle.com/subscription/update?token=x',
    });
    expect(
      externalSubscriptionOf(
        subscription({
          scheduled_change: { action: 'cancel', effective_at: '2027-01-16T10:00:00.000Z' },
        }),
      ).cancelScheduled,
    ).toBe(true);
    expect(
      externalSubscriptionOf(
        subscription({
          scheduled_change: { action: 'pause', effective_at: '2027-01-16T10:00:00.000Z' },
        }),
      ).pauseScheduled,
    ).toBe(true);
    expect(
      externalSubscriptionOf(subscription({ status: 'canceled', current_billing_period: null }))
        .currentPeriod,
    ).toBeNull();
  });
});

describe('the Paddle adapter calls', () => {
  it("a checkout is a transaction with a non-catalog price for the plan's product, tax added on top, our references", async () => {
    const { api, calls } = stubApi({
      createTransaction: completed({ status: 'draft', subscription_id: null }),
    });
    const start = await adapter(api).createCheckout({
      paymentId: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
      subscriptionRef: `sub_${'b'.repeat(32)}`,
      amount: 10_000,
      currency: 'USD',
      description: 'Starter plan, yearly',
      payer: { name: 'Jo', email: 'jo@example.org' },
      mandate: { maxAmount: 10_000, frequency: 'yearly', expireAt: 0 },
      customerId: null,
      notes: { plan: 'starter', interval: 'yearly', tenant_id: 't1' },
    });
    expect(start).toEqual({
      kind: 'browser',
      providerOrderId: 'txn_01hv8wptq8987qeep44cyrewp9',
      customerId: null,
      checkout: {
        keyId: 'test_unitclienttoken',
        orderId: 'txn_01hv8wptq8987qeep44cyrewp9',
        customerId: null,
        recurring: true,
        environment: 'sandbox',
      },
    });
    expect(calls[0]).toEqual({
      name: 'createTransaction',
      args: [
        {
          items: [
            {
              quantity: 1,
              price: {
                description: 'Asset Tracker Starter plan, yearly',
                name: 'Asset Tracker Starter plan, yearly',
                billing_cycle: { interval: 'year', frequency: 1 },
                tax_mode: 'external',
                unit_price: { amount: '10000', currency_code: 'USD' },
                product_id: 'pro_starter000000000000000001',
              },
            },
          ],
          currency_code: 'USD',
          collection_mode: 'automatic',
          custom_data: {
            at_subscription: `sub_${'b'.repeat(32)}`,
            at_payment: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
            at_tenant: 't1',
          },
        },
      ],
    });
  });

  it('without prepared products the checkout carries an inline product with the tax category', async () => {
    const { api, calls } = stubApi({ createTransaction: completed({ status: 'draft' }) });
    await adapter(api, { productIds: null, taxCategory: 'standard' }).createCheckout({
      paymentId: 'p',
      subscriptionRef: 's',
      amount: 1,
      currency: 'EUR',
      description: 'Pro plan, monthly',
      payer: { name: null, email: null },
      mandate: null,
      customerId: null,
      notes: { plan: 'pro' },
    });
    const price = (calls[0]!.args[0] as { items: Array<{ price: Record<string, unknown> }> })
      .items[0]!.price;
    expect(price.product).toEqual({ name: 'Asset Tracker Pro', tax_category: 'standard' });
    expect(price.billing_cycle).toEqual({ interval: 'month', frequency: 1 });
  });

  it('verification fetches the transaction: paid with our currency and amount before tax, else refused', async () => {
    const ok = adapter(stubApi({ fetchTransaction: completed() }).api);
    const expected = {
      providerOrderId: 'txn_01hv8wptq8987qeep44cyrewp9',
      amount: 10_000,
      currency: 'USD',
    };
    await expect(ok.verifyCheckout(expected, {})).resolves.toMatchObject({ status: 'paid' });
    await expect(ok.verifyCheckout({ ...expected, amount: 9_999 }, {})).rejects.toThrow(
      'amount_mismatch',
    );
    await expect(ok.verifyCheckout({ ...expected, currency: 'EUR' }, {})).rejects.toThrow(
      'currency_mismatch',
    );
    await expect(
      ok.verifyCheckout({ ...expected, providerOrderId: 'txn_other0000000000000000000' }, {}),
    ).rejects.toThrow('order_mismatch');
    const pending = adapter(stubApi({ fetchTransaction: completed({ status: 'ready' }) }).api);
    await expect(pending.verifyCheckout(expected, {})).rejects.toThrow('status_pending');
    const gone = adapter(stubApi({ fetchTransaction: completed({ status: 'canceled' }) }).api);
    await expect(gone.verifyCheckout(expected, {})).rejects.toThrow('status_failure');
  });

  it('a refund is an adjustment: the whole payment full, a part partial with its tax in proportion', async () => {
    const adj = {
      id: 'adj_01hvgf2s84dr6reszzg29zbvcm',
      action: 'refund',
      transaction_id: 'txn_01hv8wptq8987qeep44cyrewp9',
      status: 'pending_approval',
    };
    const { api, calls } = stubApi({ fetchTransaction: completed(), createAdjustment: adj });
    const a = adapter(api);
    await expect(
      a.refund('txn_01hv8wptq8987qeep44cyrewp9', 10_000, { reason: 'Customer left.' }),
    ).resolves.toEqual({ refundId: adj.id, status: 'pending' });
    expect(calls[1]!.args[0]).toEqual({
      action: 'refund',
      transaction_id: 'txn_01hv8wptq8987qeep44cyrewp9',
      reason: 'Customer left.',
      type: 'full',
    });
    await a.refund('txn_01hv8wptq8987qeep44cyrewp9', 2_500, {});
    expect(calls[3]!.args[0]).toEqual({
      action: 'refund',
      transaction_id: 'txn_01hv8wptq8987qeep44cyrewp9',
      reason: 'refund',
      type: 'partial',
      items: [{ item_id: 'txnitm_01hv8wt98jahpbm1t1tzr06z6n', type: 'partial', amount: '3000' }],
    });
    const approved = adapter(
      stubApi({ fetchTransaction: completed(), createAdjustment: { ...adj, status: 'approved' } })
        .api,
    );
    expect((await approved.refund('txn_01hv8wptq8987qeep44cyrewp9', 10_000, {})).status).toBe(
      'processed',
    );
  });

  it('cancel: at the period end (scheduled), at once, never twice; a paused one only immediately', async () => {
    const { api, calls } = stubApi({
      fetchSubscription: subscription(),
      cancelSubscription: subscription(),
    });
    const a = adapter(api);
    await a.merchantOfRecord.cancelSubscription('sub_01hv8x29kz0t586xy6zn1a62ny', 'period_end');
    expect(calls.at(-1)).toEqual({
      name: 'cancelSubscription',
      args: ['sub_01hv8x29kz0t586xy6zn1a62ny', 'next_billing_period'],
    });
    await a.cancelMandate({ tokenId: 'sub_01hv8x29kz0t586xy6zn1a62ny' });
    expect(calls.at(-1)!.args[1]).toBe('immediately');
    const done = stubApi({ fetchSubscription: subscription({ status: 'canceled' }) });
    await adapter(done.api).merchantOfRecord.cancelSubscription('sub_x', 'now');
    expect(done.calls.map((c) => c.name)).toEqual(['fetchSubscription']);
    const scheduled = stubApi({
      fetchSubscription: subscription({
        scheduled_change: { action: 'cancel', effective_at: 'x' },
      }),
    });
    await adapter(scheduled.api).merchantOfRecord.cancelSubscription('sub_x', 'period_end');
    expect(scheduled.calls.map((c) => c.name)).toEqual(['fetchSubscription']);
    const paused = stubApi({
      fetchSubscription: subscription({ status: 'paused' }),
      cancelSubscription: subscription(),
    });
    await adapter(paused.api).merchantOfRecord.cancelSubscription('sub_x', 'period_end');
    expect(paused.calls.at(-1)!.args[1]).toBe('immediately');
  });

  it("change of plan: the whole item list, the plan's product, prorated with the next renewal; refused without products", async () => {
    const { api, calls } = stubApi({ updateSubscription: subscription() });
    await adapter(api).merchantOfRecord.changeSubscription('sub_01hv8x29kz0t586xy6zn1a62ny', {
      plan: 'pro',
      interval: 'monthly',
      amount: 30_000,
      currency: 'USD',
      description: 'Pro plan, monthly',
    });
    expect(calls[0]!.args[1]).toEqual({
      items: [
        {
          quantity: 1,
          price: expect.objectContaining({
            product_id: 'pro_pro00000000000000000000001',
            unit_price: { amount: '30000', currency_code: 'USD' },
            billing_cycle: { interval: 'month', frequency: 1 },
          }),
        },
      ],
      proration_billing_mode: 'prorated_next_billing_period',
    });
    await expect(
      adapter(api, { productIds: null }).merchantOfRecord.changeSubscription('sub_x', {
        plan: 'pro',
        interval: 'monthly',
        amount: 1,
        currency: 'USD',
        description: 'x',
      }),
    ).rejects.toBeInstanceOf(PaddleError);
  });

  it('the connection test: event types, then the products found by our custom data or created once', async () => {
    const created: unknown[] = [];
    const { api } = stubApi({
      ping: undefined,
      listProducts: [
        {
          id: 'pro_existing00000000000000001',
          name: 'Asset Tracker Starter',
          custom_data: { asset_tracker_plan: 'starter' },
        },
      ],
      createProduct: (body: unknown) => {
        created.push(body);
        return { id: 'pro_created000000000000000001', name: 'x' };
      },
    });
    const r = await adapter(api, { productIds: null }).testConnection();
    expect(r).toEqual({
      ok: true,
      settings: {
        product_ids: {
          starter: 'pro_existing00000000000000001',
          pro: 'pro_created000000000000000001',
        },
      },
    });
    expect(created).toEqual([
      {
        name: 'Asset Tracker Pro',
        tax_category: 'saas',
        description: expect.any(String),
        custom_data: { asset_tracker_plan: 'pro' },
      },
    ]);
    const refused = adapter(
      stubApi({
        ping: new PaddleError(401, 'Authentication token passed is invalid.', 'invalid_token'),
      }).api,
    );
    expect(await refused.testConnection()).toEqual({
      ok: false,
      error: 'Paddle refused the API key (sandbox): invalid_token.',
    });
    const down = adapter(stubApi({ ping: new PaddleError(0, 'network') }).api);
    expect(await down.testConnection()).toEqual({
      ok: false,
      error: 'Paddle could not be reached.',
    });
  });

  it('never charges a mandate (Paddle renews); no phone, no method choice, no automatic-debit limit', async () => {
    const a = adapter(stubApi().api);
    expect((await a.chargeMandate({} as never)).status).toBe('failed');
    expect(a.requiresPhone()).toBe(false);
    expect(a.mandateMethods()).toEqual([]);
    expect(a.autoDebitLimit()).toBeNull();
  });
});

describe('the kind paddle', () => {
  it('is a Merchant of Record, never offered for INR; USD, EUR and GBP when not set', () => {
    expect(isMerchantOfRecord('paddle')).toBe(true);
    expect(isMerchantOfRecord('razorpay')).toBe(false);
    expect(acceptedCurrencies('paddle', {})).toEqual(['USD', 'EUR', 'GBP']);
    expect(acceptedCurrencies('paddle', { currencies: ['INR', 'JPY'] })).toEqual(['JPY']);
  });

  it('its credential fields and the mode its client-side token says', () => {
    expect(CREDENTIAL_FIELDS.paddle).toMatchObject({
      keyId: 'Client-side token',
      secrets: ['api_key', 'webhook_secret'],
      built: true,
    });
    expect(modeOfKeyId('paddle', 'test_abc')).toBe('test');
    expect(modeOfKeyId('paddle', 'live_abc')).toBe('live');
  });

  it('is offered first outside India and never in India', () => {
    const offered = [
      { kind: 'razorpay' as const },
      { kind: 'paddle' as const },
      { kind: 'fake' as const },
    ];
    expect(preferMerchantOfRecord(offered, 'US').map((p) => p.kind)).toEqual([
      'paddle',
      'razorpay',
      'fake',
    ]);
    expect(preferMerchantOfRecord(offered, 'IN').map((p) => p.kind)).toEqual(['razorpay', 'fake']);
  });
});

describe('PaddleApi over HTTP (Bearer, Paddle-Version 1, data envelope, errors without secrets)', () => {
  let server: Server;
  let base = '';
  const seen: Array<{ method?: string; url?: string; auth?: string; version?: string }> = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        version: req.headers['paddle-version'] as string,
      });
      res.setHeader('content-type', 'application/json');
      if (req.url?.startsWith('/transactions/txn_missing')) {
        res.statusCode = 404;
        res.end(
          JSON.stringify({
            error: {
              type: 'request_error',
              code: 'not_found',
              detail: 'Entity txn_missing not found',
              documentation_url: 'https://developer.paddle.com/errors/shared/not_found',
            },
            meta: { request_id: 'r' },
          }),
        );
        return;
      }
      if (req.url === '/event-types') {
        res.statusCode = 503;
        res.end('{}');
        return;
      }
      res.end(JSON.stringify({ data: completed(), meta: { request_id: 'r' } }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const api = () =>
    new PaddleApi({
      baseUrl: base,
      apiKey: 'pdl_sdbx_apikey_http',
      policy: new OutboundPolicy(base.replace('http://', '')),
      timeoutMs: 2000,
      retryDelayMs: 0,
    });

  it('reads the entity, with the headers', async () => {
    expect((await api().fetchTransaction('txn_01hv8wptq8987qeep44cyrewp9')).id).toBe(
      'txn_01hv8wptq8987qeep44cyrewp9',
    );
    expect(seen.at(-1)).toEqual({
      method: 'GET',
      url: '/transactions/txn_01hv8wptq8987qeep44cyrewp9?include=address',
      auth: 'Bearer pdl_sdbx_apikey_http',
      version: '1',
    });
  });

  it("a 4xx carries Paddle's detail and code (never the key); a 5xx a fixed text, reads retried", async () => {
    const err = await api()
      .fetchTransaction('txn_missing')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaddleError);
    expect(err).toMatchObject({
      status: 404,
      providerMessage: 'Entity txn_missing not found',
      code: 'not_found',
    });
    expect(String(err)).not.toContain('pdl_sdbx_apikey_http');
    const before = seen.length;
    const down = await api()
      .ping()
      .catch((e: unknown) => e);
    expect(down).toMatchObject({ status: 503, providerMessage: 'HTTP 503' });
    expect(seen.length - before).toBe(3);
  });
});
