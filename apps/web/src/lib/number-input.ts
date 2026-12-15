/**
 * Numbers typed by a person (an amount, a quantity with decimals), read in their regional format (`effective_locale`,
 * the `locale` of `useI18n()`), 0.8.2. The phone app has the same rules (`apps/mobile/src/lib/amount.ts`):
 *
 * - the locale's decimal separator and its grouping are accepted: `1,234.50` and Indian `1,23,456.78` in en-IN /
 *   hi-IN, `1 234,50` (space, no-break space or narrow no-break space) in fr-FR, `1.234,50` in de-DE and es-ES;
 * - a plain dot decimal is accepted where it cannot be a group (`289.5`, `289.50` in de-DE: a group has exactly
 *   three digits after it);
 * - a single separator with exactly three digits after it means what it means in the locale (`1.234` is 1234 in
 *   de-DE and 1.234 in en-US; `1,234` is 1234 in en-US and 1,234 in de-DE);
 * - input that contradicts the locale (`1.234,5` in en-US) or that cannot be told apart (`1.234` in fr-FR, whose
 *   groups are spaces and decimals a comma) is refused rather than guessed;
 * - never more decimals than allowed; the result is an integer of the smallest unit (no floating point).
 */

import type { Translator } from '@/i18n/translator';

export interface Separators {
  /** The grouping separator; every kind of space is normalised to ' '. */
  group: string;
  decimal: string;
}

export type NumberReading =
  | { kind: 'empty' }
  | { kind: 'ok'; /** the value times 10^decimals */ scaled: number }
  /** `format`: not a number; `ambiguous`: could be read two ways, or against the locale; `decimals`: too many. */
  | { kind: 'error'; reason: 'format' | 'ambiguous' | 'decimals' };

const SPACES = /[\s\u00a0\u202f\u2007\u2009]/g;
const NATIVE_DIGIT = /[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/g;
const NATIVE_RANGES: Array<[number, number]> = [
  [0x0660, 0x0669],
  [0x06f0, 0x06f9],
  [0x0966, 0x096f],
];

const normaliseSpace = (s: string) => s.replace(SPACES, ' ');

/** Native digits (Arabic-Indic, Persian, Devanagari) as ASCII. */
function asciiDigits(text: string): string {
  return text.replace(NATIVE_DIGIT, (c) => {
    const code = c.charCodeAt(0);
    const range = NATIVE_RANGES.find(([from, to]) => code >= from && code <= to)!;
    return String(code - range[0]);
  });
}

/** The locale's grouping and decimal separators (`Intl.NumberFormat(locale).formatToParts`). */
export function separators(locale: string): Separators {
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    const decimal = parts.find((p) => p.type === 'decimal')?.value;
    const group = parts.find((p) => p.type === 'group')?.value;
    if (decimal) return { decimal, group: normaliseSpace(group ?? (decimal === ',' ? '.' : ',')) };
  } catch {
    // an unknown locale: the default below
  }
  return { group: ',', decimal: '.' };
}

const count = (text: string, char: string) => text.split(char).length - 1;

/** Groups after the first: all of 3 digits (1,234,567) or of 2 then a last of 3 (Indian 12,34,567). */
function validGroups(groups: string[]): boolean {
  if (groups.length === 1) return /^\d*$/.test(groups[0]!);
  const [first, ...rest] = groups;
  const last = rest[rest.length - 1]!;
  const middle = rest.slice(0, -1);
  if (!/^\d{3}$/.test(last)) return false;
  if (middle.every((g) => /^\d{3}$/.test(g))) return /^\d{1,3}$/.test(first!);
  return middle.every((g) => /^\d{2}$/.test(g)) && /^\d{1,2}$/.test(first!);
}

