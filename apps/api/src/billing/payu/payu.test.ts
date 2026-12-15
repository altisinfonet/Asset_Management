import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakePayu } from '../../../test/support/fake-payu.js';
import { VerificationError } from '../adapters/adapter.js';
import {
  istDate,
  PAYU_PRE_DEBIT_LEAD_MS,
  PayuAdapter,
  type PayuAdapterOptions,
  upiPeakHour,
} from '../adapters/payu.js';
import {
  cardMandateWebhookHash,
  commandHash,
  hashMatches,
  paiseOf,
  requestHash,
  responseHash,
  rupees,
  upiMandateWebhookHash,
} from './hashes.js';

const sha512 = (s: string) => createHash('sha512').update(s).digest('hex');
const HOUR = 3_600_000;
/** 11:00 India time (05:30 UTC): outside NPCI's UPI peak hours. */
const MORNING = new Date('2027-01-05T03:00:00.000Z');

/**
 * PayU India (ED-85 phase 2) against a fake PayU on the loopback (recorded answer shapes of docs.payu.in, hashes
 * computed on its own side; key and salt generated per run). No network beyond 127.0.0.1.
 */
describe('PayU hashes', () => {
  const salt = randomBytes(16).toString('hex');
  it('request hash: key|txnid|amount|productinfo|firstname|email|udf1..udf5||||||SALT', () => {
    const f = {
      key: 'abc123',
      txnid: 't1',
      amount: '10.00',
      productinfo: 'Plan',
      firstname: 'Maria',
      email: 'm@example.org',
      udf1: 'u1',
    };
    expect(requestHash(salt, f)).toBe(
      sha512(`abc123|t1|10.00|Plan|Maria|m@example.org|u1||||||||||${salt}`),
    );
    // with a standing instruction the exact si_details string follows the empty udf6-udf10
    expect(requestHash(salt, { ...f, si_details: '{"a":1}' })).toBe(
      sha512(`abc123|t1|10.00|Plan|Maria|m@example.org|u1||||||||||{"a":1}|${salt}`),
    );
  });

  it('reverse hash: SALT|status||||||udf5..udf1|email|firstname|productinfo|amount|txnid|key (+ additional_charges)', () => {
    const f = {
      status: 'success',
      udf1: 'u1',
      email: 'm@example.org',
      firstname: 'Maria',
      productinfo: 'Plan',
      amount: '10.00',
      txnid: 't1',
      key: 'abc123',
    };
    expect(responseHash(salt, f)).toBe(
      sha512(`${salt}|success||||||||||u1|m@example.org|Maria|Plan|10.00|t1|abc123`),
    );
    expect(responseHash(salt, { ...f, additional_charges: '2.00' })).toBe(
      sha512(`2.00|${salt}|success||||||||||u1|m@example.org|Maria|Plan|10.00|t1|abc123`),
    );
  });

  it('server calls: key|command|var1|SALT; constant-time comparison refuses anything malformed', () => {
    const h = commandHash('k', 'verify_payment', 't1', salt);
    expect(h).toBe(sha512(`k|verify_payment|t1|${salt}`));
    expect(hashMatches(h, h.toUpperCase())).toBe(true);
    expect(hashMatches(h, h.slice(0, -1) + (h.endsWith('0') ? '1' : '0'))).toBe(false);
    expect(hashMatches(h, 'not-a-hash')).toBe(false);
    expect(hashMatches(h, undefined)).toBe(false);
  });

  it('amounts: paise <-> rupee strings', () => {
    expect(rupees(349900)).toBe('3499.00');
    expect(rupees(412882)).toBe('4128.82');
    expect(rupees(5)).toBe('0.05');
    expect(paiseOf('4128.82')).toBe(412882);
    expect(paiseOf('3499')).toBe(349900);
    expect(paiseOf('3499.5')).toBe(349950);
    expect(paiseOf(2)).toBe(200);
    expect(paiseOf('Not Found')).toBeNull();
    expect(paiseOf(null)).toBeNull();
  });

  it('India dates and the UPI peak hours', () => {
    expect(istDate(new Date('2027-01-05T19:00:00Z'))).toBe('2027-01-06');
    expect(upiPeakHour(new Date('2027-01-05T05:00:00Z'))).toBe(true); // 10:30 IST
    expect(upiPeakHour(new Date('2027-01-05T03:00:00Z'))).toBe(false); // 08:30 IST
    expect(upiPeakHour(new Date('2027-01-05T13:30:00Z'))).toBe(true); // 19:00 IST
    expect(upiPeakHour(new Date('2027-01-05T16:00:00Z'))).toBe(false); // 21:30 IST
  });
});

