import { siteConfig, siteUrl } from '@site/config';
import { Fragment, createElement, type ReactNode } from 'react';
import de from './locales/de.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import hi from './locales/hi.json';
import { en } from './messages/en';

import { localePath, type SiteLanguage } from './languages';

export * from './languages';

/**
 * The texts of the public website: `messages/en.ts` (the source) and `locales/<code>.json` (the translations, checked
 * by scripts/ci/i18n-check.mjs, set `site`). Server side only (every catalogue is imported). A new language: its
 * file in locales/, one entry in CATALOGUES here and in `./languages.ts` (docs/engineering/translations.md).
 */

/** The locale numbers are written in (English keeps the Indian grouping the prices always had: ₹1,09,990). */
const NUMBER_LOCALES: Record<SiteLanguage, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  es: 'es',
  fr: 'fr',
  de: 'de',
};

/** Open Graph locales. */
const OG_LOCALES: Record<SiteLanguage, string> = {
  en: 'en_IN',
  hi: 'hi_IN',
  es: 'es_ES',
  fr: 'fr_FR',
  de: 'de_DE',
};

const CATALOGUES: Record<SiteLanguage, unknown> = { en, hi, es, fr, de };

export type Values = Record<string, string | number>;

function lookup(messages: unknown, key: string): string | undefined {
  let cursor: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof cursor !== 'object' || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

function pluralRules(language: string): Intl.PluralRules {
  try {
    return new Intl.PluralRules(language);
  } catch {
    return new Intl.PluralRules('en');
  }
}

export interface SiteTranslator {
  lang: SiteLanguage;
  /** The text of `key` with its placeholders filled (the site's own ones and `values`); English when missing. */
  t: (key: string, values?: Values) => string;
  /** The text with some placeholders replaced by elements (a link inside a sentence). */
  rich: (key: string, nodes: Record<string, ReactNode>, values?: Values) => ReactNode;
  /** The keys of a list in the English catalogue, in order (`features.areas.register.points` -> p1, p2...). */
  keys: (key: string) => string[];
  /** A number in the language's format. */
  number: (n: number) => string;
  /** Rupees, no paise on a whole amount (the site's prices are in rupees: site.config.ts PRICES_INR). */
  inr: (rupees: number) => string;
  /** A site path in this language. */
  path: (path: string) => string;
}

/** The values every text may use, from site.config.ts. */
function siteValues(lang: SiteLanguage): Values {
  let region: string = siteConfig.hostingCountry;
  try {
    region =
      new Intl.DisplayNames([lang], { type: 'region' }).of(siteConfig.hostingCountry) ?? region;
  } catch {
    // an unknown code: the code itself
  }
  return {
    product: siteConfig.productName,
    email: siteConfig.supportEmail,
    company: siteConfig.companyName,
    address: siteConfig.contactAddress,
    region,
    siteUrl,
  };
}

const MARK = '\u0000';

export function getTranslator(lang: SiteLanguage): SiteTranslator {
  const messages = CATALOGUES[lang] ?? en;
  const plurals = pluralRules(lang);
  const english = pluralRules('en');
  const site = siteValues(lang);
  const fill = (template: string, values: Values) =>
    template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in values ? String(values[name]) : match,
    );

  const t: SiteTranslator['t'] = (key, values = {}) => {
    const all = { ...site, ...values };
    const count = values.count;
    if (typeof count === 'number') {
      const found =
        lookup(messages, `${key}_${plurals.select(count)}`) ??
        lookup(messages, `${key}_other`) ??
        lookup(en, `${key}_${english.select(count)}`) ??
        lookup(en, `${key}_other`);
      if (found) return fill(found, all);
    }
    const text = lookup(messages, key) ?? lookup(en, key);
    return text === undefined ? key : fill(text, all);
  };

  const rich: SiteTranslator['rich'] = (key, nodes, values = {}) => {
    const marked: Values = { ...values };
    for (const name of Object.keys(nodes)) marked[name] = `${MARK}${name}${MARK}`;
    const parts = t(key, marked).split(MARK);
    // odd parts are node names
    return createElement(
      Fragment,
      null,
      ...parts.map((part, i) =>
        createElement(Fragment, { key: i }, i % 2 === 1 ? (nodes[part] ?? part) : part),
      ),
    );
  };

  const keys: SiteTranslator['keys'] = (key) => {
    let cursor: unknown = en;
    for (const part of key.split('.')) cursor = (cursor as Record<string, unknown>)?.[part];
    return cursor && typeof cursor === 'object' ? Object.keys(cursor) : [];
  };

  const locale = NUMBER_LOCALES[lang];
  return {
    lang,
    t,
    rich,
    keys,
    number: (n) => new Intl.NumberFormat(locale).format(n),
    inr: (rupees) =>
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
      }).format(rupees),
    path: (path) => localePath(lang, path),
  };
}

export function ogLocale(lang: SiteLanguage): string {
  return OG_LOCALES[lang];
}
