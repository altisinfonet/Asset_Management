'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { TimeZoneSelect } from '@/components/time-zone-select';
import { LanguageSelect, RegionalFormatSelect } from '@/components/language-select';
// [ORG-INTL] ED-86
import {
  INTL_POINTERS,
  OrganisationCalendarFields,
  OrganisationCountryField,
  intlOf,
  type OrganisationIntl,
  type OrganisationIntlErrors,
} from '@/components/onboarding/organisation-intl-fields';
import {
  defaultCurrency,
  guideUrl,
  regionalFormatSample,
  suggestedLocale,
} from '@assettracker/schemas';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import { regionalFormatLabel, useLanguages } from '@/lib/languages';
import { countryName } from '@/lib/country';
import { currencyCodes, organisationSettingsApi } from '@/lib/onboarding/api';
import { ORGANISATION_SETTINGS_KEY, useOrganisationSettings } from '@/lib/onboarding/queries';
import { SITE_URL } from '@/lib/site-url';

export type OrganisationFormFields = 'name' | 'currency' | 'both';

/**
 * The organisation's name and/or currency (`GET/PUT /v1/settings/organisation`, `If-Match`). Used by
 * the first two steps of the set-up guide and by Settings > Organisation. The time zone (ED-84) goes
 * with the name: the guide's organisation step and Settings > Organisation. After a save the signed-in
 * person's `me` is read again, so the new name and day show everywhere at once.
 *
 * Since 0.8.2 the fields come in groups (About, Region and time, Defaults for people, Money), each with one short
 * line and an "i" button for the longer explanation, the fields in a two-column grid with one-line hints. The
 * labels say what is the organisation's own and what is only a default each person can change in Account >
 * Preferences.
 */
export function OrganisationForm({
  fields,
  submitLabel,
  onSaved,
  extraActions,
  headingLevel = 3,
}: {
  fields: OrganisationFormFields;
  submitLabel?: string;
  onSaved?: () => void | Promise<void>;
  /** More buttons next to Save (the guide's Skip). */
  extraActions?: ReactNode;
  /** The level of the groups' headings: 3 on Settings > Organisation (under its h2), 4 in a set-up guide step. */
  headingLevel?: 3 | 4;
}) {
  const groupId = useId();
  const { t, language: displayLanguage } = useI18n();
  const { refresh } = useAuth();
  const client = useQueryClient();
  const settings = useOrganisationSettings();
  const loaded = settings.data;
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [timeZone, setTimeZone] = useState('');
  // [LOCALE] ED-87: the organisation's language and regional format (with the time zone)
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
    setLanguage(loaded.value.language ?? 'en');
    setLocale(loaded.value.locale ?? 'en-IN');
    setIntl(intlOf(loaded.value));
  }, [loaded]);

  // [LOCALE] ED-87: a country chosen here suggests its regional format (as it suggests its currency); never applied
  // silently, the Administrator chooses
  const formatSuggestion = useMemo(() => {
    if (!loaded || !intl || intl.country === loaded.value.country) return null;
    const suggested = suggestedLocale(intl.country, language);
    if (!suggested || suggested === locale) return null;
    const sample = regionalFormatSample(suggested);
    const name = regionalFormatLabel(suggested, displayLanguage);
    return {
      locale: suggested,
      name,
      country: countryName(intl.country, displayLanguage),
      label: `${name} (${sample.date}, ${sample.number})`,
    };
  }, [loaded, intl, language, locale, displayLanguage]);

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
          ...(showTimeZone ? { language, locale } : {}),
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
      const byField: {
        name?: string;
        currency?: string;
        timeZone?: string;
        language?: string;
        locale?: string;
      } = {};
      const byIntl: OrganisationIntlErrors = {};
      for (const fe of ui.fieldErrors) {
        if (fe.pointer === '/name') byField.name = fe.message;
        if (fe.pointer === '/base_currency') byField.currency = fe.message;
        if (fe.pointer === '/time_zone') byField.timeZone = fe.message;
        if (fe.pointer === '/language') byField.language = fe.message;
        if (fe.pointer === '/locale') byField.locale = fe.message;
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

  const Heading = headingLevel === 4 ? 'h4' : 'h3';
  const nameField = showName ? (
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
  ) : null;
  const countryField =
    showIntl && intl ? (
      <OrganisationCountryField
        value={intl}
        onChange={setIntl}
        errors={intlErrors}
        {...(showCurrency ? { currency, onUseCurrency: setCurrency } : {})}
        guideCurrency={fields === 'name'}
      />
    ) : null;
  const currencyField = showCurrency ? (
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
        />
      )}
    </Field>
  ) : null;

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-6">
      {formError ? (
        <FormError message={uiErrorText(t, formError)} requestId={formError.requestId} />
      ) : null}
      {showName ? (
        // the guide's step is already about the organisation's details: no "About" heading there
        <FormGroup
          id={`${groupId}-about`}
          heading={fields === 'both' ? t('organisation.about.heading') : undefined}
          as={Heading}
        >
          {nameField}
          {countryField}
        </FormGroup>
      ) : null}
      {showTimeZone ? (
        <FormGroup
          id={`${groupId}-region`}
          heading={t('organisationEdit.region.heading')}
          description={t('organisationEdit.region.description')}
          as={Heading}
          about={
            <InfoTip
              className="-my-1.5"
              label={t('organisationEdit.region.about')}
              data-testid="org-region-about"
            >
              <AboutList
                items={[
                  t('organisationEdit.region.zone'),
                  t('organisationEdit.region.financialYear'),
                  t('organisationEdit.region.personal'),
                ]}
                guide="26-time-zones"
              />
            </InfoTip>
          }
        >
          <Field
            label={t('organisationEdit.timeZone')}
            required
            hint={t('organisationEdit.timeZoneHint')}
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
          {showIntl && intl ? (
            <OrganisationCalendarFields value={intl} onChange={setIntl} errors={intlErrors} />
          ) : null}
        </FormGroup>
      ) : null}
      {showTimeZone ? (
        <FormGroup
          id={`${groupId}-defaults`}
          heading={t('organisationEdit.defaults.heading')}
          description={t('organisationEdit.defaults.description')}
          as={Heading}
          about={
            <InfoTip
              className="-my-1.5"
              label={t('organisationEdit.defaults.about')}
              data-testid="org-defaults-about"
            >
              <AboutList
                items={[t('organisationEdit.defaults.text')]}
                guide="28-language-and-regional-format"
              />
            </InfoTip>
          }
        >
          <Field
            label={t('organisationEdit.language')}
            required
            hint={t('organisationEdit.languageHint')}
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
            label={t('organisationEdit.locale')}
            required
            hint={t('organisationEdit.localeHint')}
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
          {formatSuggestion ? (
            <div data-testid="org-locale-suggestion" className="sm:col-span-2">
              <Banner tone="info">
                <span className="flex flex-wrap items-center gap-2">
                  {t('language.suggestion', {
                    country: formatSuggestion.country,
                    format: formatSuggestion.label,
                  })}
                  <Button size="sm" onClick={() => setLocale(formatSuggestion.locale)}>
                    {t('language.useFormat', { format: formatSuggestion.name })}
                  </Button>
                </span>
              </Banner>
            </div>
          ) : null}
        </FormGroup>
      ) : null}
      {showCurrency ? (
        // the guide's currency step is only this field: no heading there
        <FormGroup
          id={`${groupId}-money`}
          heading={fields === 'both' ? t('organisationEdit.money.heading') : undefined}
          as={Heading}
          about={
            <InfoTip
              className="-my-1.5"
              label={t('organisationEdit.money.about')}
              data-testid="org-money-about"
            >
              <AboutList
                items={[t('organisationEdit.money.text'), t('organisationEdit.money.billing')]}
                guide="12-set-up-your-organisation"
              />
            </InfoTip>
          }
        >
          {currencyField}
        </FormGroup>
      ) : null}
      <div className={cn('flex flex-wrap gap-2', fields === 'both' && 'justify-end')}>
        <Button type="submit" variant="primary" loading={saving}>
          {submitLabel ?? t('organisationEdit.save')}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}

