import { Injectable } from '@nestjs/common';
import type { CardPlanKey } from '../control-plane/index.js';
import { IdentityDb } from '../identity/index.js';
import { type BillingInterval, NO_PRICES, type PlanPrice, type PlanPrices } from './catalogue.js';

/**
 * The price list per currency (plan decision 37, ED-88): kept by the operator in the console
 * (`identity.plan_price`, migration 0798), no longer in the code. Amounts are minor units BEFORE tax. A price
 * increase applies to new checkouts at once and to existing subscriptions only for renewals whose period starts on or
 * after `existing_from` (30 days after the notice e-mail); a decrease applies at each subscription's next renewal.
 */
export interface PriceRow {
  plan_key: CardPlanKey;
  billing_interval: BillingInterval;
  currency: string;
  amount: number;
  /** What existing subscriptions keep paying until `existing_from` (an increase under notice); else null. */
  previous_amount: number | null;
  existing_from: Date | null;
  /** When the notice of the increase was sent; a subscription bought after it pays the new amount. */
  notice_at: Date | null;
  updated_at: Date;
  updated_by: string;
}

/** The notice before a price increase reaches existing subscriptions (plan decision 37). */
export const PRICE_NOTICE_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * The euro area (21 members since Bulgaria joined on 2026-01-01) and the four states that use the euro by a monetary
 * agreement with the EU (Andorra, Monaco, San Marino, Vatican City): their default currency is EUR.
 */
export const EURO_COUNTRIES: readonly string[] = [
  'AT',
  'BE',
  'BG',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  'AD',
  'MC',
  'SM',
  'VA',
];

/**
 * The currency a paying country pays in when the operator set no exception: India INR, the euro countries EUR, the
 * United Kingdom GBP, everyone else USD (plan decision 37). Pure.
 */
export function defaultCurrencyOf(country: string): string {
  if (country === 'IN') return 'INR';
  if (country === 'GB') return 'GBP';
  if (EURO_COUNTRIES.includes(country)) return 'EUR';
  return 'USD';
}

/** The currency of plan decision 34's prices; a country whose currency has no price at all still pays in it. */
export const FALLBACK_CURRENCY = 'INR';

/**
 * The currency of a checkout for a paying country (ED-88): the operator's exception for the country, else the
 * default (`defaultCurrencyOf`). While that currency has no price at all, the customer pays in INR as in 0.7.x
 * (`fallback`), so nothing changes for a country until the operator prices its currency; once it has some prices,
 * a plan without a price in it is "not available in your currency". Pure, for the unit tests.
 */
export function resolveCurrency(
  country: string,
  exceptions: ReadonlyMap<string, string>,
  priced: ReadonlySet<string>,
): { currency: string; source: 'exception' | 'default' | 'fallback'; wanted: string } {
  const exception = exceptions.get(country);
  const wanted = exception ?? defaultCurrencyOf(country);
  if (priced.has(wanted) || !priced.has(FALLBACK_CURRENCY)) {
    return { currency: wanted, source: exception ? 'exception' : 'default', wanted };
  }
  return { currency: FALLBACK_CURRENCY, source: 'fallback', wanted };
}

/**
 * The amount a renewal of an existing subscription is charged (before tax), for the period starting `periodStart`:
 * the list price, except while an increase is under notice (`existing_from` after the period start) for a
 * subscription bought before the notice: then the price it had (`previous_amount`). Pure, for the unit tests.
 */
export function renewalAmount(
  row: Pick<PriceRow, 'amount' | 'previous_amount' | 'existing_from' | 'notice_at'> | null,
  periodStart: Date,
  subscribedAt: Date,
): number | null {
  if (!row) return null;
  if (
    row.previous_amount !== null &&
    row.existing_from !== null &&
    row.notice_at !== null &&
    periodStart.getTime() < row.existing_from.getTime() &&
    subscribedAt.getTime() < row.notice_at.getTime()
  ) {
    return row.previous_amount;
  }
  return row.amount;
}