/** Reads `input` as a non-negative number with at most `decimals` decimals in `locale`'s format. */
export function readNumber(input: string, locale: string, decimals: number): NumberReading {
  const sep = separators(locale);
  let text = normaliseSpace(asciiDigits(input.trim()));
  // a grouping mark other than a space, dot or comma (de-CH's apostrophe) reads as a space
  if (!/^[ .,]$/.test(sep.group)) text = text.split(sep.group).join(' ');
  if (!text) return { kind: 'empty' };
  if (!/^[\d., ]+$/.test(text)) return { kind: 'error', reason: 'format' };

  let whole = text;
  let fraction = '';
  const split = (at: string) => {
    const i = text.lastIndexOf(at);
    whole = text.slice(0, i);
    fraction = text.slice(i + 1);
  };
  const dots = count(text, '.');
  const commas = count(text, ',');

  if (dots > 0 && commas > 0) {
    // both: the last one is the decimal separator, once, and it has to be the locale's
    const mark = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ',';
    if (count(text, mark) > 1) return { kind: 'error', reason: 'format' };
    if (mark !== sep.decimal) return { kind: 'error', reason: 'ambiguous' };
    split(mark);
  } else if (dots + commas === 1) {
    const mark = dots ? '.' : ',';
    const after = text.length - text.lastIndexOf(mark) - 1;
    if (mark === sep.decimal) split(mark);
    else if (after === 3) {
      // "1.234" in de-DE, "1,234" in en-US: a group there; where it is neither mark, two readings
      if (mark !== sep.group) return { kind: 'error', reason: 'ambiguous' };
    } else if (mark === '.') split(mark);
    else return { kind: 'error', reason: 'ambiguous' };
  } else if (dots + commas > 1) {
    // the same mark several times is grouping, never the locale's decimal separator
    const mark = dots ? '.' : ',';
    if (mark === sep.decimal) return { kind: 'error', reason: 'format' };
  }

  if (!/^\d*$/.test(fraction)) return { kind: 'error', reason: 'format' };
  if (whole === '' && fraction === '') return { kind: 'error', reason: 'format' };
  const groups = whole === '' ? ['0'] : whole.split(/[ .,]/);
  if (!validGroups(groups)) return { kind: 'error', reason: 'format' };
  const integer = groups.join('').replace(/^0+(?=\d)/, '');
  if (integer.length > 12) return { kind: 'error', reason: 'format' };
  if (fraction.length > decimals) return { kind: 'error', reason: 'decimals' };

  const scaled = Number(integer) * 10 ** decimals + Number(fraction.padEnd(decimals, '0') || '0');
  if (!Number.isSafeInteger(scaled)) return { kind: 'error', reason: 'format' };
  return { kind: 'ok', scaled };
}

/**
 * A typed decimal number (a percentage, a quantity) read in `locale` with at most `decimals` decimals: `null` when
 * empty, `'invalid'` when it cannot be read (`readNumber` says why), else the number.
 */
export function parseDecimal(
  input: string,
  locale: string,
  decimals: number,
  options: { negative?: boolean } = {},
): number | null | 'invalid' {
  // a leading minus sign (or the typographic one), where the field takes negative numbers
  const sign = options.negative ? /^\s*[-\u2212]/.exec(input) : null;
  const reading = readNumber(sign ? input.slice(sign[0].length) : input, locale, decimals);
  if (reading.kind === 'empty') return sign ? 'invalid' : null;
  if (reading.kind === 'error') return 'invalid';
  const value = reading.scaled / 10 ** decimals;
  return sign ? -value : value;
}

/** The editable text of a number in the locale, without grouping ("1234,5" in de-DE), for a field being edited. */
export function numberInputValue(value: number, locale: string, decimals: number): string {
  try {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: false,
      numberingSystem: 'latn',
    }).format(value);
  } catch {
    return value.toFixed(decimals);
  }
}

/**
 * The message under a field whose typed amount (`currency` given) or number cannot be read, `undefined` when it can
 * (or is empty). `decimals` is the most the field accepts (the currency's for an amount).
 */
export function numberProblemText(
  t: Translator['t'],
  reading: NumberReading,
  options: { locale: string; decimals: number; currency?: string },
): string | undefined {
  if (reading.kind !== 'error') return undefined;
  const { locale, decimals, currency } = options;
  const example = numberExample(locale, decimals);
  if (reading.reason === 'ambiguous') return t('numberInput.ambiguous', { example });
  if (reading.reason === 'decimals') {
    if (currency) {
      return decimals === 0
        ? t('numberInput.amountNoDecimals', { currency })
        : t('numberInput.amountDecimals', { currency, count: decimals });
    }
    return decimals === 0
      ? t('numberInput.numberNoDecimals')
      : t('numberInput.numberDecimals', { count: decimals });
  }
  return currency
    ? t('numberInput.amountInvalid', { example })
    : t('numberInput.numberInvalid', { example });
}

/** An example number in the locale's format, with grouping ("1,234.50", "1.234,50", "1 234,50"). */
export function numberExample(locale: string, decimals: number): string {
  try {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      numberingSystem: 'latn',
    }).format(1234.5);
  } catch {
    return (1234.5).toFixed(decimals);
  }
}
