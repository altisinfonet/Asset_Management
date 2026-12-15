import { financialYearOf } from '@assettracker/schemas';
import { organisationToday } from '@/lib/time-zone';
import type { components } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import { routes } from '@/lib/routes';

/**
 * The Reports overview (founder request 2026-12-08, ED-72 amendment): `GET /v1/reports/overview` and the page's
 * state. The period lives in the address like a list's filters (AT-019): `range` is a preset (`7d`, `30d`, `90d`,
 * `12m`) or `custom` with `from` and `to`; the default (30 days) leaves the address bare. Days are the organisation's days (ED-84), the
 * same days the server counts in.
 */
type S = components['schemas'];
export type ReportOverview = S['ReportOverview'];
export type OverviewCard = S['ReportOverviewCard'];
export type OverviewSeries = S['ReportOverviewSeries'];
export type OverviewChart = ReportOverview['charts'][number];
export type OverviewCardKey = OverviewCard['key'];
export type OverviewChartKey = OverviewChart['key'];
export type OverviewSeriesKey = OverviewSeries['key'];

/** ED-86: `fy` this financial year so far, `last_fy` the last whole one (the organisation's start month). */
export const RANGE_PRESETS = ['7d', '30d', '90d', '12m', 'fy', 'last_fy', 'custom'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export interface OverviewRange {
  range: RangePreset;
  from?: string;
  to?: string;
}
export const DEFAULT_RANGE: OverviewRange = { range: '30d' };
/** The longest period the API takes (two years and a day). */
export const MAX_DAYS = 731;

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ms = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date: string, days: number) =>
  new Date(ms(date) + days * DAY).toISOString().slice(0, 10);
/** Today as the organisation's day (what the server calls today, ED-84). */
export const todayUtc = (now: Date = new Date()) => organisationToday(now, 'utc');
const realDate = (v: string | null | undefined): v is string =>
  !!v && ISO.test(v) && !Number.isNaN(ms(v)) && new Date(ms(v)).toISOString().slice(0, 10) === v;

/** Reads the period from the address; anything unknown falls back to the last 30 days. */
export function rangeFromParams(params: { get(name: string): string | null }): OverviewRange {
  const range = params.get('range');
  if (range === 'custom') {
    const from = params.get('from');
    const to = params.get('to');
    return {
      range: 'custom',
      ...(realDate(from) ? { from } : {}),
      ...(realDate(to) ? { to } : {}),
    };
  }
  return RANGE_PRESETS.includes(range as RangePreset)
    ? { range: range as RangePreset }
    : DEFAULT_RANGE;
}

const PRESET_DAYS: Record<Exclude<RangePreset, 'custom' | 'fy' | 'last_fy'>, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '12m': 365,
};

/**
 * The days of a period (inclusive), or null when a custom one is not valid (missing, reversed, after today or longer
 * than the API allows).
 */
export function rangeDates(
  range: OverviewRange,
  today: string = todayUtc(),
  financialYearStartMonth = 1,
): { from: string; to: string } | null {
  // ED-86: the organisation's financial year (Settings > Organisation)
  if (range.range === 'fy') {
    return { from: financialYearOf(today, financialYearStartMonth).start, to: today };
  }
  if (range.range === 'last_fy') {
    const current = financialYearOf(today, financialYearStartMonth).start;
    const last = financialYearOf(addDays(current, -1), financialYearStartMonth);
    return { from: last.start, to: last.end };
  }
  if (range.range !== 'custom') {
    return { from: addDays(today, -(PRESET_DAYS[range.range] - 1)), to: today };
  }
  const { from, to } = range;
  if (!realDate(from) || !realDate(to)) return null;
  if (from > to || to > today) return null;
  if ((ms(to) - ms(from)) / DAY + 1 > MAX_DAYS) return null;
  return { from, to };
}

// ------------------------------------------------------------------------------------------------ change

export type Change =
  | { kind: 'up' | 'down'; percent: number }
  | { kind: 'same' }
  /** Nothing to compare with: the previous value was 0 (neutral wording, never "+infinity %"). */
  | { kind: 'new' }
  | { kind: 'none' };

/** The change of a card against what it is compared with; neutral when that was 0. */
export function changeOf(value: number, previous: number): Change {
  if (previous === 0) return value === 0 ? { kind: 'none' } : { kind: 'new' };
  if (value === previous) return { kind: 'same' };
  const percent = Math.round(((value - previous) / previous) * 100);
  return { kind: value > previous ? 'up' : 'down', percent: Math.abs(percent) };
}

// ------------------------------------------------------------------------------------------------ links

