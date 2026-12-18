import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  acceptedCurrencies,
  isAbroadOnly,
  isExternallyBilled,
  isMerchantOfRecord,
  STRIPE_CURRENCIES,
} from '../adapters/adapter.js';
import { CREDENTIAL_FIELDS, modeOfKeyId } from '../adapters/phase2.js';
import {
  externalSubscriptionOfStripe,
  foreignTaxOf,
  providerPaymentOfInvoice,
  providerPaymentOfSession,
  stripeMethodOf,
  subscriptionOfInvoice,
} from '../adapters/stripe.js';
import { exportWithIgst } from '../gst.js';
import { preferMerchantOfRecord } from '../providers.service.js';
import {
  parseStripeSignatureHeader,
  stripeSignature,
  stripeSignatureHeader,
  verifyStripeSignature,
} from './signatures.js';
import { formEncode, type StripeInvoice } from './stripe-api.js';

/** A secret made at run time (never a fixed string a secret scanner would flag). */
const secret = () => `whsec_${randomBytes(18).toString('base64url')}`;

const invoice = (over: Partial<StripeInvoice> = {}): StripeInvoice =>
  ({
    id: 'in_1AAAAAAAAAAAAAAAAAAAAAAA',
    object: 'invoice',
    status: 'paid',
    customer: 'cus_AAAAAAAAAAAAAA',
    subscription: 'sub_1AAAAAAAAAAAAAAAAAAAAAAA',
    billing_reason: 'subscription_cycle',
    currency: 'usd',
    subtotal: 10_000,
    tax: 0,
    total: 10_000,
    amount_paid: 10_000,
    charge: {
      id: 'ch_1AAAAAAAAAAAAAAAAAAAAAAA',
      payment_method_details: {
        type: 'card',
        card: { brand: 'visa', last4: '4242', country: 'US' },
      },
    },
    lines: { data: [{ period: { start: 1_800_000_000, end: 1_802_592_000 } }] },
    ...over,
  }) as unknown as StripeInvoice;

describe('Stripe webhook signatures (ED-99)', () => {
  it('signs t.body with HMAC-SHA256 of the whole whsec string; any v1 may match; v0 is ignored', () => {
    const s = secret();
    const body = '{"id":"evt_1","type":"invoice.paid"}';
    const header = stripeSignatureHeader(s, body, 1_800_000_000_000);
    expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(verifyStripeSignature(s, header, body)).toBe(true);
    expect(verifyStripeSignature(secret(), header, body)).toBe(false);
    expect(verifyStripeSignature(s, header, body.replace('paid', 'void'))).toBe(false);
    // a secret being rolled: Stripe signs with both
    const rolled = stripeSignatureHeader([secret(), s], body, 1_800_000_000_000);
    expect(verifyStripeSignature(s, rolled, body)).toBe(true);
    // a v0 (Stripe's test scheme) never counts
    const v0 = `t=1800000000,v0=${stripeSignature(s, '1800000000', body)}`;
    expect(verifyStripeSignature(s, v0, body)).toBe(false);
  });

  it('parses only a well-formed header', () => {
    expect(parseStripeSignatureHeader(undefined)).toBeNull();
    expect(parseStripeSignatureHeader('v1=abc')).toBeNull();
    expect(parseStripeSignatureHeader(`t=notanumber,v1=${'a'.repeat(64)}`)).toBeNull();
    expect(parseStripeSignatureHeader(`t=1800000000,v1=${'a'.repeat(64)}`)).toEqual({
      t: '1800000000',
      v1: ['a'.repeat(64)],
    });
  });
});

describe('Stripe form encoding', () => {
  it('writes nested objects and arrays in bracket notation and leaves out null and undefined', () => {
    expect(
      formEncode({
        mode: 'subscription',
        line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 100 } }],
        metadata: { at_payment: 'a b' },
        automatic_tax: undefined,
        customer_email: null,
      }),
    ).toBe(
      'mode=subscription&line_items%5B0%5D%5Bquantity%5D=1&line_items%5B0%5D%5Bprice_data%5D%5Bcurrency%5D=usd' +
        '&line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=100&metadata%5Bat_payment%5D=a%20b',
    );
  });
});

