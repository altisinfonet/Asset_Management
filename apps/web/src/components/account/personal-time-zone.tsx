'use client';

import { useState, type FormEvent } from 'react';
import { ORGANISATION_ZONE, TimeZoneSelect } from '@/components/time-zone-select';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import { sessionZones } from '@/lib/time-zone';

/**
 * Account: the person's own time zone (ED-84, `PATCH /v1/auth/me`). "Same as the organisation (zone)" stores
 * `null`; any other zone is the one times are shown in, in the app and in the mails to them. The answer is the new
 * `Me`, so every time on the page changes at once.
 */
export function PersonalTimeZone() {
  const { me } = useAuth();
  if (!me || me.auth.method === 'support') return null;
  // a new session (or a change from elsewhere) starts the form again from what the server has
  return <PersonalTimeZoneForm key={`${me.user.id}:${me.user.timezone ?? ''}`} />;
}

function PersonalTimeZoneForm() {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { me, setMe } = useAuth();
  const zones = sessionZones(me);
  const [value, setValue] = useState(zones.personal ?? ORGANISATION_ZONE);
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      const next = await authApi.updateMe({
        timezone: value === ORGANISATION_ZONE ? null : value,
      });
      setMe(next);
      toast({ variant: 'success', title: t('timeZone.account.saved') });
    } catch (err) {
      const ui = toUiError(err);
      setError(
        ui.fieldErrors.find((fe) => fe.pointer === '/timezone')?.message ??
          t('timeZone.account.saveFailed'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="account-time-zone"
      className="rounded-lg border border-border bg-surface p-4"
      data-testid="account-time-zone"
    >
      <h2 id="account-time-zone" className="text-lg font-semibold">
        {t('timeZone.account.heading')}
      </h2>
      <p className="mt-1 mb-3 text-base text-muted">{t('timeZone.account.description')}</p>
      <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3">
        <Field label={t('timeZone.label')} required error={error}>
          {(control) => (
            <TimeZoneSelect
              id={control.id}
              aria-describedby={control['aria-describedby']}
              value={value}
              organisationZone={zones.organisation}
              invalid={!!error}
              onChange={setValue}
            />
          )}
        </Field>
        <p className="text-sm text-muted" data-testid="account-time-zone-now">
          {t('timeZone.account.current', { zone: zones.effective })} {formatDateTime(new Date())}
        </p>
        <div>
          <Button type="submit" variant="primary" loading={saving}>
            {t('timeZone.account.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}
