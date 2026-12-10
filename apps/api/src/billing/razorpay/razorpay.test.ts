import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig, paymentProviderName } from '../../config/env.js';
import { softAssetLimit } from '../../control-plane/index.js';
import { planMatches } from './razorpay-provider.js';
import { signatureMatches, verifyCheckoutSignature, verifyWebhookSignature } from './signatures.js';
import { decideSubscription, type PlanRowState } from './subscription-state.js';
import { parsePlanAmounts } from './sync-plans.js';

const SECRET = 'unit-test-secret-only';
const hmac = (data: string, secret = SECRET) =>
  createHmac('sha256', secret).update(data).digest('hex');
const NOW = new Date('2027-03-10T12:00:00Z');
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const row = { subscription_id: 'sub_A', tenant_id: 't1', plan_key: 'starter' as const };
const owned = (over: Partial<PlanRowState> = {}): PlanRowState => ({
  plan_key: 'starter',
  payment: 'card',
  provider: 'razorpay',
  provider_ref: 'sub_A',
  contract_end: null,
  grace_days: null,
  ...over,
});
const decide = (o: Partial<Parameters<typeof decideSubscription>[0]>) =>
  decideSubscription({
    row,
    status: 'active',
    verified: true,
    currentEnd: null,
    plan: owned(),
    newerVerified: false,
    now: NOW,
    ...o,
  });

describe('Razorpay signatures (ED-79)', () => {
  it('checks a checkout signature over payment_id|subscription_id, in constant time', () => {
    const sig = hmac('pay_1|sub_A');
    expect(verifyCheckoutSignature(SECRET, 'pay_1', 'sub_A', sig)).toBe(true);
    expect(verifyCheckoutSignature(SECRET, 'pay_1', 'sub_B', sig)).toBe(false);
    expect(verifyCheckoutSignature('another', 'pay_1', 'sub_A', sig)).toBe(false);
    expect(verifyCheckoutSignature(SECRET, 'pay_1', 'sub_A', sig.toUpperCase())).toBe(true);
  });
  it('refuses malformed signatures without throwing', () => {
    for (const bad of [undefined, null, 42, '', 'abc', 'z'.repeat(64), ['a'], `${hmac('x')}00`]) {
      expect(signatureMatches(hmac('x'), bad)).toBe(false);
    }
  });
  it('checks a webhook signature over the exact raw body', () => {
    const body = '{"event":"subscription.charged"}';
    expect(verifyWebhookSignature(SECRET, body, hmac(body))).toBe(true);
    expect(verifyWebhookSignature(SECRET, `${body} `, hmac(body))).toBe(false);
    expect(verifyWebhookSignature(SECRET, Buffer.from(body), hmac(body))).toBe(true);
  });
});

describe('a subscription state applied to the plan row (ED-79)', () => {
  it('activates a paid subscription, and a newer one takes over the row', () => {
    expect(decide({ plan: null })).toEqual({ kind: 'activate', recovered: false });
    expect(decide({ plan: owned({ provider_ref: 'sub_OLD' }) })).toEqual({
      kind: 'activate',
      recovered: false,
    });
    expect(decide({ plan: owned() })).toEqual({ kind: 'none', reason: 'unchanged' });
    expect(decide({ status: 'authenticated', verified: true, plan: null }).kind).toBe('activate');
    expect(decide({ status: 'authenticated', verified: false, plan: null }).kind).toBe('none');
  });
  it('an older subscription never takes the row back; an invoiced plan is never touched', () => {
    expect(decide({ plan: owned({ provider_ref: 'sub_NEW' }), newerVerified: true })).toEqual({
      kind: 'none',
      reason: 'superseded',
    });
    expect(
      decide({ plan: owned({ payment: 'invoiced', provider: null, provider_ref: null }) }),
    ).toEqual({
      kind: 'none',
      reason: 'invoiced_plan',
    });
    expect(decide({ row: { ...row, tenant_id: null } })).toEqual({
      kind: 'none',
      reason: 'no_organisation_yet',
    });
  });
  it('a failed renewal starts the grace once; a recovery clears it', () => {
    expect(decide({ status: 'pending' })).toEqual({
      kind: 'grace',
      contractEnd: day('2027-03-10'),
      paymentFailed: true,
      firstFailure: true,
    });
    const inGrace = owned({ contract_end: day('2027-03-08') });
    expect(decide({ status: 'halted', plan: inGrace })).toEqual({
      kind: 'none',
      reason: 'in_grace',
    });
    expect(decide({ status: 'active', plan: inGrace })).toEqual({
      kind: 'activate',
      recovered: true,
    });
    expect(decide({ status: 'pending', plan: owned({ provider_ref: 'sub_OTHER' }) })).toEqual({
      kind: 'none',
      reason: 'not_current',
    });
  });
  it('an ended subscription works to the end of the period paid for', () => {
    expect(
      decide({ status: 'cancelled', currentEnd: new Date('2027-03-20T05:00:00Z') }),
    ).toMatchObject({
      kind: 'grace',
      contractEnd: day('2027-03-20'),
      paymentFailed: false,
    });
    expect(
      decide({ status: 'completed', currentEnd: new Date('2027-03-01T00:00:00Z') }),
    ).toMatchObject({
      contractEnd: day('2027-03-10'),
    });
    expect(
      decide({ status: 'cancelled', plan: owned({ contract_end: day('2027-03-09') }) }),
    ).toEqual({ kind: 'none', reason: 'in_grace' });
  });
});

