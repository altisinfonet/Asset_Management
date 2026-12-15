'use client';

import { useMemo } from 'react';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import {
  type Language,
  languageLabel,
  offeredLanguages,
  regionalFormatLabel,
  regionalFormatOptions,
  regionalFormatShortLabel,
} from '@/lib/languages';

/** The value of "Same as the organisation" (a person without a choice of their own: `null` in the API). */
export const SAME_AS_ORGANISATION = '__organisation';

/**
 * A language select (ED-87): the languages the operator switched on, each in its own name ("Deutsch"), "(beta)"
 * while not reviewed. The current value stays listed even if it was switched off since. With `organisationLanguage`
 * the first option is "Same as the organisation (English)".
 */
export function LanguageSelect({
  languages,
  value,
  onChange,
  organisationLanguage,
  id,
  invalid,
  disabled,
  size,
  'aria-describedby': describedBy,
  'aria-label': ariaLabel,
}: {
  languages: readonly Language[];
  value: string;
  onChange: (value: string) => void;
  organisationLanguage?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  size?: 'md' | 'sm';
  'aria-describedby'?: string;
  'aria-label'?: string;
}) {
  const { t } = useI18n();
  const options = useMemo(() => {
    const offered = offeredLanguages(languages);
    const current = languages.find((l) => l.code === value);
    const list = current && !offered.includes(current) ? [...offered, current] : offered;
    const items = list.map((l) => ({ value: l.code, label: languageLabel(l, t('language.beta')) }));
    if (!organisationLanguage) return items;
    const organisation = languages.find((l) => l.code === organisationLanguage);
    return [
      {
        value: SAME_AS_ORGANISATION,
        label: t('language.sameAsOrganisation', {
          name: organisation?.name ?? organisationLanguage,
        }),
      },
      ...items,
    ];
  }, [languages, value, organisationLanguage, t]);
  return (
    <Select
      id={id}
      aria-describedby={describedBy}
      aria-label={ariaLabel}
      options={options}
      value={value}
      invalid={invalid}
      disabled={disabled}
      size={size}
      onValueChange={onChange}
      className="max-w-md"
    />
  );
}

/**
 * A searchable regional format select (ED-87): "English (India)" with a sample ("15/12/2026 · 1,234.50"), named in
 * the language the person reads. With `organisationLocale` the first option is "Organisation: English (US)".
 */
export function RegionalFormatSelect({
  value,
  onChange,
  organisationLocale,
  id,
  invalid,
  disabled,
  'aria-describedby': describedBy,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  organisationLocale?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
}) {
  const { t, language } = useI18n();
  const options = useMemo<ComboboxOption[]>(() => {
    const formats = regionalFormatOptions(language).map((o) => ({
      value: o.value,
      label: o.label,
      description: o.sample,
    }));
    return organisationLocale
      ? [
          {
            value: SAME_AS_ORGANISATION,
            // "Organisation: English (US)": short enough to read in the closed control (0.8.1)
            label: t('language.organisationFormat', {
              name: regionalFormatShortLabel(organisationLocale, language),
            }),
          },
          ...formats,
        ]
      : formats;
  }, [language, organisationLocale, t]);
  const selected =
    value === SAME_AS_ORGANISATION
      ? options[0]?.label
      : value
        ? regionalFormatLabel(value, language)
        : undefined;
  return (
    <Combobox
      id={id}
      options={options}
      value={value || null}
      selectedLabel={selected}
      placeholder={t('language.searchFormats')}
      emptyText={t('language.noFormat')}
      invalid={invalid}
      disabled={disabled}
      aria-describedby={describedBy}
      aria-label={ariaLabel}
      className="max-w-md"
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    />
  );
}
