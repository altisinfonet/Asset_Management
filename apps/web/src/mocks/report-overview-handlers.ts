import type { components } from '@assettracker/api-client';
import { dayInZone, weekStartOf } from '@assettracker/schemas';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { hasPermission } from '@/lib/auth/permissions';
import { problem, requireSession } from './http';
import { currentOrganisationIntl, currentOrganisationTimeZone } from './onboarding-handlers';
import { nowIso } from './registry-handlers';

/**
 * Mock of `GET /v1/reports/overview` (founder request 2026-12-08), mirroring apps/api/src/reports/overview.ts: the
 * same period rules (the organisation's days, ED-84; default 30 days, `to` not after today, at most 731 days and 400 buckets, auto interval
 * day / week / month), the same cards and series behind the same permissions. The numbers are a deterministic
 * pattern per series and day (quieter at weekends, smaller for a site-limited user) rather than a replay of the mock
 * records, which hold too little history to draw a year. Mock-only; never part of the production bundle.
 */
type S = components['schemas'];
type Interval = 'day' | 'week' | 'month';

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const add = (d: string, n: number) => iso(ms(d) + n * DAY);
const realDate = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(ms(v)) && iso(ms(v)) === v;

const CARDS: Array<{ key: S['ReportOverviewCard']['key']; permission: string; base: number }> = [
  { key: 'overdue_returns', permission: 'asset:read', base: 7 },
  { key: 'licenses_full', permission: 'license:read', base: 3 },
  { key: 'licenses_expiring', permission: 'license:read', base: 2 },
  { key: 'warranties_ending', permission: 'asset:read', base: 12 },
  { key: 'open_repairs', permission: 'repair:read', base: 5 },
  { key: 'stocktake_missing', permission: 'stocktake:read', base: 4 },
];

const SERIES: Array<{
  key: S['ReportOverviewSeries']['key'];
  chart: 'assets' | 'people' | 'stock' | 'licenses';
  permission: string;
  base: number;
}> = [
  { key: 'checkouts', chart: 'assets', permission: 'asset:read', base: 9 },
  { key: 'checkins', chart: 'assets', permission: 'asset:read', base: 7 },
  { key: 'new_assets', chart: 'assets', permission: 'asset:read', base: 3 },
  { key: 'repairs', chart: 'assets', permission: 'repair:read', base: 1.2 },
  { key: 'people_added', chart: 'people', permission: 'person:read', base: 1.5 },
  { key: 'people_archived', chart: 'people', permission: 'person:read', base: 0.6 },
  { key: 'accessories_out', chart: 'stock', permission: 'accessory:read', base: 5 },
  { key: 'consumables_out', chart: 'stock', permission: 'consumable:read', base: 11 },
  { key: 'consumables_received', chart: 'stock', permission: 'consumable:read', base: 9 },
  { key: 'seats_given', chart: 'licenses', permission: 'license:read', base: 2.5 },
  { key: 'seats_freed', chart: 'licenses', permission: 'license:read', base: 1.4 },
];
const CHARTS = ['assets', 'people', 'stock', 'licenses'] as const;

/** A stable number in [0, 1) for a text. */
function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return (h % 10_000) / 10_000;
}

/** One day's count of a series: weekday rhythm, a slow trend and noise; receipts come in on Mondays. */
function daily(key: string, date: string, base: number, scale: number): number {
  const weekday = new Date(ms(date)).getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  if (key === 'consumables_received') return weekday === 1 ? Math.round(base * 5 * scale) : 0;
  const trend = 1 + 0.25 * Math.sin(ms(date) / (DAY * 45));
  const v = base * trend * (weekend ? 0.15 : 1) * (0.5 + hash01(`${key}:${date}`)) * scale;
  return Math.max(0, Math.round(v));
}

/** ED-86: weeks start on the organisation's first day of the week (`firstDay`, ISO 1 Monday ... 7 Sunday). */
function trunc(date: string, interval: Interval, firstDay = 1): string {
  if (interval === 'day') return date;
  if (interval === 'month') return `${date.slice(0, 7)}-01`;
  return weekStartOf(date, firstDay);
}
function next(key: string, interval: Interval): string {
  if (interval === 'day') return add(key, 1);
  if (interval === 'week') return add(key, 7);
  const d = new Date(ms(key));
  d.setUTCMonth(d.getUTCMonth() + 1);
  return iso(d.getTime());
}

