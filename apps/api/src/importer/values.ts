import {
  type DateFormat,
  type NumberFormat,
  type Parsed,
  parseDate as parseDateText,
  parseNumber as parseNumberText,
} from '@assettracker/schemas';
import { stripFormulaGuard } from '../exports/index.js';

/**
 * Parsing of the text cells of an import into typed values (M2-IMP-03): dates, numbers, money, booleans
 * and text. Pure functions; every failure carries a message the user can act on. A spreadsheet cell is
 * always text here (the XLSX reader already turned typed dates into ISO text). Dates and numbers are read by the
 * shared parsers of `@assettracker/schemas` (ED-86: the web's preview of the format step uses the same code).
 */

export {
  DATE_FORMATS,
  NUMBER_FORMATS,
  slashOrder,
  type DateFormat,
  type NumberFormat,
  type Parsed,
} from '@assettracker/schemas';

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (message: string, code = 'invalid'): Parsed<never> => ({ ok: false, message, code });

/** A cell as text: trimmed, with the export formula guard removed (`'=1+1` -> `=1+1`). */
export function cellText(raw: string | undefined | null): string {
  if (raw === undefined || raw === null) return '';
  return stripFormulaGuard(raw.replace(/\u00a0/g, ' ').trim()).trim();
}

/** A date as `YYYY-MM-DD`. ISO dates and month names always parse; `a/b/y` follows `format`. */
export function parseDate(text: string, format: DateFormat = 'auto'): Parsed<string> {
  return parseDateText(text, format, cellText);
}

/** A number; the decimal separator follows `format` (`auto` decides where the text is unambiguous). */
export function parseNumber(text: string, format: NumberFormat = 'auto'): Parsed<number> {
  return parseNumberText(text, format, cellText);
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
