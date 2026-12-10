'use client';

import { CreditCard } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  operatorApi,
  toOperatorError,
  type OperatorUnfinishedSignup,
  type OperatorUnfinishedSignupList,
} from '@/lib/operator/api';

const STATE_TONE: Record<OperatorUnfinishedSignup['state'], NonNullable<BadgeProps['tone']>> = {
  waiting: 'neutral',
  cancelling: 'info',
  refund_to_do: 'warning',
  done: 'success',
};

/**
 * Operator console -> Sign-ups -> Paid but unfinished sign-ups (ED-79 question 5, ED-81): Razorpay payments for a
 * sign-up whose organisation was never created. The daily sweep cancels them after 7 days and refunds them through
 * Razorpay; a refund it could not make is a task here ("Mark refunded" once it is done on the Razorpay dashboard,
 * audited). No payer email is shown.
 */
export function UnfinishedSignups({
  onSessionEnded,
}: {
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t, formatDate, formatDateTime } = useI18n();
  const { toast } = useToast();
  const [list, setList] = useState<OperatorUnfinishedSignupList | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .unfinishedSignups(controller.signal)
      .then((data) => {
        setList(data);
        setFailed(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!onSessionEnded(toOperatorError(err))) setFailed(true);
      });
    return () => controller.abort();
  }, [reload, onSessionEnded]);

  const columns = useMemo<DataTableColumn<OperatorUnfinishedSignup>[]>(() => {
    const resolve = async (row: OperatorUnfinishedSignup) => {
      setBusy(row.id);
      try {
        setList(await operatorApi.resolveUnfinishedSignup(row.id));
        toast({
          variant: 'success',
          title: t('operatorPlan.signups.unfinished.resolved', {
            subscription: row.subscription_id,
          }),
        });
      } catch (err) {
        const ui = toOperatorError(err);
        if (!onSessionEnded(ui)) {
          toast({ variant: 'danger', title: uiErrorText(t, ui), requestId: ui.requestId });
        }
      } finally {
        setBusy(null);
      }
    };
    return [
      {
        id: 'subscription',
        header: t('operatorPlan.signups.unfinished.columns.subscription'),
        sticky: true,
        cell: (row) => (
          <span className="flex flex-col">
            <span className="font-tag">{row.subscription_id}</span>
            <span className="text-sm text-muted">
              {t('operatorPlan.signups.unfinished.what', {
                plan: t(`operatorPlan.plans.${row.plan}`),
                interval: t(`operatorPlan.subscription.interval.${row.interval}`),
                source: t(`operatorPlan.signups.unfinished.source.${row.source}`),
              })}
            </span>
          </span>
        ),
      },
      {
        id: 'paid',
        header: t('operatorPlan.signups.unfinished.columns.paid'),
        cell: (row) => <span className="whitespace-nowrap">{formatDateTime(row.paid_at)}</span>,
      },
      {
        id: 'state',
        header: t('operatorPlan.signups.unfinished.columns.state'),
        cell: (row) => (
          <span className="flex flex-col gap-0.5">
            <Badge tone={STATE_TONE[row.state]}>
              {row.state === 'waiting'
                ? t('operatorPlan.signups.unfinished.state.waiting', {
                    date: formatDate(row.sweep_on),
                  })
                : t(`operatorPlan.signups.unfinished.state.${row.state}`)}
            </Badge>
            {row.refund_note ? <span className="text-sm text-muted">{row.refund_note}</span> : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: t('operatorPlan.signups.unfinished.columns.actions'),
        srOnlyHeader: true,
        align: 'end',
        cell: (row) =>
          row.state === 'refund_to_do' ? (
            <Button
              size="sm"
              loading={busy === row.id}
              disabled={busy !== null}
              onClick={() => void resolve(row)}
              aria-label={t('operatorPlan.signups.unfinished.resolveNamed', {
                subscription: row.subscription_id,
              })}
            >
              {t('operatorPlan.signups.unfinished.resolve')}
            </Button>
          ) : null,
      },
    ];
  }, [t, formatDate, formatDateTime, busy, toast, onSessionEnded]);

  return (
    <section
      aria-labelledby="signup-unfinished"
      className="flex flex-col gap-3"
      data-testid="signup-unfinished"
    >
      <div>
        <h2 id="signup-unfinished" className="text-base font-semibold text-text">
          {t('operatorPlan.signups.unfinished.title')}
        </h2>
        <p className="text-base text-muted">
          {t(
            list?.refund === 'manual'
              ? 'operatorPlan.signups.unfinished.descriptionManual'
              : 'operatorPlan.signups.unfinished.description',
            { days: list?.sweep_after_days ?? 7 },
          )}
        </p>
      </div>
      {failed && !list ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operatorPlan.signups.unfinished.loadFailed')}
        </Banner>
      ) : (
        <DataTable
          label={t('operatorPlan.signups.unfinished.tableLabel')}
          columns={columns}
          rows={list?.data ?? []}
          getRowId={(row) => row.id}
          loading={list === null}
          empty={
            <EmptyState icon={CreditCard} title={t('operatorPlan.signups.unfinished.empty')} />
          }
        />
      )}
    </section>
  );
}
