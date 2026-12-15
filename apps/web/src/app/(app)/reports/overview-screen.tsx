'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  ClipboardCheck,
  ClockAlert,
  Coins,
  FileChartColumn,
  History,
  Hourglass,
  KeyRound,
  MapPin,
  Minus,
  ShieldCheck,
  TrendingDown,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ActivityChart } from '@/components/reports/activity-chart';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import type { Translator } from '@/i18n/translator';
import { cn } from '@/lib/cn';
import { reportsApi, type ReportDefinition } from '@/lib/reports/api';
import {
  RANGE_PRESETS,
  REPORT_GROUPS,
  addDays,
  cardTarget,
  changeOf,
  overviewApi,
  rangeDates,
  rangeFromParams,
  reportGroup,
  todayUtc,
  type OverviewCard,
  type OverviewRange,
  type RangePreset,
  type ReportGroup,
  type ReportOverview,
} from '@/lib/reports/overview';
import { useAuth } from '@/lib/auth/auth-context';
import { routes } from '@/lib/routes';

const GROUP_ICONS: Record<ReportGroup, LucideIcon> = {
  assets: Boxes,
  custody: ArrowLeftRight,
  licenses: KeyRound,
  money: Coins,
  stocktake: ClipboardCheck,
};

const REPORT_ICONS: Record<string, LucideIcon> = {
  inventory: Boxes,
  assets_by_location: MapPin,
  asset_aging: Hourglass,
  warranty_expiry: ShieldCheck,
  assets_by_assignee: UserRound,
  checkout_history: History,
  loaners_overdue: ClockAlert,
  license_expiry: KeyRound,
  cost_summary: Coins,
  depreciation: TrendingDown,
  stocktake_variance: ClipboardCheck,
};

/**
 * The Reports overview (founder request 2026-12-08, ED-72 amendment): a period at the top (kept in the address), the
 * summary cards with the change against the previous period (each opens the matching report or list), the activity
 * charts of the period with the previous one, and every standard report as a card, grouped. An old link to a report
 * (`/reports?report=...`) is forwarded to the report runner (`/reports/run`).
 */
export function ReportsOverviewScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const legacy = params.get('report');
  const query = params.toString();

  useEffect(() => {
    if (legacy) router.replace(`${routes.reportsRun}?${query}`);
  }, [legacy, query, router]);

  if (legacy) return <Skeleton className="h-40 w-full" />;
  return <Overview />;
}

