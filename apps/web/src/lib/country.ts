import { COUNTRY_CODES, countryOfLanguages } from '@assettracker/schemas';

/**
 * Countries in the web app (0.8.0, ED-86): names in the reader's language (`Intl.DisplayNames`; never stored), the
 * browser's country for a new organisation, and the names of week days and months for the organisation's first day
 * of the week and financial year start. The data (codes, defaults, address shapes, tax IDs) is the shared
 * `@assettracker/schemas`, the same the API checks against.
 */

/** The name of a country in `locale` ("IN" -> "India"), or the code when the runtime has none. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Every country as an option, sorted by its name in `locale`. */
export function countryOptions(locale: string): Array<{ value: string; label: string }> {
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames([locale], { type: 'region' });
  } catch {
    names = undefined;
  }
  const collator = new Intl.Collator(locale);
  return COUNTRY_CODES.map((code) => ({ value: code, label: names?.of(code) ?? code })).sort(
    (a, b) => collator.compare(a.label, b.label),
  );
}

/** The browser's country (the region of its languages, else the likely one of the first language), or null. */
export function browserCountry(): string | null {
  try {
    if (typeof navigator === 'undefined') return null;
    return countryOfLanguages(
      navigator.languages?.length ? navigator.languages : [navigator.language],
    );
  } catch {
    return null;
  }
}

/** The name of an ISO day (1 Monday ... 7 Sunday) in `locale`, e.g. "Monday". */
export function weekdayName(isoDay: number, locale: string): string {
  // 2024-01-01 was a Monday
  const date = new Date(Date.UTC(2024, 0, isoDay));
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(date);
  } catch {
    return String(isoDay);
  }
}

/** The name of a month (1-12) in `locale`, e.g. "April". */
export function monthName(month: number, locale: string): string {
  const date = new Date(Date.UTC(2024, month - 1, 1));
  try {
    return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(date);
  } catch {
    return String(month);
  }
}
