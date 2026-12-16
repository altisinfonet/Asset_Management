'use client';

import {
  WEEKDAYS,
  defaultCurrency,
  defaultFinancialYearStartMonth,
  defaultFirstDayOfWeek,
} from '@assettracker/schemas';
import { useState } from 'react';
import { CountrySelect } from '@/components/country-select';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { countryName, monthName, weekdayName } from '@/lib/country';

/** The organisation's country and what follows from it (0.8.0, ED-86), as Settings > Organisation edits them. */
export interface OrganisationIntl {
  country: string;
  first_day_of_week: number;
  financial_year_start_month: number;
}

export type OrganisationIntlErrors = Partial<Record<keyof OrganisationIntl, string>>;

/** The members of `GET /v1/settings/organisation` this form edits. */
export function intlOf(value: OrganisationIntl): OrganisationIntl {
  return {
    country: value.country,
    first_day_of_week: value.first_day_of_week,
    financial_year_start_month: value.financial_year_start_month,
  };
}

/** The API members a field error may point at, and the form's key for each. */
export const INTL_POINTERS: Record<string, keyof OrganisationIntl> = {
  '/country': 'country',
  '/first_day_of_week': 'first_day_of_week',
  '/financial_year_start_month': 'financial_year_start_month',
};

/**
 * The organisation's country (0.8.0, ED-86): the set-up guide's first step and Settings > Organisation. Choosing
 * another country sets the first day of the week and the financial year (`OrganisationCalendarFields`, in the
 * "Region and time" group since 0.8.2) to that country's usual values at once, and says so; nothing is saved until
 * the form is. With the currency on the same form (`currency`), it offers the country's currency with one button; in
 * the guide (`guideCurrency`), it says the next step will suggest it. Renders two cells of the form's two-column grid:
 * the field, and the suggestion across both columns.
 */
export function OrganisationCountryField({
  value,
  onChange,
  errors,
  currency,
  onUseCurrency,
  guideCurrency = false,
}: {
  value: OrganisationIntl;
  onChange: (next: OrganisationIntl) => void;
  errors: OrganisationIntlErrors;
  /** The currency chosen on the same form, when it shows one. */
  currency?: string;
  onUseCurrency?: (currency: string) => void;
  /** The set-up guide: the currency is the next step. */
  guideCurrency?: boolean;
}) {
  // ED-87: names of countries in the language the person reads
  const { t, language: locale } = useI18n();
  const [changedTo, setChangedTo] = useState<string | null>(null);

  const chooseCountry = (country: string) => {
    if (!country || country === value.country) return;
    onChange({
      country,
      first_day_of_week: defaultFirstDayOfWeek(country),
      financial_year_start_month: defaultFinancialYearStartMonth(country),
    });
    setChangedTo(country);
  };

  const name = changedTo ? countryName(changedTo, locale) : '';
  const usual = changedTo ? defaultCurrency(changedTo) : null;

  return (
    <>
      <Field
        label={t('orgIntl.country.label')}
        required
        hint={t('orgIntl.country.hint')}
        error={errors.country}
      >
        {(control) => (
          <CountrySelect
            id={control.id}
            aria-describedby={control['aria-describedby']}
            aria-required={control['aria-required']}
            value={value.country}
            invalid={!!errors.country}
            onChange={chooseCountry}
            className="w-full"
            data-testid="org-country"
          />
        )}
      </Field>
      {changedTo ? (
        <div data-testid="org-country-suggestion" className="sm:col-span-2">
          <Banner tone="info">
            <span className="flex flex-col gap-2">
              <span>{t('orgIntl.suggestion.changed', { country: name })}</span>
              {currency !== undefined && usual && usual !== currency ? (
                <span className="flex flex-wrap items-center gap-2">
                  {t('orgIntl.suggestion.currency', { country: name, currency: usual })}
                  <Button
                    size="sm"
                    onClick={() => onUseCurrency?.(usual)}
                    data-testid="org-use-currency"
                  >
                    {t('orgIntl.suggestion.useCurrency', { currency: usual })}
                  </Button>
                </span>
              ) : null}
              {guideCurrency && usual ? (
                <span>
                  {t('orgIntl.suggestion.guideCurrency', { country: name, currency: usual })}
                </span>
              ) : null}
            </span>
          </Banner>
        </div>
      ) : null}
    </>
  );
}

/**
 * The first day of the week and the month the financial year starts in (0.8.0, ED-86): two cells of the form's
 * two-column grid, in the "Region and time" group (0.8.2). The country above sets both to its usual values.
 */
export function OrganisationCalendarFields({
  value,
  onChange,
  errors,
}: {
  value: OrganisationIntl;
  onChange: (next: OrganisationIntl) => void;
  errors: OrganisationIntlErrors;
}) {
  // ED-87: names of days and months in the language the person reads
  const { t, language: locale } = useI18n();
  const days = WEEKDAYS.map((d) => ({ value: String(d), label: weekdayName(d, locale) }));
  const months = Array.from({ length: 12 }, (_, i) => {
    const start = i + 1;
    const end = ((start + 10) % 12) + 1;
    return {
      value: String(start),
      label: t('orgIntl.financialYear.value', {
        month: monthName(start, locale),
        endMonth: monthName(end, locale),
      }),
    };
  });

  return (
    <>
      <Field
        label={t('orgIntl.weekStart.label')}
        required
        hint={t('orgIntl.weekStart.hint')}
        error={errors.first_day_of_week}
      >
        {(control) => (
          <div data-testid="org-week-start">
            <Select
              id={control.id}
              aria-describedby={control['aria-describedby']}
              aria-required={control['aria-required']}
              options={days}
              value={String(value.first_day_of_week)}
              invalid={!!errors.first_day_of_week}
              onValueChange={(v) => onChange({ ...value, first_day_of_week: Number(v) })}
            />
          </div>
        )}
      </Field>
      <Field
        label={t('orgIntl.financialYear.label')}
        required
        hint={t('orgIntl.financialYear.hint')}
        error={errors.financial_year_start_month}
      >
        {(control) => (
          <div data-testid="org-financial-year">
            <Select
              id={control.id}
              aria-describedby={control['aria-describedby']}
              aria-required={control['aria-required']}
              options={months}
              value={String(value.financial_year_start_month)}
              invalid={!!errors.financial_year_start_month}
              onValueChange={(v) => onChange({ ...value, financial_year_start_month: Number(v) })}
            />
          </div>
        )}
      </Field>
    </>
  );
}
