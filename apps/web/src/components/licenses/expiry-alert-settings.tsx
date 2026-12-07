'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { expiryAlertsApi } from '@/lib/licenses/api';
import { formatLeadDays, parseLeadDays } from '@/lib/licenses/helpers';

type Key = 'license_days' | 'warranty_days';

/**
 * The lead times of the licence expiry and asset warranty alerts (`GET/PUT
 * /v1/settings/expiry-alerts`, M5-LIC-03): read with `catalog:read`, changed with `catalog:manage`
 * (If-Match). Typed as "60, 30, 7".
 */
export function ExpiryAlertSettings() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ['expiry-alert-settings'],
    queryFn: () => expiryAlertsApi.get(),
    retry: false,
  });
  const loaded = settings.data;
  const canManage = can('catalog:manage');
  const [values, setValues] = useState<Record<Key, string>>({
    license_days: '',
    warranty_days: '',
  });
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loaded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form starts from what the server has
    setValues({
      license_days: formatLeadDays(loaded.value.license_days),
      warranty_days: formatLeadDays(loaded.value.warranty_days),
    });
  }, [loaded]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const license = parseLeadDays(values.license_days);
    const warranty = parseLeadDays(values.warranty_days);
    const next: Partial<Record<Key, string>> = {};
    if (!license) next.license_days = t('expiryAlerts.invalid');
    if (!warranty) next.warranty_days = t('expiryAlerts.invalid');
    setErrors(next);
    if (!license || !warranty) return;
    setSaving(true);
    setFormError(null);
    try {
      await expiryAlertsApi.put({ license_days: license, warranty_days: warranty }, loaded?.etag);
      await client.invalidateQueries({ queryKey: ['expiry-alert-settings'] });
      toast({ variant: 'success', title: t('expiryAlerts.saved') });
    } catch (err) {
      const ui = getApi().toUiError(err);
      const byField: Partial<Record<Key, string>> = {};
      for (const fe of ui.fieldErrors) {
        const key = fe.pointer.replace(/^\//, '');
        if (key === 'license_days' || key === 'warranty_days') byField[key] = fe.message;
      }
      setErrors(byField);
      setFormError(Object.keys(byField).length > 0 ? null : ui);
    } finally {
      setSaving(false);
    }
  };

  const field = (key: Key, label: string) => (
    <Field label={label} hint={t('expiryAlerts.hint')} error={errors[key]}>
      {(control) => (
        <Input
          {...control}
          inputMode="numeric"
          value={values[key]}
          readOnly={!canManage}
          invalid={!!errors[key]}
          onChange={(event) => setValues({ ...values, [key]: event.target.value })}
        />
      )}
    </Field>
  );

  return (
    <section
      aria-labelledby="expiry-alerts"
      className="flex max-w-2xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div>
        <h2 id="expiry-alerts" className="text-lg font-semibold text-text">
          {t('expiryAlerts.heading')}
        </h2>
        <p className="text-base text-muted">{t('expiryAlerts.description')}</p>
      </div>
      {settings.isError ? (
        <Banner tone="danger">{t('expiryAlerts.loadFailed')}</Banner>
      ) : settings.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
          {formError ? (
            <FormError message={uiErrorText(t, formError)} requestId={formError.requestId} />
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {field('license_days', t('expiryAlerts.licenseDays'))}
            {field('warranty_days', t('expiryAlerts.warrantyDays'))}
          </div>
          {canManage ? (
            <div>
              <Button type="submit" variant="primary" loading={saving}>
                {t('expiryAlerts.save')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted">{t('expiryAlerts.readOnly')}</p>
          )}
        </form>
      )}
    </section>
  );
}
