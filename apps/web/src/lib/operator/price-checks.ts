import { minorDigits } from '@/lib/money';
import { PRICE_SLOTS, priceIn, type PriceInterval, type PriceList, type PricePlan } from './prices';

/**
 * The Prices page's sanity checks of the amounts themselves (0.8.6, AUDIT B.127): plain warnings next to the list,
 * shown like the routing-rule warnings of Payment providers, that NEVER block a save (an operator may mean it: a
 * launch offer, a market priced on purpose). Pure, for the unit tests (price-checks.test.ts). Three checks:
 *
 * 1. Yearly against monthly, per plan and currency: more than {@link YEARLY_MAX_MONTHS} monthly payments (paying
 *    yearly costs more than paying monthly), or less than {@link YEARLY_MIN_MONTHS} (a discount above a third,
 *    probably a typo such as a missing zero).
 * 2. The plan ladder, per currency and period: Pro must cost more than Starter.
 * 3. Out of line with the other currencies: each price converted to US dollars with the fixed, approximate
 *    {@link REFERENCE_RATES} and compared with the median of the other currencies' prices of the same plan and
 *    period; more than {@link OUT_OF_LINE_FACTOR} times higher or lower is warned about. A currency without a
 *    reference rate is not compared. With only two comparable currencies, only the higher one is named.
 */

/** Yearly above this many monthly payments: paying yearly would cost more than paying monthly. */
export const YEARLY_MAX_MONTHS = 12;
/** Yearly below this many monthly payments: a discount above a third (8 of 12), most likely a typo. */
export const YEARLY_MIN_MONTHS = 8;
/** A currency's converted price more than this factor above or below the others' median is warned about. */
export const OUT_OF_LINE_FACTOR = 2;

/**
 * APPROXIMATE reference exchange rates: units of each currency for one US dollar, written down on 2026-12-17. There
 * is no live exchange-rate source on purpose; the check only looks for prices more than 2x out of line, which a
 * rate a few percent old cannot cause. Update the table (and the date) once a year, or when a new currency is sold.
 */
export const REFERENCE_RATES_DATE = '2026-12-17';
export const REFERENCE_RATES: Readonly<Record<string, number>> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  INR: 85,
  CHF: 0.88,
  SEK: 10.5,
  NOK: 10.8,
  DKK: 6.9,
  PLN: 4,
  CZK: 23,
  HUF: 360,
  RON: 4.6,
  CAD: 1.38,
  AUD: 1.52,
  NZD: 1.68,
  SGD: 1.34,
  HKD: 7.8,
  JPY: 150,
  CNY: 7.2,
  KRW: 1380,
  AED: 3.67,
  SAR: 3.75,
  QAR: 3.64,
  ZAR: 18,
  BRL: 5.5,
  MXN: 18,
  IDR: 16000,
  MYR: 4.5,
  THB: 35,
  PHP: 57,
  BDT: 120,
  LKR: 300,
  NPR: 136,
  PKR: 280,
};

export type PriceCheck =
  /** Yearly costs more than {@link YEARLY_MAX_MONTHS} monthly payments. `months`: yearly / monthly, one decimal. */
  | { kind: 'yearly_high'; currency: string; plan: PricePlan; months: number }
  /** Yearly costs less than {@link YEARLY_MIN_MONTHS} monthly payments: a very large discount. */
  | { kind: 'yearly_low'; currency: string; plan: PricePlan; months: number }
  /** Pro costs the same as Starter, or less, in this currency and period. */
  | { kind: 'ladder'; currency: string; interval: PriceInterval }
  /**
   * After conversion, `currency` is `factor` times (one decimal) higher or lower than `compared` (one currency: its
   * code; several: the median of those, listed).
   */
  | {
      kind: 'out_of_line';
      currency: string;
      plan: PricePlan;
      interval: PriceInterval;
      direction: 'higher' | 'lower';
      factor: number;
      compared: string[];
    };

const oneDecimal = (n: number) => Math.round(n * 10) / 10;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** An amount in minor units of `currency` as approximate US dollars, or null without a reference rate. */
export function approxUsd(amountMinor: number, currency: string): number | null {
  const rate = REFERENCE_RATES[currency];
  if (!rate) return null;
  return amountMinor / 10 ** minorDigits(currency) / rate;
}

/** The checks of {@link PriceCheck}, in the list's currency order. */
export function priceChecks(list: Pick<PriceList, 'prices' | 'currencies'>): PriceCheck[] {
  const out: PriceCheck[] = [];
  const amount = (currency: string, plan: PricePlan, interval: PriceInterval) =>
    priceIn(list, currency, plan, interval)?.amount;

  for (const currency of list.currencies) {
    for (const plan of ['starter', 'pro'] as const) {
      const monthly = amount(currency, plan, 'monthly');
      const yearly = amount(currency, plan, 'yearly');
      if (!monthly || !yearly) continue;
      const months = yearly / monthly;
      if (months > YEARLY_MAX_MONTHS)
        out.push({ kind: 'yearly_high', currency, plan, months: oneDecimal(months) });
      else if (months < YEARLY_MIN_MONTHS)
        out.push({ kind: 'yearly_low', currency, plan, months: oneDecimal(months) });
    }
    for (const interval of ['monthly', 'yearly'] as const) {
      const starter = amount(currency, 'starter', interval);
      const pro = amount(currency, 'pro', interval);
      if (starter && pro && pro <= starter) out.push({ kind: 'ladder', currency, interval });
    }
  }

  for (const slot of PRICE_SLOTS) {
    const usd = list.currencies.flatMap((currency) => {
      const a = amount(currency, slot.plan, slot.interval);
      const value = a ? approxUsd(a, currency) : null;
      return value ? [{ currency, value }] : [];
    });
    if (usd.length < 2) continue;
    for (const { currency, value } of usd) {
      const others = usd.filter((o) => o.currency !== currency);
      const ratio = value / median(others.map((o) => o.value));
      const direction =
        ratio > OUT_OF_LINE_FACTOR ? 'higher' : ratio < 1 / OUT_OF_LINE_FACTOR ? 'lower' : null;
      if (!direction) continue;
      // two currencies: one finding, said from the higher one ("GBP is 3 times higher than EUR")
      if (usd.length === 2 && direction === 'lower') continue;
      out.push({
        kind: 'out_of_line',
        currency,
        ...slot,
        direction,
        factor: oneDecimal(direction === 'higher' ? ratio : 1 / ratio),
        compared: others.map((o) => o.currency),
      });
    }
  }
  return out;
}
