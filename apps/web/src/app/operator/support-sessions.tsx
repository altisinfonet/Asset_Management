'use client';

import { LifeBuoy } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import { operatorSupportApi, type OperatorSupportSession } from '@/lib/operator/support';

const STATUS_TONE: Record<OperatorSupportSession['status'], NonNullable<BadgeProps['tone']>> = {
  active: 'warning',
  ended: 'neutral',
  expired: 'neutral',
};

/**
 * Operator console -> Support sessions (M6-TOPS-04, ED-82): the latest support sessions of every
 * operator (organisation, operator, reason, level, start and end), with End for one in progress.
 */
export function SupportSessions() {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { ended } = useOperatorSession();
  const [rows, setRows] = useState<OperatorSupportSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [ending, setEnding] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    operatorSupportApi
      .sessions({}, controller.signal)
      .then((data) => {
        setRows(data);
        setFailed(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (toOperatorError(err).status === 401) ended();
        else setFailed(true);
      });
    return () => controller.abort();
  }, [reload, ended]);

  const end = useCallback(
    async (session: OperatorSupportSession) => {
      setEnding(session.id);
      try {
        await operatorSupportApi.end(session.id);
        toast({ variant: 'success', title: t('support.operator.endedToast') });
      } catch (err) {
        const ui = toOperatorError(err);
        if (ui.status === 401) ended();
        else toast({ variant: 'danger', title: uiErrorText(t, ui), requestId: ui.requestId });
      } finally {
        setEnding(null);
        setReload((n) => n + 1);
      }
    },
    [t, toast, ended],
  );

  const columns = useMemo<DataTableColumn<OperatorSupportSession>[]>(
    () => [
      {
        id: 'organisation',
        header: t('support.operator.columns.organisation'),
        sticky: true,
        cell: (row) => <span className="font-medium">{row.organisation_name ?? '—'}</span>,
      },
      {
        id: 'operator',
        header: t('support.operator.columns.operator'),
        cell: (row) => row.operator_name,
      },
      {
        id: 'reason',
        header: t('support.operator.columns.reason'),
        cell: (row) => <span className="break-words">{row.reason}</span>,
      },
      {
        id: 'access',
        header: t('support.operator.columns.access'),
        cell: (row) => t(`support.access.levelShort.${row.level}`),
      },
      {
        id: 'started',
        header: t('support.operator.columns.started'),
        cell: (row) => formatDateTime(row.started_at),
      },
      {
        id: 'ends',
        header: t('support.operator.columns.ends'),
        cell: (row) => formatDateTime(row.ended_at ?? row.expires_at),
      },
      {
        id: 'status',
        header: t('support.operator.columns.status'),
        cell: (row) => (
          <Badge tone={STATUS_TONE[row.status]}>
            {t(`support.access.sessionStatus.${row.status}`)}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: t('support.operator.columns.actions'),
        srOnlyHeader: true,
        align: 'end',
        cell: (row) =>
          row.status === 'active' ? (
            <Button
              size="sm"
              variant="danger"
              loading={ending === row.id}
              onClick={() => void end(row)}
              aria-label={t('support.operator.endNamed', { name: row.organisation_name ?? '' })}
            >
              {t('support.operator.end')}
            </Button>
          ) : null,
      },
    ],
    [t, formatDateTime, end, ending],
  );

  return (
    <section aria-labelledby="operator-support-sessions" className="mt-8 flex flex-col gap-3">
      <div>
        <h2 id="operator-support-sessions" className="text-lg font-semibold text-text">
          {t('support.operator.sessionsTitle')}
        </h2>
        <p className="mt-1 text-base text-muted">{t('support.operator.sessionsDescription')}</p>
      </div>
      {failed && !rows ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('support.operator.sessionsFailed')}
        </Banner>
      ) : (
        <DataTable
          label={t('support.operator.sessionsTable')}
          columns={columns}
          rows={rows ?? []}
          getRowId={(row) => row.id}
          loading={rows === null}
          empty={<EmptyState icon={LifeBuoy} title={t('support.operator.sessionsEmpty')} />}
        />
      )}
    </section>
  );
}
