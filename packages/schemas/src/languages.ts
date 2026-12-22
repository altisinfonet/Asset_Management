/**
 * Languages and regional formats (ED-87, plan decision 37), shared by the API, the web app and the phone app.
 *
 * Two separate settings, each kept by the organisation (its default) and by each person (their own choice, `null` =
 * the organisation's), like the time zone (ED-84):
 *
 *  - the LANGUAGE of the texts (`en`, `hi`, `es`, `fr`, `de`, `ar`, `bn`): which message catalogue the apps, the mails and
 *    the invoices use. A language is offered only when the operator switched it on (`available`); a missing text
 *    always falls back to English;
 *  - the REGIONAL FORMAT (a BCP 47 locale such as `en-IN`, `en-GB`, `de-DE`): how dates and numbers are written
 *    (15/12/2026 or 12/15/2026, 1,234.50 or 1.234,50). It never changes a stored value, only how it is shown.
 *
 * {@link LANGUAGES} and {@link REGIONAL_FORMATS} are fixed lists, so the server, the browser and the phone offer and
 * accept exactly the same values.
 */

export type TextDirection = 'ltr' | 'rtl';

export interface LanguageInfo {
  /** ISO 639-1 code: the catalogue's file name and the value stored. */
  code: LanguageCode;
  /** The language's name in itself (shown in pickers, so a person finds their own language). */
  name: string;
  /** The English name (the operator console, the docs). */
  english_name: string;
  /** `rtl` for Arabic: the web sets `<html dir>` from it. */
  dir: TextDirection;
  /** The regional format a person of this language most likely uses when nothing better is known. */
  default_locale: string;
}

/** Every language the product is built for (plan decision 37). Only those switched on are offered. */
export const LANGUAGES = [
  { code: 'en', name: 'English', english_name: 'English', dir: 'ltr', default_locale: 'en-IN' },
  { code: 'hi', name: 'हिन्दी', english_name: 'Hindi', dir: 'ltr', default_locale: 'hi-IN' },
  { code: 'es', name: 'Español', english_name: 'Spanish', dir: 'ltr', default_locale: 'es-ES' },
  { code: 'fr', name: 'Français', english_name: 'French', dir: 'ltr', default_locale: 'fr-FR' },
  { code: 'de', name: 'Deutsch', english_name: 'German', dir: 'ltr', default_locale: 'de-DE' },
  { code: 'ar', name: 'العربية', english_name: 'Arabic', dir: 'rtl', default_locale: 'ar-AE' },
  { code: 'bn', name: 'বাংলা', english_name: 'Bengali', dir: 'ltr', default_locale: 'bn-IN' },
] as const satisfies ReadonlyArray<Omit<LanguageInfo, 'code'> & { code: string }>;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const LANGUAGE_CODES: readonly LanguageCode[] = LANGUAGES.map((l) => l.code);

/**
 * Languages whose regional formats write numbers and dates with Latin digits (0-9), never with their own digits
 * (Bengali writes 1,234.50, not ১,২৩৪.৫০, in the product). Every `Intl` call that shows a value to a person goes
 * through {@link intlLocale}, so this list is the one place that decides it.
 */
export const LATIN_DIGIT_LANGUAGES: readonly LanguageCode[] = ['bn'];

/** The language every text exists in, and the one used when nothing else is known or available. */
export const DEFAULT_LANGUAGE: LanguageCode = 'en';
/** The regional format of an organisation that has not chosen one (the first customers are in India). */
export const DEFAULT_LOCALE = 'en-IN';

/** `de`, `DE` -> `de`; anything that is not a language of the list -> null. */
export function normaliseLanguage(value: string | null | undefined): LanguageCode | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toLowerCase();
  return (LANGUAGE_CODES as readonly string[]).includes(code) ? (code as LanguageCode) : null;
}

export function languageInfo(code: string | null | undefined): LanguageInfo {
  const found = LANGUAGES.find((l) => l.code === normaliseLanguage(code));
  return (found ?? LANGUAGES[0]) as LanguageInfo;
}

/** The writing direction of a language (`rtl` for Arabic). */
export function languageDirection(code: string | null | undefined): TextDirection {
  return languageInfo(code).dir;
}