/** AUDIT B.159 (H3): one subscription's notice of one price increase (`identity.price_notice`). */
export interface PriceNotice {
  /** The increase (`plan_price.notice_at` of the change). */
  change_at: Date;
  /** The price the subscription keeps until the notice is in force. */
  from_amount: number;
  /** The first period start that may pay the new price: 30 days after the mail; null while not mailed. */
  effective_from: Date | null;
}

/**
 * AUDIT B.159 (H3): the Terms' promise on top of {@link renewalAmount}: an increase reaches a subscription only for a
 * period starting 30 days or more after ITS notice was mailed. `amount` is what the price list answers for the period
 * (or the price it was bought at); while a notice of the subscription is unsent or not yet in force for this period, at
 * most that notice's `from_amount` (an unsent notice only while its increase is the list's latest: a newer increase has
 * its own notice, from the same old price, and a later decrease needs none); and while the list has an increase under way that has no notice of this
 * subscription yet (bought before it; the job writes the notices within the hour), at most its `previous_amount`. A
 * decrease is never held back. Pure, for the unit tests.
 */
export function noticedRenewalAmount(
  amount: number,
  row: Pick<PriceRow, 'amount' | 'previous_amount' | 'notice_at'> | null,
  notices: readonly PriceNotice[],
  periodStart: Date,
  subscribedAt: Date,
): number {
  let out = amount;
  for (const nt of notices) {
    const unsent = nt.effective_from === null;
    if (unsent && row?.notice_at?.getTime() !== nt.change_at.getTime()) continue;
    if (unsent || nt.effective_from!.getTime() > periodStart.getTime()) {
      out = Math.min(out, nt.from_amount);
    }
  }
  if (
    row &&
    row.previous_amount !== null &&
    row.notice_at !== null &&
    row.amount > row.previous_amount &&
    subscribedAt.getTime() < row.notice_at.getTime() &&
    !notices.some((nt) => nt.change_at.getTime() === row.notice_at!.getTime())
  ) {
    out = Math.min(out, row.previous_amount);
  }
  return out;
}

/**
 * A price set by the operator at `now` (ED-88): what the row becomes. Measured against what EXISTING subscriptions pay
 * today (the previous amount while an increase is under notice): more is an increase (they keep today's price for
 * the renewals starting within `PRICE_NOTICE_DAYS`, and get the notice now); the same or less applies at the next
 * renewal, with no notice. A new price (no row) has nobody to tell. Pure, `now` injected by the tests.
 */
export function priceChange(
  current: Pick<PriceRow, 'amount' | 'previous_amount' | 'existing_from' | 'notice_at'> | null,
  amount: number,
  now: Date,
): {
  amount: number;
  previous_amount: number | null;
  existing_from: Date | null;
  notice_at: Date | null;
  /** An increase for existing subscriptions: mail them the notice. */
  notice: boolean;
  /** What existing subscriptions pay until `existing_from` (the amount before the change for them). */
  in_force: number | null;
} {
  if (!current) {
    return {
      amount,
      previous_amount: null,
      existing_from: null,
      notice_at: null,
      notice: false,
      in_force: null,
    };
  }
  const underNotice =
    current.previous_amount !== null &&
    current.existing_from !== null &&
    now.getTime() < current.existing_from.getTime();
  const inForce = underNotice ? current.previous_amount! : current.amount;
  if (amount === current.amount) {
    // unchanged (saved again): a notice running keeps its date
    return {
      amount,
      previous_amount: underNotice ? current.previous_amount : null,
      existing_from: underNotice ? current.existing_from : null,
      notice_at: underNotice ? current.notice_at : null,
      notice: false,
      in_force: inForce,
    };
  }
  if (amount > inForce) {
    return {
      amount,
      previous_amount: inForce,
      existing_from: new Date(now.getTime() + PRICE_NOTICE_DAYS * DAY_MS),
      notice_at: now,
      notice: true,
      in_force: inForce,
    };
  }
  return {
    amount,
    previous_amount: null,
    existing_from: null,
    notice_at: null,
    notice: false,
    in_force: inForce,
  };
}

