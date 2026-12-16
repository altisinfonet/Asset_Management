import { currencyText, NUMBER_LOCALES, type SiteLanguage } from '@/i18n/languages';

/**
 * The prices the app charges, on the public website (0.8.1). The site is a static export with no server, so the
 * visitor's browser asks the API's public price list (`GET /v1/public/prices`, the operator's prices of the console's
 * Prices page, cached 5 minutes) and the pages show the answer in the visitor's currency. Until it arrives, and when
 * the API cannot be reached, the pages show the build-time fallback (`PRICES_INR` of site.config.ts, in the static
 * HTML), so a price is never empty and the layout never jumps. No texts here (client components import this file).
 */

export type PaidPlan = 'starter' | 'pro';
export type Interval = 'monthly' | 'yearly';

/** One currency of the price list: minor units before tax, `null` = not available in this currency. */
export interface CurrencyPrices {
  currency: string;
  /** `gst`: GST (18 %) is added at checkout (INR); `local`: another currency, before tax (a card from abroad: no GST). */
  tax: 'gst' | 'local' | (string & {});
  prices: Record<PaidPlan, Record<Interval, number | null>>;
}

/** The answer of `GET /v1/public/prices` (docs/engineering/openapi.yaml `PublicPrices`). */
export interface PublicPrices {
  country: string;
  /** The currency a checkout from `country` pays in (the checkout's own rule). */
  currency: string;
  fallback_currency: string;
  currencies: CurrencyPrices[];
}

/** Where the visitor's own choice of currency is remembered (this browser only). */
export const CURRENCY_STORAGE_KEY = 'site-currency';

/** How long the page waits for the price list before it keeps the fallback. */
export const PRICES_TIMEOUT_MS = 5000;

/** The fallback price list from the build-time rupee prices (`PRICES_INR`: whole rupees -> paise). */
export function fallbackPrices(inr: Record<PaidPlan, Record<Interval, number>>): PublicPrices {
  const paise = (rupees: number) => Math.round(rupees * 100);
  return {
    country: 'IN',
    currency: 'INR',
    fallback_currency: 'INR',
    currencies: [
      {
        currency: 'INR',
        tax: 'gst',
        prices: {
          starter: { monthly: paise(inr.starter.monthly), yearly: paise(inr.starter.yearly) },
          pro: { monthly: paise(inr.pro.monthly), yearly: paise(inr.pro.yearly) },
        },
      },
    ],
  };
}

/**
 * The visitor's country from the browser's languages: the region of the first tag that has one (`en-IN` -> IN,
 * `de-DE` -> DE; `de` alone says nothing). A numeric region (`es-419`, Latin America) is not a country. Pure.
 */
export function countryFromLanguages(languages: readonly string[] | undefined): string | null {
  for (const tag of languages ?? []) {
    let region: string | undefined;
    try {
      region = new Intl.Locale(tag).region;
    } catch {
      region = /^[a-z]{2,3}[-_]([a-z]{2})(?:[-_]|$)/i.exec(tag)?.[1];
    }
    if (region && /^[A-Za-z]{2}$/.test(region)) return region.toUpperCase();
  }
  return null;
}

/** The URL of the price list for a country (none: the server's default country). */
export function pricesUrl(apiUrl: string, country: string | null): string {
  const base = `${apiUrl.replace(/\/+$/, '')}/v1/public/prices`;
  return country ? `${base}?country=${encodeURIComponent(country)}` : base;
}

const isPrice = (v: unknown) =>
  v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v > 0);

/** Whether an answer has the shape the pages need (anything else keeps the fallback). Pure. */
export function isPublicPrices(value: unknown): value is PublicPrices {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<PublicPrices>;
  if (typeof v.currency !== 'string' || !Array.isArray(v.currencies) || v.currencies.length === 0) {
    return false;
  }
  return v.currencies.every(
    (c) =>
      c &&
      typeof c.currency === 'string' &&
      /^[A-Z]{3}$/.test(c.currency) &&
      typeof c.tax === 'string' &&
      (['starter', 'pro'] as const).every(
        (p) => c.prices?.[p] && isPrice(c.prices[p].monthly) && isPrice(c.prices[p].yearly),
      ),
  );
}

/**
 * The price list for a country, or null when the API cannot be reached, answers an error or something unexpected,
 * or takes longer than `timeoutMs` (the page then keeps the fallback). Never throws.
 */
export async function fetchPublicPrices(
  apiUrl: string,
  country: string | null,
  {
    fetchImpl = fetch,
    timeoutMs = PRICES_TIMEOUT_MS,
  }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<PublicPrices | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(pricesUrl(apiUrl, country), {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      credentials: 'omit',
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isPublicPrices(body) ? body : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The visitor's remembered currency, or null (no storage in this browser, a private window...). */
export function readStoredCurrency(): string | null {
  try {
    const value = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    return value && /^[A-Z]{3}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function storeCurrency(currency: string): void {
  try {
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency);
  } catch {
    // no storage: the choice lasts for this page only
  }
}

/**
 * The currency to show: the visitor's own choice while it is priced, else the one the API says the visitor's country
 * pays in, else the first priced one (INR). Pure.
 */
export function chooseCurrency(list: PublicPrices, stored: string | null): string {
  const priced = list.currencies.map((c) => c.currency);
  if (stored && priced.includes(stored)) return stored;
  if (priced.includes(list.currency)) return list.currency;
  return priced[0] ?? 'INR';
}

/** Decimal places of a currency (2 for EUR and USD, 0 for JPY). */
function minorDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/**
 * An amount in minor units in the page language's number format, without decimals on a whole amount, as the app
 * shows prices: 349900 INR in English "₹3,499", 3900 EUR in German "39 €", 1999 USD "$19.99". Pure.
 */
export function formatMoney(amountMinor: number, currency: string, lang: SiteLanguage): string {
  const digits = minorDigits(currency);
  const major = amountMinor / 10 ** digits;
  const whole = amountMinor % 10 ** digits === 0;
  try {
    const format = new Intl.NumberFormat(NUMBER_LOCALES[lang], {
      style: 'currency',
      currency,
      minimumFractionDigits: whole ? 0 : digits,
      maximumFractionDigits: whole ? 0 : digits,
    });
    return currencyText(format, major, lang);
  } catch {
    return `${major} ${currency}`;
  }
}
