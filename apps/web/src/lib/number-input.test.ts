import { describe, expect, it } from 'vitest';
import {
  numberExample,
  numberInputValue,
  parseDecimal,
  readNumber,
  separators,
} from './number-input';

describe('number input (0.8.2: the regional format)', () => {
  it('takes the separators from Intl', () => {
    expect(separators('en-US')).toEqual({ group: ',', decimal: '.' });
    expect(separators('en-IN')).toEqual({ group: ',', decimal: '.' });
    expect(separators('hi-IN')).toEqual({ group: ',', decimal: '.' });
    expect(separators('de-DE')).toEqual({ group: '.', decimal: ',' });
    expect(separators('es-ES')).toEqual({ group: '.', decimal: ',' });
    expect(separators('fr-FR')).toEqual({ group: ' ', decimal: ',' });
  });

  const cases: Array<[string, string, number | 'ambiguous' | 'format' | 'decimals']> = [
    // locale, typed, value times 100 or why it is refused
    ['en-US', '1,234.5', 123450],
    ['en-US', '1234.56', 123456],
    ['en-US', '1,234', 123400],
    ['en-US', '0,5', 'ambiguous'],
    ['en-US', '1.234,56', 'ambiguous'],
    ['en-US', '1.2.3', 'format'],
    ['en-US', '1.234', 'decimals'],
    ['en-IN', '12,34,567.8', 123456780],
    ['en-IN', '1,234,567', 123456700],
    ['hi-IN', '12,34,567.8', 123456780],
    ['de-DE', '1.234,5', 123450],
    ['de-DE', '1.234', 123400],
    ['de-DE', '0,25', 25],
    ['de-DE', '0.25', 25],
    ['de-DE', '1,234.5', 'ambiguous'],
    ['de-DE', '1,234', 'decimals'],
    ['es-ES', '1.234,5', 123450],
    ['es-ES', '7,5', 750],
    ['fr-FR', '1 234,5', 123450],
    ['fr-FR', '1\u202f234,5', 123450],
    ['fr-FR', '7,5', 750],
    ['fr-FR', '7.5', 750],
    ['fr-FR', '1.234', 'ambiguous'],
    ['fr-FR', '1,2345', 'decimals'],
  ];
  it.each(cases)('%s reads "%s"', (locale, typed, expected) => {
    const reading = readNumber(typed, locale, 2);
    if (typeof expected === 'number') expect(reading).toEqual({ kind: 'ok', scaled: expected });
    else expect(reading).toEqual({ kind: 'error', reason: expected });
  });

  it('reads an empty field as empty and refuses letters, signs and odd groups', () => {
    expect(readNumber('  ', 'en-US', 2)).toEqual({ kind: 'empty' });
    for (const bad of ['abc', '-1', '1e3', '12,3,4', '1,2345,678']) {
      expect(readNumber(bad, 'en-US', 2).kind).toBe('error');
    }
  });

  it('parses a decimal number, negative where the field allows it', () => {
    expect(parseDecimal('12,5', 'de-DE', 2)).toBe(12.5);
    expect(parseDecimal('', 'de-DE', 2)).toBeNull();
    expect(parseDecimal('-12,5', 'de-DE', 2)).toBe('invalid');
    expect(parseDecimal('-12,5', 'de-DE', 2, { negative: true })).toBe(-12.5);
    expect(parseDecimal('\u221212.5', 'en-US', 2, { negative: true })).toBe(-12.5);
    expect(parseDecimal('-', 'en-US', 2, { negative: true })).toBe('invalid');
  });

  it('writes numbers for a field and as an example in the locale', () => {
    expect(numberInputValue(1234.5, 'de-DE', 2)).toBe('1234,50');
    expect(numberInputValue(1234.5, 'en-IN', 2)).toBe('1234.50');
    expect(numberInputValue(0.5, 'fr-FR', 1)).toBe('0,5');
    expect(numberExample('de-DE', 2)).toBe('1.234,50');
    expect(numberExample('es-ES', 2)).toBe('1234,50'); // Spanish groups only from five digits
    expect(numberExample('fr-FR', 2)).toBe('1\u202f234,50');
    expect(numberExample('en-US', 2)).toBe('1,234.50');
    expect(numberExample('hi-IN', 2)).toBe('1,234.50');
  });
});

describe('Bengali (ED-106)', () => {
  it('reads Bengali digits as 0-9, with the Latin or the Bengali separators', () => {
    expect(readNumber('১২৩৪.৫০', 'bn-IN', 2)).toEqual({ kind: 'ok', scaled: 123450 });
    expect(readNumber('১,২৩৪.৫০', 'bn-IN', 2)).toEqual({ kind: 'ok', scaled: 123450 });
    expect(readNumber('১২,৩৪,৫৬৭', 'bn-BD', 2)).toEqual({ kind: 'ok', scaled: 123456700 });
    expect(readNumber('1,234.50', 'bn-IN', 2)).toEqual({ kind: 'ok', scaled: 123450 });
    expect(parseDecimal('৭.৫', 'bn-IN', 2)).toBe(7.5);
  });

  it('takes its separators from a Latin-digit locale and shows Latin digits', () => {
    expect(separators('bn-IN')).toEqual({ group: ',', decimal: '.' });
    expect(numberInputValue(1234.5, 'bn-IN', 2)).toBe('1234.50');
    expect(numberExample('bn-IN', 2)).toBe('1,234.50');
    expect(numberExample('bn-IN', 2)).not.toMatch(/[\u09e6-\u09ef]/);
  });
});