/** The prices of one currency as the plan page shows them. Pure. */
export function pricesOf(rows: readonly PriceRow[], currency: string): PlanPrices {
  const out: PlanPrices = {
    starter: { ...NO_PRICES.starter },
    pro: { ...NO_PRICES.pro },
  };
  for (const r of rows) {
    if (r.currency !== currency) continue;
    out[r.plan_key][r.billing_interval] = { amount: r.amount, currency: r.currency };
  }
  return out;
}

/** The currencies with at least one price, sorted (INR first: the currency of the first prices). Pure. */
export function pricedCurrenciesOf(rows: readonly PriceRow[]): string[] {
  return [...new Set(rows.map((r) => r.currency))].sort((a, b) =>
    a === FALLBACK_CURRENCY ? -1 : b === FALLBACK_CURRENCY ? 1 : a.localeCompare(b),
  );
}

const n = (v: bigint | number | null) => (v === null ? null : Number(v));

/**
 * The price list at run time (ED-88), read on the sign-in pool (`app_identity` may only SELECT it): the checkouts,
 * the plan page, the sign-up step and the renewals ask it. Read each time (a few rows; a change in the console applies
 * at once, without a restart).
 */
@Injectable()
export class PriceList {
  constructor(private readonly identity: IdentityDb) {}

  async rows(): Promise<PriceRow[]> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          Array<
            Omit<PriceRow, 'amount' | 'previous_amount'> & {
              amount: bigint;
              previous_amount: bigint | null;
            }
          >
        >`
          select plan_key, billing_interval, currency, amount, previous_amount, existing_from, notice_at, updated_at,
                 updated_by
            from identity.plan_price order by currency, plan_key, billing_interval`,
    );
    return rows.map((r) => ({ ...r, amount: n(r.amount)!, previous_amount: n(r.previous_amount) }));
  }

  async exceptions(): Promise<Map<string, string>> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ country: string; currency: string }>>`
          select country, currency from identity.billing_currency_rule`,
    );
    return new Map(rows.map((r) => [r.country, r.currency]));
  }

  /**
   * The currency a paying country pays in, and its prices; 0.8.2: why (`source`: `fallback` = INR while `wanted`, the
   * country's own currency, has no price at all).
   */
  async forCountry(country: string): Promise<{
    currency: string;
    prices: PlanPrices;
    source: 'exception' | 'default' | 'fallback';
    wanted: string;
  }> {
    const [rows, exceptions] = await Promise.all([this.rows(), this.exceptions()]);
    const resolved = resolveCurrency(country, exceptions, new Set(pricedCurrenciesOf(rows)));
    return { ...resolved, prices: pricesOf(rows, resolved.currency) };
  }

  async priceOf(
    currency: string,
    plan: CardPlanKey,
    interval: BillingInterval,
  ): Promise<PlanPrice | null> {
    return pricesOf(await this.rows(), currency)[plan][interval];
  }

  /**
   * The amount of a renewal of an existing subscription (null: the currency's price was removed). AUDIT B.159 (H3): an
   * increase only 30 days after the subscription's own notice was mailed (`noticedRenewalAmount`).
   */
  async renewalPrice(
    sub: {
      id: string;
      currency: string;
      plan_key: CardPlanKey;
      billing_interval: BillingInterval;
      created_at: Date;
    },
    periodStart: Date,
  ): Promise<number | null> {
    const row =
      (await this.rows()).find(
        (r) =>
          r.currency === sub.currency &&
          r.plan_key === sub.plan_key &&
          r.billing_interval === sub.billing_interval,
      ) ?? null;
    const listed = renewalAmount(row, periodStart, sub.created_at);
    if (listed === null) return null;
    const notices = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ change_at: Date; from_amount: bigint; effective_from: Date | null }>>`
          select change_at, from_amount, effective_from from identity.price_notice
           where subscription_id = ${sub.id}::uuid and plan_key = ${sub.plan_key}
             and billing_interval = ${sub.billing_interval} and currency = ${sub.currency}`,
    );
    return noticedRenewalAmount(
      listed,
      row,
      notices.map((nt) => ({ ...nt, from_amount: Number(nt.from_amount) })),
      periodStart,
      sub.created_at,
    );
  }

  async pricedCurrencies(): Promise<string[]> {
    return pricedCurrenciesOf(await this.rows());
  }
}
