'use client';

import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import type { SiteLanguage } from '@/i18n/languages';
import {
  chooseCurrency,
  countryFromLanguages,
  type CurrencyPrices,
  fetchPublicPrices,
  formatMoney,
  type Interval,
  type PaidPlan,
  type PublicPrices,
  readStoredCurrency,
  storeCurrency,
} from '@/lib/live-prices';

interface LivePricesState {
  lang: SiteLanguage;
  /** The currencies the visitor may choose (INR first). */
  currencies: string[];
  /** The prices shown: the chosen currency's. */
  entry: CurrencyPrices;
  /** `live`: the API's answer; `fallback`: the build-time prices (before the answer, or without one). */
  source: 'live' | 'fallback';
  choose: (currency: string) => void;
}

const LivePricesContext = createContext<LivePricesState | null>(null);

function useLivePrices(): LivePricesState {
  const state = useContext(LivePricesContext);
  if (!state) throw new Error('A live price needs <LivePrices> around it');
  return state;
}

/** The browser's languages, the first one first (`navigator.languages`, else `navigator.language`). */
function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? [...navigator.languages] : [navigator.language];
}

/**
 * The prices the app charges for the pages inside it (0.8.1, src/lib/live-prices.ts). Renders the build-time
 * `fallback` first (the static HTML has it), then asks the API's public price list for the visitor's country (the
 * region of the browser language) and shows the currency the visitor chose before, else the one their country pays
 * in. When the API cannot be reached the fallback stays.
 */
export function LivePrices({
  lang,
  apiUrl,
  fallback,
  children,
}: {
  lang: SiteLanguage;
  apiUrl: string;
  fallback: PublicPrices;
  children: ReactNode;
}) {
  const [list, setList] = useState<PublicPrices>(fallback);
  const [source, setSource] = useState<'live' | 'fallback'>('fallback');
  const [currency, setCurrency] = useState(fallback.currency);

  useEffect(() => {
    let current = true;
    const stored = readStoredCurrency();
    void fetchPublicPrices(apiUrl, countryFromLanguages(browserLanguages())).then((answer) => {
      if (!current || !answer) return;
      setList(answer);
      setSource('live');
      setCurrency(chooseCurrency(answer, stored));
    });
    return () => {
      current = false;
    };
  }, [apiUrl]);

  const state = useMemo<LivePricesState>(() => {
    const entry =
      list.currencies.find((c) => c.currency === currency) ??
      list.currencies[0] ??
      fallback.currencies[0]!;
    return {
      lang,
      currencies: list.currencies.map((c) => c.currency),
      entry,
      source,
      choose: (next: string) => {
        setCurrency(next);
        storeCurrency(next);
      },
    };
  }, [list, currency, source, lang, fallback]);

  return <LivePricesContext.Provider value={state}>{children}</LivePricesContext.Provider>;
}

export interface PriceLabels {
  perMonth: string;
  perYear: string;
  /** "+ GST": shown after an INR price only. */
  plusGst: string;
  notAvailable: string;
}

/**
 * A plan's price in the chosen currency: "₹3,499 a month + GST", "39 € pro Monat". `free` shows a zero in that
 * currency (`forever` after it when given).
 */
export function PlanPrice({
  plan,
  interval,
  labels,
  amountClassName,
  suffixClassName,
  forever,
}: {
  plan: PaidPlan | 'free';
  interval: Interval;
  labels: PriceLabels;
  amountClassName: string;
  suffixClassName: string;
  forever?: string;
}) {
  const { entry, lang, source } = useLivePrices();
  if (plan === 'free') {
    return (
      <>
        <span className={amountClassName} data-currency={entry.currency} data-source={source}>
          {formatMoney(0, entry.currency, lang)}
        </span>
        {forever ? <span className={suffixClassName}> {forever}</span> : null}
      </>
    );
  }
  const amount = entry.prices[plan][interval];
  if (amount === null) {
    return (
      <span className={suffixClassName} data-currency={entry.currency} data-source={source}>
        {labels.notAvailable}
      </span>
    );
  }
  const per = interval === 'monthly' ? labels.perMonth : labels.perYear;
  return (
    <>
      <span className={amountClassName} data-currency={entry.currency} data-source={source}>
        {formatMoney(amount, entry.currency, lang)}
      </span>
      <span className={`whitespace-nowrap ${suffixClassName}`}>
        {' '}
        {entry.tax === 'gst' ? `${per} ${labels.plusGst}` : per}
      </span>
    </>
  );
}

/** One of two texts by the tax of the chosen currency: GST added (INR), or before tax without GST (0.8.2). */
export function TaxNote({
  gst,
  local,
  className,
}: {
  gst: string;
  local: string;
  className?: string;
}) {
  const { entry } = useLivePrices();
  return (
    <p className={className} data-testid="tax-note">
      {entry.tax === 'gst' ? gst : local}
    </p>
  );
}

/** The currency's name in the page language ("Euro"), or nothing when the runtime does not know it. */
function currencyName(currency: string, lang: SiteLanguage): string | null {
  try {
    const name = new Intl.DisplayNames([lang], { type: 'currency' }).of(currency);
    return name && name !== currency ? name : null;
  } catch {
    return null;
  }
}

/**
 * The visitor's choice of currency (INR and every other priced currency), remembered in this browser. Always in the
 * page (disabled while only one currency is known), so nothing moves when the price list arrives.
 */
export function CurrencySwitcher({ label }: { label: string }) {
  const { currencies, entry, choose, lang } = useLivePrices();
  return (
    <label className="inline-flex items-center gap-2 text-sm text-muted">
      <span>{label}</span>
      <select
        data-testid="currency-switcher"
        value={entry.currency}
        disabled={currencies.length < 2}
        onChange={(event) => choose(event.target.value)}
        className="h-9 rounded-md border border-border-strong bg-surface px-2 text-base text-text disabled:opacity-100"
      >
        {currencies.map((c) => {
          const name = currencyName(c, lang);
          return (
            <option key={c} value={c}>
              {name ? `${c} · ${name}` : c}
            </option>
          );
        })}
      </select>
    </label>
  );
}
