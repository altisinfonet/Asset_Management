'use client';

import { CircleCheck, CircleX, ScrollText } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { useI18n, type Translator } from '@/i18n';
import { operatorApi, toOperatorError, type OperatorAuditEvent } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import { routes } from '@/lib/routes';

const PAGE_SIZE = 25;

const ACTIONS = [
  'login',
  'logout',
  'create',
  'resend_invitation',
  'suspend',
  'reactivate',
  // ED-79: Razorpay activated a plan, or a payment changed (grace, recovered, cancel requested)
  'plan_checkout',
  'plan_payment',
] as const;

/** The action in plain words (`operator.organisation.suspend` -> "Suspended organisation"). */
export function actionLabel(t: Translator['t'], action: string): string {
  const short = action.replace(/^operator\.(organisation\.)?/, '');
  return (ACTIONS as readonly string[]).includes(short)
    ? t(`operator.audit.actions.${short as (typeof ACTIONS)[number]}`)
    : action;
}

/**
 * Operator console -> Audit log (M4-TOPS-01): every operator sign-in attempt and action, newest
 * first, "Load more" through the cursor. `?organisation=<id>` (the link on an organisation's row)
 * narrows it to that organisation.
 */
export function OperatorAuditScreen() {
  const { t, formatDateTime } = useI18n();
  const params = useSearchParams();
  const organisation = params.get('organisation') ?? undefined;
  const { ended } = useOperatorSession();
  const [events, setEvents] = useState<OperatorAuditEvent[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  // The first page shown belongs to this filter and reload; anything else is still loading.
  const key = `${organisation ?? ''}|${reload}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = loadedKey !== key;

  const fail = useCallback(
    (err: unknown) => {
      if (toOperatorError(err).status === 401) ended();
      else setFailed(true);
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .auditEvents(
        { limit: PAGE_SIZE, ...(organisation ? { organisation_id: organisation } : {}) },
        controller.signal,
      )
      .then((page) => {
        setEvents(page.data);
        setCursor(page.page.has_more ? page.page.next_cursor : null);
        setFailed(false);
        setLoadedKey(key);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setEvents(null);
        setLoadedKey(key);
        fail(err);
      });
    return () => controller.abort();
  }, [organisation, key, fail]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await operatorApi.auditEvents({
        limit: PAGE_SIZE,
        cursor,
        ...(organisation ? { organisation_id: organisation } : {}),
      });
      setEvents((current) => [...(current ?? []), ...page.data]);
      setCursor(page.page.has_more ? page.page.next_cursor : null);
    } catch (err) {
      fail(err);
    } finally {
      setLoadingMore(false);
    }
  };

  const columns = useMemo<DataTableColumn<OperatorAuditEvent>[]>(
    () => [
      {
        id: 'at',
        header: t('operator.audit.columns.at'),
        cell: (row) => <time dateTime={row.at}>{formatDateTime(row.at)}</time>,
      },
      {
        id: 'operator',
        header: t('operator.audit.columns.operator'),
        cell: (row) => row.operator_email ?? t('operator.audit.none'),
      },
      {
        id: 'action',
        header: t('operator.audit.columns.action'),
        cell: (row) => actionLabel(t, row.action),
      },
      {
        id: 'organisation',
        header: t('operator.audit.columns.organisation'),
        cell: (row) => row.organisation_name ?? t('operator.audit.none'),
      },
      {
        id: 'outcome',
        header: t('operator.audit.columns.outcome'),
        cell: (row) =>
          row.outcome === 'succeeded' ? (
            <Badge tone="success" icon={CircleCheck}>
              {t('operator.audit.outcome.succeeded')}
            </Badge>
          ) : (
            <Badge tone="danger" icon={CircleX}>
              {t('operator.audit.outcome.failed')}
            </Badge>
          ),
      },
      {
        id: 'ip',
        header: t('operator.audit.columns.ip'),
        mono: true,
        cell: (row) => row.ip ?? t('operator.audit.none'),
      },
    ],
    [t, formatDateTime],
  );

  const organisationName = organisation
    ? events?.find((e) => e.organisation_id === organisation)?.organisation_name
    : undefined;

  return (
    <>
      <PageTitle title={t('operator.audit.title')} />
      <PageHeader title={t('operator.audit.title')} description={t('operator.audit.description')} />
      {organisation ? (
        <Banner
          className="mb-4"
          action={
            <Button size="sm" asChild>
              <Link href={routes.operatorAudit()}>{t('operator.audit.clearFilter')}</Link>
            </Button>
          }
        >
          {organisationName
            ? t('operator.audit.filteredBy', { name: organisationName })
            : t('operator.audit.filteredById')}
        </Banner>
      ) : null}
      {failed && !loading && !events ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operator.audit.loadFailed')}
        </Banner>
      ) : (
        <>
          <DataTable
            label={t('operator.audit.tableLabel')}
            columns={columns}
            rows={loading ? [] : (events ?? [])}
            getRowId={(row) => row.id}
            loading={loading}
            empty={
              <EmptyState
                icon={ScrollText}
                title={t('operator.audit.emptyTitle')}
                description={t('operator.audit.emptyDescription')}
              />
            }
          />
          {cursor && !loading ? (
            <div className="mt-4 flex justify-center">
              <Button loading={loadingMore} onClick={() => void loadMore()}>
                {t('operator.audit.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
