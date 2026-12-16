'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { SectionHeader } from '@/components/registry/section-header';
import { OrganisationForm } from '@/components/onboarding/organisation-form';
import { ExpiryAlertSettings } from '@/components/licenses/expiry-alert-settings';
import { CustodyDefaults } from '@/components/settings/custody-defaults';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { countryName, monthName, weekdayName } from '@/lib/country';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { filesSettingsApi } from '@/lib/files/api';
import { routes } from '@/lib/routes';

const MB = 1024 * 1024;

/**
 * Settings > Organisation (v0.2.8): what the API exposes about the organisation. The name, plan and
 * currency come from `GET /v1/auth/me`; an organisation-wide Administrator (`organisation:manage`)
 * changes the name and currency here (`PUT /v1/settings/organisation`, M4-TOPS-03). The check-out defaults
 * (`GET/PUT /v1/settings/custody`, also on the loaner pools page) and the file settings
 * (`GET/PUT /v1/settings/files`) need `catalog:read` to see and `catalog:manage` to change.
 */
export function OrganisationScreen() {
  const { t } = useI18n();
  const { me, can } = useAuth();
  const tenant = me?.tenant;
  const toastSaved = useToast().toast;
  const canEdit = can('organisation:manage');

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={t('organisation.title')}
        description={t('organisation.description')}
        section="organisation"
      />
      {/* 0.8.2: one card of groups (About, Region and time, Defaults for people, Money), the plan and the data
          export link in its footer */}
      <div
        data-testid="org-settings-card"
        className="flex max-w-2xl flex-col gap-6 rounded-lg border border-border bg-surface p-4"
      >
        {canEdit ? (
          <OrganisationForm
            fields="both"
            onSaved={() => {
              toastSaved({ variant: 'success', title: t('organisationEdit.saved') });
            }}
          />
        ) : (
          <ReadOnlyAbout />
        )}
        {canEdit ? (
          <div className="flex flex-col gap-1 border-t border-border pt-4 text-sm text-muted">
            {tenant?.plan ? (
              <p>
                {t('organisation.about.plan')}: {tenant.plan}
              </p>
            ) : null}
            <p data-testid="org-data-export">
              {t('dataExport.organisationLink')}{' '}
              <Link
                href={routes.settings('data-export')}
                className="font-medium text-primary-text underline underline-offset-2"
              >
                {t('dataExport.organisationLinkAction')}
              </Link>
            </p>
          </div>
        ) : null}
      </div>
      {can('catalog:read') ? (
        <>
          <CustodyDefaults
            heading={t('organisation.custody.heading')}
            description={t('organisation.custody.description')}
          />
          <FileSettings />
          <ExpiryAlertSettings />
        </>
      ) : null}
    </div>
  );
}

/**
 * The organisation's settings for people who cannot change them, in the groups of the form (0.8.2): About, Region
 * and time, Money.
 */
function ReadOnlyAbout() {
  const { t, locale } = useI18n();
  const { me } = useAuth();
  const tenant = me?.tenant;
  return (
    <>
      <ReadOnlyGroup id="org-about" heading={t('organisation.about.heading')}>
        <dt className="text-sm text-muted">{t('organisation.about.name')}</dt>
        <dd className="text-base text-text" data-testid="org-name">
          {tenant?.name ?? ''}
        </dd>
        {tenant?.plan ? (
          <>
            <dt className="text-sm text-muted">{t('organisation.about.plan')}</dt>
            <dd className="text-base text-text">{tenant.plan}</dd>
          </>
        ) : null}
        {/* [ORG-INTL] ED-86 */}
        {tenant?.country ? (
          <>
            <dt className="text-sm text-muted">{t('orgIntl.readOnly.country')}</dt>
            <dd className="text-base text-text" data-testid="org-country-value">
              {countryName(tenant.country, locale)}
            </dd>
          </>
        ) : null}
      </ReadOnlyGroup>
      <ReadOnlyGroup
        id="org-region"
        heading={t('organisationEdit.region.heading')}
        description={t('organisationEdit.region.description')}
      >
        <dt className="text-sm text-muted">{t('organisationEdit.timeZone')}</dt>
        <dd className="text-base text-text">
          <span data-testid="org-time-zone-value">{tenant?.time_zone ?? ''}</span>
          <span className="block text-sm text-muted">{t('organisationEdit.timeZoneHint')}</span>
        </dd>
        {tenant?.country ? (
          <>
            <dt className="text-sm text-muted">{t('orgIntl.readOnly.weekStart')}</dt>
            <dd className="text-base text-text">{weekdayName(tenant.first_day_of_week, locale)}</dd>
            <dt className="text-sm text-muted">{t('orgIntl.readOnly.financialYear')}</dt>
            <dd className="text-base text-text">
              {t('orgIntl.financialYear.value', {
                month: monthName(tenant.financial_year_start_month, locale),
                endMonth: monthName(((tenant.financial_year_start_month + 10) % 12) + 1, locale),
              })}
            </dd>
          </>
        ) : null}
      </ReadOnlyGroup>
      <ReadOnlyGroup id="org-money" heading={t('organisationEdit.money.heading')}>
        <dt className="text-sm text-muted">{t('organisation.about.currency')}</dt>
        <dd className="text-base text-text">
          <span className="font-tag" data-testid="org-currency">
            {tenant?.base_currency ?? ''}
          </span>
          <span className="block text-sm text-muted">{t('organisation.about.currencyHint')}</span>
        </dd>
      </ReadOnlyGroup>
      <p className="text-sm text-muted">{t('organisation.about.editHint')}</p>
    </>
  );
}

