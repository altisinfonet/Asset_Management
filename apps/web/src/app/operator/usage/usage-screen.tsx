'use client';

import { Activity, ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatBytes } from '@/components/files/file-parts';
import { UsageChart } from '@/components/operator/usage-chart';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { operatorApi, toOperatorError, type OperatorOrganisation } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import {
  errorRate,
  operatorUsageApi,
  TOP_METRICS,
  TOP_WINDOWS,
  topSort,
  USAGE_RANGES,
  usageParamsFromView,
  usageViewFromParams,
  windowOf,
  type OperatorUsage,
  type TopMetric,
  type TopWindow,
  type UsageRange,
  type UsageView,
} from '@/lib/operator/usage';
import { routes } from '@/lib/routes';

/** Organisations ranked on the page. */
const TOP_LIMIT = 25;
const REQUESTS_COLOR = 'var(--color-chart-1)';
const SERVER_ERRORS_COLOR = 'var(--color-chart-3)';
const CLIENT_ERRORS_COLOR = 'var(--color-chart-4)';
const LATENCY_COLOR = 'var(--color-chart-2)';

/**
 * Operator console -> Usage (M6-TOPS-03, ED-96): which organisations use the service most or get the most errors,
 * without reading logs and without personal data. Without `?organisation=` the busiest organisations of the last 24
 * hours or 7 days, ranked by requests, server errors or p95 time (the organisation list sorted by its usage summary);
 * with it, one organisation's Usage: totals, requests, errors and p95 over time (charts with their numbers as a
 * table), the slowest route patterns, background jobs, import and export runs and its size now. Opening an
 * organisation's usage is written to the operator audit log.
 */
export function OperatorUsageScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const [view, setView] = useState<UsageView>(() => usageViewFromParams(params));

  // the address follows the view (replace: Back leaves the page as it was)
  const address = usageParamsFromView(view).toString();
  useEffect(() => {
    if (new URLSearchParams(window.location.search).toString() === address) return;
    const base = routes.operatorUsage();
    router.replace(address ? `${base}?${address}` : base, { scroll: false });
  }, [address, router]);
  // a link to another organisation of this page (the address changes, the component stays): the view follows
  // it, adjusted while rendering (no effect)
  const fromAddress = params.toString();
  const [seenAddress, setSeenAddress] = useState(fromAddress);
  if (seenAddress !== fromAddress) {
    setSeenAddress(fromAddress);
    setView(usageViewFromParams(new URLSearchParams(fromAddress)));
  }

  const update = (patch: Partial<UsageView>) => setView((v) => ({ ...v, ...patch }));
  return view.organisation ? (
    <OrganisationUsage view={view} onChange={update} />
  ) : (
    <TopOrganisations view={view} onChange={update} />
  );
}

function useFail() {
  const { ended } = useOperatorSession();
  return useCallback(
    (err: unknown, setFailed: (v: boolean) => void) => {
      if (toOperatorError(err).status === 401) ended();
      else setFailed(true);
    },
    [ended],
  );
}

// ------------------------------------------------------------------------------ the busiest organisations

