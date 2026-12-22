import { parseAmount, separators } from './amount';

const ok = (minor: number) => ({ kind: 'ok', minor });
const error = (reason: 'format' | 'ambiguous' | 'decimals') => ({ kind: 'error', reason });
const NBSP = '\u00a0';
const NNBSP = '\u202f';

describe('amounts typed in the person regional format (integer minor units)', () => {
  it('bn: Bengali digits typed are read as 0-9 (ED-106)', () => {
    expect(parseAmount('১২৩৪.৫০', 2, 'bn-IN')).toEqual(ok(123450));
    expect(parseAmount('১২,৩৪,৫৬৭.৮৯', 2, 'bn-IN')).toEqual(ok(123456789));
    expect(parseAmount('১২৩৪.৫০', 2, 'bn-BD')).toEqual(ok(123450));
    expect(parseAmount('৬৪', 2, 'bn-IN')).toEqual(ok(6400));
    expect(parseAmount('১২৩৪.৫০', 2, 'en-IN')).toEqual(ok(123450));
    expect(parseAmount('১২৩৪.৫৬৭', 2, 'bn-IN')).toEqual(error('decimals'));
  });

  it('bn: finds the separators from Bengali-digit output too (Hermes, no -u-nu-latn)', () => {
    const numberFormat = Intl.NumberFormat;
    const original = Intl.NumberFormat.prototype.formatToParts;
    // @ts-expect-error: removed on purpose
    delete Intl.NumberFormat.prototype.formatToParts;
    try {
      Intl.NumberFormat = function () {
        return { format: () => '১২,৩৪৫.৬' };
      } as unknown as typeof Intl.NumberFormat;
      expect(separators('bn-IN')).toEqual({ group: ',', decimal: '.' });
    } finally {
      Intl.NumberFormat = numberFormat;
      Intl.NumberFormat.prototype.formatToParts = original;
    }
  });

  it('finds the separators of a locale', () => {
    expect(separators('en-US')).toEqual({ group: ',', decimal: '.' });
    expect(separators('de-DE')).toEqual({ group: '.', decimal: ',' });
    expect(separators('fr-FR')).toEqual({ group: ' ', decimal: ',' });
    expect(separators('es-ES')).toEqual({ group: '.', decimal: ',' });
    expect(separators('hi-IN')).toEqual({ group: ',', decimal: '.' });
    expect(separators('bn-IN')).toEqual({ group: ',', decimal: '.' });
    expect(separators('bn-BD')).toEqual({ group: ',', decimal: '.' });
  });

  it('falls back to format() when formatToParts is missing (Hermes)', () => {
    const original = Intl.NumberFormat.prototype.formatToParts;
    // @ts-expect-error: removed on purpose
    delete Intl.NumberFormat.prototype.formatToParts;
    try {
      expect(separators('de-DE')).toEqual({ group: '.', decimal: ',' });
      expect(separators('fr-FR')).toEqual({ group: ' ', decimal: ',' });
      expect(separators('en-IN')).toEqual({ group: ',', decimal: '.' });
    } finally {
      Intl.NumberFormat.prototype.formatToParts = original;
    }
  });

  it('en-IN: Indian and western grouping, dot decimals', () => {
    expect(parseAmount('', 2, 'en-IN')).toEqual({ kind: 'empty' });
    expect(parseAmount('64', 2, 'en-IN')).toEqual(ok(6400));
    expect(parseAmount('64.5', 2, 'en-IN')).toEqual(ok(6450));
    expect(parseAmount('1,23,456.78', 2, 'en-IN')).toEqual(ok(12345678));
    expect(parseAmount('12,34,56,789', 2, 'en-IN')).toEqual(ok(123456789_00));
    expect(parseAmount('1,234,567.5', 2, 'en-IN')).toEqual(ok(123456750));
    expect(parseAmount('1,234', 2, 'en-IN')).toEqual(ok(123400));
    expect(parseAmount('1,23,4567', 2, 'en-IN')).toEqual(error('format'));
    expect(parseAmount('1.234,5', 2, 'en-IN')).toEqual(error('ambiguous'));
    expect(parseAmount('64.105', 2, 'en-IN')).toEqual(error('decimals'));
  });

  it('hi-IN: the same as en-IN, Devanagari digits too', () => {
    expect(parseAmount('1,23,456.78', 2, 'hi-IN')).toEqual(ok(12345678));
    expect(parseAmount('\u0967,\u0968\u0969\u096a.\u096b', 2, 'hi-IN')).toEqual(ok(123450));
    expect(parseAmount('1,5', 2, 'hi-IN')).toEqual(error('format'));
  });

  it('en-US: comma groups, dot decimals; a comma decimal or mixed against the locale is refused', () => {
    expect(parseAmount('1,234', 2, 'en-US')).toEqual(ok(123400));
    expect(parseAmount('1,234,567.89', 2, 'en-US')).toEqual(ok(123456789));
    expect(parseAmount('289.5', 2, 'en-US')).toEqual(ok(28950));
    expect(parseAmount('.5', 2, 'en-US')).toEqual(ok(50));
    expect(parseAmount('1.234,5', 2, 'en-US')).toEqual(error('ambiguous'));
    expect(parseAmount('1,5', 2, 'en-US')).toEqual(error('format'));
    expect(parseAmount('1.2.3', 2, 'en-US')).toEqual(error('format'));
    expect(parseAmount('-5', 2, 'en-US')).toEqual(error('format'));
    expect(parseAmount('abc', 2, 'en-US')).toEqual(error('format'));
    expect(parseAmount('1200', 0, 'en-US')).toEqual(ok(1200));
    expect(parseAmount('12.5', 0, 'en-US')).toEqual(error('decimals'));
  });

  it('de-DE: dot groups, comma decimals; a plain dot decimal where it cannot be a group', () => {
    expect(parseAmount('1.234,56', 2, 'de-DE')).toEqual(ok(123456));
    expect(parseAmount('1.234', 2, 'de-DE')).toEqual(ok(123400));
    expect(parseAmount('1.234.567', 2, 'de-DE')).toEqual(ok(123456700));
    expect(parseAmount('289,5', 2, 'de-DE')).toEqual(ok(28950));
    expect(parseAmount('289.5', 2, 'de-DE')).toEqual(ok(28950));
    expect(parseAmount('289.50', 2, 'de-DE')).toEqual(ok(28950));
    // "1,234" in German is one comma two three four: three decimals, too many for EUR
    expect(parseAmount('1,234', 2, 'de-DE')).toEqual(error('decimals'));
    expect(parseAmount('1,234.5', 2, 'de-DE')).toEqual(error('ambiguous'));
    expect(parseAmount('1,2,3', 2, 'de-DE')).toEqual(error('format'));
  });

  it('es-ES: the same marks as German', () => {
    expect(parseAmount('1.234,56', 2, 'es-ES')).toEqual(ok(123456));
    expect(parseAmount('1234,5', 2, 'es-ES')).toEqual(ok(123450));
    expect(parseAmount('289.50', 2, 'es-ES')).toEqual(ok(28950));
    expect(parseAmount('1.234', 2, 'es-ES')).toEqual(ok(123400));
    expect(parseAmount('1,234.56', 2, 'es-ES')).toEqual(error('ambiguous'));
  });

  it('fr-FR: spaces (plain, no-break, narrow no-break) group, comma decimals', () => {
    expect(parseAmount('1 234,56', 2, 'fr-FR')).toEqual(ok(123456));
    expect(parseAmount(`1${NBSP}234,56`, 2, 'fr-FR')).toEqual(ok(123456));
    expect(parseAmount(`1${NNBSP}234${NNBSP}567`, 2, 'fr-FR')).toEqual(ok(123456700));
    expect(parseAmount('289.5', 2, 'fr-FR')).toEqual(ok(28950));
    expect(parseAmount('1.234,5', 2, 'fr-FR')).toEqual(ok(123450));
    // a dot is no French mark: 1.234 could be 1234 or 1,234
    expect(parseAmount('1.234', 2, 'fr-FR')).toEqual(error('ambiguous'));
    expect(parseAmount('1,234', 2, 'fr-FR')).toEqual(error('decimals'));
    expect(parseAmount('12 34', 2, 'fr-FR')).toEqual(error('format'));
  });
});
