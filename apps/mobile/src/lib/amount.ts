/**
 * Amounts typed on the phone (a repair's cost), read in the person's regional format (`effective_locale`, the
 * locale the i18n formats with), the same rules as the web (0.8.1):
 *
 * - the locale's decimal separator and its grouping are accepted: `1,234.50` and Indian `1,23,456.78` in en-IN /
 *   hi-IN, `1 234,50` (space, no-break space or narrow no-break space) in fr-FR, `1.234,50` in de-DE and es-ES;
 * - a plain dot decimal is accepted where it cannot be a group (`289.5`, `289.50` in de-DE: a group has exactly
 *   three digits after it);
 * - a single separator with exactly three digits after it means what it means in the locale (`1.234` is 1234 in
 *   de-DE, `1,234` is 1234 in en-US, `1,234` is 1,234 with three decimals in de-DE, so too many decimals);
 * - input that contradicts the locale (`1.234,5` in en-US) or cannot be told apart (`1.234` in fr-FR) is refused
 *   rather than guessed;
 * - never more decimals than the currency has; the result is integer minor units (no floating point).
 */

export interface Separators {
  /** The grouping separator; every kind of space is normalised to ' '. */
  group: string;
  decimal: string;
}

export type AmountReading =
  | { kind: 'empty' }
  | { kind: 'ok'; minor: number }
  /** `format`: not an amount; `ambiguous`: could be read two ways, or against the locale; `decimals`: too many. */
  | { kind: 'error'; reason: 'format' | 'ambiguous' | 'decimals' };

const SPACES = /[\s\u00a0\u202f\u2007\u2009]/g;
const DIGITS = /[0-9\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/g;
/** Native digits (Arabic-Indic, Persian, Devanagari) as ASCII. */
const NATIVE_DIGITS: Array<[number, number]> = [
  [0x0660, 0x0669],
  [0x06f0, 0x06f9],
  [0x0966, 0x096f],
];

const normaliseSpace = (s: string) => s.replace(SPACES, ' ');

function asciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/g, (c) => {
    const code = c.charCodeAt(0);
    const range = NATIVE_DIGITS.find(([from, to]) => code >= from && code <= to)!;
    return String(code - range[0]);
  });
}

/**
 * The locale's grouping and decimal separators, from `formatToParts(12345.6)`; Hermes may lack `formatToParts`,
 * then from the characters of `format(12345.6)`; else `,` and `.`.
 */
export function separators(locale: string): Separators {
  try {
    const format = new Intl.NumberFormat(locale);
    if (typeof format.formatToParts === 'function') {
      const parts = format.formatToParts(12345.6);
      const decimal = parts.find((p) => p.type === 'decimal')?.value;
      const group = parts.find((p) => p.type === 'group')?.value;
      if (decimal)
        return { decimal, group: normaliseSpace(group ?? (decimal === ',' ? '.' : ',')) };
    }
    const marks = [...format.format(12345.6).replace(DIGITS, '')].filter(
      (c) => !/[\u200e\u200f\u061c]/.test(c),
    );
    if (marks.length >= 2)
      return { group: normaliseSpace(marks[0]!), decimal: marks[marks.length - 1]! };
    if (marks.length === 1) {
      const decimal = marks[0]!;
      return { decimal, group: decimal === ',' ? '.' : ',' };
    }
  } catch {
    // an unknown locale: the fallback below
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

/** Reads `input` as an amount with at most `decimals` decimals in `locale`'s format (integer minor units). */
export function parseAmount(input: string, decimals: number, locale: string): AmountReading {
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
    else return { kind: 'error', reason: 'format' };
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

  const minor = Number(integer) * 10 ** decimals + Number(fraction.padEnd(decimals, '0') || '0');
  if (!Number.isSafeInteger(minor)) return { kind: 'error', reason: 'format' };
  return { kind: 'ok', minor };
}
