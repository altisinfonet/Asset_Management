import { stripFormulaGuard } from '../exports/index.js';

/**
 * Parsing of the text cells of an import into typed values (M2-IMP-03): dates, numbers, money, booleans
 * and text. Pure functions; every failure carries a message the user can act on. A spreadsheet cell is
 * always text here (the XLSX reader already turned typed dates into ISO text).
 */

export type DateFormat = 'auto' | 'iso' | 'dmy' | 'mdy';
export const DATE_FORMATS: readonly DateFormat[] = ['auto', 'iso', 'dmy', 'mdy'];
/** The decimal separator of numbers in the file; `auto` decides per value where it is unambiguous. */
export type NumberFormat = 'auto' | 'dot' | 'comma';
export const NUMBER_FORMATS: readonly NumberFormat[] = ['auto', 'dot', 'comma'];

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string; code: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (message: string, code = 'invalid'): Parsed<never> => ({ ok: false, message, code });

/** A cell as text: trimmed, with the export formula guard removed (`'=1+1` -> `=1+1`). */
export function cellText(raw: string | undefined | null): string {
  if (raw === undefined || raw === null) return '';
  return stripFormulaGuard(raw.replace(/\u00a0/g, ' ').trim()).trim();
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
export function parseDate(text: string, format: DateFormat = 'auto'): Parsed<string> {
  const t = cellText(text);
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

/**
 * `map[key]` for the map's OWN keys only: a cell reading "constructor" or "toString" must not find the
 * object prototype's members (SR-08). Undefined map or missing key: undefined.
 */
export function ownEntry<T>(
  map: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return map !== undefined && Object.hasOwn(map, key) ? map[key] : undefined;
}

/** The longest text read as a number (an amount with currency words and separators is far shorter). */
const MAX_NUMBER_CHARS = 64;

/** A number; the decimal separator follows `format` (`auto` decides where the text is unambiguous). */
export function parseNumber(text: string, format: NumberFormat = 'auto'): Parsed<number> {
  let t = cellText(text);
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

/** Decimals of a currency's minor unit (`JPY` 0, `EUR` 2, `KWD` 3). */
export function minorDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** Currencies whose amounts are written "Rs" (rupee): the Indian, Pakistani, Sri Lankan, Nepalese, ... rupee. */
const RUPEES = new Set(['INR', 'PKR', 'LKR', 'NPR', 'MUR', 'SCR']);
/** Currencies whose amounts are written "$" (ED-41): a bare "$" is one of these when the fallback is, else USD. */
const DOLLARS = new Set(['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'TWD', 'MXN']);
/** "US$", "A$", "C$", "NZ$", "S$", "HK$": a dollar that says whose it is. */
const PREFIXED_DOLLARS: Record<string, string> = {
  us: 'USD',
  a: 'AUD',
  au: 'AUD',
  c: 'CAD',
  ca: 'CAD',
  nz: 'NZD',
  s: 'SGD',
  hk: 'HKD',
};
const rupee = (fallback?: string | null): string =>
  fallback && RUPEES.has(fallback) ? fallback : 'INR';
const dollar = (fallback?: string | null): string =>
  fallback && DOLLARS.has(fallback) ? fallback : 'USD';

/**
 * The ISO 4217 code a money cell names (`€`, `₹`, `USD 12`, `12 EUR`, `Rs.44000/-`), or null. "Rs" is the
 * rupee of several countries: it names `fallback` (the currency plain numbers of the column take) when that
 * is a rupee, else INR. A bare `$` is likewise `fallback` when that is a dollar, else USD; `US$`, `A$`, `C$`,
 * `NZ$`, `S$` and `HK$` name their dollar (ED-41).
 */
export function currencyHint(text: string, fallback?: string | null): string | null {
  const t = text.trim();
  const code = /(?:^|[^A-Za-z])([A-Z]{3})(?:[^A-Za-z]|$)/.exec(t);
  if (code && /\d/.test(t)) return code[1]!;
  if (t.includes('€')) return 'EUR';
  if (t.includes('£')) return 'GBP';
  if (t.includes('¥')) return 'JPY';
  if (t.includes('₹')) return 'INR';
  if (/\d/.test(t) && (/^rs\.?(?![a-z])/i.test(t) || /[\d\s]rs\.?$/i.test(t))) {
    return rupee(fallback);
  }
  if (t.includes('$') && /\d/.test(t)) {
    const prefixed = /(?:^|[^A-Za-z])([A-Za-z]{1,2})\$/.exec(t);
    return (prefixed && PREFIXED_DOLLARS[prefixed[1]!.toLowerCase()]) || dollar(fallback);
  }
  return null;
}

/** Currency symbols of a header and what they name (`$` and the rupee words follow the fallback, as in a cell). */
const HEADER_SYMBOLS: Record<string, string> = {
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  '₩': 'KRW',
  '₽': 'RUB',
  '₺': 'TRY',
  '₱': 'PHP',
  '₦': 'NGN',
  '₪': 'ILS',
  '₫': 'VND',
  '৳': 'BDT',
};
/** Words of a header that name a currency in any case ("Cost in inr", "Amount in euros"). */
const HEADER_WORDS: Record<string, string> = {
  inr: 'INR',
  usd: 'USD',
  eur: 'EUR',
  gbp: 'GBP',
  jpy: 'JPY',
  aud: 'AUD',
  cad: 'CAD',
  nzd: 'NZD',
  sgd: 'SGD',
  hkd: 'HKD',
  chf: 'CHF',
  cny: 'CNY',
  aed: 'AED',
  pkr: 'PKR',
  lkr: 'LKR',
  npr: 'NPR',
  bdt: 'BDT',
  zar: 'ZAR',
  kes: 'KES',
  ngn: 'NGN',
  euro: 'EUR',
  euros: 'EUR',
  sterling: 'GBP',
  pounds: 'GBP',
  yen: 'JPY',
};
const HEADER_RUPEE_WORDS = new Set(['rs', 'rupee', 'rupees']);
const HEADER_DOLLAR_WORDS = new Set(['dollar', 'dollars']);
/** Upper-case ISO codes that are also English words: not read as a currency from a header. */
const CODE_WORDS = new Set(['ALL', 'TOP', 'CUP', 'MOP', 'BOB', 'TRY', 'PEN', 'SOS', 'MAD', 'GEL']);
let isoCodes: ReadonlySet<string> | null = null;
const isIsoCurrency = (code: string): boolean => {
  isoCodes ??= new Set(Intl.supportedValuesOf('currency'));
  return isoCodes.has(code);
};

/**
 * The currency a column header names (ED-41): "Price (Rs)", "Cost in INR", "Price ₹", "Cost (USD)",
 * "Amount $", "Price EUR", "€", "GBP". The symbols and words of a money cell (ED-40): `₹` and `INR` are INR,
 * "Rs" (or "rupees") is `fallback` (the organisation's currency) when that is a rupee, else INR; a bare `$`
 * (or "dollars") is `fallback` when that is a dollar, else USD. Words count only as whole tokens ("Rs"
 * inside "Prsice" or "Rsvp" does not); any upper-case ISO 4217 code counts ("Cost (CHF)") unless the whole
 * header is in capitals, where only the common codes of the word table do. Null when the header names no
 * currency, or two different ones ("Price (USD/INR)").
 */
export function headerCurrency(header: string, fallback?: string | null): string | null {
  const found = new Set<string>();
  const text = header.normalize('NFKC');
  for (const [symbol, code] of Object.entries(HEADER_SYMBOLS))
    if (text.includes(symbol)) found.add(code);
  for (const m of text.matchAll(/(?:^|[^\p{L}])(\p{L}{1,2})?\$/gu)) {
    const prefix = m[1]?.toLowerCase();
    found.add((prefix && PREFIXED_DOLLARS[prefix]) || dollar(fallback));
  }
  const shouting = !/\p{Ll}/u.test(text);
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const word = m[0];
    const lower = word.toLowerCase();
    if (HEADER_RUPEE_WORDS.has(lower)) found.add(rupee(fallback));
    else if (HEADER_DOLLAR_WORDS.has(lower)) found.add(dollar(fallback));
    else if (HEADER_WORDS[lower]) found.add(HEADER_WORDS[lower]);
    else if (!shouting && /^[A-Z]{3}$/.test(word) && !CODE_WORDS.has(word) && isIsoCurrency(word))
      found.add(word);
  }
  return found.size === 1 ? [...found][0]! : null;
}

/** An amount in minor units: `12.5` EUR is 1250. Negative amounts are refused (a cost is never negative). */
export function toMinor(amount: number, currency: string): Parsed<number> {
  if (amount < 0) return fail('must not be negative', 'negative');
  // toPrecision first: 1.005 * 100 is 100.49999999999999 in binary floating point
  const minor = Math.round(Number((amount * 10 ** minorDigits(currency)).toPrecision(15)));
  return Number.isSafeInteger(minor) ? ok(minor) : fail('is too large', 'too_big');
}

const TRUE = new Set(['true', 'yes', 'y', '1', 'on', 'x', 'ja', 'oui', 'si']);
const FALSE = new Set(['false', 'no', 'n', '0', 'off', 'nein', 'non']);

export function parseBoolean(text: string): Parsed<boolean> {
  const t = cellText(text).toLowerCase();
  if (TRUE.has(t)) return ok(true);
  if (FALSE.has(t)) return ok(false);
  return fail(`"${text.trim().slice(0, 30)}" is not yes/no or true/false`, 'boolean');
}

/** Normalised key used to compare names, tags, serials and emails across the file and the registry. */
export function normKey(text: string | null | undefined): string {
  return (text ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** A header or value reduced to letters and digits: `Serial No.` and `serial_no` are the same. */
export function looseKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}
