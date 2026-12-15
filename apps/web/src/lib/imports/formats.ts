import {
  type DateFormat,
  type NumberFormat,
  localeFormats,
  parseDate,
  parseNumber,
} from '@assettracker/schemas';

/**
 * ED-86: the date and number formats of an import, defaulted from the organisation's regional format and previewed
 * with the SAME parsers as the API's dry run (`@assettracker/schemas`), so what the preview says is what the import
 * does. An ambiguous `03/04/2026` is never guessed: with "Work it out" it is reported, not read.
 */

/** The format choices a regional format suggests: `en-IN` day first with a point, `de-DE` day first with a comma. */
export function importFormatsFor(locale: string | null | undefined): {
  date_format: Exclude<DateFormat, 'auto'>;
  number_format: Exclude<NumberFormat, 'auto'>;
} {
  const f = localeFormats(locale);
  return {
    date_format: f.date_order === 'mdy' ? 'mdy' : f.date_order === 'ymd' ? 'iso' : 'dmy',
    number_format: f.decimal,
  };
}

export type PreviewLine =
  | { kind: 'date'; text: string; value: string }
  | { kind: 'number'; text: string; value: number }
  | { kind: 'ambiguous'; text: string }
  | { kind: 'invalid-date'; text: string }
  | { kind: 'invalid-number'; text: string };

/** How the given sample dates read in `format` (at most `limit`, distinct, empty cells skipped). */
export function previewDates(
  samples: readonly string[],
  format: DateFormat,
  limit = 3,
): PreviewLine[] {
  return distinct(samples, limit).map((text) => {
    const parsed = parseDate(text, format);
    if (parsed.ok) return { kind: 'date', text, value: parsed.value };
    return parsed.code === 'ambiguous-date'
      ? { kind: 'ambiguous', text }
      : { kind: 'invalid-date', text };
  });
}

/** How the given sample amounts read in `format`. */
export function previewNumbers(
  samples: readonly string[],
  format: NumberFormat,
  limit = 3,
): PreviewLine[] {
  return distinct(samples, limit).map((text) => {
    const parsed = parseNumber(text, format);
    return parsed.ok
      ? { kind: 'number', text, value: parsed.value }
      : { kind: 'invalid-number', text };
  });
}

function distinct(samples: readonly string[], limit: number): string[] {
  return [...new Set(samples.map((s) => s.trim()).filter(Boolean))].slice(0, limit);
}
