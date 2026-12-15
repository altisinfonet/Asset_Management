'use client';

import type { DateFormat, NumberFormat } from '@assettracker/schemas';
import { useI18n } from '@/i18n';
import { type PreviewLine, previewDates, previewNumbers } from '@/lib/imports/formats';

/**
 * ED-86: how the import will read the file's dates and numbers with the formats chosen above, on the first values of
 * the file. A day is written with its month's NAME ("3 April 2026") and a number in the person's own format, so the
 * reading cannot be mistaken; a date that can be read two ways is shown as such, never guessed.
 */
export function FormatPreview({
  dates,
  numbers,
}: {
  /** The sample values of each date column with the format that applies to it (the column's own, else the job's). */
  dates: ReadonlyArray<{ samples: readonly string[]; format: DateFormat }>;
  /** The sample values of the cost column with the job's number format (null: no number column). */
  numbers: { samples: readonly string[]; format: NumberFormat } | null;
}) {
  const { t, formatDate, formatNumber } = useI18n();
  const lines: PreviewLine[] = [
    ...dates.flatMap((d) => previewDates(d.samples, d.format, 2)),
    ...(numbers ? previewNumbers(numbers.samples, numbers.format, 3) : []),
  ];
  const text = (line: PreviewLine): string => {
    switch (line.kind) {
      case 'date':
        return t('importFormats.previewDate', {
          text: line.text,
          value: formatDate(line.value, { dateStyle: 'long' }),
        });
      case 'number':
        return t('importFormats.previewNumber', {
          text: line.text,
          value: formatNumber(line.value, { maximumFractionDigits: 6, useGrouping: true }),
        });
      case 'ambiguous':
        return t('importFormats.previewAmbiguous', { text: line.text });
      case 'invalid-date':
        return t('importFormats.previewInvalid', { text: line.text });
      case 'invalid-number':
        return t('importFormats.previewNotNumber', { text: line.text });
    }
  };
  return (
    <div
      className="flex flex-col gap-1 rounded-md border border-border bg-sunken p-3"
      data-testid="import-format-preview"
    >
      <p className="text-sm font-medium text-text">{t('importFormats.previewHeading')}</p>
      {lines.length === 0 ? (
        <p className="text-sm text-muted">{t('importFormats.noSamples')}</p>
      ) : (
        <ul className="flex flex-col gap-0.5 text-sm">
          {lines.map((line, i) => (
            <li
              key={`${line.kind}-${line.text}-${i}`}
              className={
                line.kind === 'date' || line.kind === 'number' ? 'text-text' : 'text-danger-text'
              }
            >
              {text(line)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
