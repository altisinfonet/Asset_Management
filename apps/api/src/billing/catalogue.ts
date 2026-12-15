import type { CardPlanKey } from '../control-plane/index.js';

/** How often a card plan is paid (ED-79, ED-85). */
export type BillingInterval = 'monthly' | 'yearly';
export const BILLING_INTERVALS: readonly BillingInterval[] = ['monthly', 'yearly'];

/** A price: minor units (paise for INR) and an ISO 4217 currency, before tax. */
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
 * The prices themselves are no longer here (plan decision 37, ED-88): the operator keeps a price list per plan,
 * billing period and currency in the console (`identity.plan_price`, migration 0798, seeded with plan decision 34's
 * INR prices; `prices.ts` reads it). This file keeps the shapes and the calendar arithmetic.
 */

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