function Overview() {
  const { t, formatDate, formatDateTime } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [range, setRange] = useState<OverviewRange>(() => rangeFromParams(params));
  const today = todayUtc();
  // ED-86: the financial-year periods follow the organisation's start month
  const fyStart = useAuth().me?.tenant.financial_year_start_month ?? 1;
  const dates = useMemo(() => rangeDates(range, today, fyStart), [range, today, fyStart]);

  const choose = (next: OverviewRange) => {
    setRange(next);
    router.replace(routes.reportsOverview(next), { scroll: false });
  };

  const overview = useQuery({
    queryKey: ['reports', 'overview', dates?.from ?? null, dates?.to ?? null],
    queryFn: () => overviewApi.get(dates!),
    enabled: !!dates,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const catalogue = useQuery({
    queryKey: ['reports', 'catalogue'],
    queryFn: () => reportsApi.catalogue(),
    staleTime: 5 * 60_000,
  });
  const data = overview.data;
  const day = (date: string) => formatDate(`${date}T00:00:00Z`, { timeZone: 'UTC' });

  return (
    <>
      <PageTitle title={t('reports.title')} />
      <PageHeader title={t('reports.title')} description={t('reports.overview.description')} />

      <div className="flex flex-col gap-6">
        <RangePicker range={range} today={today} onChange={choose} />
        {data ? (
          <p className="-mt-3 text-sm text-muted" data-testid="overview-period">
            {t('reports.overview.range.summary', {
              from: day(data.from),
              to: day(data.to),
              previousFrom: day(data.previous_from),
              previousTo: day(data.previous_to),
            })}
            {' · '}
            <span className="whitespace-nowrap">
              {t('reports.overview.asOf', { time: formatDateTime(data.as_of) })}
            </span>
          </p>
        ) : null}

        {overview.error ? (
          <Banner
            tone="danger"
            action={<Button onClick={() => void overview.refetch()}>{t('common.retry')}</Button>}
          >
            {t('reports.overview.loadFailed')}
          </Banner>
        ) : !data ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
            <span className="sr-only">{t('common.loading')}</span>
          </div>
        ) : (
          <div
            className={cn(
              'flex flex-col gap-6 transition-opacity',
              overview.isPlaceholderData && 'opacity-60',
            )}
            aria-busy={overview.isFetching}
          >
            <SummaryCards data={data} />
            <section aria-labelledby="overview-charts" className="flex flex-col gap-3">
              <h2 id="overview-charts" className="text-lg font-semibold text-text">
                {t('reports.overview.charts.heading')}
              </h2>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {data.charts.map((chart) => (
                  <ActivityChart
                    key={chart.key}
                    chart={chart}
                    overview={data}
                    title={t(`reports.overview.charts.${chart.key}`)}
                  />
                ))}
              </div>
            </section>
          </div>
        )}

        <AllReports reports={catalogue.data ?? null} failed={!!catalogue.error} />
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ period

function RangePicker({
  range,
  today,
  onChange,
}: {
  range: OverviewRange;
  today: string;
  onChange: (next: OverviewRange) => void;
}) {
  const { t } = useI18n();
  const [from, setFrom] = useState(range.from ?? addDays(today, -29));
  const [to, setTo] = useState(range.to ?? today);
  const custom = range.range === 'custom';
  const valid = rangeDates({ range: 'custom', from, to }, today) !== null;
  const appliedInvalid = custom && rangeDates(range, today) === null;
  return (
    <section
      aria-label={t('reports.overview.range.label')}
      className="flex flex-wrap items-end gap-3"
      data-testid="overview-range"
    >
      <div className="flex w-full flex-col gap-1.5 sm:w-56">
        <label htmlFor="overview-range" className="text-sm font-medium">
          {t('reports.overview.range.label')}
        </label>
        <Select
          id="overview-range"
          value={range.range}
          onValueChange={(next) =>
            onChange(
              next === 'custom' ? { range: 'custom', from, to } : { range: next as RangePreset },
            )
          }
          options={RANGE_PRESETS.map((p) => ({
            value: p,
            label: t(`reports.overview.range.presets.${p}`),
          }))}
        />
      </div>
      {custom ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) onChange({ range: 'custom', from, to });
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="overview-from" className="text-sm font-medium">
              {t('reports.overview.range.from')}
            </label>
            <Input
              id="overview-from"
              type="date"
              value={from}
              max={to || today}
              invalid={!valid}
              aria-describedby={!valid || appliedInvalid ? 'overview-range-error' : undefined}
              onChange={(event) => setFrom(event.target.value)}
              className="w-40"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="overview-to" className="text-sm font-medium">
              {t('reports.overview.range.to')}
            </label>
            <Input
              id="overview-to"
              type="date"
              value={to}
              min={from}
              max={today}
              invalid={!valid}
              aria-describedby={!valid || appliedInvalid ? 'overview-range-error' : undefined}
              onChange={(event) => setTo(event.target.value)}
              className="w-40"
            />
          </div>
          <Button type="submit" disabled={!valid}>
            {t('reports.overview.range.apply')}
          </Button>
          {!valid || appliedInvalid ? (
            <p id="overview-range-error" role="alert" className="w-full text-sm text-danger-text">
              {t('reports.overview.range.invalid')}
            </p>
          ) : null}
        </form>
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ cards

function SummaryCards({ data }: { data: ReportOverview }) {
  const { t, formatDate } = useI18n();
  if (data.cards.length === 0) return null;
  const endsToday = data.to === todayUtc(new Date(data.as_of));
  const start = formatDate(`${data.from}T00:00:00Z`, { timeZone: 'UTC' });
  const hasPoint = data.cards.some((c) => c.kind === 'point_in_time');
  const hasPeriod = data.cards.some((c) => c.kind === 'period');
  return (
    <section aria-labelledby="overview-cards" className="flex flex-col gap-3">
      <div className="relative flex items-center gap-1">
        <h2 id="overview-cards" className="text-lg font-semibold text-text">
          {t('reports.overview.cards.heading')}
        </h2>
        <InfoTip label={t('reports.overview.cards.about')} data-testid="overview-cards-about">
          <ul className="flex flex-col gap-2">
            <li>{t('reports.overview.cards.aboutZone', { zone: data.time_zone })}</li>
            {hasPoint ? (
              <li>
                {endsToday
                  ? t('reports.overview.cards.nowCaption', { date: start })
                  : t('reports.overview.cards.pointCaption')}
              </li>
            ) : null}
            {hasPeriod ? (
              <li>
                {t('reports.overview.cards.periodCaption', {
                  name: t('reports.overview.cards.stocktake_missing'),
                })}
              </li>
            ) : null}
          </ul>
        </InfoTip>
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.cards.map((card) => (
          <li key={card.key} className="min-w-0">
            <SummaryCard card={card} data={data} start={start} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SummaryCard({
  card,
  data,
  start,
}: {
  card: OverviewCard;
  data: ReportOverview;
  start: string;
}) {
  const { t, formatNumber } = useI18n();
  const label = t(`reports.overview.cards.${card.key}`);
  const target = cardTarget(card.key);
  const change = changeOf(card.value, card.previous);
  const when =
    card.kind === 'period'
      ? t('reports.overview.cards.whenPrevious', { days: data.days })
      : t('reports.overview.cards.whenStart', { date: start });
  const previous = formatNumber(card.previous);
  const hint =
    card.kind === 'period' ? t('reports.overview.cards.stocktake_missingHint') : undefined;
  return (
    <Link
      href={target.href}
      title={hint}
      data-testid={`overview-card-${card.key}`}
      className="group flex h-full flex-col gap-1.5 rounded-xl border border-border bg-surface p-4 shadow-sm hover:border-primary"
    >
      <span className="text-sm font-medium text-muted">{label}</span>
      <span className="text-3xl leading-none font-semibold text-text tabular-nums">
        {formatNumber(card.value)}
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        {change.kind === 'up' || change.kind === 'down' ? (
          <>
            <span className="sr-only">
              {t(`reports.overview.cards.${change.kind}`, {
                percent: formatNumber(change.percent),
                when,
                previous,
              })}
            </span>
            {/* Every card counts something that is worse when it grows, so a rise is the danger tone. */}
            <Badge
              aria-hidden
              tone={change.kind === 'up' ? 'danger' : 'success'}
              icon={change.kind === 'up' ? ArrowUpRight : ArrowDownRight}
            >
              {t('reports.overview.cards.percent', { percent: formatNumber(change.percent) })}
            </Badge>
            <span aria-hidden>{t('reports.overview.cards.versus', { when, previous })}</span>
          </>
        ) : change.kind === 'same' ? (
          <Badge tone="neutral" icon={Minus}>
            {t('reports.overview.cards.sameAs', { when, previous })}
          </Badge>
        ) : change.kind === 'new' ? (
          <span>
            {t(
              card.kind === 'period'
                ? 'reports.overview.cards.wasZeroIn'
                : 'reports.overview.cards.wasZeroOn',
              { when },
            )}
          </span>
        ) : (
          <span>{t('reports.overview.cards.noChange')}</span>
        )}
      </span>
      <span className="sr-only">
        {t(
          target.report ? 'reports.overview.cards.openReport' : 'reports.overview.cards.openList',
          {
            name: label,
          },
        )}
      </span>
    </Link>
  );
}

// ------------------------------------------------------------------------------------------------ all reports

function AllReports({ reports, failed }: { reports: ReportDefinition[] | null; failed: boolean }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="overview-all" className="flex flex-col gap-3">
      <h2 id="overview-all" className="text-lg font-semibold text-text">
        {t('reports.overview.all.heading')}
      </h2>
      {failed ? (
        <Banner tone="danger">{t('reports.loadFailed')}</Banner>
      ) : !reports ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        // columns, not a grid: the panels differ in height and this leaves no holes between them
        <div className="columns-1 gap-4 md:columns-2">
          {REPORT_GROUPS.map((group) => {
            const inGroup = reports.filter((r) => reportGroup(r.key) === group);
            if (inGroup.length === 0) return null;
            const GroupIcon = GROUP_ICONS[group];
            const headingId = `overview-group-${group}`;
            return (
              <section
                key={group}
                aria-labelledby={headingId}
                data-testid={`report-group-${group}`}
                className="mb-4 break-inside-avoid overflow-hidden rounded-xl border border-border bg-surface shadow-sm"
              >
                <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                  <GroupIcon aria-hidden className="size-5 shrink-0 text-muted" />
                  <h3 id={headingId} className="text-base font-semibold text-text">
                    {t(`reports.overview.all.groups.${group}`)}
                  </h3>
                  <span className="ms-auto text-sm text-muted">
                    {t('reports.overview.all.count', { count: inGroup.length })}
                  </span>
                </div>
                <ul className="divide-y divide-border">
                  {inGroup.map((report) => {
                    const Icon = REPORT_ICONS[report.key] ?? FileChartColumn;
                    return (
                      <li key={report.key}>
                        <Link
                          href={routes.reports(report.key)}
                          data-testid={`report-card-${report.key}`}
                          title={report.description}
                          className="flex items-center gap-3 px-4 py-3 hover:bg-sunken focus-visible:-outline-offset-2"
                        >
                          <span
                            aria-hidden
                            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-text"
                          >
                            <Icon className="size-4" />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="text-base font-medium text-text">{report.name}</span>
                            <span className="text-sm text-muted">{shortOf(report, t)}</span>
                          </span>
                          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

const SHORT_REPORTS = [
  'inventory',
  'assets_by_location',
  'asset_aging',
  'warranty_expiry',
  'assets_by_assignee',
  'checkout_history',
  'loaners_overdue',
  'license_expiry',
  'cost_summary',
  'depreciation',
  'stocktake_variance',
] as const;

/** The one-line description of a report on the overview; a report added later shows its own description. */
function shortOf(report: ReportDefinition, t: Translator['t']): string {
  const known = SHORT_REPORTS.find((key) => key === report.key);
  return known ? t(`reports.overview.all.short.${known}`) : report.description;
}