/**
 * The BCP 47 tag to hand to `Intl` for a regional format: unchanged for every language that is not in
 * {@link LATIN_DIGIT_LANGUAGES}; for those, the tag with `-u-nu-latn` (an existing `-u-nu-*` is replaced), so the
 * digits stay 0-9. `null`, empty or blank gives {@link DEFAULT_LOCALE}.
 */
export function intlLocale(tag: string | null | undefined): string {
  const value = typeof tag === 'string' ? tag.trim().replace(/_/g, '-') : '';
  if (!value) return DEFAULT_LOCALE;
  const language = (value.split('-')[0] ?? '').toLowerCase();
  if (!(LATIN_DIGIT_LANGUAGES as readonly string[]).includes(language)) return value;
  // drop an existing numbering-system keyword (`-u-nu-beng`), keep any other Unicode extension keywords
  const m = /^(.*?)-u-(.*)$/i.exec(value);
  const base = m ? (m[1] as string) : value;
  const keywords = (m ? (m[2] as string) : '').split('-');
  const kept: string[] = [];
  for (let i = 0; i < keywords.length; i++) {
    const k = keywords[i] as string;
    if (k.toLowerCase() === 'nu') {
      i += 1; // skip its value
      continue;
    }
    if (k) kept.push(k);
  }
  return `${base}-u-${['nu', 'latn', ...kept].join('-')}`;
}

/**
 * Digits of another script written as Latin digits: Bengali (U+09E6-U+09EF), Devanagari (U+0966-U+096F),
 * Arabic-Indic (U+0660-U+0669) and Persian (U+06F0-U+06F9) to 0-9. Everything else is unchanged. Typed amounts and
 * the output of a runtime that ignores `-u-nu-latn` go through it.
 */
export function toLatinDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x09e6) return String(code - 0x09e6);
    if (code >= 0x0966) return String(code - 0x0966);
    if (code >= 0x06f0) return String(code - 0x06f0);
    return String(code - 0x0660);
  });
}

/**
 * An amount formatted by `format` (an `Intl.NumberFormat` with `style: 'currency'`) for `locale`. In a right-to-left
 * locale a currency symbol with Latin letters (`US$`, `EUR`) is isolated left to right (U+2066 ... U+2069): Arabic
 * writes `289.00 US$`, and without it the bidi algorithm moves the `$` before the letters (`$US 289.00`, seen in the
 * Arabic screenshots, 0.8.2). Any other locale, or a runtime without `formatToParts`, gets `format` as it is.
 */
export function formatCurrencyText(
  format: Intl.NumberFormat,
  value: number,
  locale: string | null | undefined,
): string {
  const language = (locale ?? '').split(/[-_]/)[0];
  if (languageDirection(language) !== 'rtl' || typeof format.formatToParts !== 'function')
    return format.format(value);
  return format
    .formatToParts(value)
    .map((part) =>
      part.type === 'currency' && /[A-Za-z]/.test(part.value)
        ? `\u2066${part.value}\u2069`
        : part.value,
    )
    .join('');
}

/**
 * The language a person reads: their own when it is available, else the organisation's when it is available, else
 * English. `available` is the list of the languages the operator switched on (English always is).
 */
export function effectiveLanguage(
  own: string | null | undefined,
  organisation: string | null | undefined,
  available: readonly string[] = [DEFAULT_LANGUAGE],
): LanguageCode {
  for (const candidate of [own, organisation]) {
    const code = normaliseLanguage(candidate);
    if (code && (code === DEFAULT_LANGUAGE || available.includes(code))) return code;
  }
  return DEFAULT_LANGUAGE;
}

/**
 * Every regional format an organisation or a person may choose (BCP 47, `language-REGION`). The label is made by
 * the client with `Intl.DisplayNames` ("English (India)"), the sample with {@link regionalFormatSample}.
 */
