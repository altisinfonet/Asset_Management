'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, PackageOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { formatBytes } from '@/components/files/file-parts';
import { SectionHeader } from '@/components/registry/section-header';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import {
  DATA_EXPORT_PERMISSION,
  POLL_MS,
  dataExportsApi,
  isActive,
  startDownload,
  type DataExport,
  type DataExportStatus,
} from '@/lib/data-export/api';
import { uiErrorText } from '@/lib/error-text';

export const DATA_EXPORTS_KEY = ['data-exports'] as const;

const STATUS_TONE: Record<DataExportStatus, NonNullable<BadgeProps['tone']>> = {
  queued: 'info',
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
  expired: 'neutral',
};

/**
 * Settings > Data export (M4-SHA-02, ED-63): what the archive holds, the Export all data button,
 * the progress of the export being made (read again every two seconds) and the history with a
 * Download per ready export (`POST /v1/data-exports/{id}/download` issues a short-lived link, then
 * the browser downloads it). Organisation-wide Administrators only (`organisation:manage`).
 */
export function DataExportScreen() {
  const { t, formatDateTime, locale } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const allowed = can(DATA_EXPORT_PERMISSION);

  const list = useQuery({
    queryKey: DATA_EXPORTS_KEY,
    queryFn: () => dataExportsApi.list({ limit: 50 }),
    retry: false,
    enabled: allowed,
  });
  const listed = list.data?.data.find(isActive);
  const activeId = listed?.id;
  const active = useQuery({
    queryKey: ['data-export', activeId],
    queryFn: () => dataExportsApi.get(activeId!),
    enabled: allowed && !!activeId,
    retry: false,
    refetchInterval: (query) => (query.state.data && !isActive(query.state.data) ? false : POLL_MS),
  });
  const current = active.data && active.data.id === activeId ? active.data : listed;

  // the export this page watched has finished: say so, and refresh the history
  const [finished, setFinished] = useState<DataExport | null>(null);
  const watched = useRef<string | null>(null);
  useEffect(() => {
    if (current && isActive(current)) {
      watched.current = current.id;
      return;
    }
    const done = active.data;
    if (done && !isActive(done) && watched.current === done.id) {
      watched.current = null;
      setFinished(done);
      void client.invalidateQueries({ queryKey: DATA_EXPORTS_KEY });
    }
  }, [current, active.data, client]);

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<UiError | null>(null);
  const [conflict, setConflict] = useState(false);

  const start = async () => {
    setStarting(true);
    setStartError(null);
    setConflict(false);
    setFinished(null);
    try {
      const created = await dataExportsApi.create();
      client.setQueryData(DATA_EXPORTS_KEY, (old: typeof list.data) =>
        old ? { ...old, data: [created, ...old.data.filter((e) => e.id !== created.id)] } : old,
      );
      toast({ variant: 'success', title: t('dataExport.started') });
    } catch (err) {
      const ui = getApi().toUiError(err);
      if (ui.status === 409) setConflict(true);
      else setStartError(ui);
    } finally {
      setStarting(false);
      void client.invalidateQueries({ queryKey: DATA_EXPORTS_KEY });
    }
  };

  const [downloading, setDownloading] = useState<string | null>(null);
  const download = async (job: DataExport) => {
    setDownloading(job.id);
    try {
      const link = await dataExportsApi.download(job.id);
      startDownload(link.url, link.filename ?? job.filename);
    } catch {
      toast({ variant: 'danger', title: t('dataExport.history.downloadFailed') });
      void client.invalidateQueries({ queryKey: DATA_EXPORTS_KEY });
    } finally {
      setDownloading(null);
    }
  };

  const running = !!current && isActive(current);

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={t('dataExport.title')}
        description={t('dataExport.description')}
        section="data-export"
      />

      <section
        aria-labelledby="data-export-included"
        className="flex max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      >
        <h3 id="data-export-included" className="text-base font-semibold text-text">
          {t('dataExport.included.heading')}
        </h3>
        <p className="text-base text-text">{t('dataExport.included.intro')}</p>
        <details className="text-base text-text">
          <summary className="cursor-pointer font-medium text-primary-text">
            {t('dataExport.included.summary')}
          </summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5" data-testid="data-export-parts">
            <li>{t('dataExport.included.readme')}</li>
            <li>{t('dataExport.included.manifest')}</li>
            <li>{t('dataExport.included.data')}</li>
            <li>{t('dataExport.included.json')}</li>
            <li>{t('dataExport.included.import')}</li>
            <li>{t('dataExport.included.files')}</li>
          </ul>
        </details>
        <h3 className="text-base font-semibold text-text">{t('dataExport.excluded.heading')}</h3>
        <p className="text-base text-text">{t('dataExport.excluded.body')}</p>
        <p className="text-sm text-muted">{t('dataExport.kept')}</p>
        <div>
          <Button
            variant="primary"
            loading={starting}
            disabled={running || !list.data}
            onClick={() => void start()}
          >
            <PackageOpen aria-hidden className="size-4" />
            {t('dataExport.start')}
          </Button>
        </div>
        {conflict ? <Banner tone="warning">{t('dataExport.busy')}</Banner> : null}
        {startError ? (
          <FormError
            message={`${t('dataExport.startFailed')} ${uiErrorText(t, startError)}`}
            requestId={startError.requestId}
          />
        ) : null}
      </section>

      {/* announced as it changes: queued, running with its progress, ready or failed */}
      <div aria-live="polite" className="flex max-w-3xl flex-col gap-3">
        {running && current ? <CurrentExport job={current} /> : null}
        {!running && finished?.status === 'succeeded' ? (
          <Banner tone="success" title={t('dataExport.readyTitle')}>
            {t('dataExport.readyBody', {
              filename: finished.filename ?? '',
              size: formatBytes(finished.size_bytes ?? 0, locale),
            })}
          </Banner>
        ) : null}
        {!running && finished?.status === 'failed' ? (
          <Banner tone="danger" title={t('dataExport.failedTitle')}>
            {finished.error}
          </Banner>
        ) : null}
      </div>

      <section aria-labelledby="data-export-history" className="flex max-w-5xl flex-col gap-3">
        <h3 id="data-export-history" className="text-base font-semibold text-text">
          {t('dataExport.history.heading')}
        </h3>
        {list.isLoading ? (
          <div role="status" className="flex flex-col gap-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <span className="sr-only">{t('common.loading')}</span>
          </div>
        ) : list.isError ? (
          <Banner
            tone="danger"
            action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
          >
            {t('dataExport.history.loadFailed')}
          </Banner>
        ) : list.data && list.data.data.length === 0 ? (
          <p className="text-base text-muted">{t('dataExport.history.empty')}</p>
        ) : list.data ? (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full min-w-[48rem] text-left text-base">
              <caption className="sr-only">{t('dataExport.history.table')}</caption>
              <thead>
                <tr className="border-b border-border text-sm text-muted">
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('dataExport.history.date')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('dataExport.history.requestedBy')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('dataExport.history.status')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('dataExport.history.size')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('dataExport.history.contents')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    {t('dataExport.history.expires')}
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    <span className="sr-only">{t('dataExport.history.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((row) => {
                  const job = row.id === current?.id ? current : row;
                  const date = formatDateTime(job.created_at);
                  const rows = Object.entries(job.counts ?? {})
                    .filter(([key]) => key !== 'files')
                    .reduce((sum, [, n]) => sum + n, 0);
                  return (
                    <tr
                      key={job.id}
                      className="border-b border-border align-top last:border-b-0"
                      data-testid={`data-export-row-${job.id}`}
                    >
                      <th scope="row" className="px-4 py-2 font-normal whitespace-nowrap">
                        {date}
                      </th>
                      <td className="px-4 py-2">
                        {job.requested_by_name ?? t('dataExport.history.unknownUser')}
                      </td>
                      <td className="px-4 py-2">
                        <Badge tone={STATUS_TONE[job.status]}>
                          {t(`dataExport.status.${job.status}`)}
                        </Badge>
                        {job.status === 'failed' && job.error ? (
                          <span className="mt-1 block text-sm text-danger-text">{job.error}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        {job.size_bytes !== null ? formatBytes(job.size_bytes, locale) : '—'}
                      </td>
                      <td className="px-4 py-2">
                        {job.status === 'succeeded' || job.status === 'expired' ? (
                          <>
                            <span className="block">
                              {t('dataExport.history.rows', { count: rows })}
                            </span>
                            <span className="block text-sm text-muted">
                              {t('dataExport.history.filesCount', {
                                count: job.file_count ?? job.counts?.files ?? 0,
                              })}
                            </span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {job.status === 'expired'
                          ? t('dataExport.history.deleted')
                          : job.status === 'succeeded' && job.expires_at
                            ? formatDateTime(job.expires_at)
                            : '—'}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {job.status === 'succeeded' ? (
                          <Button
                            size="sm"
                            loading={downloading === job.id}
                            aria-label={t('dataExport.history.downloadNamed', { date })}
                            onClick={() => void download(job)}
                          >
                            <Download aria-hidden className="size-4" />
                            {t('dataExport.history.download')}
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

/** The export being made: its state, what it writes now and a progress bar. */
function CurrentExport({ job }: { job: DataExport }) {
  const { t } = useI18n();
  const percent = Math.max(0, Math.min(100, Math.round(job.progress)));
  return (
    <section
      aria-labelledby="data-export-current"
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4"
      data-testid="data-export-current"
    >
      <h3 id="data-export-current" className="text-base font-semibold text-text">
        {t('dataExport.current.heading')}
      </h3>
      <p className="text-base text-text" data-testid="data-export-state">
        {job.status === 'queued' ? t('dataExport.current.queued') : t('dataExport.current.running')}
        {' · '}
        {t('dataExport.current.percent', { percent })}
      </p>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-sunken"
        role="progressbar"
        aria-label={t('dataExport.current.progress')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
      {job.phase ? (
        <p className="text-sm text-muted">{t('dataExport.current.phase', { phase: job.phase })}</p>
      ) : null}
      <p className="text-sm text-muted">{t('dataExport.current.notify')}</p>
    </section>
  );
}
