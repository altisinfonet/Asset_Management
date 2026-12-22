import { intlLocale, LATIN_DIGIT_LANGUAGES, toLatinDigits } from '@assettracker/schemas';
import { en, type TranslationKey } from './messages/en';
import { pluralRule } from './plural';

/**
 * The phone's translator: the same design as the web's (`apps/web/src/i18n/translator.ts`) so a translator works
 * the same way on both: dotted keys (`t('scan.title')`), `{name}` placeholders, plural forms chosen by `count`
 * (`key_one` / `key_other`, and `_zero`, `_two`, `_few`, `_many` where the language has them), and `Intl`
 * formatting of numbers, money and dates in the effective locale and time zone.
 *
 * A copy, not a shared package, on purpose (0.8.0): the web's catalogue type and its default English catalogue are
 * part of its module, Hermes has no `Intl.PluralRules` (./plural carries the rules) and the web's i18n plumbing was
 * being changed in parallel. The two cores are small; moving both onto one `packages/i18n` is a later clean-up and
 * must keep this file's behaviour (the tests in ./translator.test.ts).
 */
export type TranslationValues = Record<string, string | number>;

export interface I18nConfig {
  /** The language of the texts (`en`); its catalogue must be registered in ./languages. */
  language: string;
  /** BCP 47 locale for formatting and plural rules (`en-IN`, `de-DE`). */
  locale: string;
  /** IANA time zone instants are shown in (ED-84: the person's effective zone); the device's when omitted. */
  timeZone?: string;
  /** ISO 4217 currency `formatCurrency` uses when none is given. */
  currency: string;
  /**
   * Writing direction of the language (`rtl` for Arabic): placeholders are isolated in `rtl` (see `interpolate`);
   * the layout itself is mirrored by ./direction (step 3 of the plan).
   */
  dir: 'ltr' | 'rtl';
}

export interface Translator extends I18nConfig {
  t: (key: TranslationKey, values?: TranslationValues) => string;
  /** A key built at run time (an API problem code): its text, or undefined when the catalogue has none. */
  maybe: (key: string, values?: TranslationValues) => string | undefined;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (value: number, currency?: string) => string;
  formatDate: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
}

export const defaultI18nConfig: I18nConfig = {
  language: 'en',
  locale: 'en',
  currency: 'USD',
  dir: 'ltr',
};

/**
 * Text `Intl` formatted for `locale`, with Latin digits (0-9) where the language writes them so (Bengali, ED-106).
 * Hermes may ignore `-u-nu-latn` and print Bengali digits, so the output is converted again. Any other language is
 * returned as it is (Hindi, Arabic and the rest keep what their regional format prints).
 */
export function latinDigitsFor(locale: string, text: string): string {
  const language = (locale.split(/[-_]/)[0] ?? '').toLowerCase();
  return (LATIN_DIGIT_LANGUAGES as readonly string[]).includes(language)
    ? toLatinDigits(text)
    : text;
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = ['weekday', 'era', 'year', 'month', 'day', 'hour', 'minute', 'second'] as const;

function lookup(messages: unknown, path: string): string | undefined {
  let cursor: unknown = messages;
  for (const part of path.split('.')) {
    if (typeof cursor !== 'object' || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

/**
 * A value inside a right-to-left sentence is wrapped in Unicode's FIRST STRONG ISOLATE ... POP DIRECTIONAL
 * ISOLATE (step 3 of the plan): an asset tag, a phone number or an e-mail keeps its left-to-right order inside
 * Arabic text, and an Arabic name inside it keeps its own (a number is left as it is). Left-to-right languages get
 * the value as it is.
 */
function interpolate(
  template: string,
  values: TranslationValues | undefined,
  dir: I18nConfig['dir'] = 'ltr',
): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in values)) return match;
    const raw = values[name];
    const value = String(raw);
    // a bare number (a count) reads correctly inside right-to-left text by itself
    return dir === 'rtl' && typeof raw === 'string' && value ? `\u2068${value}\u2069` : value;
  });
}

/**
 * Build a translator. `messages` is the language's catalogue (English when omitted); a key it lacks is taken
 * from English, and a key English lacks too returns the key itself (visible, and caught by the check) rather
 * than throwing.
 */
export function createTranslator(
  config: Partial<I18nConfig> = {},
  messages: unknown = en,
): Translator {
  const cfg: I18nConfig = { ...defaultI18nConfig, ...config };
  const plural = pluralRule(cfg.locale);
  const catalogues = messages === en ? [en] : [messages, en];

  const find = (key: string, values: TranslationValues | undefined): string | undefined => {
    const count = values?.count;
    for (const catalogue of catalogues) {
      if (typeof count === 'number') {
        const found =
          lookup(catalogue, `${key}_${plural(count)}`) ?? lookup(catalogue, `${key}_other`);
        if (found !== undefined) return interpolate(found, values, cfg.dir);
      }
      const direct = lookup(catalogue, key);
      if (direct !== undefined) return interpolate(direct, values, cfg.dir);
    }
    return undefined;
  };

  const toDate = (v: Date | string | number) => (v instanceof Date ? v : new Date(v));
  /** `YYYY-MM-DD`: a calendar day, shown as it is (UTC midnight read in UTC). */
  const dayOnly = (v: Date | string | number) => typeof v === 'string' && DAY_ONLY.test(v);

  /** `dateStyle` / `timeStyle` only when the caller asked for no single field (`Intl` refuses the mix). */
  const styled = (
    options: Intl.DateTimeFormatOptions | undefined,
    styles: Intl.DateTimeFormatOptions,
  ): Intl.DateTimeFormatOptions =>
    options && FIELDS.some((f) => f in options) ? { ...options } : { ...styles, ...options };

  /** The tag handed to `Intl`: Latin digits for Bengali (`bn-IN-u-nu-latn`), the locale itself otherwise. */
  const tag = intlLocale(cfg.locale);
  const digits = (text: string) => latinDigitsFor(cfg.locale, text);

  return {
    ...cfg,
    t: (key, values) => find(key, values) ?? key,
    maybe: (key, values) => find(key, values),
    formatNumber: (value, options) => digits(new Intl.NumberFormat(tag, options).format(value)),
    formatCurrency: (value, currency = cfg.currency) =>
      digits(new Intl.NumberFormat(tag, { style: 'currency', currency }).format(value)),
    formatDate: (value, options) =>
      digits(
        dayOnly(value)
          ? new Intl.DateTimeFormat(tag, {
              ...styled(options, { dateStyle: 'medium' }),
              timeZone: 'UTC',
            }).format(new Date(`${String(value)}T00:00:00Z`))
          : new Intl.DateTimeFormat(tag, {
              ...(cfg.timeZone ? { timeZone: cfg.timeZone } : {}),
              ...styled(options, { dateStyle: 'medium' }),
            }).format(toDate(value)),
      ),
    formatDateTime: (value, options) =>
      digits(
        new Intl.DateTimeFormat(tag, {
          ...(cfg.timeZone ? { timeZone: cfg.timeZone } : {}),
          ...styled(options, { dateStyle: 'medium', timeStyle: 'short' }),
        }).format(toDate(value)),
      ),
  };
}
