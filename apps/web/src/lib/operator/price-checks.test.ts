import { describe, expect, it } from 'vitest';
import { approxUsd, priceChecks, REFERENCE_RATES, REFERENCE_RATES_DATE } from './price-checks';
import type { PriceList } from './prices';

type Amounts = [
  starterMonthly: number,
  starterYearly: number,
  proMonthly: number,
  proYearly: number,
];

/** A price list from the four amounts (minor units) of each currency; 0: no price. */
function list(currencies: Record<string, Amounts>): Pick<PriceList, 'prices' | 'currencies'> {
  const slots = [
    ['starter', 'monthly'],
    ['starter', 'yearly'],
    ['pro', 'monthly'],
    ['pro', 'yearly'],
  ] as const;
  return {
    currencies: Object.keys(currencies),
    prices: Object.entries(currencies).flatMap(([currency, amounts]) =>
      slots.flatMap(([plan, interval], i) =>
        amounts[i]
          ? [
              {
                plan,
                interval,
                currency,
                amount: amounts[i],
                tax: 'before_tax' as const,
                existing_amount: null,
                existing_from: null,
                notice_sent_at: null,
                updated_at: '2026-12-17T00:00:00Z',
                updated_by: 'ops@example.org',
              },
            ]
          : [],
      ),
    ),
  };
}

// the planned prices (AUDIT B.112): nothing to warn about
const INR: Amounts = [349900, 3499000, 1099900, 10999000];
const USD: Amounts = [3900, 39000, 11900, 119000];
const EUR: Amounts = [3900, 39000, 11900, 119000];
const GBP: Amounts = [3300, 33000, 9900, 99000];

describe('the Prices page sanity checks (0.8.6, B.127): never blocking', () => {
  it('the planned price list raises nothing', () => {
    expect(priceChecks(list({ INR, USD, EUR, GBP }))).toEqual([]);
  });

  it('yearly more than 12 monthly payments, or less than 8 (a discount above a third)', () => {
    expect(priceChecks(list({ USD: [3900, 49000, 11900, 70000] }))).toEqual([
      { kind: 'yearly_high', currency: 'USD', plan: 'starter', months: 12.6 },
      { kind: 'yearly_low', currency: 'USD', plan: 'pro', months: 5.9 },
    ]);
    // exactly 12 and exactly 8 are fine
    expect(priceChecks(list({ USD: [1000, 12000, 2000, 16000] }))).toEqual([]);
    // a missing period is not compared
    expect(priceChecks(list({ USD: [3900, 0, 11900, 0] }))).toEqual([]);
  });

  it('the plan ladder: Pro must cost more than Starter, monthly and yearly', () => {
    expect(priceChecks(list({ EUR: [3900, 39000, 3900, 35000] }))).toEqual([
      { kind: 'ladder', currency: 'EUR', interval: 'monthly' },
      { kind: 'ladder', currency: 'EUR', interval: 'yearly' },
    ]);
  });

  it('a currency more than 2x out of line with the others after conversion', () => {
    // GBP 33 -> 330 (a slipped zero) on Starter monthly only
    const checks = priceChecks(list({ INR, USD, EUR, GBP: [33000, 33000 * 10, 9900, 99000] }));
    expect(checks).toContainEqual({
      kind: 'out_of_line',
      currency: 'GBP',
      plan: 'starter',
      interval: 'monthly',
      direction: 'higher',
      factor: 10.1,
      compared: ['INR', 'USD', 'EUR'],
    });
    expect(checks.filter((c) => c.kind === 'out_of_line')).toHaveLength(2); // and Starter yearly
    // much cheaper than the others
    const cheap = priceChecks(list({ INR: [99900, 999000, 1099900, 10999000], USD, EUR }));
    expect(cheap).toEqual([
      expect.objectContaining({
        kind: 'out_of_line',
        currency: 'INR',
        plan: 'starter',
        interval: 'monthly',
        direction: 'lower',
        factor: 3.5,
      }),
      expect.objectContaining({
        kind: 'out_of_line',
        currency: 'INR',
        plan: 'starter',
        interval: 'yearly',
        direction: 'lower',
        factor: 3.5,
      }),
    ]);
  });

  it('two currencies: said once, from the higher one; under 2x: nothing', () => {
    expect(priceChecks(list({ EUR, GBP: [9900, 99000, 29700, 297000] }))).toEqual(
      ['starter', 'pro'].flatMap((plan) =>
        ['monthly', 'yearly'].map((interval) =>
          expect.objectContaining({
            kind: 'out_of_line',
            currency: 'GBP',
            plan,
            interval,
            direction: 'higher',
            compared: ['EUR'],
          }),
        ),
      ),
    );
    expect(priceChecks(list({ EUR, GBP: [5000, 50000, 15000, 150000] }))).toEqual([]);
  });

  it('a currency without a reference rate is not compared; zero-decimal currencies convert right', () => {
    expect(priceChecks(list({ USD, XAF: [1, 10, 2, 20] }))).toEqual([]);
    expect(approxUsd(5850, 'JPY')).toBeCloseTo(39, 0);
    expect(approxUsd(3900, 'USD')).toBe(39);
    expect(approxUsd(100, 'XAF')).toBeNull();
    expect(REFERENCE_RATES.USD).toBe(1);
    expect(REFERENCE_RATES_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
