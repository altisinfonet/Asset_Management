import { describe, expect, it } from 'vitest';
import { addInterval } from './catalogue.js';
import {
  acceptedCurrencies,
  methodsForCurrency,
  type PaymentProviderAdapter,
  PROVIDER_CURRENCY_SUPPORT,
  ProviderError,
  providerProblem,
} from './adapters/adapter.js';
import { FakeAdapter } from './adapters/fake.js';
import { ApiProblem } from '../platform/index.js';
import {
  checkMandateMethod,
  defaultMethodFor,
  mandateMethodsOf,
  phoneAlwaysRequired,
  phoneRequired,
  renewalSchedule,
  retryHours,
  subscriptionReference,
} from './engine.service.js';
import { takesCurrency } from './providers.service.js';
import { refundAmount, refundReference } from './refunds.js';
import {
  documentNumber,
  financialYear,
  gstinValid,
  money,
  splitTax,
  supplyForPayment,
  supplyOf,
  taxOn,
} from './gst.js';

describe('billing periods (ED-85)', () => {
  it('adds calendar months; the 31st becomes the last day of a shorter month', () => {
    expect(addInterval(new Date('2027-01-31T10:00:00Z'), 'monthly').toISOString()).toBe(
      '2027-02-28T10:00:00.000Z',
    );
    expect(addInterval(new Date('2027-03-15T00:00:00Z'), 'yearly').toISOString()).toBe(
      '2028-03-15T00:00:00.000Z',
    );
    expect(subscriptionReference('0193c1a0-0000-7000-8000-000000000001')).toBe(
      'sub_0193c1a0000070008000000000000001',
    );
  });
});

describe('GST of a payment (founder decision 2026-12-15, AUDIT B.102)', () => {
  it('an export only when the provider reports a foreign card (or the payment is not in INR); the typed country proves nothing', () => {
    const us = { country: 'US', stateCode: null };
    expect(supplyForPayment(us, '19', { currency: 'INR', international: null })).toMatchObject({
      supplyType: 'inter_state',
      placeOfSupply: 'India',
    });
    expect(supplyForPayment(us, '19', { currency: 'INR', international: false }).supplyType).toBe(
      'inter_state',
    );
    expect(supplyForPayment(us, '19', { currency: 'INR', international: true }).supplyType).toBe(
      'export',
    );
    expect(supplyForPayment(us, '19', { currency: 'USD' }).supplyType).toBe('export');
    // an Indian payer: as before (same state CGST + SGST, another IGST, none on record the supplier's)
    const wb = { country: 'IN', stateCode: '19' };
    expect(supplyForPayment(wb, '19', { currency: 'INR' }).supplyType).toBe('intra_state');
    expect(
      supplyForPayment({ country: 'IN', stateCode: '27' }, '19', { currency: 'INR' }).supplyType,
    ).toBe('inter_state');
    expect(
      supplyForPayment({ country: null, stateCode: null }, '19', { currency: 'INR' }).supplyType,
    ).toBe('intra_state');
    // even an Indian address paid with a foreign card is an export
    expect(supplyForPayment(wb, '19', { currency: 'INR', international: true }).supplyType).toBe(
      'export',
    );
  });

  it("a provider's own message never reaches the customer (AUDIT B.102)", () => {
    const logged: string[] = [];
    const p = providerProblem(new ProviderError(400, 'merchant acct 12345 not enabled for SI'), {
      warn: (m) => logged.push(m),
    });
    expect(p.code).toBe('payment-provider-error');
    expect(p.detail).not.toContain('12345');
    expect(logged.join(' ')).toContain('merchant acct 12345');
  });
});