function TopOrganisations({
  view,
  onChange,
}: {
  view: UsageView;
  onChange: (patch: Partial<UsageView>) => void;
}) {
  const { t, formatNumber } = useI18n();
  const fail = useFail();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const p = 'operatorUsage.top';
  // the rows of the query they answer: another query shows the loading state until its answer
  const key = `${view.by}|${view.window}|${reload}`;
  const [result, setResult] = useState<{ key: string; rows: OperatorOrganisation[] } | null>(null);
  const rows = result?.key === key ? result.rows : null;

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .organisationList(
        { limit: TOP_LIMIT, sort: topSort(view.by, view.window) },
        controller.signal,
      )
      .then((page) => {
        // an organisation without a request in the period is not "busy"
        setResult({
          key,
          rows: page.data.filter((o) => windowOf(o.usage, view.window).requests > 0),
        });
        setFailed(false);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) fail(err, setFailed);
      });
    return () => controller.abort();
  }, [key, view.by, view.window, fail]);

  const ms = useCallback(
    (v: number | null) =>
      v === null ? '—' : t('operatorUsage.detail.ms', { value: formatNumber(v) }),
    [t, formatNumber],
  );
  const columns = useMemo<DataTableColumn<OperatorOrganisation>[]>(
    () => [
      {
        id: 'organisation',
        header: t(`${p}.columns.organisation`),
        maxWidth: '16rem',
        cell: (o) => (
          <Link
            href={routes.operatorUsage(o.id)}
            aria-label={t(`${p}.open`, { name: o.name })}
            className="text-primary-text underline underline-offset-2"
          >
            {o.name}
          </Link>
        ),
      },
      {
        id: 'requests',
        header: t(`${p}.columns.requests`),
        align: 'end',
        cell: (o) => formatNumber(windowOf(o.usage, view.window).requests),
      },
      {
        id: 'errors5xx',
        header: t(`${p}.columns.errors5xx`),
        align: 'end',
        cell: (o) => {
          const w = windowOf(o.usage, view.window);
          const rate = errorRate(w.requests, w.errors5xx);
          return (
            <span className="flex flex-col items-end">
              <span className={w.errors5xx > 0 ? 'font-medium text-danger-text' : undefined}>
                {formatNumber(w.errors5xx)}
              </span>
              {rate !== null && w.errors5xx > 0 ? (
                <span className="text-xs text-muted">
                  {t('operatorUsage.detail.errorRate', {
                    rate: formatNumber(rate, { style: 'percent', maximumFractionDigits: 2 }),
                  })}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'errors4xx',
        header: t(`${p}.columns.errors4xx`),
        align: 'end',
        cell: (o) => formatNumber(windowOf(o.usage, view.window).errors4xx),
      },
      {
        id: 'throttled',
        header: t(`${p}.columns.throttled`),
        align: 'end',
        cell: (o) => formatNumber(windowOf(o.usage, view.window).throttled),
      },
      {
        id: 'p95',
        header: t(`${p}.columns.p95`),
        align: 'end',
        cell: (o) => ms(windowOf(o.usage, view.window).p95),
      },
    ],
    [t, formatNumber, ms, view.window],
  );

  return (
    <>
      <PageTitle title={t('operatorUsage.title')} />
      <PageHeader title={t('operatorUsage.title')} description={t('operatorUsage.description')} />
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-semibold">{t(`${p}.heading`)}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-medium sm:w-44">
              {t(`${p}.window`)}
              <Select
                aria-label={t(`${p}.window`)}
                value={view.window}
                onValueChange={(v) => onChange({ window: v as TopWindow })}
                options={TOP_WINDOWS.map((w) => ({ value: w, label: t(`${p}.windows.${w}`) }))}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium sm:w-44">
              {t(`${p}.by`)}
              <Select
                aria-label={t(`${p}.by`)}
                value={view.by}
                onValueChange={(v) => onChange({ by: v as TopMetric })}
                options={TOP_METRICS.map((m) => ({ value: m, label: t(`${p}.metrics.${m}`) }))}
              />
            </label>
          </div>
        </div>
        {failed && !rows ? (
          <Banner
            tone="danger"
            action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
          >
            {t('operatorUsage.loadFailed')}
          </Banner>
        ) : (
          <DataTable
            label={t(`${p}.tableLabel`)}
            columns={columns}
            rows={rows ?? []}
            getRowId={(o) => o.id}
            loading={rows === null}
            empty={<EmptyState icon={Activity} title={t(`${p}.empty`)} />}
          />
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------ one organisation's usage

function Tile({
  label,
  value,
  note,
  tone,
  testId,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: 'danger';
  testId?: string;
}) {
  return (
    <div
      className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-surface p-3"
      data-testid={testId}
    >
      <dt className="text-sm text-muted">{label}</dt>
      <dd
        className={
          tone === 'danger'
            ? 'text-lg font-semibold tabular-nums text-danger-text'
            : 'text-lg font-semibold tabular-nums text-text'
        }
      >
        {value}
      </dd>
      {note ? <dd className="text-xs text-muted">{note}</dd> : null}
    </div>
  );
}

function OrganisationUsage({
  view,
  onChange,
}: {
  view: UsageView;
  onChange: (patch: Partial<UsageView>) => void;
}) {
  const { t, formatNumber, formatDate, formatDateTime, locale } = useI18n();
  const fail = useFail();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const d = 'operatorUsage.detail';
  // the answer of the query it belongs to (the usage, or "not found"); another query loads first
  const key = `${view.organisation}|${view.range}|${reload}`;
  const [result, setResult] = useState<{ key: string; data: OperatorUsage | null } | null>(null);
  const current = result?.key === key ? result : null;
  const data = current?.data ?? null;
  const missing = !!current && current.data === null;

  useEffect(() => {
    const controller = new AbortController();
    operatorUsageApi
      .organisation(view.organisation, view.range, controller.signal)
      .then((u) => {
        setResult({ key, data: u });
        setFailed(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (toOperatorError(err).status === 404) setResult({ key, data: null });
        else fail(err, setFailed);
      });
    return () => controller.abort();
  }, [key, view.organisation, view.range, fail]);

  const n = (v: number) => formatNumber(v);
  const axis = (v: number) => formatNumber(v, { notation: v >= 10_000 ? 'compact' : 'standard' });
  const ms = (v: number | null) => (v === null ? t(`${d}.none`) : t(`${d}.ms`, { value: n(v) }));

  const back = (
    <Button asChild variant="ghost" size="sm">
      <Link href={routes.operatorUsage()}>
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t(`${d}.back`)}
      </Link>
    </Button>
  );
  const rangeSelect = (
    <label className="flex flex-col gap-1.5 text-sm font-medium sm:w-48">
      {t(`${d}.range`)}
      <Select
        aria-label={t(`${d}.range`)}
        value={view.range}
        onValueChange={(v) => onChange({ range: v as UsageRange })}
        options={USAGE_RANGES.map((r) => ({ value: r, label: t(`${d}.ranges.${r}`) }))}
      />
    </label>
  );

  if (missing) {
    return (
      <>
        <PageTitle title={t('operatorUsage.title')} />
        <div className="mb-4">{back}</div>
        <Banner tone="warning">{t(`${d}.notFound`)}</Banner>
      </>
    );
  }
  if (failed && !data) {
    return (
      <>
        <PageTitle title={t('operatorUsage.title')} />
        <div className="mb-4">{back}</div>
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((x) => x + 1)}>{t('common.retry')}</Button>}
        >
          {t('operatorUsage.loadFailed')}
        </Banner>
      </>
    );
  }
  if (!data) {
    return (
      <>
        <PageTitle title={t('operatorUsage.title')} />
        <div className="mb-4">{back}</div>
        <p role="status" className="text-base text-muted">
          {t('common.loading')}
        </p>
      </>
    );
  }

  const hourly = data.interval === 'hour';
  const intervalText = t(hourly ? `${d}.byHour` : `${d}.byDay`);
  // UTC on purpose: the hours and days of the counts are UTC hours and days
  const labels = data.series.map((p) =>
    hourly
      ? formatDateTime(p.start, {
          timeZone: 'UTC',
          dateStyle: undefined,
          timeStyle: undefined,
          ...(data.range === '24h'
            ? { hour: '2-digit', minute: '2-digit' }
            : { day: 'numeric', month: 'short', hour: '2-digit' }),
        })
      : formatDate(p.start, {
          timeZone: 'UTC',
          dateStyle: undefined,
          ...(data.range === '13m'
            ? { month: 'short', year: '2-digit' }
            : { day: 'numeric', month: 'short' }),
        }),
  );
  const longLabels = data.series.map((p) =>
    hourly
      ? formatDateTime(p.start, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })
      : formatDate(p.start, { timeZone: 'UTC' }),
  );
  const empty = data.totals.requests === 0 && data.jobs.length === 0;
  const totals = data.totals;
  const rate = errorRate(totals.requests, totals.errors_5xx);
  const cs = `${d}.charts.series`;
  const routeName = (r: OperatorUsage['routes'][number]) =>
    r.method ? `${r.method} ${r.route}` : t(`${d}.routes.other`);

  return (
    <>
      <PageTitle title={`${t('operatorUsage.title')}: ${data.organisation.name}`} />
      <div className="mb-2">{back}</div>
      <PageHeader
        title={data.organisation.name}
        description={
          data.as_of
            ? t(`${d}.asOf`, { time: formatDateTime(data.as_of) })
            : t('operatorUsage.description')
        }
        actions={rangeSelect}
      />
      {empty ? (
        <Banner tone="info" className="mb-4">
          {t(`${d}.noData`)}
        </Banner>
      ) : null}

      <dl
        className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        data-testid="usage-totals"
      >
        <Tile label={t(`${d}.tiles.requests`)} value={n(totals.requests)} testId="usage-requests" />
        <Tile
          label={t(`${d}.tiles.errors5xx`)}
          value={n(totals.errors_5xx)}
          tone={totals.errors_5xx > 0 ? 'danger' : undefined}
          note={
            rate !== null
              ? t(`${d}.errorRate`, {
                  rate: formatNumber(rate, { style: 'percent', maximumFractionDigits: 2 }),
                })
              : undefined
          }
          testId="usage-errors-5xx"
        />
        <Tile label={t(`${d}.tiles.errors4xx`)} value={n(totals.errors_4xx)} />
        <Tile label={t(`${d}.tiles.throttled`)} value={n(totals.throttled)} />
        <Tile label={t(`${d}.tiles.avg`)} value={ms(totals.avg_ms)} />
        <Tile label={t(`${d}.tiles.p95`)} value={ms(totals.p95_ms)} testId="usage-p95" />
        <Tile
          label={t(`${d}.tiles.imports`)}
          value={n(data.imports.runs)}
          note={
            data.imports.failed > 0
              ? t(`${d}.failedRuns`, { count: data.imports.failed })
              : undefined
          }
        />
        <Tile
          label={t(`${d}.tiles.exports`)}
          value={n(data.exports.runs)}
          note={
            data.exports.failed > 0
              ? t(`${d}.failedRuns`, { count: data.exports.failed })
              : undefined
          }
        />
      </dl>

      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <UsageChart
          title={t(`${d}.charts.requests`)}
          intervalText={intervalText}
          labels={labels}
          longLabels={longLabels}
          format={axis}
          testId="usage-chart-requests"
          series={[
            {
              key: 'requests',
              name: t(`${cs}.requests`),
              values: data.series.map((p) => p.requests),
              color: REQUESTS_COLOR,
            },
          ]}
        />
        <UsageChart
          title={t(`${d}.charts.errors`)}
          intervalText={intervalText}
          labels={labels}
          longLabels={longLabels}
          format={axis}
          testId="usage-chart-errors"
          series={[
            {
              key: 'errors5xx',
              name: t(`${cs}.errors5xx`),
              values: data.series.map((p) => p.errors_5xx),
              color: SERVER_ERRORS_COLOR,
            },
            {
              key: 'errors4xx',
              name: t(`${cs}.errors4xx`),
              values: data.series.map((p) => p.errors_4xx),
              color: CLIENT_ERRORS_COLOR,
            },
          ]}
        />
        <UsageChart
          title={t(`${d}.charts.latency`)}
          intervalText={intervalText}
          labels={labels}
          longLabels={longLabels}
          format={axis}
          latency
          testId="usage-chart-latency"
          series={[
            {
              key: 'p95',
              name: t(`${cs}.p95`),
              values: data.series.map((p) => p.p95_ms),
              color: LATENCY_COLOR,
            },
          ]}
        />
        <section
          aria-labelledby="usage-size-heading"
          className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-5"
        >
          <h3 id="usage-size-heading" className="text-md font-semibold">
            {t(`${d}.sizeHeading`)}
          </h3>
          <dl className="grid grid-cols-3 gap-3" data-testid="usage-size">
            <Tile
              label={t(`${d}.tiles.assets`)}
              value={data.size.active_assets === null ? '—' : n(data.size.active_assets)}
            />
            <Tile
              label={t(`${d}.tiles.users`)}
              value={data.size.users === null ? '—' : n(data.size.users)}
            />
            <Tile
              label={t(`${d}.tiles.storage`)}
              value={
                data.size.storage_bytes === null
                  ? t(`${d}.unknown`)
                  : formatBytes(data.size.storage_bytes, locale)
              }
            />
          </dl>
          {data.size.counted_at ? (
            <p className="text-sm text-muted">
              {t(`${d}.sizeNote`, { time: formatDateTime(data.size.counted_at) })}
            </p>
          ) : null}
        </section>
      </div>

      <div className="mb-6 flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t(`${d}.routes.heading`)}</h2>
        <p className="text-sm text-muted">{t(`${d}.routes.description`)}</p>
        <DataTable
          label={t(`${d}.routes.tableLabel`)}
          rows={data.routes}
          getRowId={(r) => `${r.method ?? ''} ${r.route}`}
          empty={<EmptyState icon={Activity} title={t(`${d}.routes.empty`)} />}
          columns={[
            {
              id: 'route',
              header: t(`${d}.routes.route`),
              mono: true,
              maxWidth: '24rem',
              // rtl-ignore: a route pattern is code, read left to right
              cell: (r) => <bdi dir="ltr">{routeName(r)}</bdi>,
            },
            {
              id: 'requests',
              header: t(`${d}.routes.requests`),
              align: 'end',
              cell: (r) => n(r.requests),
            },
            {
              id: 'errors',
              header: t(`${d}.routes.errors`),
              align: 'end',
              cell: (r) => `${n(r.errors_4xx)} / ${n(r.errors_5xx)}`,
            },
            { id: 'avg', header: t(`${d}.routes.avg`), align: 'end', cell: (r) => ms(r.avg_ms) },
            {
              id: 'total',
              header: t(`${d}.routes.total`),
              align: 'end',
              cell: (r) => ms(r.total_ms),
            },
          ]}
        />
      </div>

      <div className="mb-6 flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t(`${d}.jobs.heading`)}</h2>
        <DataTable
          label={t(`${d}.jobs.tableLabel`)}
          rows={data.jobs}
          getRowId={(j) => j.queue}
          empty={<EmptyState icon={Activity} title={t(`${d}.jobs.empty`)} />}
          columns={[
            {
              id: 'queue',
              header: t(`${d}.jobs.queue`),
              mono: true,
              cell: (j) => <bdi dir="ltr">{j.queue}</bdi>,
            },
            {
              id: 'completed',
              header: t(`${d}.jobs.completed`),
              align: 'end',
              cell: (j) => n(j.completed),
            },
            {
              id: 'failed',
              header: t(`${d}.jobs.failed`),
              align: 'end',
              cell: (j) => (
                <span className={j.failed > 0 ? 'font-medium text-danger-text' : undefined}>
                  {n(j.failed)}
                </span>
              ),
            },
            {
              id: 'skipped',
              header: t(`${d}.jobs.skipped`),
              align: 'end',
              cell: (j) => n(j.skipped),
            },
            { id: 'avg', header: t(`${d}.jobs.avg`), align: 'end', cell: (j) => ms(j.avg_ms) },
          ]}
        />
      </div>
    </>
  );
}
