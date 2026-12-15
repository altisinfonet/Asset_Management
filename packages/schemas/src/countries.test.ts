import { describe, expect, it } from 'vitest';
import {
  COUNTRY_CODES,
  COUNTRY_CURRENCY,
  DEFAULT_COUNTRY,
  FINANCIAL_YEAR_START_MONTH,
  FIRST_DAY_NOT_MONDAY,
  countryOfLanguages,
  countryOfLocale,
  defaultCurrency,
  defaultFinancialYearStartMonth,
  defaultFirstDayOfWeek,
  financialYearOf,
  initialCountry,
  isCountryCode,
  organisationDefaults,
  weekStartOf,
} from './countries.js';

describe('countries (0.8.0, ED-86)', () => {
  it('lists the 249 ISO 3166-1 alpha-2 codes, sorted, each with a name the runtime knows', () => {
    expect(COUNTRY_CODES).toHaveLength(249);
    expect([...COUNTRY_CODES].sort()).toEqual(COUNTRY_CODES);
    expect(new Set(COUNTRY_CODES).size).toBe(249);
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    for (const code of COUNTRY_CODES) expect(names.of(code), code).not.toBe(code);
    expect(isCountryCode('IN')).toBe(true);
    expect(isCountryCode('in')).toBe(false);
    expect(isCountryCode('XK')).toBe(false);
    expect(isCountryCode('EU')).toBe(false);
  });

  it('first day of the week: the table is exactly CLDR (ICU of the runtime) for every country', () => {
    for (const code of COUNTRY_CODES) {
      const info = new Intl.Locale(`und-${code}`) as Intl.Locale & {
        getWeekInfo?: () => { firstDay: number };
        weekInfo?: { firstDay: number };
      };
      const firstDay = (info.getWeekInfo?.() ?? info.weekInfo)!.firstDay;
      expect(defaultFirstDayOfWeek(code), code).toBe(firstDay);
    }
    expect(defaultFirstDayOfWeek('US')).toBe(7);
    expect(defaultFirstDayOfWeek('IN')).toBe(7);
    expect(defaultFirstDayOfWeek('DE')).toBe(1);
    expect(defaultFirstDayOfWeek('EG')).toBe(6);
    expect(defaultFirstDayOfWeek('MV')).toBe(5);
    expect(defaultFirstDayOfWeek(null)).toBe(1);
    for (const code of Object.keys(FIRST_DAY_NOT_MONDAY)) expect(isCountryCode(code)).toBe(true);
  });

  it('financial year start: India, the UK and Japan in April, Australia in July, else January', () => {
    expect(defaultFinancialYearStartMonth('IN')).toBe(4);
    expect(defaultFinancialYearStartMonth('GB')).toBe(4);
    expect(defaultFinancialYearStartMonth('JP')).toBe(4);
    expect(defaultFinancialYearStartMonth('NZ')).toBe(4);
    expect(defaultFinancialYearStartMonth('AU')).toBe(7);
    expect(defaultFinancialYearStartMonth('ZA')).toBe(3);
    expect(defaultFinancialYearStartMonth('US')).toBe(1);
    expect(defaultFinancialYearStartMonth('CA')).toBe(1);
    expect(defaultFinancialYearStartMonth('DE')).toBe(1);
    expect(defaultFinancialYearStartMonth(undefined)).toBe(1);
    for (const [code, month] of Object.entries(FINANCIAL_YEAR_START_MONTH)) {
      expect(isCountryCode(code)).toBe(true);
      expect(month).toBeGreaterThanOrEqual(2);
      expect(month).toBeLessThanOrEqual(12);
    }
  });

  it('the financial year of a day, and the start of its week', () => {
    expect(financialYearOf('2026-12-15', 4)).toEqual({ start: '2026-04-01', end: '2027-03-31' });
    expect(financialYearOf('2027-03-31', 4)).toEqual({ start: '2026-04-01', end: '2027-03-31' });
    expect(financialYearOf('2027-04-01', 4)).toEqual({ start: '2027-04-01', end: '2028-03-31' });
    expect(financialYearOf('2026-12-15', 1)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(financialYearOf('2026-06-30', 7)).toEqual({ start: '2025-07-01', end: '2026-06-30' });
    expect(financialYearOf('2028-02-10', 3)).toEqual({ start: '2027-03-01', end: '2028-02-29' });
    // 2026-12-02 is a Wednesday
    expect(weekStartOf('2026-12-02', 1)).toBe('2026-11-30');
    expect(weekStartOf('2026-12-02', 7)).toBe('2026-11-29');
    expect(weekStartOf('2026-12-02', 6)).toBe('2026-11-28');
    expect(weekStartOf('2026-11-29', 7)).toBe('2026-11-29');
    expect(weekStartOf('2026-11-30', 1)).toBe('2026-11-30');
  });

  it('currency: one ISO 4217 code the runtime knows for every country but Antarctica', () => {
    const known = new Set(Intl.supportedValuesOf('currency'));
    for (const code of COUNTRY_CODES) {
      if (code === 'AQ') {
        expect(COUNTRY_CURRENCY[code]).toBeUndefined();
        continue;
      }
      const currency = COUNTRY_CURRENCY[code];
      expect(currency, code).toMatch(/^[A-Z]{3}$/);
      expect(known.has(currency!), `${code} ${currency}`).toBe(true);
    }
    expect(defaultCurrency('IN')).toBe('INR');
    expect(defaultCurrency('DE')).toBe('EUR');
    expect(defaultCurrency('BG')).toBe('EUR');
    expect(defaultCurrency('GB')).toBe('GBP');
    expect(defaultCurrency('AQ')).toBe('USD');
    expect(defaultCurrency(null)).toBe('USD');
  });

  it('the country of a language tag or of Accept-Language', () => {
    expect(countryOfLocale('en-GB')).toBe('GB');
    expect(countryOfLocale('de')).toBe('DE');
    expect(countryOfLocale('hi')).toBe('IN');
    expect(countryOfLocale('es-419')).toBe(null);
    expect(countryOfLocale('not a tag')).toBe(null);
    expect(countryOfLanguages('en-IN,en;q=0.9,hi;q=0.8')).toBe('IN');
    expect(countryOfLanguages('en, en-IN')).toBe('IN');
    expect(countryOfLanguages('de-DE;q=0.5, fr-FR')).toBe('FR');
    expect(countryOfLanguages('de, en-US;q=0.8')).toBe('DE');
    expect(countryOfLanguages(['nl-NL', 'en'])).toBe('NL');
    expect(countryOfLanguages('*')).toBe(null);
    expect(countryOfLanguages('')).toBe(null);
    expect(countryOfLanguages(undefined)).toBe(null);
  });

  it('a new organisation: a valid hint, else India; its defaults follow the country', () => {
    expect(initialCountry('us')).toBe('US');
    expect(initialCountry('ZZ')).toBe(DEFAULT_COUNTRY);
    expect(initialCountry(null)).toBe('IN');
    expect(organisationDefaults('IN')).toEqual({
      country: 'IN',
      base_currency: 'INR',
      first_day_of_week: 7,
      financial_year_start_month: 4,
    });
    expect(organisationDefaults('DE')).toEqual({
      country: 'DE',
      base_currency: 'EUR',
      first_day_of_week: 1,
      financial_year_start_month: 1,
    });
    expect(organisationDefaults('AU')).toEqual({
      country: 'AU',
      base_currency: 'AUD',
      first_day_of_week: 1,
      financial_year_start_month: 7,
    });
  });
});