describe('GST (ED-85)', () => {
  const supplier = '19';
  it('same state: CGST + SGST, half each; another state: IGST; outside India: an export without tax', () => {
    const intra = supplyOf({ country: 'IN', stateCode: '19' }, supplier);
    const inter = supplyOf({ country: 'IN', stateCode: '27' }, supplier);
    const exp = supplyOf({ country: 'US', stateCode: null }, supplier);
    expect(intra).toMatchObject({ supplyType: 'intra_state', placeOfSupply: 'West Bengal (19)' });
    expect(inter).toMatchObject({ supplyType: 'inter_state', placeOfSupply: 'Maharashtra (27)' });
    expect(exp.supplyType).toBe('export');
    const tax = taxOn(349_900, 1800, intra.supplyType);
    expect(tax).toBe(62_982);
    expect(splitTax(tax, 1800, intra)).toMatchObject({ cgst: 31_491, sgst: 31_491, igst: 0 });
    expect(splitTax(tax, 1800, inter)).toMatchObject({ cgst: 0, sgst: 0, igst: 62_982 });
    expect(taxOn(349_900, 1800, 'export')).toBe(0);
    // an odd tax: CGST the lower half, SGST the rest
    expect(splitTax(101, 1800, intra)).toMatchObject({ cgst: 50, sgst: 51 });
    // no address on record: the supplier's state (intra-state)
    expect(supplyOf({ country: null, stateCode: null }, supplier).supplyType).toBe('intra_state');
    // no supplier state configured: IGST
    expect(supplyOf({ country: 'IN', stateCode: '19' }, null).supplyType).toBe('inter_state');
  });
  it('numbers per financial year (April to March, India time), at most 16 characters', () => {
    expect(financialYear(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28'); // 1 April 2027 00:00 in India
    expect(financialYear(new Date('2027-03-31T18:29:00Z'))).toBe('2026-27');
    expect(documentNumber('AT', '2026-27', 1)).toBe('AT/2627/00001');
    expect(documentNumber('ATCN', '2026-27', 123456).length).toBeLessThanOrEqual(17);
    expect(documentNumber('AT', '2026-27', 99_999).length).toBeLessThanOrEqual(16);
  });
  it("checks a GSTIN's shape and check character", () => {
    expect(gstinValid('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinValid('27AAPFU0939F1ZX')).toBe(false);
    expect(gstinValid('27AAPFU0939F1Z')).toBe(false);
  });
  it('prints INR with Indian grouping', () => {
    expect(money(12_978_820, 'INR')).toBe('INR 1,29,788.20');
    expect(money(412_882, 'INR')).toBe('INR 4,128.82');
  });
});

describe('renewal timing (ED-85, RBI e-mandates)', () => {
  const config = { BILLING_DEBIT_LEAD_HOURS: 48, BILLING_APPROVAL_LEAD_DAYS: 7 };
  const end = new Date('2027-05-01T00:00:00Z');
  it('asks for a debit 48 hours before the renewal date (the pre-debit notice is at least 24 hours before)', () => {
    expect(renewalSchedule(end, 412_882, 1_500_000, config)).toEqual({
      needsApproval: false,
      at: new Date('2027-04-29T00:00:00Z'),
    });
  });
  it('above INR 15,000 the customer approves the renewal, asked 7 days before', () => {
    expect(renewalSchedule(end, 12_978_820, 1_500_000, config)).toEqual({
      needsApproval: true,
      at: new Date('2027-04-24T00:00:00Z'),
    });
    // no limit (an international card): charged automatically
    expect(renewalSchedule(end, 12_978_820, null, config).needsApproval).toBe(false);
  });
  it('a provider that makes us send its pre-debit notice first (PayU, 48 hours) is asked that much earlier', () => {
    // asked 96 hours ahead: the notice now, the debit 48 hours later, still 48 hours before the renewal date
    const payu = renewalSchedule(end, 412_882, 1_500_000, config, 48);
    expect(payu).toEqual({ needsApproval: false, at: new Date('2027-04-27T00:00:00Z') });
    expect(end.getTime() - (payu.at.getTime() + 48 * 3_600_000)).toBe(48 * 3_600_000);
    // no notice of its own (Razorpay, Cashfree): as before
    expect(renewalSchedule(end, 412_882, 1_500_000, config, null).at).toEqual(
      new Date('2027-04-29T00:00:00Z'),
    );
    // an approval is not a debit: 7 days, whatever the notice
    expect(renewalSchedule(end, 12_978_820, 1_500_000, config, 48).at).toEqual(
      new Date('2027-04-24T00:00:00Z'),
    );
  });
  it('retries after a failed charge', () => {
    expect(retryHours({ BILLING_RETRY_HOURS: '48,72' })).toEqual([48, 72]);
  });
});

describe('card or UPI AutoPay, chosen before the checkout (0.7.1)', () => {
  const withMethods = (methods?: Array<'card' | 'upi'>) =>
    (methods ? { mandateMethods: () => methods } : {}) as unknown as PaymentProviderAdapter;
  const refusal = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiProblem);
      return { status: (err as ApiProblem).getStatus(), errors: (err as ApiProblem).errors };
    }
    return null;
  };

  it('lists the methods an adapter offers; none when the provider has no choice to make', () => {
    expect(mandateMethodsOf(withMethods(['card', 'upi']))).toEqual(['card', 'upi']);
    expect(mandateMethodsOf(withMethods(['upi']))).toEqual(['upi']);
    expect(mandateMethodsOf(withMethods())).toEqual([]);
    expect(mandateMethodsOf(null)).toEqual([]);
    expect(mandateMethodsOf(new FakeAdapter(null, 1_500_000))).toEqual(['card', 'upi']);
  });

  it('accepts a method the provider allows, and no method at all (the default)', () => {
    expect(
      refusal(() => checkMandateMethod(withMethods(['card', 'upi']), 'card', '+919000090000')),
    ).toBeNull();
    expect(refusal(() => checkMandateMethod(withMethods(['card', 'upi']), 'upi', null))).toBeNull();
    expect(refusal(() => checkMandateMethod(withMethods(['upi']), undefined, null))).toBeNull();
    expect(refusal(() => checkMandateMethod(withMethods(), null, null))).toBeNull();
  });

  it('refuses the other method of a restricted provider (422 at /method)', () => {
    const r = refusal(() => checkMandateMethod(withMethods(['upi']), 'card', '+919000090000'));
    expect(r?.status).toBe(422);
    expect(r?.errors).toEqual([
      expect.objectContaining({ pointer: '/method', code: 'method-unavailable' }),
    ]);
    expect(r?.errors?.[0]?.message).toContain('UPI AutoPay only');
    const none = refusal(() => checkMandateMethod(withMethods(), 'upi', null));
    expect(none?.errors?.[0]).toMatchObject({ pointer: '/method', code: 'method-unavailable' });
  });

  it("refuses a card e-mandate without the payer's mobile number (422 at /phone)", () => {
    const r = refusal(() => checkMandateMethod(withMethods(['card', 'upi']), 'card', null));
    expect(r?.status).toBe(422);
    expect(r?.errors).toEqual([
      expect.objectContaining({ pointer: '/phone', code: 'phone-required' }),
    ]);
  });
});

describe("the payer's mobile number, asked before the checkout (0.7.2)", () => {
  const adapter = (o: {
    methods?: Array<'card' | 'upi'>;
    requiresPhone?: (m: 'card' | 'upi' | null) => boolean;
  }) =>
    ({
      ...(o.methods ? { mandateMethods: () => o.methods } : {}),
      ...(o.requiresPhone ? { requiresPhone: o.requiresPhone } : {}),
    }) as unknown as PaymentProviderAdapter;
  const always = adapter({ requiresPhone: () => true });
  const razorpay = adapter({ methods: ['card', 'upi'], requiresPhone: (m) => m === 'card' });
  const cardOnly = adapter({ methods: ['card'], requiresPhone: (m) => (m ?? 'card') === 'card' });
  const firstError = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      return (err as ApiProblem).errors?.[0] ?? null;
    }
    return null;
  };

  it('Cashfree and PayU need it whatever is chosen; Razorpay only for a card (or restricted to cards)', () => {
    expect(phoneRequired(always, null)).toBe(true);
    expect(phoneRequired(always, 'upi')).toBe(true);
    expect(phoneRequired(razorpay, 'upi')).toBe(false);
    expect(phoneRequired(razorpay, null)).toBe(false);
    expect(phoneRequired(razorpay, 'card')).toBe(true);
    // an adapter that does not say: a card only
    expect(phoneRequired(adapter({}), 'card')).toBe(true);
    expect(phoneRequired(adapter({}), null)).toBe(false);
    expect(phoneRequired(null, 'card')).toBe(false);
    expect(phoneAlwaysRequired(always)).toBe(true);
    expect(
      phoneAlwaysRequired(adapter({ methods: ['card', 'upi'], requiresPhone: () => true })),
    ).toBe(true);
    expect(phoneAlwaysRequired(razorpay)).toBe(false);
    expect(phoneAlwaysRequired(cardOnly)).toBe(true);
    expect(phoneAlwaysRequired(new FakeAdapter(null, 1_500_000))).toBe(false);
    expect(phoneAlwaysRequired(null)).toBe(false);
  });

  it('refuses a checkout without it (422 phone-required at /phone), before anything is recorded', () => {
    expect(firstError(() => checkMandateMethod(always, null, null))).toMatchObject({
      pointer: '/phone',
      code: 'phone-required',
    });
    expect(firstError(() => checkMandateMethod(always, null, null))?.message).toContain(
      'every payment',
    );
    expect(firstError(() => checkMandateMethod(always, null, '+919000090000'))).toBeNull();
    expect(firstError(() => checkMandateMethod(razorpay, 'upi', null))).toBeNull();
    expect(firstError(() => checkMandateMethod(razorpay, 'card', null))?.message).toContain('card');
  });
});