describe('plans, amounts and settings (ED-79)', () => {
  const plan = (o: Record<string, unknown> = {}) => ({
    id: 'plan_X',
    period: 'monthly',
    interval: 1,
    item: { amount: 100, currency: 'INR' },
    ...o,
  });
  it('sells a Razorpay plan only when it is what its setting says', () => {
    expect(planMatches(plan(), 'monthly')).toBe(true);
    expect(planMatches(plan(), 'yearly')).toBe(false);
    expect(planMatches(plan({ interval: 3 }), 'monthly')).toBe(false);
    expect(planMatches(plan({ item: { amount: 100, currency: 'USD' } }), 'monthly')).toBe(false);
    expect(planMatches(plan({ item: { amount: 0, currency: 'INR' } }), 'monthly')).toBe(false);
  });
  it('the sync CLI refuses to run without explicit whole-paise amounts', () => {
    expect(() => parsePlanAmounts({})).toThrow(/no amounts given/);
    expect(() => parsePlanAmounts({ 'starter-monthly': '499.00' })).toThrow(
      /whole number of paise/,
    );
    expect(() => parsePlanAmounts({ 'pro-yearly': '-5' })).toThrow(/paise/);
    expect(parsePlanAmounts({ 'starter-monthly': '100', 'pro-yearly': '200' })).toEqual([
      { plan: 'starter', interval: 'monthly', amount: 100 },
      { plan: 'pro', interval: 'yearly', amount: 200 },
    ]);
  });
  it('razorpay needs its keys and webhook secret; it may run in production', () => {
    const base = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u@h/d',
      IDENTITY_DATABASE_URL: 'postgres://u@h/d',
      SESSION_COOKIE_SECURE: 'true',
    };
    expect(() => loadConfig({ ...base, PAYMENT_PROVIDER: 'razorpay' })).toThrow(/RAZORPAY_KEY_ID/);
    const ok = loadConfig({
      ...base,
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: 'rzp_UNITtestKey01',
      RAZORPAY_KEY_SECRET: 'unit-secret-only',
      RAZORPAY_WEBHOOK_SECRET: 'unit-webhook-only',
    });
    expect(paymentProviderName(ok)).toBe('razorpay');
    expect(() =>
      loadConfig({
        ...base,
        PAYMENT_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_UNITtestKey01',
        RAZORPAY_KEY_SECRET: 'unit-secret-only',
        RAZORPAY_WEBHOOK_SECRET: 'unit-webhook-only',
        RAZORPAY_API_BASE_URL: 'http://api.razorpay.com',
      }),
    ).toThrow(/RAZORPAY_API_BASE_URL/);
  });
});

describe('the soft asset limit of paid card plans (ED-79)', () => {
  const e = (o: Record<string, unknown> = {}) =>
    ({
      payment: 'card',
      plan: { key: 'starter', name: 'Starter' },
      inGrace: false,
      lapsed: false,
      limits: { assets: 500, users: null, licenses: null },
      ...o,
    }) as Parameters<typeof softAssetLimit>[0];
  const settings = { days: 30, percent: 20 };
  it('applies to Starter and Pro paid by card, 20 % above the limit', () => {
    expect(softAssetLimit(e(), settings)).toEqual({ ceiling: 600, days: 30 });
    expect(
      softAssetLimit(e({ plan: { key: 'pro', name: 'Pro' }, limits: { assets: 2500 } }), settings)
        ?.ceiling,
    ).toBe(3000);
  });
  it('never on Free, invoiced, in grace, lapsed, or when switched off', () => {
    expect(softAssetLimit(e({ plan: { key: 'free', name: 'Free' } }), settings)).toBeNull();
    expect(softAssetLimit(e({ payment: 'invoiced' }), settings)).toBeNull();
    expect(softAssetLimit(e({ inGrace: true }), settings)).toBeNull();
    expect(softAssetLimit(e({ lapsed: true }), settings)).toBeNull();
    expect(softAssetLimit(e(), { days: 0, percent: 20 })).toBeNull();
  });
});
