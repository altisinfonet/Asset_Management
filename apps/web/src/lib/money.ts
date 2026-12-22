import type { components } from '@axemtra/api-client';
import { formatCurrencyText, intlLocale } from '@assettracker/schemas';
import type { Translator } from '@/i18n/translator';
import {
  numberExample,
  numberInputValue,
  numberProblemText,
  readNumber,
  type NumberReading,
} from './number-input';

/**
 * Money as the contract has it: integer minor units and an ISO 4217 currency (`Money`). Parsing is
 * strict: a typed amount becomes minor units without floating point, so `64.10` is `6410` and never
 * `6409.999...`.
 */
export type Money = components['schemas']['Money'];

/** Decimal places of a currency (2 for USD and EUR, 0 for JPY). */
export function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits!;
  } catch {
    return 2;
  }
}

/**
 * Parse an amount typed by a person in their regional format (`locale`, 0.8.2): "64", "64.5", "1,250.00" in en-IN,
 * "289,00" or "1.250,50" in de-DE (`readNumber` of `number-input.ts` has the rules). Returns `null` for an empty
 * field and `'invalid'` for anything that is not a non-negative amount with at most the currency's decimals, or that
 * could be read two ways; `moneyReading` says why (and `numberProblemText` words it).
 */
export function parseMoney(
  input: string,
  currency: string,
  locale: string,
): Money | null | 'invalid' {
  const reading = moneyReading(input, currency, locale);
  if (reading.kind === 'empty') return null;
  if (reading.kind === 'error') return 'invalid';
  return { amount_minor: reading.scaled, currency };
}

/** How a typed amount reads in `locale`: empty, the amount in minor units (`scaled`), or why it is refused. */
export function moneyReading(input: string, currency: string, locale: string): NumberReading {
  return readNumber(input, locale, minorDigits(currency));
}

/** The message for a typed amount that cannot be read in `locale` (why, with an example), else `undefined`. */
export function moneyProblemText(
  t: Translator['t'],
  input: string,
  currency: string,
  locale: string,
): string | undefined {
  return numberProblemText(t, moneyReading(input, currency, locale), {
    locale,
    currency,
    decimals: minorDigits(currency),
  });
}

/** The message under an amount field that holds no valid amount: why, with an example in the locale's format. */
export function moneyErrorText(
  t: Translator['t'],
  input: string,
  currency: string,
  locale: string,
): string {
  return (
    moneyProblemText(t, input, currency, locale) ??
    t('numberInput.amountInvalid', { example: moneyExample(currency, locale) })
  );
}

/** The editable text of an amount in the locale, without grouping ("64.00", "1250,50" in de-DE). */
export function moneyInputValue(money: Money | null | undefined, locale: string): string {
  if (!money) return '';
  const digits = minorDigits(money.currency);
  return numberInputValue(money.amount_minor / 10 ** digits, locale, digits);
}

/** An example amount in the locale's format, for a placeholder or a message ("1,234.50", "1.234,50", "1,234"). */
export function moneyExample(currency: string, locale: string): string {
  return numberExample(locale, minorDigits(currency));
}

/** Major units as a number, for `Intl` formatting. */
export function moneyMajor(money: Money): number {
  return money.amount_minor / 10 ** minorDigits(money.currency);
}

/** Totals per currency, in first-seen order (amounts of different currencies are never added). */
export function sumMoney(values: ReadonlyArray<Money | null | undefined>): Money[] {
  const totals = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    totals.set(value.currency, (totals.get(value.currency) ?? 0) + value.amount_minor);
  }
  return [...totals].map(([currency, amount_minor]) => ({ amount_minor, currency }));
}

/**
 * A price as the plan page shows it (ED-81, founder 2026-12-10): no ".00" on a whole amount ("₹3,499"), the paise
 * only when there are some ("₹3,499.50"); rupees in Indian digit grouping ("₹1,09,990") whatever the language.
 * `amountMinor` in minor units (paise).
 */
export function formatPrice(amountMinor: number, currency: string, locale = 'en'): string {
  const digits = minorDigits(currency);
  const major = amountMinor / 10 ** digits;
  const whole = amountMinor % 10 ** digits === 0;
  const tag = currency === 'INR' ? 'en-IN' : locale;
  try {
    const format = new Intl.NumberFormat(intlLocale(tag), {
      style: 'currency',
      currency,
      minimumFractionDigits: whole ? 0 : digits,
      maximumFractionDigits: whole ? 0 : digits,
    });
    return formatCurrencyText(format, major, tag);
  } catch {
    return `${major} ${currency}`;
  }
}
