import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_LOCALE,
  LANGUAGES,
  LANGUAGE_CODES,
  REGIONAL_FORMATS,
  acceptedTags,
  effectiveLanguage,
  effectiveLocale,
  formatCurrencyText,
  formatDayForFile,
  formatNumberForFile,
  LATIN_DIGIT_LANGUAGES,
  intlLocale,
  languageDirection,
  localeFormats,
  normaliseLanguage,
  normaliseLocale,
  regionalDefaults,
  regionalFormatSample,
  suggestedLocale,
  toLatinDigits,
} from './languages.js';

describe('formatCurrencyText (0.8.2)', () => {
  const usd = (locale: string) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' });
  it('isolates a Latin currency symbol left to right in a right-to-left locale only', () => {
    expect(formatCurrencyText(usd('ar-AE'), 289, 'ar-AE')).toContain('\u2066US$\u2069');
    expect(formatCurrencyText(usd('en-US'), 289, 'en-US')).toBe('$289.00');
    // a symbol without letters needs nothing
    const inr = new Intl.NumberFormat('ar-AE', { style: 'currency', currency: 'INR' });
    expect(formatCurrencyText(inr, 3499, 'ar-AE')).toBe(inr.format(3499));
  });
});

describe('Latin digits for Bengali (ED-106)', () => {
  it('lists Bengali as the language that is shown with 0-9', () => {
    expect(LATIN_DIGIT_LANGUAGES).toEqual(['bn']);
    expect(REGIONAL_FORMATS).toContain('bn-IN');
    expect(REGIONAL_FORMATS).toContain('bn-BD');
  });

  it('intlLocale adds -u-nu-latn for Bengali only and replaces an existing numbering system', () => {
    expect(intlLocale('bn-IN')).toBe('bn-IN-u-nu-latn');
    expect(intlLocale('bn-BD-u-nu-beng')).toBe('bn-BD-u-nu-latn');
    expect(intlLocale('bn')).toBe('bn-u-nu-latn');
    expect(intlLocale('hi-IN')).toBe('hi-IN');
    expect(intlLocale('ar-EG')).toBe('ar-EG');
    expect(intlLocale(null)).toBe('en-IN');
    expect(intlLocale(undefined)).toBe('en-IN');
    expect(intlLocale('')).toBe('en-IN');
  });

  it('formats numbers, dates and regional samples of bn with 0-9', () => {
    expect(new Intl.NumberFormat(intlLocale('bn-IN')).format(1234.5)).toBe('1,234.5');
    const date = new Intl.DateTimeFormat(intlLocale('bn-IN'), {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'UTC',
    }).format(Date.UTC(2026, 11, 22));
    expect(date).not.toMatch(/[\u09E6-\u09EF]/);
    expect(date).toMatch(/22/);
    for (const tag of ['bn-IN', 'bn-BD']) {
      const sample = regionalFormatSample(tag);
      expect(`${sample.date} ${sample.number}`).not.toMatch(/[\u09E6-\u09EF]/);
      expect(localeFormats(tag).date_order).toBe('dmy');
    }
  });

  it('toLatinDigits maps Bengali, Devanagari, Arabic-Indic and Persian digits and leaves the rest', () => {
    expect(toLatinDigits('১,২৩৪.৫০')).toBe('1,234.50');
    expect(toLatinDigits('abc ১')).toBe('abc 1');
    expect(toLatinDigits('০১২৩৪৫৬৭৮৯')).toBe('0123456789');
    expect(toLatinDigits('०१२३४५६७८९')).toBe('0123456789');
    expect(toLatinDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(toLatinDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
    expect(toLatinDigits('12.5 €')).toBe('12.5 €');
  });
});

describe('languages (ED-87)', () => {
  it('has the seven languages (plan decision 37, Bengali added in 0.8.12), English first, Arabic right to left', () => {
    expect(LANGUAGE_CODES).toEqual(['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn']);
    expect(LANGUAGES[6]).toEqual({
      code: 'bn',
      name: 'বাংলা',
      english_name: 'Bengali',
      dir: 'ltr',
      default_locale: 'bn-IN',
    });
    expect(DEFAULT_LANGUAGE).toBe('en');
    expect(languageDirection('ar')).toBe('rtl');
    for (const l of LANGUAGES) {
      if (l.code !== 'ar') expect(l.dir).toBe('ltr');
      expect(REGIONAL_FORMATS).toContain(l.default_locale);
    }
  });

  it('normalises codes and refuses what is not a language of the list', () => {
    expect(normaliseLanguage('DE')).toBe('de');
    expect(normaliseLanguage(' fr ')).toBe('fr');
    expect(normaliseLanguage('de-DE')).toBeNull();
    expect(normaliseLanguage('it')).toBeNull();
    expect(normaliseLanguage(null)).toBeNull();
  });

  it('effective language: own, else the organisation, else English; never an unavailable one', () => {
    expect(effectiveLanguage(null, null)).toBe('en');
    expect(effectiveLanguage('de', 'fr', ['en', 'de', 'fr'])).toBe('de');
    expect(effectiveLanguage(null, 'fr', ['en', 'fr'])).toBe('fr');
    // switched off by the operator: the next one, else English
    expect(effectiveLanguage('de', 'fr', ['en', 'fr'])).toBe('fr');
    expect(effectiveLanguage('de', 'hi', ['en'])).toBe('en');
    expect(effectiveLanguage('xx', 'en')).toBe('en');
  });
});

describe('regional formats (ED-87)', () => {
  it('lists sorted, unique BCP 47 tags that Intl knows, with en-IN as the default', () => {
    expect([...REGIONAL_FORMATS].sort()).toEqual(REGIONAL_FORMATS);
    expect(new Set(REGIONAL_FORMATS).size).toBe(REGIONAL_FORMATS.length);
    expect(REGIONAL_FORMATS).toContain(DEFAULT_LOCALE);
    for (const tag of REGIONAL_FORMATS) {
      expect(tag).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
      expect(Intl.DateTimeFormat.supportedLocalesOf([tag])).toEqual([tag]);
    }
  });

  it('normalises case and underscores, refuses unknown tags; effective falls back to the organisation', () => {
    expect(normaliseLocale('EN_gb')).toBe('en-GB');
    expect(normaliseLocale('de-de')).toBe('de-DE');
    expect(normaliseLocale('en')).toBeNull();
    expect(normaliseLocale('xx-YY')).toBeNull();
    expect(effectiveLocale(null, 'de-DE')).toBe('de-DE');
    expect(effectiveLocale('en-US', 'de-DE')).toBe('en-US');
    expect(effectiveLocale('nonsense', null)).toBe('en-IN');
  });

  it('reads Accept-Language by quality and picks an available language and a listed format', () => {
    expect(acceptedTags('de-AT,de;q=0.9,en;q=0.8')).toEqual(['de-AT', 'de', 'en']);
    expect(acceptedTags('en;q=0.5, fr-CA')).toEqual(['fr-CA', 'en']);
    expect(acceptedTags('*, x;q=0')).toEqual([]);
    expect(regionalDefaults('de-DE,de;q=0.9,en;q=0.8', ['en'])).toEqual({
      language: 'en',
      locale: 'de-DE',
    });
    expect(regionalDefaults('de-DE,de;q=0.9,en;q=0.8', ['en', 'de'])).toEqual({
      language: 'de',
      locale: 'de-DE',
    });
    // a language alone: that language's usual format
    expect(regionalDefaults('fr', ['en'])).toEqual({ language: 'en', locale: 'fr-FR' });
    expect(regionalDefaults('en-US')).toEqual({ language: 'en', locale: 'en-US' });
    expect(regionalDefaults(undefined)).toEqual({ language: 'en', locale: 'en-IN' });
    expect(regionalDefaults('it-IT,it')).toEqual({ language: 'en', locale: 'it-IT' });
  });

  it('knows the date order and decimal separator of a format', () => {
    expect(localeFormats('en-IN')).toEqual({
      date_order: 'dmy',
      decimal: 'dot',
      date_separator: '/',
    });
    expect(localeFormats('en-US')).toEqual({
      date_order: 'mdy',
      decimal: 'dot',
      date_separator: '/',
    });
    expect(localeFormats('de-DE')).toEqual({
      date_order: 'dmy',
      decimal: 'comma',
      date_separator: '.',
    });
    expect(localeFormats('sv-SE').date_order).toBe('ymd');
    expect(localeFormats('ko-KR')).toEqual({
      date_order: 'ymd',
      decimal: 'dot',
      date_separator: '.',
    });
    expect(localeFormats('ar-SA')).toMatchObject({ date_order: 'dmy', date_separator: '/' });
  });

  it('writes days and numbers for files with Latin digits and no thousands separator', () => {
    expect(formatDayForFile('2026-12-05', 'en-IN')).toBe('05/12/2026');
    expect(formatDayForFile('2026-12-05', 'en-US')).toBe('12/05/2026');
    expect(formatDayForFile('2026-12-05', 'de-DE')).toBe('05.12.2026');
    expect(formatDayForFile('2026-12-05', 'zh-CN')).toBe('2026/12/05');
    expect(formatDayForFile('not a day', 'de-DE')).toBe('not a day');
    expect(formatNumberForFile('1234.50', 'de-DE')).toBe('1234,50');
    expect(formatNumberForFile(1234.5, 'en-IN')).toBe('1234.5');
    expect(formatNumberForFile(-7, 'fr-FR')).toBe('-7');
  });

  it('suggests the regional format of a country, in the given language when the list has it (ED-87)', () => {
    expect(suggestedLocale('DE', 'en')).toBe('de-DE');
    expect(suggestedLocale('GB', 'en')).toBe('en-GB');
    expect(suggestedLocale('CH', 'fr')).toBe('fr-CH');
    expect(suggestedLocale('AE', 'en')).toBe('en-AE');
    expect(suggestedLocale('in', null)).toBe('en-IN');
    expect(suggestedLocale('IN', 'bn')).toBe('bn-IN');
    expect(suggestedLocale('BD', null)).toBe('bn-BD');
    expect(suggestedLocale('IS', 'en')).toBeNull();
    expect(suggestedLocale('x', 'en')).toBeNull();
  });

  it('shows a sample of each format', () => {
    expect(regionalFormatSample('en-IN')).toEqual({ date: '15/12/2026', number: '1,234.50' });
    expect(regionalFormatSample('de-DE')).toEqual({ date: '15.12.2026', number: '1.234,50' });
    expect(regionalFormatSample('en-US').date).toBe('12/15/2026');
  });
});
