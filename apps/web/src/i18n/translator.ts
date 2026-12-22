import { formatCurrencyText, intlLocale, languageDirection } from '@assettracker/schemas';
import { en, type TranslationKey } from './messages/en';

export type Messages = typeof en;
export type TranslationValues = Record<string, string | number>;

export interface I18nConfig {
  /**
   * BCP 47 locale used for formatting dates and numbers (ED-87: the person's effective REGIONAL FORMAT, `en-IN`,
   * `de-DE`...).
   */
  locale: string;
  /**
   * ED-87: the language of the texts (`en`, `hi`, `es`, `fr`, `de`, `ar`): its catalogue and its plural rules. When
   * omitted, the language of `locale`.
   */
  language?: string;
  /**
   * IANA time zone for times (ED-84: the person's effective zone, set from the session); the browser zone when
   * omitted. A date without a time (`YYYY-MM-DD`) is a calendar day and is never shifted by it.
   */
  timeZone?: string;
  /** ISO 4217 currency used by `formatCurrency` when none is given. */
  currency: string;
}

export interface Translator extends I18nConfig {
  language: string;
  /**
   * A text of the catalogue. It carries the regional format it writes for (`t.locale`, 0.8.2), so a helper that is
   * handed only `t` (`uiErrorText`) can still format a value in the reader's locale; a plain function has none.
   */
  t: ((key: TranslationKey, values?: TranslationValues) => string) & { readonly locale?: string };
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (value: number, currency?: string) => string;
  formatDate: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const defaultI18nConfig: I18nConfig = { locale: 'en', currency: 'USD' };

function lookup(messages: unknown, path: string): string | undefined {
  let cursor: unknown = messages;
  for (const part of path.split('.')) {
    if (typeof cursor !== 'object' || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

/**
 * Step 3 of plan decision 37: in a right-to-left language a text value put into a sentence is wrapped in Unicode's
 * FIRST STRONG ISOLATE ... POP DIRECTIONAL ISOLATE, so an asset tag, an e-mail or a phone number keeps its
 * left-to-right order inside Arabic text and an Arabic name keeps its own (the phone app does the same). A number
 * (a count) reads correctly by itself and is left as it is; left-to-right languages get every value as it is.
 */
function interpolate(template: string, values: TranslationValues | undefined, rtl = false): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in values)) return match;
    const raw = values[name];
    const value = String(raw);
    return rtl && typeof raw === 'string' && value ? `\u2068${value}\u2069` : value;
  });
}

/** A plural rules object, never throwing for an odd tag (English rules then). */
function pluralRules(tag: string): Intl.PluralRules {
  try {
    return new Intl.PluralRules(tag);
  } catch {
    return new Intl.PluralRules('en');
  }
}

/**
 * Build a translator. `messages` is the catalogue of the language (ED-87: a translation, nested like the English
 * one); ANY key it lacks is taken from the English catalogue, and a key missing there too returns the key itself
 * (visible in the UI and caught by the catalogue test) rather than throwing. Plurals: `key_<category>` by the
 * language's own rules (`_one`, `_few`, `_many`... for Arabic), then its `key_other`, then English.
 */
export function createTranslator(
  config: Partial<I18nConfig> = {},
  messages: unknown = en,
): Translator {
  const cfg: I18nConfig = {
    ...defaultI18nConfig,
    ...config,
    // a provider passes `undefined` for what it does not know: the defaults then
    locale: config.locale ?? defaultI18nConfig.locale,
    currency: config.currency ?? defaultI18nConfig.currency,
  };
  const language = cfg.language ?? cfg.locale.split('-')[0] ?? 'en';
  const plurals = pluralRules(language);
  const englishPlurals = pluralRules('en');
  const rtl = languageDirection(language) === 'rtl';
  // what every `Intl` constructor below gets: Latin digits for a Bengali regional format (ED-106)
  const tag = intlLocale(cfg.locale);

  const text = (key: TranslationKey, values?: TranslationValues): string => {
    const count = values?.count;
    if (typeof count === 'number') {
      const found =
        lookup(messages, `${key}_${plurals.select(count)}`) ??
        lookup(messages, `${key}_other`) ??
        lookup(en, `${key}_${englishPlurals.select(count)}`) ??
        lookup(en, `${key}_other`);
      if (found) return interpolate(found, values, rtl);
    }
    const direct = lookup(messages, key) ?? lookup(en, key);
    return direct === undefined ? key : interpolate(direct, values, rtl);
  };
  const t: Translator['t'] = Object.assign(text, { locale: cfg.locale });

  const toDate = (v: Date | string | number) => (v instanceof Date ? v : new Date(v));
  /** `YYYY-MM-DD`: a calendar day, shown as it is (UTC midnight read in UTC). */
  const dayOnly = (v: Date | string | number) => typeof v === 'string' && DAY_ONLY.test(v);

  return {
    ...cfg,
    language,
    t,
    formatNumber: (value, options) => new Intl.NumberFormat(tag, options).format(value),
    formatCurrency: (value, currency = cfg.currency) =>
      formatCurrencyText(
        new Intl.NumberFormat(tag, { style: 'currency', currency }),
        value,
        cfg.locale,
      ),
    formatDate: (value, options) =>
      dayOnly(value)
        ? new Intl.DateTimeFormat(tag, {
            dateStyle: 'medium',
            ...options,
            timeZone: 'UTC',
          }).format(new Date(`${String(value)}T00:00:00Z`))
        : new Intl.DateTimeFormat(tag, {
            dateStyle: 'medium',
            timeZone: cfg.timeZone,
            ...options,
          }).format(toDate(value)),
    formatDateTime: (value, options) =>
      new Intl.DateTimeFormat(tag, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: cfg.timeZone,
        ...options,
      }).format(toDate(value)),
  };
}
