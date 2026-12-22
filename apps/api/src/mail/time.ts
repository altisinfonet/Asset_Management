import { dayInZone, intlLocale } from '@assettracker/schemas';

/**
 * The locale tag to format with: the given one when Intl knows it, else `en-GB` (the style mails had before 0.8.0),
 * through `intlLocale` (ED-106: a Bengali format keeps Latin digits, `bn-IN-u-nu-latn`).
 */
function formatTag(locale: string | null | undefined): string {
  if (!locale) return 'en-GB';
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([locale]).length > 0
      ? intlLocale(locale)
      : 'en-GB';
  } catch {
    return 'en-GB';
  }
}

/**
 * ED-84: an instant in a mail, in the RECIPIENT's time zone (their own, else their organisation's), with the zone
 * named: `11 Dec 2026, 23:30 (Asia/Kolkata)`. ED-87: written in the recipient's regional format (their own, else the
 * organisation's: `en-IN` gives `11 Dec 2026, 23:30`, `de-DE` gives `11.12.2026, 23:30`).
 */
export function mailTime(at: Date, zone: string, locale?: string | null): string {
  const text = new Intl.DateTimeFormat(formatTag(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: zone,
  }).format(at);
  return `${text} (${zone})`;
}

/** ED-87: a calendar day (`YYYY-MM-DD`, or a date's UTC day) in a regional format: `15 Dec 2026`, `15.12.2026`. */
export function mailDate(day: Date | string, locale?: string | null): string {
  const iso = typeof day === 'string' ? day.slice(0, 10) : day.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(day);
  return new Intl.DateTimeFormat(formatTag(locale), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));
}

/**
 * ED-87: an amount in minor units with its currency code, in a regional format: `INR 4,128.82` (`en-IN`, lakh
 * grouping), `EUR 1.234,50` (`de-DE`). The code, not a symbol: a mail may be read where `$` is not one's own dollar.
 */
export function mailMoney(amountMinor: number, currency: string, locale?: string | null): string {
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    // an unknown code: two decimals
  }
  const major = Math.abs(amountMinor) / 10 ** digits;
  const text = new Intl.NumberFormat(formatTag(locale ?? 'en-IN'), {
    numberingSystem: 'latn',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(major);
  return `${amountMinor < 0 ? '-' : ''}${currency} ${text}`;
}

/**
 * ED-84: the recipient's calendar day of an instant, for "on {date}" texts. ED-87: in the recipient's regional format
 * (`11 Dec 2026` in `en-IN`, `11.12.2026` in `de-DE`); without a locale the plain `YYYY-MM-DD` of before.
 */
export function mailDay(at: Date, zone: string, locale?: string | null): string {
  const day = dayInZone(zone, at);
  if (!locale) return day;
  return new Intl.DateTimeFormat(formatTag(locale), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}