export const REGIONAL_FORMATS: readonly string[] = [
  'ar-AE',
  'ar-EG',
  'ar-SA',
  'bn-BD',
  'bn-IN',
  'da-DK',
  'de-AT',
  'de-CH',
  'de-DE',
  'en-AE',
  'en-AU',
  'en-CA',
  'en-GB',
  'en-IE',
  'en-IN',
  'en-KE',
  'en-NG',
  'en-NZ',
  'en-PH',
  'en-SG',
  'en-US',
  'en-ZA',
  'es-AR',
  'es-CL',
  'es-CO',
  'es-ES',
  'es-MX',
  'es-US',
  'fi-FI',
  'fr-BE',
  'fr-CA',
  'fr-CH',
  'fr-FR',
  'hi-IN',
  'id-ID',
  'it-IT',
  'ja-JP',
  'ko-KR',
  'ms-MY',
  'nb-NO',
  'nl-BE',
  'nl-NL',
  'pl-PL',
  'pt-BR',
  'pt-PT',
  'sv-SE',
  'th-TH',
  'tr-TR',
  'zh-CN',
];

const BY_LOWER = new Map(REGIONAL_FORMATS.map((tag) => [tag.toLowerCase(), tag]));

/** `en_gb`, `EN-GB` -> `en-GB`; anything that is not a format of the list -> null. */
export function normaliseLocale(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  return BY_LOWER.get(value.trim().replace(/_/g, '-').toLowerCase()) ?? null;
}

/**
 * ED-87: the regional format usual for a country (ISO 3166-1 alpha-2), in the given language when the list has that
 * pair (`de` + `CH` -> `de-CH`), else the first format of the country (`DE` -> `de-DE`), else null (a country without
 * a format of the list). A suggestion only: the clients offer it, never apply it silently.
 */
export function suggestedLocale(
  country: string | null | undefined,
  language?: string | null,
): string | null {
  const region = country?.trim().toUpperCase();
  if (!region || !/^[A-Z]{2}$/.test(region)) return null;
  const lang = normaliseLanguage(language);
  if (lang) {
    const exact = normaliseLocale(`${lang}-${region}`);
    if (exact) return exact;
  }
  const ofCountry = REGIONAL_FORMATS.filter((tag) => tag.endsWith(`-${region}`));
  // the country's own language first (`en-IN` before `hi-IN`: the list is sorted by tag); Bengali (`bn-IN` sorts
  // before `en-IN`) is suggested only when the person's language is Bengali, or for a country with no other format
  // (`bn-BD`)
  const preferred = ofCountry.find(
    (tag) => !(LATIN_DIGIT_LANGUAGES as readonly string[]).includes(tag.split('-')[0] as string),
  );
  return preferred ?? ofCountry[0] ?? null;
}

/** The regional format a person sees: their own, else the organisation's, else {@link DEFAULT_LOCALE}. */
export function effectiveLocale(
  own: string | null | undefined,
  organisation: string | null | undefined,
): string {
  return normaliseLocale(own) ?? normaliseLocale(organisation) ?? DEFAULT_LOCALE;
}

/** The tags of an `Accept-Language` header (or `navigator.languages`), best first; malformed entries are skipped. */
export function acceptedTags(header: string | readonly string[] | null | undefined): string[] {
  if (!header) return [];
  if (Array.isArray(header)) return header.filter((t) => typeof t === 'string' && t.length > 0);
  return (header as string)
    .split(',')
    .slice(0, 20)
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([01](?:\.\d{1,3})?)\s*$/.exec(p)?.[1]).find(Boolean);
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q), index };
    })
    .filter((e) => /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/.test(e.tag) && e.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((e) => e.tag);
}

/**
 * The language and regional format of a NEW organisation (or of an anonymous visitor) from the browser's
 * `Accept-Language` (`de-AT,de;q=0.9,en;q=0.8`): the first available language it names, and the first regional
 * format of the list it names (else that language's usual one). Nothing usable: English and {@link DEFAULT_LOCALE}.
 */
export function regionalDefaults(
  header: string | readonly string[] | null | undefined,
  available: readonly string[] = [DEFAULT_LANGUAGE],
): { language: LanguageCode; locale: string } {
  const tags = acceptedTags(header);
  let language: LanguageCode | null = null;
  for (const tag of tags) {
    const code = normaliseLanguage(tag.split(/[-_]/)[0]);
    if (code && (code === DEFAULT_LANGUAGE || available.includes(code))) {
      language = code;
      break;
    }
  }
  let locale: string | null = null;
  for (const tag of tags) {
    locale = normaliseLocale(tag);
    if (locale) break;
  }
  if (!locale) {
    const first = normaliseLanguage(tags[0]?.split(/[-_]/)[0]);
    locale = first ? languageInfo(first).default_locale : DEFAULT_LOCALE;
  }
  return { language: language ?? DEFAULT_LANGUAGE, locale };
}