/** A group of the read-only settings: a heading (and one short line), then label and value pairs. */
function ReadOnlyGroup({
  id,
  heading,
  description,
  children,
}: {
  id: string;
  heading: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-border pt-6 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-col gap-0.5">
        <h3 id={id} className="text-base font-semibold text-text">
          {heading}
        </h3>
        {description ? <p className="text-sm text-muted">{description}</p> : null}
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[minmax(10rem,max-content)_1fr]">
        {children}
      </dl>
    </section>
  );
}

/** Upload cap override (in whole MB, never above the plan) and EXIF stripping of photos. */
function FileSettings() {
  const { t, formatNumber } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const canManage = can('catalog:manage');
  const settings = useQuery({
    queryKey: ['files-settings', 'versioned'],
    queryFn: () => filesSettingsApi.read(),
    retry: false,
  });
  const loaded = settings.data;
  const [cap, setCap] = useState('');
  const [strip, setStrip] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<UiError | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loaded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form starts from what the server has
    setCap(
      loaded.value.max_upload_bytes === null
        ? ''
        : String(Math.floor(loaded.value.max_upload_bytes / MB)),
    );
    setStrip(loaded.value.strip_exif_original);
  }, [loaded]);

  const tierMb = loaded ? Math.floor((loaded.value.tier_max_upload_bytes ?? 0) / MB) : 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const text = cap.trim();
    const n = Number(text);
    if (text !== '' && !(Number.isInteger(n) && n >= 1 && n <= tierMb)) {
      setError(t('organisation.files.capInvalid', { max: tierMb }));
      return;
    }
    setError(undefined);
    setSaving(true);
    setFormError(null);
    try {
      await filesSettingsApi.put(
        { strip_exif_original: strip, max_upload_bytes: text === '' ? null : n * MB },
        loaded?.etag,
      );
      await client.invalidateQueries({ queryKey: ['files-settings'] });
      toast({ variant: 'success', title: t('organisation.files.saved') });
    } catch (err) {
      const ui = getApi().toUiError(err);
      const capError = ui.fieldErrors.find((fe) => fe.pointer === '/max_upload_bytes');
      if (capError) setError(capError.message);
      setFormError(capError && ui.fieldErrors.length === 1 ? null : ui);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="org-files"
      className="flex max-w-2xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div>
        <h2 id="org-files" className="text-lg font-semibold text-text">
          {t('organisation.files.heading')}
        </h2>
        <p className="text-base text-muted">{t('organisation.files.description')}</p>
      </div>
      {settings.isError ? (
        <Banner tone="danger">{t('organisation.files.loadFailed')}</Banner>
      ) : !loaded ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
          {formError ? (
            <FormError message={uiErrorText(t, formError)} requestId={formError.requestId} />
          ) : null}
          <Field
            label={t('organisation.files.cap')}
            hint={t('organisation.files.capHint', {
              max: formatNumber(tierMb, { style: 'unit', unit: 'megabyte', unitDisplay: 'short' }),
            })}
            error={error}
          >
            {(control) => (
              <Input
                {...control}
                type="number"
                min={1}
                max={tierMb}
                inputMode="numeric"
                className="max-w-40"
                value={cap}
                readOnly={!canManage}
                invalid={!!error}
                onChange={(event) => setCap(event.target.value)}
              />
            )}
          </Field>
          <p className="text-sm text-muted" data-testid="org-effective-cap">
            {t('organisation.files.effective', {
              size: formatNumber(Math.floor((loaded.value.effective_max_upload_bytes ?? 0) / MB), {
                style: 'unit',
                unit: 'megabyte',
                unitDisplay: 'short',
              }),
            })}
          </p>
          <Checkbox
            label={t('organisation.files.stripExif')}
            checked={strip}
            disabled={!canManage}
            onCheckedChange={(v) => setStrip(v === true)}
          />
          {canManage ? (
            <div>
              <Button type="submit" variant="primary" loading={saving}>
                {t('organisation.files.save')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted">{t('organisation.files.readOnly')}</p>
          )}
        </form>
      )}
    </section>
  );
}
