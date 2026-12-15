'use client';

import { useMemo } from 'react';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { useI18n } from '@/i18n';
import { countryName, countryOptions } from '@/lib/country';

/**
 * A searchable country select (0.8.0, ED-86): every ISO 3166-1 country by its name in the reader's language
 * (`Intl.DisplayNames`), typed to filter ("ind", "deutsch" in German). `extra` options go first (a filter's
 * "Not entered"); `clearLabel` adds a clear button (a filter's "any").
 */
export function CountrySelect({
  value,
  onChange,
  extra,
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
    () => [...(extra ?? []), ...countryOptions(locale)],
    [extra, locale],
  );
  const selected =
    options.find((o) => o.value === value)?.label ?? (value ? countryName(value, locale) : '');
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