// ------------------------------------------------------------------------------------------- formats of a locale

/** How a regional format writes a calendar day and a decimal number: the defaults of an import's format step. */
export interface LocaleFormats {
  /** Day first (15/12/2026, 15.12.2026), month first (12/15/2026) or year first (2026-12-15, 2026/12/15). */
  date_order: 'dmy' | 'mdy' | 'ymd';
  /** The decimal separator: `dot` (1,234.50) or `comma` (1.234,50). */
  decimal: 'dot' | 'comma';
  /** The separator between day, month and year (`/`, `.`, `-`). */
  date_separator: string;
}

const SAMPLE_DAY = new Date(Date.UTC(2026, 11, 15));

/** The day order and decimal separator of a regional format (Latin digits). Unknown tags: those of `en-IN`. */
export function localeFormats(locale: string | null | undefined): LocaleFormats {
  const tag = normaliseLocale(locale) ?? DEFAULT_LOCALE;
  const parts = new Intl.DateTimeFormat(`${tag}-u-nu-latn`, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).formatToParts(SAMPLE_DAY);
  const order = parts
    .filter((p) => p.type === 'day' || p.type === 'month' || p.type === 'year')
    .map((p) => p.type[0])
    .join('');
  const dateOrder = order === 'mdy' ? 'mdy' : order.startsWith('y') ? 'ymd' : 'dmy';
  // the literal may carry spaces or direction marks (`2026. 12. 15.`, Arabic): only the separator itself counts
  const literal = parts.find((p) => p.type === 'literal')?.value ?? '';
  const separator = /[/.-]/.exec(literal)?.[0] ?? (dateOrder === 'ymd' ? '-' : '/');
  const decimalPart = new Intl.NumberFormat(`${tag}-u-nu-latn`)
    .formatToParts(1.5)
    .find((p) => p.type === 'decimal')?.value;
  return {
    date_order: dateOrder,
    decimal: decimalPart === ',' ? 'comma' : 'dot',
    date_separator: separator,
  };
}

/**
 * A calendar day (`YYYY-MM-DD`) written the way a regional format writes it in a file: day, month and year with two,
 * two and four digits, in its order, with its separator (`15/12/2026`, `15.12.2026`, `12/15/2026`, `2026-12-15`).
 * Latin digits always, so every spreadsheet and the importer read it back. Anything else is returned as it is.
 */
export function formatDayForFile(day: string, locale: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const [, y, mo, d] = m as unknown as [string, string, string, string];
  const f = localeFormats(locale);
  const s = f.date_separator;
  if (f.date_order === 'ymd') return `${y}${s}${mo}${s}${d}`;
  return f.date_order === 'mdy' ? `${mo}${s}${d}${s}${y}` : `${d}${s}${mo}${s}${y}`;
}

/**
 * A decimal number written for a file in a regional format: its decimal separator, NO thousands separator (so
 * `1234,5` in `de-DE`, `1234.5` in `en-IN`): every spreadsheet of that region reads it as a number, and the
 * importer reads it back without a doubt about a thousands separator.
 */
export function formatNumberForFile(
  value: number | string,
  locale: string | null | undefined,
): string {
  const text = typeof value === 'number' ? String(value) : value;
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return text;
  return localeFormats(locale).decimal === 'comma' ? text.replace('.', ',') : text;
}

/** How a regional format shows 15 December 2026 and 1234.5, for pickers: `{ date: '15/12/2026', number: '1,234.50' }`. */
export function regionalFormatSample(locale: string | null | undefined): {
  date: string;
  number: string;
} {
  const tag = normaliseLocale(locale) ?? DEFAULT_LOCALE;
  return {
    date: new Intl.DateTimeFormat(intlLocale(tag), {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'UTC',
    }).format(SAMPLE_DAY),
    number: new Intl.NumberFormat(intlLocale(tag), { minimumFractionDigits: 2 }).format(1234.5),
  };
}
