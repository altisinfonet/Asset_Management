'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { AUDIT_RETENTION_PERMISSION, auditApi } from '@/lib/audit/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { PLAN_MANAGE, PLAN_PAGE } from '@/lib/plan/api';

export const AUDIT_SETTINGS_KEY = ['audit-log', 'settings'] as const;
/** The retention choices, in months; the longest the service offers is added as "N months (the longest)". */
export const RETENTION_CHOICES = [1, 3, 6, 12, 24, 36] as const;
const MAX = 'max';

/**
 * How long the organisation keeps its audit log (M5-AUD-02): everybody who reads the log sees it;
 * an organisation-wide Administrator changes it. A shorter period asks first, because the daily
 * clean-up then removes the older entries for good (the removal itself is recorded in the log).
 */
export function AuditRetention() {
  const { t, formatDate } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const editable = can(AUDIT_RETENTION_PERMISSION);
  const settings = useQuery({ queryKey: AUDIT_SETTINGS_KEY, queryFn: () => auditApi.settings() });
  const [choice, setChoice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const save = useMutation({
    mutationFn: (months: number | null) => auditApi.putSettings(months, settings.data?.etag),
    onSuccess: (next) => {
      client.setQueryData(AUDIT_SETTINGS_KEY, next);
      // the change is itself the newest entry of the log
      void client.invalidateQueries({ queryKey: ['audit-log', 'list'] });
      void client.invalidateQueries({ queryKey: ['audit-log', 'facets'] });
      setChoice(null);
      setConfirming(false);
      toast({ variant: 'success', title: t('audit.retention.saved') });
    },
    onError: () => setConfirming(false),
  });

  if (settings.isLoading) return <Skeleton className="h-24 w-full" />;
  if (settings.error || !settings.data) {
    return <Banner tone="danger">{t('audit.retention.loadFailed')}</Banner>;
  }
  const value = settings.data.value;
  const current = value.retention_months === null ? MAX : String(value.retention_months);
  const selected = choice ?? current;
  const months = (v: string) => (v === MAX ? null : Number(v));
  const effective = (v: string) => months(v) ?? value.max_months;
  // ED-81: the plan sets the longest (`max_months`); the longer choices are shown, greyed, with the plan
  // that keeps the log that long ("available on Pro")
  const choices =
    value.options ??
    RETENTION_CHOICES.map((m) => ({
      months: m,
      available: m <= value.max_months,
      available_on: null,
    }));
  const options = [
    ...choices
      .filter((o) => o.available && o.months < value.max_months)
      .map((o) => ({
        value: String(o.months),
        label: t('audit.retention.months', { count: o.months }),
      })),
    // a value set earlier that is not one of the choices stays selectable
    ...(value.retention_months !== null &&
    !choices.some((o) => o.months === value.retention_months) &&
    value.retention_months < value.max_months
      ? [{ value: current, label: t('audit.retention.months', { count: value.retention_months }) }]
      : []),
    { value: MAX, label: t('audit.retention.max', { count: value.max_months }) },
    ...choices
      .filter((o) => !o.available)
      .map((o) => ({
        value: `unavailable-${o.months}`,
        disabled: true,
        label: o.available_on
          ? t('audit.retention.unavailable', { count: o.months, plan: o.available_on })
          : t('audit.retention.unavailableAgreement', { count: o.months }),
      })),
  ];
  const keepsFrom = formatDate(`${value.keeps_from}T00:00:00Z`, { timeZone: 'UTC' });
  const submit = () => {
    if (effective(selected) < value.effective_months) setConfirming(true);
    else save.mutate(months(selected));
  };
  const error = save.error ? getApi().toUiError(save.error) : null;

  return (
    <section
      aria-labelledby="audit-retention-heading"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      data-testid="audit-retention"
    >
      <h3 id="audit-retention-heading" className="text-base font-semibold">
        {t('audit.retention.heading')}
      </h3>
      <p className="text-base" data-testid="audit-retention-text">
        {value.retention_months === null
          ? t('audit.retention.keptMax', { count: value.effective_months, date: keepsFrom })
          : t('audit.retention.kept', { count: value.effective_months, date: keepsFrom })}
      </p>
      {value.plan ? (
        <p className="text-sm text-muted" data-testid="audit-retention-plan">
          {t('audit.retention.planMax', { count: value.max_months, plan: value.plan.name })}{' '}
          {choices.some((o) => !o.available) && can(PLAN_MANAGE) ? (
            <Link
              href={PLAN_PAGE}
              className="font-medium text-primary-text underline underline-offset-4"
            >
              {t('audit.retention.seePlans')}
            </Link>
          ) : null}
        </p>
      ) : null}
      {value.pending ? (
        <div data-testid="audit-retention-pending">
          <Banner tone="info">
            {t('audit.retention.pending', {
              count: value.pending.months,
              date: formatDate(`${value.pending.purge_from}T00:00:00Z`, { timeZone: 'UTC' }),
            })}
          </Banner>
        </div>
      ) : null}
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-auto">
            <label htmlFor="audit-retention" className="text-sm font-medium">
              {t('audit.retention.change')}
            </label>
            <Select
              id="audit-retention"
              value={selected}
              onValueChange={setChoice}
              options={options}
              className="w-full sm:w-80"
            />
          </div>
          <Button
            variant="primary"
            disabled={selected === current || save.isPending}
            onClick={submit}
          >
            {t('audit.retention.save')}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">{t('audit.retention.readOnly')}</p>
      )}
      {error ? (
        <Banner tone="danger" title={t('audit.retention.saveFailed')}>
          {uiErrorText(t, error)}
        </Banner>
      ) : null}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('audit.retention.confirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('audit.retention.confirmBody', { count: effective(selected) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
            <Button
              variant="danger"
              disabled={save.isPending}
              onClick={() => save.mutate(months(selected))}
            >
              {t('audit.retention.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
