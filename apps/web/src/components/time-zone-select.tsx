'use client';

import { useMemo } from 'react';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { useT } from '@/i18n';
import { timeZoneOptions } from '@/lib/time-zone';

/** The value of "Same as the organisation" (a person without a zone of their own: `null` in the API). */
export const ORGANISATION_ZONE = '__organisation';

/**
 * A searchable time zone select (ED-84): every zone of the shared list as `(UTC+05:30) Asia/Kolkata`, typed to
 * filter ("kolk", "+05:30", "london"). With `organisationZone` the first option is "Same as the organisation
 * (Asia/Kolkata)", whose value is {@link ORGANISATION_ZONE}.
 */
export function TimeZoneSelect({
  value,
  onChange,
  organisationZone,
  id,
  invalid,
  disabled,
  'aria-describedby': describedBy,
  'aria-required': ariaRequired,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Adds "Same as the organisation (zone)" first. */
  organisationZone?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  'aria-label'?: string;
}) {
  const t = useT();
  const options = useMemo<ComboboxOption[]>(() => {
    const zones = timeZoneOptions();
    return organisationZone
      ? [
          {
            value: ORGANISATION_ZONE,
            label: t('timeZone.account.sameAsOrganisation', { zone: organisationZone }),
          },
          ...zones,
        ]
      : zones;
  }, [organisationZone, t]);
  return (
    <Combobox
      id={id}
      options={options}
      value={value || null}
      selectedLabel={value}
      placeholder={t('timeZone.placeholder')}
      emptyText={t('timeZone.empty')}
      invalid={invalid}
      disabled={disabled}
      aria-describedby={describedBy}
      aria-required={ariaRequired}
      aria-label={ariaLabel}
      className="max-w-md"
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    />
  );
}