describe('payment methods and providers by currency (0.8.2)', () => {
  const razorpay = {
    mandateMethods: () => ['card', 'upi'],
    requiresPhone: (m: 'card' | 'upi' | null) => m === 'card',
  } as unknown as PaymentProviderAdapter;
  const upiOnly = {
    mandateMethods: () => ['upi'],
    requiresPhone: () => false,
  } as unknown as PaymentProviderAdapter;
  const ownPage = { requiresPhone: () => true } as unknown as PaymentProviderAdapter;
  const errorOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return {
        status: (err as ApiProblem).getStatus(),
        error: (err as ApiProblem).errors?.[0] ?? null,
      };
    }
    return null;
  };

  it('UPI AutoPay only in INR: a payment in USD is by card only (no choice to make)', () => {
    expect(methodsForCurrency(['card', 'upi'], 'INR')).toEqual(['card', 'upi']);
    expect(methodsForCurrency(['card', 'upi'], 'USD')).toEqual(['card']);
    expect(methodsForCurrency(['upi'], 'EUR')).toEqual([]);
    expect(methodsForCurrency(['card', 'upi'], null)).toEqual(['card', 'upi']);
    expect(mandateMethodsOf(razorpay, 'USD')).toEqual(['card']);
    expect(mandateMethodsOf(razorpay, 'INR')).toEqual(['card', 'upi']);
    expect(defaultMethodFor(razorpay, 'USD')).toBe('card');
    expect(defaultMethodFor(razorpay, 'INR')).toBeNull();
    expect(defaultMethodFor(ownPage, 'USD')).toBeNull();
  });

  it('refuses method upi for a checkout in another currency (422 at /method)', () => {
    const r = errorOf(() => checkMandateMethod(razorpay, 'upi', '+14155550100', 'USD'));
    expect(r?.status).toBe(422);
    expect(r?.error).toMatchObject({ pointer: '/method', code: 'method-unavailable' });
    expect(r?.error?.message).toContain('INR only');
    // card, or no method at all: a card (with the mobile number a card e-mandate needs)
    expect(checkMandateMethod(razorpay, 'card', '+14155550100', 'USD')).toBe('card');
    expect(checkMandateMethod(razorpay, null, '+14155550100', 'USD')).toBe('card');
    expect(errorOf(() => checkMandateMethod(razorpay, null, null, 'USD'))?.error).toMatchObject({
      pointer: '/phone',
      code: 'phone-required',
    });
    // INR as before: UPI AutoPay without a number, the adapter's default without a method
    expect(checkMandateMethod(razorpay, 'upi', null, 'INR')).toBe('upi');
    expect(checkMandateMethod(razorpay, null, null, 'INR')).toBeNull();
  });

  it('outside INR the mobile number is always needed where a card needs one', () => {
    expect(phoneAlwaysRequired(razorpay, 'INR')).toBe(false);
    expect(phoneAlwaysRequired(razorpay, 'USD')).toBe(true);
    expect(phoneAlwaysRequired(new FakeAdapter(null, 1_500_000), 'EUR')).toBe(true);
  });

  it('a provider takes a currency it accepts, and outside INR only with a card left', () => {
    expect(takesCurrency({ currencies: ['INR'], adapter: razorpay }, 'INR')).toBe(true);
    expect(takesCurrency({ currencies: ['INR'], adapter: razorpay }, 'USD')).toBe(false);
    expect(takesCurrency({ currencies: ['INR', 'USD'], adapter: razorpay }, 'USD')).toBe(true);
    expect(takesCurrency({ currencies: ['INR', 'USD'], adapter: upiOnly }, 'USD')).toBe(false);
    expect(takesCurrency({ currencies: 'any', adapter: razorpay }, 'GBP')).toBe(true);
  });

  it("'Currencies accepted': INR by default, only what the kind can take", () => {
    expect(acceptedCurrencies('razorpay', {})).toEqual(['INR']);
    expect(acceptedCurrencies('razorpay', { currencies: [] })).toEqual(['INR']);
    expect(acceptedCurrencies('razorpay', { currencies: ['INR', 'USD', 'USD', 'eur'] })).toEqual([
      'INR',
      'USD',
    ]);
    expect(acceptedCurrencies('cashfree', { currencies: ['INR', 'USD'] })).toEqual(['INR']);
    expect(acceptedCurrencies('payu', { currencies: ['USD'] })).toEqual([]);
    expect(acceptedCurrencies('fake', { currencies: ['GBP'] })).toEqual(['GBP']);
    expect(PROVIDER_CURRENCY_SUPPORT).toMatchObject({
      razorpay: 'any',
      cashfree: ['INR'],
      payu: ['INR'],
      fake: 'any',
    });
    expect(new FakeAdapter(null, 1).supportedCurrencies()).toBe('any');
  });
});

