'use client';

import { regionalFormatSample } from '@assettracker/schemas';
import { useState, type FormEvent } from 'react';
import {
  LanguageSelect,
  RegionalFormatSelect,
  SAME_AS_ORGANISATION,
} from '@/components/language-select';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import { offeredLanguages, sessionRegional, useLanguages } from '@/lib/languages';

/**
 * Account: the person's own language and regional format (ED-86, `PATCH /v1/auth/me`), like their own time zone
 * (ED-84). "Same as the organisation (...)" stores `null`. The answer is the new `Me`, so the app changes at once.
 */
export function PersonalLanguage() {
  const { me } = useAuth();
  if (!me || me.auth.method === 'support') return null;
  const own = sessionRegional(me);
  // a new session (or a change from elsewhere) starts the form again from what the server has
  return (
    <PersonalLanguageForm
      key={`${me.user.id}:${own.personalLanguage ?? ''}:${own.personalLocale ?? ''}`}
    />
  );
}

function PersonalLanguageForm() {
  const { t } = useI18n();
  const { toast } = useToast();
  const { me, setMe } = useAuth();
  const languages = useLanguages();
  const regional = sessionRegional(me!);
  const [language, setLanguage] = useState(regional.personalLanguage ?? SAME_AS_ORGANISATION);
  const [locale, setLocale] = useState(regional.personalLocale ?? SAME_AS_ORGANISATION);
  const [errors, setErrors] = useState<{ language?: string; locale?: string; form?: string }>({});
  const [saving, setSaving] = useState(false);
  const sample = regionalFormatSample(regional.locale);
  const onlyEnglish = offeredLanguages(languages).length <= 1;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const next = await authApi.updateMe({
        language: language === SAME_AS_ORGANISATION ? null : language,
        locale: locale === SAME_AS_ORGANISATION ? null : locale,
      });
      setMe(next);
      toast({ variant: 'success', title: t('language.account.saved') });
    } catch (err) {
      const ui = toUiError(err);
      const byField = {
        language: ui.fieldErrors.find((fe) => fe.pointer === '/language')?.message,
        locale: ui.fieldErrors.find((fe) => fe.pointer === '/locale')?.message,
      };
      setErrors({
        ...byField,
        ...(byField.language || byField.locale ? {} : { form: t('language.account.saveFailed') }),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="account-language"
      className="rounded-lg border border-border bg-surface p-4"
      data-testid="account-language"
    >
      <h2 id="account-language" className="text-lg font-semibold">
        {t('language.account.heading')}
      </h2>
      <p className="mt-1 mb-3 text-base text-muted">{t('language.account.description')}</p>
      <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3">
        <Field
          label={t('language.label')}
          required
          hint={onlyEnglish ? t('language.onlyEnglish') : undefined}
          error={errors.language}
        >
          {(control) => (
            <LanguageSelect
              id={control.id}
              aria-describedby={control['aria-describedby']}
              languages={languages}
              value={language}
              organisationLanguage={regional.organisationLanguage}
              invalid={!!errors.language}
              onChange={setLanguage}
            />
          )}
        </Field>
        <Field label={t('language.regionalFormat')} required error={errors.locale}>
          {(control) => (
            <RegionalFormatSelect
              id={control.id}
              aria-describedby={control['aria-describedby']}
              value={locale}
              organisationLocale={regional.organisationLocale}
              invalid={!!errors.locale}
              onChange={setLocale}
            />
          )}
        </Field>
        <p className="text-sm text-muted" data-testid="account-language-now">
          {t('language.account.current', { date: sample.date, number: sample.number })}
        </p>
        {errors.form ? (
          <p role="alert" className="text-sm text-danger-text">
            {errors.form}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant="primary" loading={saving}>
            {t('language.account.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}
