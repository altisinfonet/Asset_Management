/**
 * Reading the dates and numbers of an import file (M2-IMP-03; ED-87: the formats of other regions), shared by the API
 * (the dry run and the commit) and the web app (the preview of the format step), so both read a cell the same way.
 * Pure functions; every failure carries a message the user can act on. An ambiguous day/month date is never guessed:
 * with the format `auto`, `03/04/2026` is an `ambiguous-date` error until the import says how its dates are written.
 */

export type DateFormat = 'auto' | 'iso' | 'dmy' | 'mdy';
export const DATE_FORMATS: readonly DateFormat[] = ['auto', 'iso', 'dmy', 'mdy'];
/** The decimal separator of numbers in the file; `auto` decides per value where it is unambiguous. */
export type NumberFormat = 'auto' | 'dot' | 'comma';
export const NUMBER_FORMATS: readonly NumberFormat[] = ['auto', 'dot', 'comma'];

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string; code: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (message: string, code = 'invalid'): Parsed<never> => ({ ok: false, message, code });

/** The default cleaning of a cell: no-break spaces as spaces, trimmed (the API also removes the export formula guard). */
export function plainText(raw: string | undefined | null): string {
  return (raw ?? '').replace(/\u00a0/g, ' ').trim();
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function isRealDate(y: number, m: number, d: number): boolean {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 100) date.setUTCFullYear(y);
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
const iso = (y: number, m: number, d: number): string =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Two-digit years: 00-69 are 2000-2069, 70-99 are 1970-1999. */
const fullYear = (y: number, digits: number): number =>
  digits <= 2 ? (y < 70 ? 2000 + y : 1900 + y) : y;

/** The day-first / month-first order of a `a/b/yyyy` date, or `ambiguous` when both parts fit a month. */
export function slashOrder(a: number, b: number): 'dmy' | 'mdy' | 'ambiguous' | 'invalid' {
  if (a > 12 && b <= 12) return 'dmy';
  if (b > 12 && a <= 12) return 'mdy';
  if (a > 12 && b > 12) return 'invalid';
  return a === b ? 'dmy' : 'ambiguous';
}

/** A date as `YYYY-MM-DD`. ISO dates and month names always parse; `a/b/y` follows `format`. */
export function parseDate(
  text: string,
  format: DateFormat = 'auto',
  clean: (raw: string) => string = plainText,
): Parsed<string> {
  const t = clean(text);
  let m: RegExpExecArray | null;
  // 2024-03-07, 2024-03-07T10:00:00Z, 2024/03/07, 2024.03.07
  if (
    (m =
      /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
        t,
      ))
  ) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isRealDate(y, mo, d)
      ? ok(iso(y, mo, d))
      : fail(`"${t}" is not a real calendar date`, 'date');
  }
  // 7 Mar 2024, 07-Mar-24, March 7, 2024, Mar 7 2024
  if ((m = /^(\d{1,2})[ \-./]([A-Za-z]{3,9})\.?,?[ \-./](\d{2,4})$/.exec(t))) {
    const mo = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
    const y = fullYear(Number(m[3]), m[3]!.length);
    return mo > 0 && isRealDate(y, mo, Number(m[1]))
      ? ok(iso(y, mo, Number(m[1])))
      : fail(`"${t}" is not a real calendar date`, 'date');
  }
  if ((m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(t))) {
    const mo = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1;
    return mo > 0 && isRealDate(Number(m[3]), mo, Number(m[2]))
      ? ok(iso(Number(m[3]), mo, Number(m[2])))
      : fail(`"${t}" is not a real calendar date`, 'date');
  }
  // 07/03/2024, 7.3.24, 03-07-2024 : day-first or month-first
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t))) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = fullYear(Number(m[3]), m[3]!.length);
    let order: 'dmy' | 'mdy';
    if (format === 'dmy' || format === 'mdy') order = format;
    else {
      const guess = slashOrder(a, b);
      if (guess === 'ambiguous') {
        return fail(
          `"${t}" can be read as day/month or month/day: choose the date format of the file (day first or month first)`,
          'ambiguous-date',
        );
      }
      if (guess === 'invalid') return fail(`"${t}" is not a real calendar date`, 'date');
      order = guess;
    }
    const [d, mo] = order === 'dmy' ? [a, b] : [b, a];
    return isRealDate(y, mo, d)
      ? ok(iso(y, mo, d))
      : fail(`"${t}" is not a real calendar date`, 'date');
  }
  // 20240307
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(t))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (isRealDate(y, mo, d)) return ok(iso(y, mo, d));
  }
  return fail(
    `"${t.slice(0, 60)}" is not a date (use 2024-03-07, 7 Mar 2024 or day/month/year)`,
    'date',
  );
}

