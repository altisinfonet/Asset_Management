import type { components } from '@assettracker/api-client';
import { operatorHttp } from './api';

/**
 * The operator console's Prices page (0.8.0, plan decision 37, ED-88): the price list per plan, billing period and
 * currency (minor units, before tax), the currency of each paying country (defaults and the operator's exceptions),
 * and the 30-day notices of an increase. Changing amounts needs the authenticator code again.
 */
type S = components['schemas'];
export type PriceList = S['OperatorPriceList'];
export type OperatorPrice = S['OperatorPrice'];
export type PriceChangeResult = S['OperatorPriceChangeResult'];
export type PriceNotice = S['OperatorPriceNotice'];
export type CurrencyPricesUpdate = S['OperatorCurrencyPricesUpdate'];
export type CountryCurrency = S['OperatorCountryCurrency'];
export type PricePlan = OperatorPrice['plan'];
export type PriceInterval = OperatorPrice['interval'];

/** The four prices of a currency, in the page's order. */
export const PRICE_SLOTS: ReadonlyArray<{ plan: PricePlan; interval: PriceInterval }> = [
  { plan: 'starter', interval: 'monthly' },
  { plan: 'starter', interval: 'yearly' },
  { plan: 'pro', interval: 'monthly' },
  { plan: 'pro', interval: 'yearly' },
];

export const pricesApi = {
  async list(signal?: AbortSignal): Promise<PriceList> {
    const { data } = await operatorHttp().GET('/v1/operator/prices', { signal });
    return data as PriceList;
  },
  /** Sets the four prices of one currency (`null`: no price); needs the authenticator code. */
  async setCurrency(currency: string, body: CurrencyPricesUpdate): Promise<PriceChangeResult> {
    const { data } = await operatorHttp().PUT('/v1/operator/prices/{currency}', {
      params: { path: { currency } },
      body,
    });
    return data as PriceChangeResult;
  },
  /** Replaces the operator's exceptions: a paying country and the currency it pays in. */
  async setCountryCurrencies(
    rules: Array<{ country: string; currency: string }>,
  ): Promise<PriceList> {
    const { data } = await operatorHttp().PUT('/v1/operator/country-currencies', {
      body: { rules },
    });
    return data as PriceList;
  },
};

/** The price of a slot in a currency, or undefined. */
export function priceIn(
  list: Pick<PriceList, 'prices'>,
  currency: string,
  plan: PricePlan,
  interval: PriceInterval,
): OperatorPrice | undefined {
  return list.prices.find(
    (p) => p.currency === currency && p.plan === plan && p.interval === interval,
  );
}

/** The default currency of a paying country (India INR, the euro countries EUR, the United Kingdom GBP, else USD). */
export function defaultCurrencyOf(
  defaults: PriceList['default_currencies'],
  country: string,
): string {
  const exact = defaults.find((d) => d.countries?.includes(country));
  return (exact ?? defaults.find((d) => d.countries === null))?.currency ?? 'USD';
}

export type PriceWarning =
  /** A currency with some prices but not this plan and period: it cannot be bought in that currency. */
  | { kind: 'missing'; currency: string; plan: PricePlan; interval: PriceInterval }
  /** An exception to a currency without any price: the country pays in the fallback (INR) until it has prices. */
  | { kind: 'exception_unpriced'; country: string; currency: string; fallback: string }
  /** A default currency without any price: its countries pay in the fallback (INR). */
  | { kind: 'default_unpriced'; currency: string; fallback: string };

/**
 * The Prices page's plain warnings (ED-88), never blocking a save. Pure, for the unit tests (prices.test.ts): a priced
 * currency missing a plan or period ("not available in your currency" for those customers); an exception, or a default
 * currency, that has no price at all (its customers pay in INR as in 0.7.x until it has).
 */
export function priceWarnings(
  list: Pick<
    PriceList,
    'prices' | 'currencies' | 'country_currencies' | 'default_currencies' | 'fallback_currency'
  >,
): PriceWarning[] {
  const out: PriceWarning[] = [];
  const priced = new Set(list.currencies);
  for (const currency of list.currencies) {
    for (const slot of PRICE_SLOTS) {
      if (!priceIn(list, currency, slot.plan, slot.interval))
        out.push({ kind: 'missing', currency, ...slot });
    }
  }
  for (const rule of list.country_currencies) {
    if (!priced.has(rule.currency)) {
      out.push({
        kind: 'exception_unpriced',
        country: rule.country,
        currency: rule.currency,
        fallback: list.fallback_currency,
      });
    }
  }
  for (const d of list.default_currencies) {
    if (!priced.has(d.currency)) {
      out.push({
        kind: 'default_unpriced',
        currency: d.currency,
        fallback: list.fallback_currency,
      });
    }
  }
  return out;
}
