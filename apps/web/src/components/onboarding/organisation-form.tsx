'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TimeZoneSelect } from '@/components/time-zone-select';
// [ORG-INTL] ED-86
import {
  INTL_POINTERS,
  OrganisationIntlFields,
  intlOf,
  type OrganisationIntl,
  type OrganisationIntlErrors,
} from '@/components/onboarding/organisation-intl-fields';
import { defaultCurrency } from '@assettracker/schemas';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { currencyCodes, organisationSettingsApi } from '@/lib/onboarding/api';
import { ORGANISATION_SETTINGS_KEY, useOrganisationSettings } from '@/lib/onboarding/queries';

export type OrganisationFormFields = 'name' | 'currency' | 'both';

/**
 * The organisation's name and/or currency (`GET/PUT /v1/settings/organisation`, `If-Match`). Used by
 * the first two steps of the set-up guide and by Settings > Organisation. The time zone (ED-84) goes
 * with the name: the guide's organisation step and Settings > Organisation. After a save the signed-in
 * person's `me` is read again, so the new name and day show everywhere at once.
 */
export function OrganisationForm({
  fields,
  submitLabel,
  onSaved,
  extraActions,
}: {
  fields: OrganisationFormFields;
  submitLabel?: string;
  onSaved?: () => void | Promise<void>;
  /** More buttons next to Save (the guide's Skip). */
  extraActions?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const { refresh } = useAuth();
  const client = useQueryClient();
  const settings = useOrganisationSettings();
  const loaded = settings.data;
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [timeZone, setTimeZone] = useState('');
  const [errors, setErrors] = useState<{ name?: string; currency?: string; timeZone?: string }>({});
  // [ORG-INTL] the country, first day of the week and financial year start (ED-86)
  const [intl, setIntl] = useState<OrganisationIntl | null>(null);
  const [intlErrors, setIntlErrors] = useState<OrganisationIntlErrors>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loaded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form starts from what the server has
    setName(loaded.value.name);
    setCurrency(loaded.value.base_currency);
    setTimeZone(loaded.value.time_zone);
    setIntl(intlOf(loaded.value));
  }, [loaded]);

  const options = useMemo(() => {
    let names: Intl.DisplayNames | undefined;
    try {
      names = new Intl.DisplayNames([locale], { type: 'currency' });
    } catch {
      names = undefined;
    }
    const codes = currencyCodes();
    if (loaded && !codes.includes(loaded.value.base_currency))
      codes.push(loaded.value.base_currency);
    return codes.map((code) => {
      const label = names?.of(code);
      return { value: code, label: label && label !== code ? `${code} - ${label}` : code };
    });
  }, [locale, loaded]);

  const showName = fields !== 'currency';
  const showCurrency = fields !== 'name';
  const showTimeZone = fields !== 'currency';
  // [ORG-INTL] with the name: the guide's first step and Settings > Organisation
  const showIntl = fields !== 'currency';
  // the guide's first step: a new country also proposes its currency for the next step
  const countryChanged = !!intl && !!loaded && intl.country !== loaded.value.country;
  const guideCurrency =
    fields === 'name' && countryChanged && intl ? defaultCurrency(intl.country) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!loaded) return;
    const trimmed = name.trim();
    const next: { name?: string } = {};
    if (showName && trimmed === '') next.name = t('organisationEdit.nameRequired');
    else if (showName && trimmed.length > 200) next.name = t('organisationEdit.nameTooLong');
    setErrors(next);
    if (next.name) return;
    setSaving(true);
    setFormError(null);
    try {
      await organisationSettingsApi.put(
        {
          name: showName ? trimmed : loaded.value.name,
          base_currency: showCurrency ? currency : (guideCurrency ?? loaded.value.base_currency),
          ...(showTimeZone && timeZone ? { time_zone: timeZone } : {}),
          ...(showIntl && intl ? intl : {}),
        },
        loaded.etag,
      );
      await client.invalidateQueries({ queryKey: ORGANISATION_SETTINGS_KEY });
      await refresh();
      await onSaved?.();
    } catch (err) {
      const ui = getApi().toUiError(err);
      if (ui.status === 412) {
        await client.invalidateQueries({ queryKey: ORGANISATION_SETTINGS_KEY });
        setFormError({ ...ui, detail: t('organisationEdit.changedElsewhere') });
        return;
      }
      const byField: { name?: string; currency?: string; timeZone?: string } = {};
      const byIntl: OrganisationIntlErrors = {};
      for (const fe of ui.fieldErrors) {
        if (fe.pointer === '/name') byField.name = fe.message;
        if (fe.pointer === '/base_currency') byField.currency = fe.message;
        if (fe.pointer === '/time_zone') byField.timeZone = fe.message;
        const intlKey = INTL_POINTERS[fe.pointer];
        if (intlKey) byIntl[intlKey] = fe.message;
      }
      setErrors(byField);
      setIntlErrors(byIntl);
      setFormError(
        Object.keys(byField).length + Object.keys(byIntl).length === ui.fieldErrors.length &&
          ui.fieldErrors.length > 0
          ? null
          : ui,
      );
    } finally {
      setSaving(false);
    }
  };

  if (settings.isError) return <Banner tone="danger">{t('organisationEdit.loadFailed')}</Banner>;
  if (!loaded) return <Skeleton className="h-24 w-full" />;

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
      {formError ? (
        <FormError message={uiErrorText(t, formError)} requestId={formError.requestId} />
      ) : null}
      {showName ? (
        <Field label={t('organisationEdit.name')} required error={errors.name}>
          {(control) => (
            <Input
              {...control}
              value={name}
              maxLength={200}
              autoComplete="organization"
              data-testid="org-name-input"
              invalid={!!errors.name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
      ) : null}
      {showCurrency ? (
        <Field
          label={t('organisationEdit.currency')}
          required
          hint={t('organisationEdit.currencyHint')}
          error={errors.currency}
        >
          {(control) => (
            <Select
              id={control.id}
              aria-describedby={control['aria-describedby']}
              aria-required={control['aria-required']}
              options={options}
              value={currency}
              invalid={!!errors.currency}
              onValueChange={setCurrency}
              className="max-w-md"
            />
          )}
        </Field>
      ) : null}
      {showTimeZone ? (
        <Field
          label={t('timeZone.label')}
          required
          hint={t('timeZone.organisationHint')}
          error={errors.timeZone}
        >
          {(control) => (
            <div data-testid="org-time-zone">
              <TimeZoneSelect
                id={control.id}
                aria-describedby={control['aria-describedby']}
                aria-required={control['aria-required']}
                value={timeZone}
                invalid={!!errors.timeZone}
                onChange={setTimeZone}
              />
            </div>
          )}
        </Field>
      ) : null}
      {showIntl && intl ? (
        <OrganisationIntlFields
          value={intl}
          onChange={setIntl}
          errors={intlErrors}
          {...(showCurrency ? { currency, onUseCurrency: setCurrency } : {})}
          guideCurrency={fields === 'name'}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={saving}>
          {submitLabel ?? t('organisationEdit.save')}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}
