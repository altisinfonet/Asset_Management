import type { CardPlanKey } from '../control-plane/index.js';

/** How often a card plan is paid (ED-79, ED-85). */
export type BillingInterval = 'monthly' | 'yearly';
export const BILLING_INTERVALS: readonly BillingInterval[] = ['monthly', 'yearly'];

/** A price: minor units (paise for INR) and an ISO currency. */
export interface PlanPrice {
  amount: number;
  currency: string;
}

/** The price of each card plan and interval; `null` = no price in this currency: that one cannot be bought. */
export type PlanPrices = Record<CardPlanKey, Record<BillingInterval, PlanPrice | null>>;

export const NO_PRICES: PlanPrices = {
  starter: { monthly: null, yearly: null },
  pro: { monthly: null, yearly: null },
};

/**
 * OUR price catalogue (ED-85, plan decision 36): prices live here, not at a payment provider. Amounts are BEFORE GST
 * (GST is added on the invoice for customers in India), in minor units. Plan decision 34 (provisional, founder
 * 2026-12-10): Starter INR 3,499 a month or 34,990 a year; Pro INR 10,999 a month or 1,09,990 a year. A currency
 * without prices (USD today) cannot be bought; the routing rules may already name a provider for it.
 * A change of price applies to new checkouts and to renewals after it (a subscription stores the price it was bought
 * at and renews at the catalogue's price of the renewal day: see ED-85 founder question 2).
 */
export const PRICE_CATALOGUE: Readonly<Record<string, PlanPrices>> = {
  INR: {
    starter: {
      monthly: { amount: 349_900, currency: 'INR' },
      yearly: { amount: 3_499_000, currency: 'INR' },
    },
    pro: {
      monthly: { amount: 1_099_900, currency: 'INR' },
      yearly: { amount: 10_999_000, currency: 'INR' },
    },
  },
};

/** The currencies a checkout can be made in today. */
export const CURRENCIES = Object.keys(PRICE_CATALOGUE);

/** The currencies with prices (0.7.2: the operator's routing page warns about a rule for any other). */
export function pricedCurrencies(): string[] {
  return CURRENCIES.filter((c) =>
    Object.values(PRICE_CATALOGUE[c]!).some((p) => p.monthly || p.yearly),
  );
}

/** The prices in `currency` (every price `null` when the catalogue has none in it). */
export function pricesIn(currency: string): PlanPrices {
  return PRICE_CATALOGUE[currency] ?? NO_PRICES;
}

export function priceOf(
  currency: string,
  plan: CardPlanKey,
  interval: BillingInterval,
): PlanPrice | null {
  return pricesIn(currency)[plan][interval];
}

/**
 * The currency of an organisation's checkout: INR for India (and when the country is not known yet: a sign-up), else
 * the first other priced currency, else INR (every customer can pay in INR; Razorpay takes international cards when the
 * account allows them).
 */
export function currencyFor(country: string | null | undefined): string {
  if (!country || country === 'IN') return 'INR';
  return CURRENCIES.find((c) => c !== 'INR') ?? 'INR';
}

/** The end of a billing period that starts at `start` (calendar months; the 31st becomes the month's last day). */
export function addInterval(start: Date, interval: BillingInterval, count = 1): Date {
  const months = interval === 'monthly' ? count : 12 * count;
  const d = new Date(start.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}
