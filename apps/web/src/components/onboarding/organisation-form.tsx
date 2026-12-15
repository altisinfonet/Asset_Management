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
import { LanguageSelect, RegionalFormatSelect } from '@/components/language-select';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { useLanguages } from '@/lib/languages';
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
  const { t, language: displayLanguage } = useI18n();
  const { refresh } = useAuth();
  const client = useQueryClient();
  const settings = useOrganisationSettings();
  const loaded = settings.data;
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [timeZone, setTimeZone] = useState('');
  // [LOCALE] ED-86: the organisation's language and regional format (with the time zone)
  const languages = useLanguages();
  const [language, setLanguage] = useState('en');
  const [locale, setLocale] = useState('en-IN');
  const [errors, setErrors] = useState<{
    name?: string;
    currency?: string;
    timeZone?: string;
    language?: string;
    locale?: string;
  }>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loaded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form starts from what the server has
    setName(loaded.value.name);
    setCurrency(loaded.value.base_currency);
    setTimeZone(loaded.value.time_zone);
    setLanguage(loaded.value.language ?? 'en');
    setLocale(loaded.value.locale ?? 'en-IN');
  }, [loaded]);

  const options = useMemo(() => {
    let names: Intl.DisplayNames | undefined;
    try {
      names = new Intl.DisplayNames([displayLanguage], { type: 'currency' });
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
  }, [displayLanguage, loaded]);

  const showName = fields !== 'currency';
  const showCurrency = fields !== 'name';
  const showTimeZone = fields !== 'currency';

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
          base_currency: showCurrency ? currency : loaded.value.base_currency,
          ...(showTimeZone && timeZone ? { time_zone: timeZone } : {}),
          ...(showTimeZone ? { language, locale } : {}),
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
      const byField: {
        name?: string;
        currency?: string;
        timeZone?: string;
        language?: string;
        locale?: string;
      } = {};
      for (const fe of ui.fieldErrors) {
        if (fe.pointer === '/name') byField.name = fe.message;
        if (fe.pointer === '/base_currency') byField.currency = fe.message;
        if (fe.pointer === '/time_zone') byField.timeZone = fe.message;
        if (fe.pointer === '/language') byField.language = fe.message;
        if (fe.pointer === '/locale') byField.locale = fe.message;
      }
      setErrors(byField);
      setFormError(
        Object.keys(byField).length === ui.fieldErrors.length && ui.fieldErrors.length > 0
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
      {showTimeZone ? (
        <>
          <Field
            label={t('language.label')}
            required
            hint={t('language.organisationLanguageHint')}
            error={errors.language}
          >
            {(control) => (
              <div data-testid="org-language">
                <LanguageSelect
                  id={control.id}
                  aria-describedby={control['aria-describedby']}
                  languages={languages}
                  value={language}
                  invalid={!!errors.language}
                  onChange={setLanguage}
                />
              </div>
            )}
          </Field>
          <Field
            label={t('language.regionalFormat')}
            required
            hint={t('language.organisationLocaleHint')}
            error={errors.locale}
          >
            {(control) => (
              <div data-testid="org-locale">
                <RegionalFormatSelect
                  id={control.id}
                  aria-describedby={control['aria-describedby']}
                  value={locale}
                  invalid={!!errors.locale}
                  onChange={setLocale}
                />
              </div>
            )}
          </Field>
        </>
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
