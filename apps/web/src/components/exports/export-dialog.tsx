'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { sessionRegional } from '@/lib/languages';
import { regionalFormatSample } from '@assettracker/schemas';
import { uiErrorText } from '@/lib/error-text';
import {
  exportFilters,
  exportsApi,
  isFinished,
  type ExportFormat,
  type ExportJob,
  type ExportResource,
} from '@/lib/exports/api';

const POLL_MS = 1500;

/** ED-87: how a CSV writes dates and numbers; the last choice is remembered in this browser. */
type ValueFormat = 'regional' | 'iso';
const VALUE_FORMAT_KEY = 'assettracker.exportValueFormat';

function storedValueFormat(): ValueFormat {
  try {
    return window.localStorage.getItem(VALUE_FORMAT_KEY) === 'iso' ? 'iso' : 'regional';
  } catch {
    return 'regional';
  }
}

function storeValueFormat(value: ValueFormat): void {
  try {
    window.localStorage.setItem(VALUE_FORMAT_KEY, value);
  } catch {
    // blocked storage: the choice lasts for this dialog
  }
}

/**
 * CSV export of a list (M2-REG-02): starts the job with the list's current filters (the same query
 * parameters as the list, without paging), shows its progress and offers the short-lived download
 * when it is ready. Opening the dialog starts the export, so the button that opens it is the user's
 * decision. With `jobId` it follows an export that was started earlier instead (the notification
 * "your export is ready" opens it). A standard report (M5-RPT-02, ED-72) is exported the same way:
 * resource `report`, `filters.report` names it, `columns` the columns shown, as CSV or XLSX.
 */
export function ExportDialog({
  open,
  onOpenChange,
  resource,
  query,
  jobId: followed,
  format = 'csv',
  columns,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resource: ExportResource;
  /** The query of the list (paging and presentation members are left out). */
  query: object;
  jobId?: string;
  /** CSV (default) or XLSX (M5-RPT-02). */
  format?: ExportFormat;
  /** The report columns to write, in this order (report exports only). */
  columns?: readonly string[];
}) {
  const { t, formatDateTime } = useI18n();
  const client = useQueryClient();
  const [job, setJob] = useState<ExportJob | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { me } = useAuth();
  // ED-87: a CSV in the organisation's regional format (default) or in machine format (ISO)
  const [valueFormat, setValueFormat] = useState<ValueFormat>(storedValueFormat);
  const latest = useRef({ query, resource, format, columns, valueFormat });
  useEffect(() => {
    latest.current = { query, resource, format, columns, valueFormat };
  });
  const csvChoice = format === 'csv' && !followed;
  const sample = regionalFormatSample(me ? sessionRegional(me).organisationLocale : undefined);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new run starts from nothing
    setJob(null);
    setError(null);
    const start = followed
      ? exportsApi.get(followed)
      : exportsApi.create({
          resource: latest.current.resource,
          filters: exportFilters(latest.current.query),
          // the list exports keep the body they always sent (no format, no columns)
          ...(latest.current.format !== 'csv' ? { format: latest.current.format } : {}),
          ...(latest.current.columns?.length ? { columns: [...latest.current.columns] } : {}),
          ...(latest.current.format === 'csv' ? { value_format: latest.current.valueFormat } : {}),
        });
    start
      .then((created) => {
        if (!cancelled) setJob(created);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getApi().toUiError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [open, attempt, followed]);

  const jobId = job?.id;
  const polled = useQuery({
    queryKey: ['export', jobId],
    queryFn: () => exportsApi.get(jobId!),
    enabled: open && !!jobId && !isFinished(job!),
    refetchInterval: (state) =>
      state.state.data && isFinished(state.state.data) ? false : POLL_MS,
    retry: false,
  });
  const current = polled.data ?? job;
  const failed = current?.status === 'failed';
  const expired = current?.status === 'expired';
  const ready = current?.status === 'succeeded' && !!current.download_url;
  const pollError = polled.error ? getApi().toUiError(polled.error) : null;
  const shownError = error ?? pollError;
  const xlsx = (current?.format ?? format) === 'xlsx';

  // a finished export raises an `export.completed` notification: the bell reads again
  const finishedStatus = current?.status;
  useEffect(() => {
    if (finishedStatus === 'succeeded') {
      void client.invalidateQueries({ queryKey: ['notifications'] });
    }
  }, [finishedStatus, client]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(xlsx ? 'exports.titleXlsx' : 'exports.title')}</DialogTitle>
          <DialogDescription>
            {t(resource === 'report' ? 'exports.reportDescription' : 'exports.description')}
          </DialogDescription>
        </DialogHeader>
        {csvChoice ? (
          <Field label={t('exportFormats.label')} hint={t('exportFormats.hint')} hideOptional>
            {(control) => (
              <div data-testid="export-value-format">
                <Select
                  id={control.id}
                  aria-describedby={control['aria-describedby']}
                  value={valueFormat}
                  options={[
                    {
                      value: 'regional',
                      label: t('exportFormats.regional', {
                        date: sample.date,
                        number: sample.number,
                      }),
                    },
                    {
                      value: 'iso',
                      label: t('exportFormats.iso', { date: '2026-12-15', number: '1234.50' }),
                    },
                  ]}
                  onValueChange={(value) => {
                    const next = value === 'iso' ? 'iso' : 'regional';
                    storeValueFormat(next);
                    setValueFormat(next);
                    latest.current = { ...latest.current, valueFormat: next };
                    // a new file in the new format
                    setAttempt((n) => n + 1);
                  }}
                />
              </div>
            )}
          </Field>
        ) : null}
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3"
          data-testid="export-status"
        >
          {shownError ? (
            <FormError message={uiErrorText(t, shownError)} requestId={shownError.requestId} />
          ) : failed ? (
            <Banner tone="danger" title={t('exports.failed')}>
              {current?.error}
            </Banner>
          ) : expired ? (
            <Banner tone="warning">{t('exports.expired')}</Banner>
          ) : ready ? (
            <Banner tone="success" title={t('exports.ready')}>
              {current?.row_count != null
                ? t('exports.readyRows', { count: current.row_count })
                : null}{' '}
              {current?.expires_at
                ? t('exports.expires', { time: formatDateTime(current.expires_at) })
                : null}
            </Banner>
          ) : (
            <>
              <p className="text-base">{job ? t('exports.working') : t('exports.starting')}</p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                <div className="h-full w-1/3 animate-[at-pulse_1.2s_ease-in-out_infinite] rounded-full bg-primary" />
              </div>
            </>
          )}
        </div>
        <p className="text-sm text-muted">{t('exports.audited')}</p>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('common.close')}</Button>
          {(failed || expired || error) && !followed ? (
            <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
              {t('exports.retry')}
            </Button>
          ) : null}
          {ready ? (
            <Button asChild variant="primary">
              <a href={current!.download_url!} download>
                <Download aria-hidden className="size-4" />
                {t(xlsx ? 'exports.downloadXlsx' : 'exports.download')}
              </a>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
