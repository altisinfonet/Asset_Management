import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n/translator';
import {
  minorDigits,
  moneyErrorText,
  moneyExample,
  moneyInputValue,
  moneyMajor,
  formatPrice,
  moneyReading,
  parseMoney,
  sumMoney,
} from './money';

const minor = (input: string, locale: string, currency = 'EUR') => {
  const money = parseMoney(input, currency, locale);
  return money && money !== 'invalid' ? money.amount_minor : money;
};

describe('money', () => {
  it('knows the decimals of a currency', () => {
    expect(minorDigits('USD')).toBe(2);
    expect(minorDigits('JPY')).toBe(0);
    expect(minorDigits('???')).toBe(2);
  });

  it('parses typed amounts into minor units without floating point error', () => {
    expect(parseMoney('64', 'USD', 'en-US')).toEqual({ amount_minor: 6400, currency: 'USD' });
    expect(parseMoney('64.1', 'USD', 'en-US')).toEqual({ amount_minor: 6410, currency: 'USD' });
    expect(parseMoney(' 1,250.05 ', 'USD', 'en-US')).toEqual({
      amount_minor: 125005,
      currency: 'USD',
    });
    expect(parseMoney('0.29', 'USD', 'en-US')).toEqual({ amount_minor: 29, currency: 'USD' });
    expect(parseMoney('1.15', 'USD', 'en-US')).toEqual({ amount_minor: 115, currency: 'USD' });
    expect(parseMoney('500', 'JPY', 'en-US')).toEqual({ amount_minor: 500, currency: 'JPY' });
  });

  it('treats an empty field as no amount and anything odd as invalid', () => {
    expect(parseMoney('', 'USD', 'en-US')).toBeNull();
    expect(parseMoney('   ', 'USD', 'en-US')).toBeNull();
    for (const bad of ['abc', '-5', '1.234', '1e3', '12.5.1', '1,2,3.4x', '99999999999999']) {
      expect(parseMoney(bad, 'USD', 'en-US')).toBe('invalid');
    }
    expect(parseMoney('10.5', 'JPY', 'en-US')).toBe('invalid');
  });

  // 0.8.2: the bug the translators found: "289,00" in German was saved as 28900 euros
  describe('follows the regional format', () => {
    it('de-DE: decimal comma, dot groups, a plain dot decimal when it cannot be a group', () => {
      expect(minor('289,00', 'de-DE')).toBe(28900);
      expect(minor('289,5', 'de-DE')).toBe(28950);
      expect(minor('1.234,50', 'de-DE')).toBe(123450);
      expect(minor('1.234.567,89', 'de-DE')).toBe(123456789);
      expect(minor('1.234', 'de-DE')).toBe(123400); // a group in German
      expect(minor('289.50', 'de-DE')).toBe(28950); // two digits: only a decimal
      expect(minor('289.5', 'de-DE')).toBe(28950);
      expect(minor('1,234.50', 'de-DE')).toBe('invalid'); // against the locale
      expect(moneyReading('1,234.50', 'EUR', 'de-DE')).toEqual({
        kind: 'error',
        reason: 'ambiguous',
      });
      expect(moneyReading('1,234', 'EUR', 'de-DE')).toEqual({ kind: 'error', reason: 'decimals' });
    });

    it('es-ES: like German', () => {
      expect(minor('289,00', 'es-ES')).toBe(28900);
      expect(minor('1.234,50', 'es-ES')).toBe(123450);
      expect(minor('12.5', 'es-ES')).toBe(1250);
    });

    it('fr-FR: decimal comma, space groups (any kind of space); a dot with three digits is refused', () => {
      expect(minor('289,00', 'fr-FR')).toBe(28900);
      expect(minor('1 234,50', 'fr-FR')).toBe(123450);
      expect(minor('1\u202f234,50', 'fr-FR')).toBe(123450);
      expect(minor('1\u00a0234\u00a0567', 'fr-FR')).toBe(123456700);
      expect(minor('12.5', 'fr-FR')).toBe(1250);
      expect(moneyReading('1.234', 'EUR', 'fr-FR')).toEqual({ kind: 'error', reason: 'ambiguous' });
    });

    it('en-US: dot decimal, comma groups; a comma decimal is refused, not guessed', () => {
      expect(minor('1,234.50', 'en-US', 'USD')).toBe(123450);
      expect(minor('1,234', 'en-US', 'USD')).toBe(123400);
      expect(minor('1.234', 'en-US', 'USD')).toBe('invalid'); // three decimals
      expect(moneyReading('289,00', 'USD', 'en-US')).toEqual({
        kind: 'error',
        reason: 'ambiguous',
      });
      expect(moneyReading('1.234,5', 'USD', 'en-US')).toEqual({
        kind: 'error',
        reason: 'ambiguous',
      });
    });

    it('en-IN and hi-IN: Indian grouping, and western grouping too', () => {
      for (const locale of ['en-IN', 'hi-IN']) {
        expect(minor('1,23,456.78', locale, 'INR')).toBe(12345678);
        expect(minor('12,34,56,789', locale, 'INR')).toBe(123456789 * 100);
        expect(minor('123,456.78', locale, 'INR')).toBe(12345678);
        expect(minor('3499', locale, 'INR')).toBe(349900);
        expect(minor('1,2,3', locale, 'INR')).toBe('invalid');
      }
      expect(minor('\u0967,\u0968\u0969\u096a.\u096b\u0966', 'hi-IN', 'INR')).toBe(123450); // Devanagari digits
    });

    it('JPY has no decimals in any locale', () => {
      expect(moneyReading('500,5', 'JPY', 'de-DE')).toEqual({ kind: 'error', reason: 'decimals' });
      expect(minor('1.500', 'de-DE', 'JPY')).toBe(1500);
    });
  });

  it('writes an amount for a field and an example in the locale', () => {
    expect(moneyInputValue({ amount_minor: 6400, currency: 'USD' }, 'en-US')).toBe('64.00');
    expect(moneyInputValue({ amount_minor: 125050, currency: 'EUR' }, 'de-DE')).toBe('1250,50');
    expect(moneyInputValue({ amount_minor: 500, currency: 'JPY' }, 'en-US')).toBe('500');
    expect(moneyInputValue(null, 'en-US')).toBe('');
    expect(moneyExample('EUR', 'de-DE')).toBe('1.234,50');
    expect(moneyExample('INR', 'en-IN')).toBe('1,234.50');
    expect(moneyExample('JPY', 'en-US')).toBe('1,235');
    expect(moneyMajor({ amount_minor: 6410, currency: 'USD' })).toBe(64.1);
  });

  it('says why an amount is refused, with an example in the locale', () => {
    const { t } = createTranslator({ locale: 'de-DE', language: 'en' });
    expect(moneyErrorText(t, 'abc', 'EUR', 'de-DE')).toBe('Enter an amount such as 1.234,50.');
    expect(moneyErrorText(t, '1,234.50', 'EUR', 'de-DE')).toBe(
      'This can be read in two ways. Write it like 1.234,50.',
    );
    expect(moneyErrorText(t, '1,234', 'EUR', 'de-DE')).toBe(
      'Amounts in EUR have at most 2 decimal places.',
    );
    expect(moneyErrorText(t, '5,5', 'JPY', 'de-DE')).toBe('Amounts in JPY have no decimals.');
  });

  it('adds per currency and never across currencies', () => {
    expect(
      sumMoney([
        { amount_minor: 100, currency: 'USD' },
        null,
        { amount_minor: 250, currency: 'EUR' },
        { amount_minor: 50, currency: 'USD' },
        undefined,
      ]),
    ).toEqual([
      { amount_minor: 150, currency: 'USD' },
      { amount_minor: 250, currency: 'EUR' },
    ]);
    expect(sumMoney([])).toEqual([]);
  });
});

describe('Bengali (ED-106)', () => {
  it('reads a typed amount with Bengali digits as the same amount in minor units', () => {
    expect(minor('১,২৩৪.৫০', 'bn-IN', 'INR')).toBe(123450);
    expect(minor('১২৩৪.৫০', 'bn-BD', 'BDT')).toBe(123450);
    expect(minor('1,234.50', 'bn-IN', 'INR')).toBe(123450);
  });

  it('shows prices with Latin digits', () => {
    for (const locale of ['bn', 'bn-IN', 'bn-BD']) {
      for (const [amount, currency] of [
        [349900, 'INR'],
        [28900, 'USD'],
        [250050, 'BDT'],
      ] as const) {
        const text = formatPrice(amount, currency, locale);
        expect(text).not.toMatch(/[\u09e6-\u09ef]/);
        expect(text).toMatch(/[0-9]/);
      }
    }
  });
});
