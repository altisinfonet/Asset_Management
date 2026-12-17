'use client';

import { useMemo } from 'react';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { useI18n } from '@/i18n';
import { countryName, countryOptions } from '@/lib/country';

/**
 * A searchable country select (0.8.0, ED-86): every ISO 3166-1 country by its name in the reader's language
 * (`Intl.DisplayNames`), typed to filter ("ind", "deutsch" in German). `extra` options go first (a filter's
 * "Not entered"); `clearLabel` adds a clear button (a filter's "any"). `withCode` (0.8.6) writes each country with
 * its two-letter code, "Canada (CA)", for a reader who thinks in codes (the operator's currency exceptions).
 */
export function CountrySelect({
  value,
  onChange,
  extra,
  withCode = false,
  clearLabel,
  placeholder,
  id,
  invalid,
  disabled,
  className = 'max-w-md',
  'aria-describedby': describedBy,
  'aria-required': ariaRequired,
  'aria-label': ariaLabel,
  'data-testid': testId,
}: {
  value: string;
  onChange: (value: string) => void;
  extra?: ComboboxOption[];
  withCode?: boolean;
  clearLabel?: string;
  placeholder?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  'aria-label'?: string;
  'data-testid'?: string;
}) {
  const { t, locale } = useI18n();
  const options = useMemo<ComboboxOption[]>(
    () => [
      ...(extra ?? []),
      ...countryOptions(locale).map((o) =>
        withCode ? { ...o, label: `${o.label} (${o.value})` } : o,
      ),
    ],
    [extra, locale, withCode],
  );
  const selected =
    options.find((o) => o.value === value)?.label ??
    (value
      ? withCode
        ? `${countryName(value, locale)} (${value})`
        : countryName(value, locale)
      : '');
  return (
    <div data-testid={testId} className={className}>
      <Combobox
        id={id}
        options={options}
        value={value || null}
        selectedLabel={selected}
        placeholder={placeholder ?? t('orgIntl.country.placeholder')}
        emptyText={t('orgIntl.country.empty')}
        clearLabel={clearLabel}
        invalid={invalid}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-required={ariaRequired}
        aria-label={ariaLabel}
        onValueChange={(next) => onChange(next ?? '')}
      />
    </div>
  );
}