describe('PayuAdapter (fake PayU)', () => {
  let fake: FakePayu;
  let clock = MORNING;
  const adapter = (over: Partial<PayuAdapterOptions> = {}) =>
    new PayuAdapter({
      merchantKey: fake.key,
      salt: fake.salt,
      mode: 'test',
      baseUrl: fake.baseUrl,
      returnUrl: (id) => `https://app.example.org/v1/billing/checkout-return/${id}`,
      timeoutMs: 5_000,
      outboundAllowlist: `127.0.0.1:${fake.port}`,
      inrAutoDebitLimit: 1_500_000,
      retryDelayMs: 0,
      now: () => clock,
      ...over,
    });
  const checkoutOf = (a: PayuAdapter, amount = 412882, over: Record<string, unknown> = {}) =>
    a.createCheckout({
      paymentId: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
      subscriptionRef: 'sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e0f',
      amount,
      currency: 'INR',
      description: 'Starter plan, monthly',
      payer: { name: 'Maria López', email: 'maria@example.org', contact: '+91 90000 90000' },
      mandate: { maxAmount: amount, frequency: 'monthly', expireAt: 2_000_000_000 },
      customerId: null,
      notes: {},
      ...over,
    });

  beforeAll(async () => {
    fake = await new FakePayu().start();
  });
  afterAll(async () => {
    await fake?.stop();
  });
  beforeEach(() => {
    clock = MORNING;
    fake.debitOutcome = 'captured';
    fake.preDebitRefusal = null;
    fake.failNext = null;
  });

  it('hosted checkout: a form for PayU with the hash computed on the server, the salt nowhere', async () => {
    const started = await checkoutOf(adapter());
    expect(started.kind).toBe('browser');
    if (started.kind !== 'browser') return;
    const form = started.checkout.form!;
    expect(form.action).toBe(`${fake.baseUrl}/_payment`);
    expect(form.method).toBe('POST');
    expect(form.fields).toMatchObject({
      key: fake.key,
      txnid: started.providerOrderId,
      amount: '4128.82',
      productinfo: 'Starter plan monthly',
      firstname: 'Maria L pez',
      email: 'maria@example.org',
      phone: '9000090000',
      udf1: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
      surl: 'https://app.example.org/v1/billing/checkout-return/0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
      api_version: '7',
      si: '1',
      enforce_paymethod: 'creditcard|debitcard|upi',
    });
    expect(started.providerOrderId.length).toBeLessThanOrEqual(25);
    expect(JSON.parse(form.fields.si_details!)).toEqual({
      billingAmount: '4128.82',
      billingCurrency: 'INR',
      billingCycle: 'MONTHLY',
      billingInterval: 1,
      paymentStartDate: '2027-01-05',
      paymentEndDate: '2033-05-18',
    });
    // PayU's own computation accepts it
    expect(form.fields.hash).toBe(fake.requestHash(form.fields));
    expect(JSON.stringify(started)).not.toContain(fake.salt);
    expect(started.checkout.recurring).toBe(true);
  });

  it('no standing instruction above the automatic-debit limit; INR only; the operator can keep cards or UPI only', async () => {
    const big = await checkoutOf(adapter(), 12_978_820);
    if (big.kind !== 'browser') throw new Error('browser');
    expect(big.checkout.recurring).toBe(false);
    expect(big.checkout.form!.fields.si).toBeUndefined();
    expect(big.checkout.form!.fields.hash).toBe(fake.requestHash(big.checkout.form!.fields));
    await expect(checkoutOf(adapter(), 100, { currency: 'USD' })).rejects.toThrow(/INR/);
    const upi = await checkoutOf(adapter({ method: 'upi' }));
    if (upi.kind !== 'browser') throw new Error('browser');
    expect(upi.checkout.form!.fields.enforce_paymethod).toBe('upi');
    const live = new PayuAdapter({ ...adapterOpts(), mode: 'live', baseUrl: undefined });
    const l = await checkoutOf(live);
    if (l.kind !== 'browser') throw new Error('browser');
    expect(l.checkout.form!.action).toBe('https://secure.payu.in/_payment');
    const test = new PayuAdapter({ ...adapterOpts(), mode: 'test', baseUrl: undefined });
    const t = await checkoutOf(test);
    if (t.kind !== 'browser') throw new Error('browser');
    expect(t.checkout.form!.action).toBe('https://test.payu.in/_payment');
  });

  function adapterOpts(): PayuAdapterOptions {
    return {
      merchantKey: fake.key,
      salt: fake.salt,
      mode: 'test',
      returnUrl: () => 'https://app.example.org/r',
      timeoutMs: 5_000,
      inrAutoDebitLimit: 1_500_000,
    };
  }

  async function paidCheckout(
    a: PayuAdapter,
    opts: { mode?: 'CC' | 'UPI'; status?: 'success' | 'pending' } = {},
  ) {
    const started = await checkoutOf(a);
    if (started.kind !== 'browser') throw new Error('browser');
    const back = fake.pay(started.checkout.form!, opts);
    return { started, back };
  }

  it("card or UPI AutoPay: the customer's choice in the form, the operator's restriction, the notice lead", async () => {
    const a = adapter();
    expect(a.mandateMethods()).toEqual(['card', 'upi']);
    expect(adapter({ method: 'upi' }).mandateMethods()).toEqual(['upi']);
    expect(a.preDebitNoticeHours()).toBe(48);
    const form = async (x: PayuAdapter, over: Record<string, unknown>) => {
      const started = await checkoutOf(x, 412882, over);
      if (started.kind !== 'browser') throw new Error('browser');
      expect(started.checkout.form!.fields.hash).toBe(
        fake.requestHash(started.checkout.form!.fields),
      );
      return started.checkout.form!.fields;
    };
    expect((await form(a, { method: 'card' })).enforce_paymethod).toBe('creditcard|debitcard');
    expect((await form(a, { method: 'upi' })).enforce_paymethod).toBe('upi');
    expect((await form(a, {})).enforce_paymethod).toBe('creditcard|debitcard|upi');
    // no mobile number and no choice: UPI AutoPay (a card standing instruction needs one)
    const noPhone = await form(a, {
      payer: { name: 'Maria', email: 'maria@example.org', contact: null },
    });
    expect(noPhone.enforce_paymethod).toBe('upi');
    expect(noPhone.phone).toBeUndefined();
    expect((await form(adapter({ method: 'card' }), {})).enforce_paymethod).toBe(
      'creditcard|debitcard',
    );
  });

  it('verifies the answer: the reverse hash, then verify_payment of OUR txnid and amount; the mandate saved', async () => {
    const a = adapter();
    const { started, back } = await paidCheckout(a);
    const paid = await a.verifyCheckout(
      { providerOrderId: started.providerOrderId, amount: 412882, currency: 'INR' },
      back,
    );
    expect(paid).toMatchObject({
      status: 'paid',
      providerPaymentId: back.mihpayid,
      providerOrderId: started.providerOrderId,
      amount: 412882,
      currency: 'INR',
      mandate: {
        tokenId: back.mihpayid,
        customerId: 'card',
        method: 'card',
        label: 'Card ending 2346',
        status: 'active',
      },
    });
    expect(fake.requests.at(-1)).toMatchObject({
      command: 'verify_payment',
      var1: started.providerOrderId,
    });
  });

  it('refuses a bad hash, another txnid, another amount, and a payment PayU does not report paid', async () => {
    const a = adapter();
    const { started, back } = await paidCheckout(a);
    const expected = { providerOrderId: started.providerOrderId, amount: 412882, currency: 'INR' };
    const reason = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'accepted';
      } catch (err) {
        return err instanceof VerificationError ? err.reason : String(err);
      }
    };
    const flipped = back.hash!.slice(0, -1) + (back.hash!.endsWith('a') ? 'b' : 'a');
    expect(await reason(a.verifyCheckout(expected, { ...back, hash: flipped }))).toBe('signature');
    expect(await reason(a.verifyCheckout(expected, { ...back, amount: '1.00' }))).toBe('signature');
    expect(await reason(a.verifyCheckout(expected, { ...back, status: 'success', hash: '' }))).toBe(
      'signature',
    );
    expect(
      await reason(a.verifyCheckout({ ...expected, providerOrderId: 'atOther0001' }, back)),
    ).toBe('order_mismatch');
    expect(await reason(a.verifyCheckout({ ...expected, amount: 412883 }, back))).toBe(
      'amount_mismatch',
    );
    // PayU's own record says another amount (a forged callback with a genuine-looking hash cannot change it)
    fake.txns.get(started.providerOrderId)!.amount = '1.00';
    expect(await reason(a.verifyCheckout(expected, back))).toBe('amount_mismatch');

    const pending = await paidCheckout(a, { mode: 'UPI', status: 'pending' });
    expect(
      await reason(
        a.verifyCheckout(
          { providerOrderId: pending.started.providerOrderId, amount: 412882, currency: 'INR' },
          pending.back,
        ),
      ),
    ).toBe('status_pending');

    const s = await checkoutOf(a);
    if (s.kind !== 'browser') throw new Error('browser');
    const failed = fake.pay(s.checkout.form!, { status: 'failure' });
    expect(
      await reason(
        a.verifyCheckout(
          { providerOrderId: s.providerOrderId, amount: 412882, currency: 'INR' },
          failed,
        ),
      ),
    ).toBe('status_failure');
  });

  it('renewal: the pre-debit notification now, the debit 48 hours later (polling), captured', async () => {
    const a = adapter();
    const { back } = await paidCheckout(a);
    const charge = await a.chargeMandate({
      paymentId: '0193c1a0-0000-7000-8000-000000000001',
      subscriptionRef: 'sub_x',
      amount: 412882,
      currency: 'INR',
      description: 'Starter plan renewal',
      payer: { name: 'Maria', email: 'maria@example.org' },
      customerId: 'card',
      tokenId: back.mihpayid!,
      notes: {},
    });
    expect(charge.status).toBe('pending');
    if (charge.status !== 'pending') return;
    const pre = fake.requests.at(-1)!;
    expect(pre.command).toBe('pre_debit_SI');
    expect(JSON.parse(pre.var1)).toEqual({
      authpayuid: back.mihpayid,
      requestId: charge.providerOrderId,
      debitDate: istDate(new Date(MORNING.getTime() + PAYU_PRE_DEBIT_LEAD_MS)),
      amount: '4128.82',
      invoiceDisplayNumber: charge.providerOrderId,
    });
    expect(charge.providerPaymentId).toMatch(/^si\.\d+\.412882\.\d+\.card$/);
    const ref = {
      providerOrderId: charge.providerOrderId,
      providerPaymentId: charge.providerPaymentId,
    };
    // before the 48 hours: nothing is debited
    clock = new Date(MORNING.getTime() + 47 * HOUR);
    expect((await a.fetchPayment(ref)).status).toBe('pending');
    expect(fake.requests.some((r) => r.command === 'si_transaction')).toBe(false);
    // after: the debit with the same invoice number, then PayU's record
    clock = new Date(MORNING.getTime() + 49 * HOUR);
    const done = await a.fetchPayment(ref);
    expect(done).toMatchObject({ status: 'paid', amount: 412882, mandate: null });
    expect(done.providerPaymentId).toMatch(/^\d+$/);
    const debit = fake.requests.find((r) => r.command === 'si_transaction')!;
    expect(JSON.parse(debit.var1)).toMatchObject({
      authpayuid: back.mihpayid,
      invoiceDisplayNumber: charge.providerOrderId,
      txnid: charge.providerOrderId,
      amount: '4128.82',
    });
    // polled again: PayU's record answers, no second debit
    const before = fake.requests.filter((r) => r.command === 'si_transaction').length;
    expect((await a.fetchPayment(ref)).status).toBe('paid');
    expect(fake.requests.filter((r) => r.command === 'si_transaction').length).toBe(before);
  });

  it('renewal: a refused pre-debit or debit fails; an in-progress debit stays pending; UPI waits out the peak hours', async () => {
    const a = adapter();
    const { back } = await paidCheckout(a);
    const req = {
      paymentId: '0193c1a0-0000-7000-8000-000000000002',
      subscriptionRef: 'sub_x',
      amount: 412882,
      currency: 'INR',
      description: 'r',
      payer: { name: null, email: null },
      customerId: 'card',
      tokenId: back.mihpayid!,
      notes: {},
    };
    fake.preDebitRefusal = 'Mandate is not active';
    expect(await a.chargeMandate(req)).toMatchObject({
      status: 'failed',
      reason: 'Mandate is not active',
    });
    fake.preDebitRefusal = null;
    expect(await a.chargeMandate({ ...req, tokenId: null })).toMatchObject({ status: 'failed' });

    const later = new Date(MORNING.getTime() + 49 * HOUR);
    fake.debitOutcome = 'failed';
    const c1 = await a.chargeMandate(req);
    if (c1.status !== 'pending') throw new Error('pending');
    clock = later;
    expect(
      await a.fetchPayment({
        providerOrderId: c1.providerOrderId,
        providerPaymentId: c1.providerPaymentId,
      }),
    ).toMatchObject({ status: 'failed', failureReason: 'Basic authentication check failed' });

    clock = MORNING;
    fake.debitOutcome = 'in progress';
    const c2 = await a.chargeMandate(req);
    if (c2.status !== 'pending') throw new Error('pending');
    clock = later;
    expect(
      (
        await a.fetchPayment({
          providerOrderId: c2.providerOrderId,
          providerPaymentId: c2.providerPaymentId,
        })
      ).status,
    ).toBe('pending');

    // UPI AutoPay: no execution at 10:30 India time
    clock = MORNING;
    fake.debitOutcome = 'captured';
    const upi = await paidCheckout(a, { mode: 'UPI' });
    const c3 = await a.chargeMandate({ ...req, customerId: 'upi', tokenId: upi.back.mihpayid! });
    if (c3.status !== 'pending') throw new Error('pending');
    expect(c3.providerPaymentId).toMatch(/\.upi$/);
    const n = fake.requests.filter((r) => r.command === 'si_transaction').length;
    clock = new Date('2027-01-07T05:00:00.000Z'); // 10:30 IST, more than 48 hours later
    expect(
      (
        await a.fetchPayment({
          providerOrderId: c3.providerOrderId,
          providerPaymentId: c3.providerPaymentId,
        })
      ).status,
    ).toBe('pending');
    expect(fake.requests.filter((r) => r.command === 'si_transaction').length).toBe(n);
    clock = new Date('2027-01-07T09:00:00.000Z'); // 14:30 IST
    expect(
      (
        await a.fetchPayment({
          providerOrderId: c3.providerOrderId,
          providerPaymentId: c3.providerPaymentId,
        })
      ).status,
    ).toBe('paid');
  });

  it('webhooks: the payment form with its reverse hash; mandate events with theirs; a bad one is refused', async () => {
    const a = adapter();
    const { started } = await paidCheckout(a);
    const body = fake.callback(started.providerOrderId);
    const fact = a.parseWebhook(body, { 'content-type': 'application/x-www-form-urlencoded' });
    expect(fact).toMatchObject({
      kind: 'payment',
      event: 'payment.success',
      providerOrderId: started.providerOrderId,
    });
    expect(fact.eventId).toMatch(/^payu:\d+:success$/);
    const tampered = body.replace(/amount=[0-9.]+/, 'amount=1.00');
    expect(() =>
      a.parseWebhook(tampered, { 'content-type': 'application/x-www-form-urlencoded' }),
    ).toThrow(VerificationError);
    const otherKey = new PayuAdapter({ ...adapterOpts(), merchantKey: 'zzzzzz' });
    expect(() => otherKey.parseWebhook(body, {})).toThrow(VerificationError);

    const card = {
      status: 'cancelled',
      authPayuId: '16538344237',
      si_details: {
        billingAmount: 101,
        paymentStartDate: '2026-01-06',
        paymentEndDate: '2030-01-03',
      },
      message: 'Mandate cancelled',
      eventDate: '2026-12-24',
      notificationType: 'MANDATE_CANCELLATION',
      key: fake.key,
      udf1: '',
      udf2: '',
      udf3: '',
      udf4: '',
      udf5: '',
    };
    const signed = { ...card, hash: cardMandateWebhookHash(fake.salt, card) };
    expect(
      a.parseWebhook(JSON.stringify(signed), { 'content-type': 'application/json' }),
    ).toMatchObject({
      kind: 'mandate',
      tokenId: '16538344237',
      mandateStatus: 'cancelled',
    });
    expect(() =>
      a.parseWebhook(JSON.stringify({ ...signed, status: 'active' }), {
        'content-type': 'application/json',
      }),
    ).toThrow(VerificationError);

    const upi = {
      status: 'revoked',
      authpayuid: 19188766234,
      action: 'MANDATE_REVOKE',
      dateTime: '2026-12-15 16:45:39',
      amount: '10.00',
      endDate: '2036-12-01 00:00:00',
      key: fake.key,
    };
    expect(
      a.parseWebhook(JSON.stringify({ ...upi, hash: upiMandateWebhookHash(fake.salt, upi) }), {}),
    ).toMatchObject({ kind: 'mandate', tokenId: '19188766234', mandateStatus: 'cancelled' });
    expect(() => a.parseWebhook(JSON.stringify({ ...upi, hash: '00' }), {})).toThrow(
      VerificationError,
    );
    // refund notifications carry no hash (AUDIT B.102): marked unsigned, our refund reference picked up when named
    expect(
      a.parseWebhook(JSON.stringify({ action: 'refund', status: 'success', mihpayid: '1' }), {}),
    ).toMatchObject({
      kind: 'refund',
      providerPaymentId: null,
      signed: false,
      refundReference: null,
    });
    expect(
      a.parseWebhook(
        JSON.stringify({ action: 'refund', status: 'success', token: 'atr0123456789abcdef0123' }),
        {},
      ),
    ).toMatchObject({ kind: 'refund', signed: false, refundReference: 'atr0123456789abcdef0123' });
    expect(a.parseWebhook(JSON.stringify({ junk: 1 }), {})).toMatchObject({
      kind: 'ignored',
      signed: false,
    });
    expect(() => a.parseWebhook('{not json', { 'content-type': 'application/json' })).toThrow(
      VerificationError,
    );
  });

  it('refund, cancel of the mandate (card and UPI), connection test', async () => {
    const a = adapter();
    const { back } = await paidCheckout(a);
    const r = await a.refund(back.mihpayid!, 412882, {});
    expect(r.status).toBe('pending');
    expect(r.refundId).toMatch(/^\d+$/);
    expect(fake.refunds.at(-1)).toMatchObject({ mihpayid: back.mihpayid, amount: '4128.82' });
    expect(fake.refunds.at(-1)!.token.length).toBeLessThanOrEqual(23);

    await a.cancelMandate({ customerId: 'card', tokenId: back.mihpayid!, method: 'card' });
    expect(fake.requests.at(-1)!.command).toBe('mandate_revoke');
    expect(fake.mandates.get(back.mihpayid!)!.status).toBe('revoked');
    // already revoked: nothing more to stop
    await expect(
      a.cancelMandate({ customerId: 'card', tokenId: back.mihpayid!, method: 'card' }),
    ).resolves.toBeUndefined();
    const upi = await paidCheckout(a, { mode: 'UPI' });
    await a.cancelMandate({ customerId: 'upi', tokenId: upi.back.mihpayid!, method: 'upi' });
    expect(fake.requests.at(-1)!.command).toBe('upi_mandate_revoke');

    expect(await a.testConnection()).toEqual({ ok: true });
    expect(await adapter({ salt: randomBytes(16).toString('hex') }).testConnection()).toEqual({
      ok: false,
      error: 'PayU refused the merchant key or salt.',
    });
    // a read is retried after a 5xx
    fake.failNext = { status: 503, count: 1 };
    expect(await a.testConnection()).toEqual({ ok: true });
    const down = adapter({ baseUrl: 'http://127.0.0.1:1', outboundAllowlist: '127.0.0.1:1' });
    expect(await down.testConnection()).toEqual({ ok: false, error: 'PayU could not be reached.' });
  });
});
