'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { SavedConnections } from '@/components/snipeit/connections';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useI18n } from '@/i18n';
import { routes } from '@/lib/routes';
import { snipeApi, snipeKeys, type SnipeItRun, type SnipeItRunState } from '@/lib/snipeit/api';
import { FINAL_RUN_STATES, isRunRunning, runPercent, RUN_POLL_MS } from '@/lib/snipeit/helpers';

const STATE_TONE: Record<SnipeItRunState, NonNullable<BadgeProps['tone']>> = {
  fetching: 'info',
  fetched: 'warning',
  dry_running: 'info',
  dry_run_done: 'warning',
  committing: 'primary',
  completed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
};

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * The Snipe-IT importer's home (M5-SNIPE-04): the runs so far, newest first, each continued where it is,
 * and the saved connections. Administrators only (`integration:manage`, the layout's gate).
 */
export function SnipeItScreen() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const runs = useQuery({
    queryKey: snipeKeys.runs(),
    queryFn: () => snipeApi.listRuns({ limit: 50 }),
    select: (page) => page.data,
    refetchInterval: (query) =>
      query.state.data?.data.some((run) => isRunRunning(run.state)) ? RUN_POLL_MS * 2 : false,
  });

  const columns: DataTableColumn<SnipeItRun>[] = [
    {
      id: 'address',
      header: t('snipeit.runs.columns.address'),
      sticky: true,
      cell: (run) => (
        <Link
          href={routes.snipeitRun(run.id)}
          className="rounded-sm text-primary-text underline underline-offset-2"
        >
          {hostOf(run.base_url)}
        </Link>
      ),
    },
    {
      id: 'state',
      header: t('snipeit.runs.columns.state'),
      cell: (run) => (
        <Badge tone={STATE_TONE[run.state]}>
          {t(`snipeit.states.${run.state}`)}
          {isRunRunning(run.state) ? ` ${runPercent(run)}%` : ''}
        </Badge>
      ),
    },
    {
      id: 'assets',
      header: t('snipeit.runs.columns.assets'),
      align: 'end',
      cell: (run) => {
        const assets = run.counts?.assets;
        return assets?.source != null ? formatNumber(assets.source) : '-';
      },
    },
    {
      id: 'started',
      header: t('snipeit.runs.columns.started'),
      cell: (run) => formatDateTime(run.created_at),
    },
    {
      id: 'actions',
      header: t('snipeit.runs.columns.actions'),
      srOnlyHeader: true,
      align: 'end',
      cell: (run) => {
        const values = { address: hostOf(run.base_url), date: formatDateTime(run.created_at) };
        const open = FINAL_RUN_STATES.includes(run.state) && run.state !== 'failed';
        return (
          <Button asChild size="sm">
            <Link
              href={routes.snipeitRun(run.id)}
              aria-label={
                open ? t('snipeit.runs.openNamed', values) : t('snipeit.runs.continueNamed', values)
              }
            >
              {open ? t('snipeit.runs.open') : t('snipeit.runs.continue')}
            </Link>
          </Button>
        );
      },
    },
  ];

  return (
    <>
      <PageTitle title={t('snipeit.title')} />
      <PageHeader
        title={t('snipeit.title')}
        description={t('snipeit.description')}
        actions={
          <>
            <Button asChild variant="ghost">
              <Link href={routes.imports}>{t('snipeit.allImports')}</Link>
            </Button>
            <Button asChild variant="primary">
              <Link href={routes.snipeitNew()}>
                <Plus aria-hidden className="size-4" />
                {t('snipeit.newRun')}
              </Link>
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-8">
        <section aria-labelledby="snipeit-runs-heading" className="flex flex-col gap-3">
          <h2 id="snipeit-runs-heading" className="text-lg font-semibold text-text">
            {t('snipeit.runs.heading')}
          </h2>
          {runs.isError ? (
            <Banner
              tone="danger"
              action={<Button onClick={() => void runs.refetch()}>{t('common.retry')}</Button>}
            >
              {t('snipeit.runs.loadFailed')}
            </Banner>
          ) : null}
          <DataTable
            label={t('snipeit.runs.tableLabel')}
            columns={columns}
            rows={runs.data ?? []}
            getRowId={(run) => run.id}
            getRowLabel={(run) => hostOf(run.base_url)}
            loading={runs.isPending}
            empty={<p className="px-4 py-6 text-base text-muted">{t('snipeit.runs.empty')}</p>}
          />
        </section>
        <SavedConnections />
      </div>
    </>
  );
}
