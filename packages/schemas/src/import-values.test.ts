import { describe, expect, it } from 'vitest';
import { formatDayForFile, formatNumberForFile } from './languages.js';
import { parseDate, parseNumber } from './import-values.js';

const value = <T>(r: { ok: true; value: T } | { ok: false }) => (r.ok ? r.value : null);
const code = (r: { ok: boolean; code?: string }) => (r.ok ? null : r.code);

describe('import dates in other orders (ED-86)', () => {
  it('reads each written order with the explicit choice', () => {
    expect(value(parseDate('15.12.2026', 'dmy'))).toBe('2026-12-15');
    expect(value(parseDate('15/12/2026', 'dmy'))).toBe('2026-12-15');
    expect(value(parseDate('2026-12-15', 'dmy'))).toBe('2026-12-15');
    expect(value(parseDate('12/15/2026', 'mdy'))).toBe('2026-12-15');
    expect(value(parseDate('2026-12-15', 'iso'))).toBe('2026-12-15');
    expect(value(parseDate('2026/12/15', 'auto'))).toBe('2026-12-15');
  });

  it('never guesses an ambiguous day and month', () => {
    expect(code(parseDate('03/04/2026', 'auto'))).toBe('ambiguous-date');
    expect(code(parseDate('03.04.2026', 'auto'))).toBe('ambiguous-date');
    expect(value(parseDate('03/04/2026', 'dmy'))).toBe('2026-04-03');
    expect(value(parseDate('03/04/2026', 'mdy'))).toBe('2026-03-04');
    // unambiguous: the 25 can only be a day
    expect(value(parseDate('25/04/2026', 'auto'))).toBe('2026-04-25');
    // the wrong order for a day > 12 is an error, not a swap
    expect(code(parseDate('25/04/2026', 'mdy'))).toBe('date');
  });

  it('reads the decimal comma and the decimal point by the explicit choice', () => {
    expect(value(parseNumber('1.234,50', 'comma'))).toBe(1234.5);
    expect(value(parseNumber('1234,5', 'comma'))).toBe(1234.5);
    expect(value(parseNumber('1 234,50', 'comma'))).toBe(1234.5);
    expect(value(parseNumber("1'234.50", 'dot'))).toBe(1234.5);
    expect(value(parseNumber('1,234.50', 'dot'))).toBe(1234.5);
    expect(value(parseNumber('1,23,456.50', 'dot'))).toBe(123456.5);
    // the same text, two readings: the choice decides
    expect(value(parseNumber('1,234', 'comma'))).toBe(1.234);
    expect(value(parseNumber('1,234', 'dot'))).toBe(1234);
  });

  it('reads back what a regional export writes', () => {
    for (const locale of ['en-IN', 'en-US', 'de-DE', 'fr-FR', 'zh-CN', 'sv-SE', 'ko-KR']) {
      const day = formatDayForFile('2026-03-04', locale);
      const order = locale === 'en-US' ? 'mdy' : 'dmy';
      expect(value(parseDate(day, order)), `${locale} ${day}`).toBe('2026-03-04');
      const n = formatNumberForFile('1234.56', locale);
      const decimal = ['de-DE', 'fr-FR', 'sv-SE'].includes(locale) ? 'comma' : 'dot';
      expect(value(parseNumber(n, decimal)), `${locale} ${n}`).toBe(1234.56);
    }
  });
});