describe("an operator's refund (0.7.2)", () => {
  const paid = { status: 'paid', amount_total: 412_882, refunded_amount: 0, currency: 'INR' };
  const problemOf = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      return { status: (err as ApiProblem).getStatus(), errors: (err as ApiProblem).errors };
    }
    return null;
  };

  it('refunds all that is left when no amount is given, or a part of it', () => {
    expect(refundAmount(paid, undefined)).toBe(412_882);
    expect(refundAmount(paid, 100_000)).toBe(100_000);
    expect(refundAmount({ ...paid, refunded_amount: 400_000 }, null)).toBe(12_882);
  });

  it('never more than is left, never a payment that is not paid or already refunded in full', () => {
    const tooMuch = problemOf(() => refundAmount({ ...paid, refunded_amount: 400_000 }, 12_883));
    expect(tooMuch?.status).toBe(422);
    expect(tooMuch?.errors?.[0]).toMatchObject({ pointer: '/amount', code: 'too-large' });
    expect(tooMuch?.errors?.[0]?.message).toContain('128.82');
    expect(problemOf(() => refundAmount({ ...paid, status: 'pending' }, 1))?.status).toBe(409);
    expect(problemOf(() => refundAmount({ ...paid, refunded_amount: 412_882 }, 1))?.status).toBe(
      409,
    );
    expect(problemOf(() => refundAmount(paid, 0))?.status).toBe(422);
  });

  it("names a refund at the provider by OUR reference (23 characters: PayU's limit)", () => {
    const ref = refundReference('0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f');
    expect(ref).toBe('atr7c3d8e4f5a6b7c8d9e0f');
    expect(ref).toHaveLength(23);
  });
});