describe('Stripe objects in our shapes', () => {
  it('a card: its label, its country; UPI is Indian', () => {
    expect(
      stripeMethodOf({
        id: 'ch_1',
        payment_method_details: {
          type: 'card',
          card: { brand: 'american_express', last4: '0005', country: 'gb' },
        },
      } as never),
    ).toEqual({ method: 'card', label: 'American express ending 0005', cardCountry: 'GB' });
    expect(
      stripeMethodOf({ id: 'ch_2', payment_method_details: { type: 'upi' } } as never),
    ).toEqual({ method: 'upi', label: 'UPI', cardCountry: 'IN' });
    expect(stripeMethodOf(null).method).toBe('unknown');
  });

  it('an invoice: our amount is before Stripe Tax; the tax is apart, with its label; INR never has one', () => {
    const taxed = invoice({
      tax: 1_900,
      total: 11_900,
      amount_paid: 11_900,
      total_tax_amounts: [
        {
          amount: 1_900,
          inclusive: false,
          tax_rate: { display_name: 'VAT', percentage: 19, country: 'DE', jurisdiction: 'DE' },
        },
      ],
    } as never);
    expect(foreignTaxOf(taxed)).toEqual({ amount: 1_900, label: 'VAT 19% (DE)' });
    const p = providerPaymentOfInvoice(taxed, { orderId: null as never, payerCountry: 'DE' });
    expect(p).toMatchObject({
      status: 'paid',
      amount: 10_000,
      amountCharged: 11_900,
      currency: 'USD',
      cardCountry: 'US',
      international: true,
      payerCountry: 'DE',
      foreignTax: { amount: 1_900 },
    });
    expect(p.external?.subscriptionId).toBe('sub_1AAAAAAAAAAAAAAAAAAAAAAA');
    expect(
      providerPaymentOfInvoice(invoice({ currency: 'inr', tax: 100 } as never), {
        orderId: null as never,
        payerCountry: null,
      }).foreignTax,
    ).toBeNull();
  });

  it("an invoice's subscription in the 2024-06-20 shape and in the newer one", () => {
    expect(subscriptionOfInvoice(invoice())).toBe('sub_1AAAAAAAAAAAAAAAAAAAAAAA');
    expect(
      subscriptionOfInvoice(
        invoice({
          subscription: null,
          parent: { subscription_details: { subscription: 'sub_1BBBBBBBBBBBBBBBBBBBBBBB' } },
        } as never),
      ),
    ).toBe('sub_1BBBBBBBBBBBBBBBBBBBBBBB');
  });

  it('a session not paid yet is pending; an expired one failed', () => {
    const open = providerPaymentOfSession({
      id: 'cs_test_1',
      status: 'open',
      payment_status: 'unpaid',
      amount_subtotal: 10_000,
      currency: 'usd',
    } as never);
    expect(open).toMatchObject({ status: 'pending', providerOrderId: 'cs_test_1', amount: 10_000 });
    expect(
      providerPaymentOfSession({ id: 'cs_test_2', status: 'expired', currency: 'usd' } as never)
        .status,
    ).toBe('failed');
  });

  it('a subscription: past due and canceled are ours to follow; the hosted invoice page pays a failed renewal', () => {
    const base = {
      id: 'sub_1AAAAAAAAAAAAAAAAAAAAAAA',
      current_period_start: 1_800_000_000,
      current_period_end: 1_802_592_000,
      cancel_at_period_end: false,
      items: {
        data: [{ id: 'si_1', price: { unit_amount: 10_000, recurring: { interval: 'month' } } }],
      },
    };
    const pastDue = externalSubscriptionOfStripe({
      ...base,
      status: 'past_due',
      latest_invoice: {
        id: 'in_1',
        status: 'open',
        hosted_invoice_url: 'https://invoice.stripe.com/i/x',
      },
    } as never);
    expect(pastDue).toMatchObject({ updatePaymentUrl: 'https://invoice.stripe.com/i/x' });
    const active = externalSubscriptionOfStripe({ ...base, status: 'active' } as never);
    expect(active.updatePaymentUrl ?? null).toBeNull();
  });
});

describe('Stripe for customers outside India only (founder decision 2026-12-18)', () => {
  it('is externally billed and abroad-only, but never a Merchant of Record', () => {
    expect([
      isExternallyBilled('stripe'),
      isAbroadOnly('stripe'),
      isMerchantOfRecord('stripe'),
    ]).toEqual([true, true, false]);
    expect([isAbroadOnly('razorpay'), isAbroadOnly('paddle')]).toEqual([false, true]);
  });

  it('never takes INR; offers USD, EUR and GBP when the operator names none', () => {
    expect(STRIPE_CURRENCIES).not.toContain('INR');
    expect(acceptedCurrencies('stripe', {})).toEqual(['USD', 'EUR', 'GBP']);
    expect(acceptedCurrencies('stripe', { currencies: ['INR', 'EUR'] })).toEqual(['EUR']);
  });

  it('routing: a customer in India is never offered Stripe (or Paddle), whatever the operator set', () => {
    const offered = [
      { kind: 'stripe' as const, id: 's' },
      { kind: 'razorpay' as const, id: 'r' },
      { kind: 'paddle' as const, id: 'p' },
    ];
    expect(preferMerchantOfRecord(offered, 'IN').map((p) => p.id)).toEqual(['r']);
    // abroad: the Merchant of Record first, then the operator's order
    expect(preferMerchantOfRecord(offered, 'DE').map((p) => p.id)).toEqual(['p', 's', 'r']);
  });

  it('the publishable key says the mode; three credentials', () => {
    expect(modeOfKeyId('stripe', `pk_live_${'a'.repeat(24)}`)).toBe('live');
    expect(modeOfKeyId('stripe', `pk_test_${'a'.repeat(24)}`)).toBe('test');
    expect(CREDENTIAL_FIELDS.stripe).toMatchObject({
      built: true,
      secrets: ['secret_key', 'webhook_secret'],
    });
  });
});

describe('an export of services without a Letter of Undertaking (ED-99)', () => {
  it('takes the IGST out of the price paid, which does not change', () => {
    expect(exportWithIgst(11_800, 1800)).toEqual({ taxable: 10_000, igst: 1_800 });
    const odd = exportWithIgst(9_999, 1800);
    expect(odd.taxable + odd.igst).toBe(9_999);
  });
});