/** The longest text read as a number (an amount with currency words and separators is far shorter). */
const MAX_NUMBER_CHARS = 64;

/** A number; the decimal separator follows `format` (`auto` decides where the text is unambiguous). */
export function parseNumber(
  text: string,
  format: NumberFormat = 'auto',
  clean: (raw: string) => string = plainText,
): Parsed<number> {
  let t = clean(text);
  if (t === '') return fail('is empty', 'required');
  // SR-05 (ED-65): no amount is this long; a hostile cell of thousands of spaces must not reach the
  // patterns below (one of them used to backtrack in quadratic time: 330 ms per 32,000-character cell).
  if (t.length > MAX_NUMBER_CHARS) {
    return fail(`"${text.trim().slice(0, 40)}" is not a number`, 'number');
  }
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  // the "/-" or "/=" an amount ends with on Indian and East African bills ("Rs.44000/-": no paise)
  const billEnding = /\/\s*[-=]$/.exec(t);
  if (billEnding) t = t.slice(0, billEnding.index).trimEnd();
  // currency symbols, words, codes, spaces and apostrophe separators around the number
  t = t
    .replace(/^(?:rs\.?|inr\.?)\s*/i, '')
    .replace(/^(?:us|au|a|ca|c|nz|s|hk)(?=\$)/i, '')
    .replace(/(?<=[\d\s])rs\.?$/i, '')
    .replace(/\p{Sc}/gu, '')
    .replace(/^[A-Za-z]{3}(?=[\s\d-])/, '')
    .replace(/(?<=[\d\s])[A-Za-z]{3}$/, '')
    .replace(/[\s']/g, '');
  if (t.startsWith('-')) {
    negative = !negative;
    t = t.slice(1);
  } else if (t.startsWith('+')) t = t.slice(1);
  if (t.endsWith('-')) {
    negative = !negative;
    t = t.slice(0, -1);
  }
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t))
    return fail(`"${text.trim().slice(0, 40)}" is not a number`, 'number');
  const dots = (t.match(/\./g) ?? []).length;
  const commas = (t.match(/,/g) ?? []).length;
  let decimal: '.' | ',' | null;
  if (format === 'dot') decimal = '.';
  else if (format === 'comma') decimal = ',';
  else if (dots > 0 && commas > 0) decimal = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
  else if (dots > 1)
    decimal = null; // 1.234.567: thousands
  else if (commas > 1)
    decimal = null; // 1,234,567: thousands
  else if (dots === 1)
    decimal = /^\d{1,3}\.\d{3}$/.test(t) ? null : '.'; // 1.234: thousands, 1.2 and 1.23 decimals
  else if (commas === 1)
    decimal = /^\d{1,3},\d{3}$/.test(t) ? null : ','; // 1,234: thousands
  else decimal = null;
  let normal: string;
  if (decimal === null) normal = t.replace(/[.,]/g, '');
  else {
    const thousands = decimal === '.' ? ',' : '.';
    const parts = t.split(decimal);
    if (parts.length > 2) return fail(`"${text.trim().slice(0, 40)}" is not a number`, 'number');
    const intPart = parts[0]!.split(thousands).join('');
    normal = parts.length === 2 ? `${intPart}.${parts[1]!.split(thousands).join('')}` : intPart;
  }
  if (!/^\d*\.?\d+$|^\d+\.?$/.test(normal))
    return fail(`"${text.trim().slice(0, 40)}" is not a number`, 'number');
  const n = Number(normal);
  if (!Number.isFinite(n)) return fail(`"${text.trim().slice(0, 40)}" is not a number`, 'number');
  return ok(negative ? -n : n);
}
