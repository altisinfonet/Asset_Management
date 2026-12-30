import { describe, expect, it } from 'vitest';
import { ApiProblem } from '../platform/index.js';
import { chooseProvider } from './engine.service.js';
import {
  defaultCurrencyOf,
  PRICE_NOTICE_DAYS,
  priceChange,
  pricedCurrenciesOf,
  type PriceRow,
  noticedRenewalAmount,
  pricesOf,
  renewalAmount,
  resolveCurrency,
} from './prices.js';

const DAY = 86_400_000;
const at = (iso: string) => new Date(iso);
const row = (over: Partial<PriceRow>): PriceRow => ({
  plan_key: 'starter',
  billing_interval: 'monthly',
  currency: 'INR',
  amount: 349_900,
  previous_amount: null,
  existing_from: null,
  notice_at: null,
  updated_at: at('2026-12-15T00:00:00Z'),
  updated_by: 'ops@example.org',
  ...over,
});

describe('the currency of a paying country (plan decision 37, ED-88)', () => {
  it('defaults: India INR, the euro countries EUR, the United Kingdom GBP, everyone else USD', () => {
    expect(defaultCurrencyOf('IN')).toBe('INR');
    expect(defaultCurrencyOf('DE')).toBe('EUR');
    expect(defaultCurrencyOf('BG')).toBe('EUR'); // the euro since 2026-01-01
    expect(defaultCurrencyOf('MC')).toBe('EUR');
    expect(defaultCurrencyOf('GB')).toBe('GBP');
    expect(defaultCurrencyOf('US')).toBe('USD');
    expect(defaultCurrencyOf('CH')).toBe('USD');
    expect(defaultCurrencyOf('SE')).toBe('USD'); // in the EU, not in the euro area
  });

  it('a country whose currency has no price at all pays in INR (as in 0.7.x); once priced, its own', () => {
    const none = new Map<string, string>();
    expect(resolveCurrency('US', none, new Set(['INR']))).toEqual({
      currency: 'INR',
      source: 'fallback',
      wanted: 'USD',
    });
    expect(resolveCurrency('US', none, new Set(['INR', 'USD']))).toMatchObject({
      currency: 'USD',
      source: 'default',
    });
    expect(resolveCurrency('IN', none, new Set(['INR', 'USD'])).currency).toBe('INR');
  });

  it("the operator's exception for a country wins over the default", () => {
    const exceptions = new Map([['CH', 'EUR']]);
    expect(resolveCurrency('CH', exceptions, new Set(['INR', 'EUR']))).toMatchObject({
      currency: 'EUR',
      source: 'exception',
    });
    // an exception to a currency without prices falls back like a default would
    expect(resolveCurrency('CH', exceptions, new Set(['INR'])).currency).toBe('INR');
    // nothing priced at all (a bare database): the wanted currency, which offers nothing
    expect(resolveCurrency('CH', exceptions, new Set()).currency).toBe('EUR');
  });

  it('the prices of one currency and the priced currencies (INR first)', () => {
    const rows = [
      row({}),
      row({ plan_key: 'pro', billing_interval: 'yearly', amount: 10_999_000 }),
      row({ currency: 'USD', amount: 4_900 }),
      row({ currency: 'EUR', plan_key: 'pro', amount: 12_900 }),
    ];
    expect(pricesOf(rows, 'INR')).toEqual({
      starter: { monthly: { amount: 349_900, currency: 'INR' }, yearly: null },
      pro: { monthly: null, yearly: { amount: 10_999_000, currency: 'INR' } },
    });
    expect(pricesOf(rows, 'GBP').starter.monthly).toBeNull();
    expect(pricedCurrenciesOf(rows)).toEqual(['INR', 'EUR', 'USD']);
  });
});