/**
 * One group of the organisation's settings (0.8.2): a heading with one short line and, behind an "i" button, the
 * longer explanation; then its fields in a two-column grid (one column on a phone), every field as wide as the next.
 * Groups after the first are set apart by a line.
 */
function FormGroup({
  id,
  heading,
  description,
  about,
  as: Heading,
  children,
}: {
  id: string;
  heading?: string;
  description?: string;
  about?: ReactNode;
  as: 'h3' | 'h4';
  children: ReactNode;
}) {
  const grid = <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">{children}</div>;
  const className = 'flex flex-col gap-4 border-t border-border pt-6 first:border-t-0 first:pt-0';
  if (!heading) return <div className={className}>{grid}</div>;
  return (
    <section aria-labelledby={id} className={className}>
      <div className="flex flex-col gap-0.5">
        {/* `relative`: the InfoTip's panel opens under this row, from its start edge */}
        <div className="relative flex items-center gap-1">
          <Heading id={id} className="text-base font-semibold text-text">
            {heading}
          </Heading>
          {about}
        </div>
        {description ? <p className="text-sm text-muted">{description}</p> : null}
      </div>
      {grid}
    </section>
  );
}

/** The text behind a group's "i" button, and a link to the user guide that says more (a new tab). */
function AboutList({ items, guide }: { items: string[]; guide: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2">
      {items.map((item) => (
        <p key={item}>{item}</p>
      ))}
      <a
        href={guideUrl(SITE_URL, guide)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-6 items-center gap-1 font-medium text-primary-text underline underline-offset-2"
      >
        {t('organisationEdit.learnMore')} <span className="sr-only">{t('help.guides.newTab')}</span>
        <ExternalLink aria-hidden className="size-4 shrink-0" />
      </a>
    </div>
  );
}