/** Where a card leads: the matching report already filtered, or the list when no report covers it. */
export function cardTarget(key: OverviewCardKey): { href: string; report: string | null } {
  switch (key) {
    case 'overdue_returns':
      return {
        href: routes.reports('assets_by_assignee', { overdue: 'true' }),
        report: 'assets_by_assignee',
      };
    case 'licenses_full':
      return { href: routes.licenses, report: null };
    case 'licenses_expiring':
      return {
        href: routes.reports('license_expiry', { within_days: '30' }),
        report: 'license_expiry',
      };
    case 'warranties_ending':
      return {
        href: routes.reports('warranty_expiry', { within_days: '30' }),
        report: 'warranty_expiry',
      };
    case 'open_repairs':
      return { href: routes.repairs(), report: null };
    case 'stocktake_missing':
      return {
        href: routes.reports('stocktake_variance', { result: 'missing', status: 'completed' }),
        report: 'stocktake_variance',
      };
  }
}

// ------------------------------------------------------------------------------------------------ report groups

export const REPORT_GROUPS = ['assets', 'custody', 'licenses', 'money', 'stocktake'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

/** The group of each standard report on the overview; a report added later shows under Assets. */
export function reportGroup(key: string): ReportGroup {
  switch (key) {
    case 'assets_by_assignee':
    case 'checkout_history':
    case 'loaners_overdue':
      return 'custody';
    case 'license_expiry':
      return 'licenses';
    case 'cost_summary':
    case 'depreciation':
      return 'money';
    case 'stocktake_variance':
      return 'stocktake';
    default:
      return 'assets';
  }
}

// ------------------------------------------------------------------------------------------------ series

/**
 * Every series of a chart in a fixed order: a series' colour follows the series (its place here), never how many
 * the caller may read, so a hidden series never repaints the others.
 */
export const CHART_SERIES: Record<OverviewChartKey, readonly OverviewSeriesKey[]> = {
  assets: ['checkouts', 'checkins', 'new_assets', 'repairs'],
  people: ['people_added', 'people_archived'],
  stock: ['accessories_out', 'consumables_out', 'consumables_received'],
  licenses: ['seats_given', 'seats_freed'],
};

/**
 * The chart colours in the order the palette validator passes (adjacent pairs at least 15 apart for normal vision and
 * 8 for colour-blind readers, light and dark): the design system's chart tokens 1, 3, 4, 2.
 */
export const SERIES_COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-2)',
] as const;

export const seriesColor = (chart: OverviewChartKey, key: OverviewSeriesKey) =>
  SERIES_COLORS[Math.max(0, CHART_SERIES[chart].indexOf(key)) % SERIES_COLORS.length]!;

/** Does the chart have anything to draw (this period or the previous)? */
export const chartHasData = (chart: OverviewChart) =>
  chart.series.some((s) => s.total > 0 || s.previous_total > 0);

/** Whole-number ticks for a y axis from 0 to at least `max`: steps of 1, 2 or 5 times a power of ten. */
export function yTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? 10 * magnitude,
  );
  const whole = Number.isInteger(step) ? step : Math.ceil(step);
  const top = Math.ceil(max / whole) * whole;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += whole) ticks.push(v);
  return ticks;
}

// ------------------------------------------------------------------------------------------------ CSV

const csvCell = (value: string | number) => {
  const text = String(value);
  // labels come from our own messages and dates; still quote anything a spreadsheet could read as a formula
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The numbers of one chart as CSV: one row per bucket, each series this period and the previous one. */
export function chartCsv(
  overview: Pick<ReportOverview, 'buckets'>,
  chart: OverviewChart,
  labels: {
    start: string;
    end: string;
    series: (key: OverviewSeriesKey) => string;
    previous: string;
  },
): string {
  const header = [
    labels.start,
    labels.end,
    ...chart.series.flatMap((s) => [
      labels.series(s.key),
      `${labels.series(s.key)} (${labels.previous})`,
    ]),
  ];
  const rows = overview.buckets.map((b, i) => [
    b.start,
    b.end,
    ...chart.series.flatMap((s) => [s.values[i] ?? 0, s.previous[i] ?? 0]),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** Saves text as a file (a Blob link, clicked and removed). */
export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// ------------------------------------------------------------------------------------------------ API

export const overviewApi = {
  async get(range: { from: string; to: string }): Promise<ReportOverview> {
    const { data } = await getApi().http.GET('/v1/reports/overview', {
      params: { query: { from: range.from, to: range.to } },
    });
    return data as ReportOverview;
  },
};