const bad = (name: string, message: string) =>
  problem(400, 'bad-request', 'Bad request', {
    detail: `Query parameter "${name}": ${message}`,
    errors: [{ pointer: `query:${name}`, message, code: 'invalid' }],
  });

export function overviewResponse(
  url: URL,
  user: { permissions: readonly string[]; locationScope: readonly string[] | null },
): Response {
  const zone = currentOrganisationTimeZone();
  const firstDay = currentOrganisationIntl().first_day_of_week;
  const today = dayInZone(zone, new Date(nowIso()));
  const q = url.searchParams;
  for (const name of ['from', 'to'] as const) {
    const v = q.get(name);
    if (v !== null && !realDate(v)) return bad(name, 'must be a date (YYYY-MM-DD)');
  }
  const intervalParam = q.get('interval');
  if (intervalParam !== null && !['day', 'week', 'month'].includes(intervalParam)) {
    return bad('interval', 'must be day, week or month');
  }
  const to = q.get('to') ?? today;
  if (to > today) return bad('to', `must not be after today (${today} in ${zone})`);
  const from = q.get('from') ?? add(to, -29);
  if (from > to) return bad('from', 'must not be after "to"');
  const days = Math.round((ms(to) - ms(from)) / DAY) + 1;
  if (days > 731) return bad('from', 'the period is at most 731 days');
  const interval: Interval =
    (intervalParam as Interval | null) ?? (days <= 31 ? 'day' : days <= 186 ? 'week' : 'month');
  const buckets: Array<{ key: string; start: string; end: string }> = [];
  for (let k = trunc(from, interval, firstDay); k <= to; k = next(k, interval)) {
    const last = add(next(k, interval), -1);
    buckets.push({ key: k, start: k < from ? from : k, end: last > to ? to : last });
    if (buckets.length > 400)
      return bad('interval', 'at most 400 buckets: choose a longer interval');
  }
  const scale = user.locationScope ? 0.4 : 1;
  const may = (p: string) => hasPermission(user.permissions, p);
  const index = new Map(buckets.map((b, i) => [b.key, i]));

  const charts = CHARTS.map((chart) => ({
    key: chart,
    series: SERIES.filter((s) => s.chart === chart && may(s.permission)).map((s) => {
      const values = buckets.map(() => 0);
      const previous = buckets.map(() => 0);
      for (let d = add(from, -days); d <= to; d = add(d, 1)) {
        const current = d >= from;
        const i = index.get(trunc(current ? d : add(d, days), interval, firstDay));
        if (i === undefined) continue;
        (current ? values : previous)[i]! += daily(s.key, d, s.base, scale);
      }
      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
      return { key: s.key, values, previous, total: sum(values), previous_total: sum(previous) };
    }),
  })).filter((c) => c.series.length > 0);

  const cards = CARDS.filter((c) => may(c.permission)).map((c) => {
    const at = (d: string) =>
      Math.max(0, Math.round(c.base * scale * (0.6 + hash01(`${c.key}:${d}`) * 0.9)));
    return c.key === 'stocktake_missing'
      ? {
          key: c.key,
          kind: 'period' as const,
          value: at(`${from}/${to}`),
          previous: days > 60 ? 0 : at(`${add(from, -days)}/${add(from, -1)}`),
        }
      : { key: c.key, kind: 'point_in_time' as const, value: at(to), previous: at(from) };
  });

  const body: S['ReportOverview'] = {
    from,
    to,
    previous_from: add(from, -days),
    previous_to: add(from, -1),
    days,
    interval,
    first_day_of_week: firstDay,
    time_zone: zone,
    as_of: nowIso(),
    buckets: buckets.map((b) => ({ start: b.start, end: b.end })),
    cards,
    charts,
  };
  return HttpResponse.json(body);
}

/** `GET /v1/reports/overview`: before `/v1/reports/:key`, which would take "overview" as a report key. */
export const reportOverviewHandlers: HttpHandler[] = [
  http.get('/v1/reports/overview', ({ request }) => {
    const guard = requireSession(request, { permission: 'report:read' });
    if (!guard.ok) return guard.response;
    return overviewResponse(new URL(request.url), guard.user);
  }),
];