describe('a price change and the 30-day notice (ED-88), with the clock injected', () => {
  const now = at('2027-01-10T09:00:00Z');

  it('an increase: new checkouts at once, existing subscriptions keep the old price for 30 days, a notice', () => {
    const change = priceChange(row({}), 399_900, now);
    expect(change).toMatchObject({
      amount: 399_900,
      previous_amount: 349_900,
      notice: true,
      in_force: 349_900,
    });
    expect(change.notice_at).toEqual(now);
    expect(change.existing_from!.getTime() - now.getTime()).toBe(PRICE_NOTICE_DAYS * DAY);
    const bought = at('2026-11-01T00:00:00Z');
    // a renewal starting inside the notice period: the old price
    expect(renewalAmount(change, at('2027-02-01T00:00:00Z'), bought)).toBe(349_900);
    // one second before the notice ends: still the old price; at its end: the new one
    expect(renewalAmount(change, new Date(change.existing_from!.getTime() - 1000), bought)).toBe(
      349_900,
    );
    expect(renewalAmount(change, change.existing_from!, bought)).toBe(399_900);
    expect(renewalAmount(change, at('2027-03-01T00:00:00Z'), bought)).toBe(399_900);
    // bought after the notice (at the new price): the new price at once
    expect(renewalAmount(change, at('2027-02-12T00:00:00Z'), at('2027-01-12T00:00:00Z'))).toBe(
      399_900,
    );
  });

  it('a decrease applies at the next renewal, without a notice', () => {
    const change = priceChange(row({}), 299_900, now);
    expect(change).toMatchObject({
      amount: 299_900,
      previous_amount: null,
      existing_from: null,
      notice: false,
    });
    expect(renewalAmount(change, at('2027-01-11T00:00:00Z'), at('2026-01-01T00:00:00Z'))).toBe(
      299_900,
    );
  });

  it('a second change during a notice is measured against what existing subscriptions pay', () => {
    const first = priceChange(row({}), 399_900, now);
    const later = at('2027-01-20T00:00:00Z');
    // raised again: a new notice and 30 days from now; existing subscriptions keep 3,499
    const again = priceChange(first, 449_900, later);
    expect(again).toMatchObject({ previous_amount: 349_900, notice: true });
    expect(again.existing_from!.getTime()).toBe(later.getTime() + PRICE_NOTICE_DAYS * DAY);
    // brought back to (or below) the old price: no notice, at the next renewal
    expect(priceChange(first, 349_900, later)).toMatchObject({
      previous_amount: null,
      notice: false,
    });
    // saved again unchanged: the running notice keeps its date
    const same = priceChange(first, 399_900, later);
    expect(same).toMatchObject({ notice: false, previous_amount: 349_900 });
    expect(same.existing_from).toEqual(first.existing_from);
    // after the notice ended, saved again unchanged: nothing left to wait for
    const after = new Date(first.existing_from!.getTime() + DAY);
    expect(priceChange(first, 399_900, after)).toMatchObject({
      previous_amount: null,
      existing_from: null,
      notice: false,
    });
  });

  it("AUDIT B.159 (H3): the new price only 30 days after the subscription's OWN notice was mailed", () => {
    const change = priceChange(row({}), 399_900, now);
    const bought = at('2026-11-01T00:00:00Z');
    const afterList = new Date(change.existing_from!.getTime() + DAY);
    const listed = renewalAmount(change, afterList, bought)!;
    expect(listed).toBe(399_900);
    // no notice row yet (the job writes it within the hour): the old price
    expect(noticedRenewalAmount(listed, change, [], afterList, bought)).toBe(349_900);
    // bought after the change: nobody to tell, the new price
    expect(noticedRenewalAmount(listed, change, [], afterList, at('2027-01-11T00:00:00Z'))).toBe(
      399_900,
    );
    // the notice failed to send: the old price, whatever the list says
    const unsent = { change_at: now, from_amount: 349_900, effective_from: null };
    expect(noticedRenewalAmount(listed, change, [unsent], afterList, bought)).toBe(349_900);
    // mailed 10 days late: the old price until 30 days after the mail
    const mailed = {
      ...unsent,
      effective_from: new Date(change.existing_from!.getTime() + 10 * DAY),
    };
    expect(noticedRenewalAmount(listed, change, [mailed], afterList, bought)).toBe(349_900);
    expect(noticedRenewalAmount(listed, change, [mailed], mailed.effective_from, bought)).toBe(
      399_900,
    );
    // superseded by a newer increase before it was sent: the newer notice decides
    const again = priceChange(change, 449_900, at('2027-01-20T00:00:00Z'));
    const later = new Date(again.existing_from!.getTime() + DAY);
    const newer = {
      change_at: again.notice_at!,
      from_amount: 349_900,
      effective_from: new Date(again.existing_from!.getTime() - DAY),
    };
    expect(noticedRenewalAmount(449_900, again, [unsent, newer], later, bought)).toBe(449_900);
    // a decrease is never held back
    const lower = priceChange(change, 299_900, at('2027-01-20T00:00:00Z'));
    expect(noticedRenewalAmount(299_900, lower, [unsent], afterList, bought)).toBe(299_900);
  });

  it('a new price (no row) has nobody to tell; a removed price renews at the price paid', () => {
    expect(priceChange(null, 4_900, now)).toMatchObject({ notice: false, previous_amount: null });
    expect(renewalAmount(null, now, now)).toBeNull();
  });
});

describe('the provider the customer chose (ED-88)', () => {
  const offered = [
    { id: 'a', kind: 'razorpay' },
    { id: 'b', kind: 'cashfree' },
  ];
  it('absent: the first offered (the operator preferred one); else the one chosen', () => {
    expect(chooseProvider(offered, undefined)).toBe(offered[0]);
    expect(chooseProvider(offered, 'b')).toBe(offered[1]);
    expect(chooseProvider([], null)).toBeNull();
  });
  it('one not offered for this checkout: 422 at /provider_id', () => {
    let caught: unknown = null;
    try {
      chooseProvider(offered, 'z');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiProblem);
    expect((caught as ApiProblem).getStatus()).toBe(422);
    expect((caught as ApiProblem).errors?.[0]).toMatchObject({
      pointer: '/provider_id',
      code: 'provider-unavailable',
    });
  });
});
