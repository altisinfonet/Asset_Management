import { z } from 'zod';
import { ApiProblem } from '../platform/index.js';
import { assetScopeSql } from '../registry/index.js';
import { STOCKTAKE_SQL } from '../stocktakes/index.js';
import { dayInZone, startOfDayInZone, weekStartOf } from '@assettracker/schemas';
import {
  Prisma,
  type Tx,
  assetIdInScopeSql,
  isLocationScoped,
  locationScopeSql,
} from '../tenancy/index.js';

/**
 * The Reports overview (founder request 2026-12-08, ED-72 amendment): a handful of summary cards, each with the value
 * to compare it with, and activity series over a period with the previous period of the same length. Built only from
 * what the tenant already records (assignments, assets, repairs, people, stock movements, licence seats, stocktakes):
 * one grouped statement per card or series, a plain range on the event's own timestamp (index-friendly), no per-row
 * correlated subquery inside an aggregate (AUDIT B.49). Days, weeks and months are the days of the organisation's time
 * zone (ED-84; UTC before 0.6.9); weeks start on the organisation's first day of the week (ED-86; always Monday before
 * 0.8.0, still the day of every organisation created before it).
 *
 * Every function here runs inside the caller's tenant transaction (row-level security) and reads the location scope
 * the service sets for the card's or the series' own permission.
 */

export const OVERVIEW_INTERVALS = ['day', 'week', 'month'] as const;
export type OverviewInterval = (typeof OVERVIEW_INTERVALS)[number];
/** The longest period (two years and a day). */
export const OVERVIEW_MAX_DAYS = 731;
/** At most this many buckets (12 months by day fit). */
export const OVERVIEW_MAX_BUCKETS = 400;
/** The default period: the last 30 days, today included. */
export const OVERVIEW_DEFAULT_DAYS = 30;
/** "Ending soon" on the cards: within this many days. */
export const OVERVIEW_SOON_DAYS = 30;

const isoDate = z.iso
  .date()
  .refine((v) => new Date(`${v}T00:00:00Z`).getUTCFullYear() >= 1, 'year must be 1 or later');
export const overviewQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  interval: z.enum(OVERVIEW_INTERVALS).optional(),
});
export type OverviewQuery = z.output<typeof overviewQuerySchema>;

const DAY_MS = 86_400_000;
const ms = (date: string) => Date.parse(`${date}T00:00:00Z`);
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => dayOf(ms(date) + days * DAY_MS);

export interface OverviewBucket {
  /** The start of the whole day, week or month (what `date_trunc` gives): the key the counts are matched on. */
  key: string;
  start: string;
  end: string;
}

export interface OverviewPeriod {
  from: string;
  to: string;
  days: number;
  previousFrom: string;
  previousTo: string;
  interval: OverviewInterval;
  buckets: OverviewBucket[];
  /** The organisation's time zone (ED-84): the days, weeks and months are its days. */
  zone: string;
  /** [ORG-INTL] ED-86: the day its weeks start on (ISO: 1 Monday ... 7 Sunday). */
  firstDayOfWeek: number;
  /** ISO instants: the start of the previous period, of the period and the end of the period (exclusive). */
  at: { previousStart: string; start: string; end: string };
}

const badRequest = (name: string, message: string) =>
  new ApiProblem({
    code: 'bad-request',
    detail: `Query parameter "${name}": ${message}`,
    errors: [{ pointer: `query:${name}`, message, code: 'invalid' }],
  });

/** The interval picked when none is asked for: days up to a month, weeks up to about six months, then months. */
export function autoInterval(days: number): OverviewInterval {
  if (days <= 31) return 'day';
  if (days <= 186) return 'week';
  return 'month';
}

/** The start of the day, week (starting on `firstDay`, ISO 1 Monday ... 7 Sunday; ED-86) or month holding `date`. */
export function truncDate(date: string, interval: OverviewInterval, firstDay = 1): string {
  if (interval === 'day') return date;
  if (interval === 'month') return `${date.slice(0, 7)}-01`;
  return weekStartOf(date, firstDay);
}

function nextStart(key: string, interval: OverviewInterval): string {
  if (interval === 'day') return addDays(key, 1);
  if (interval === 'week') return addDays(key, 7);
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return dayOf(d.getTime());
}

/** The buckets covering `from`..`to` (inclusive UTC days), the first and last cut to the period. */
export function overviewBuckets(
  from: string,
  to: string,
  interval: OverviewInterval,
  firstDay = 1,
): OverviewBucket[] {
  const buckets: OverviewBucket[] = [];
  for (let key = truncDate(from, interval, firstDay); key <= to; key = nextStart(key, interval)) {
    const last = addDays(nextStart(key, interval), -1);
    buckets.push({ key, start: key < from ? from : key, end: last > to ? to : last });
    if (buckets.length > OVERVIEW_MAX_BUCKETS) break;
  }
  return buckets;
}

/**
 * Resolves and checks the period of a request; `today` is the organisation's day of the transaction's clock and
 * `zone` its time zone (ED-84): a day starts at midnight there.
 */
export function resolvePeriod(
  query: OverviewQuery,
  today: string,
  zone = 'UTC',
  firstDayOfWeek = 1,
): OverviewPeriod {
  const to = query.to ?? today;
  if (to > today) throw badRequest('to', `must not be after today (${today} in ${zone})`);
  const from = query.from ?? addDays(to, -(OVERVIEW_DEFAULT_DAYS - 1));
  if (from > to) throw badRequest('from', 'must not be after "to"');
  const days = Math.round((ms(to) - ms(from)) / DAY_MS) + 1;
  if (days > OVERVIEW_MAX_DAYS) {
    throw badRequest('from', `the period is at most ${OVERVIEW_MAX_DAYS} days`);
  }
  const interval = query.interval ?? autoInterval(days);
  const buckets = overviewBuckets(from, to, interval, firstDayOfWeek);
  if (buckets.length > OVERVIEW_MAX_BUCKETS) {
    throw badRequest(
      'interval',
      `at most ${OVERVIEW_MAX_BUCKETS} buckets: choose a longer interval`,
    );
  }
  const previousFrom = addDays(from, -days);
  return {
    from,
    to,
    days,
    previousFrom,
    previousTo: addDays(from, -1),
    interval,
    buckets,
    zone,
    firstDayOfWeek,
    at: {
      previousStart: startOfDayInZone(zone, previousFrom).toISOString(),
      start: startOfDayInZone(zone, from).toISOString(),
      end: startOfDayInZone(zone, addDays(to, 1)).toISOString(),
    },
  };
}

// ------------------------------------------------------------------------------------------------ series

export const SERIES_KEYS = [
  'checkouts',
  'checkins',
  'new_assets',
  'repairs',
  'people_added',
  'people_archived',
  'accessories_out',
  'consumables_out',
  'consumables_received',
  'seats_given',
  'seats_freed',
] as const;
export type SeriesKey = (typeof SERIES_KEYS)[number];

export const CHART_KEYS = ['assets', 'people', 'stock', 'licenses'] as const;
export type ChartKey = (typeof CHART_KEYS)[number];

interface SeriesSource {
  /** The event's timestamp column. */
  at: Prisma.Sql;
  /** What one event adds (`1` = a count; a quantity for stock). */
  amount: Prisma.Sql;
  /** FROM and the joins the scope needs. */
  from: () => Prisma.Sql;
  /** The series' own condition and the location scope (read when the statement is built). */
  where: () => Prisma.Sql;
}

const ONE = Prisma.sql`1`;
/** The row's asset is inside the location scope: a semi-join, not a join (AUDIT B.92; `true` when not scoped). */
const assetOf = (fk: string) => assetIdInScopeSql(Prisma.raw(fk));
const assetScope = () => (isLocationScoped() ? assetScopeSql() : Prisma.sql`true`);

/** Seats held by people and assets inside the scope (the seat list's rule, ED-66). */
const seatFrom = () =>
  isLocationScoped()
    ? Prisma.sql`app.license_seat x
        left join app.person p on p.tenant_id = x.tenant_id and p.id = x.person_id`
    : Prisma.sql`app.license_seat x`;
const seatScope = () =>
  isLocationScoped()
    ? Prisma.sql`(x.person_id is null or ${locationScopeSql(Prisma.sql`p.location_id`)})
        and (x.asset_id is null or ${assetOf('x.asset_id')})`
    : Prisma.sql`true`;

export const SERIES: Record<
  SeriesKey,
  { chart: ChartKey; permission: string; source: SeriesSource }
> = {
  checkouts: {
    chart: 'assets',
    permission: 'asset:read',
    source: {
      at: Prisma.sql`x.checked_out_at`,
      amount: ONE,
      from: () => Prisma.sql`app.assignment x`,
      where: () => Prisma.sql`x.asset_id is not null and ${assetOf('x.asset_id')}`,
    },
  },
  checkins: {
    chart: 'assets',
    permission: 'asset:read',
    source: {
      at: Prisma.sql`x.checked_in_at`,
      amount: ONE,
      from: () => Prisma.sql`app.assignment x`,
      where: () => Prisma.sql`x.asset_id is not null and ${assetOf('x.asset_id')}`,
    },
  },
  new_assets: {
    chart: 'assets',
    permission: 'asset:read',
    source: {
      at: Prisma.sql`a.created_at`,
      amount: ONE,
      from: () => Prisma.sql`app.asset a`,
      where: () => assetScope(),
    },
  },
  repairs: {
    chart: 'assets',
    permission: 'repair:read',
    source: {
      at: Prisma.sql`x.reported_at`,
      amount: ONE,
      from: () => Prisma.sql`app.maintenance_record x`,
      where: () => Prisma.sql`x.archived_at is null and ${assetOf('x.asset_id')}`,
    },
  },
  people_added: {
    chart: 'people',
    permission: 'person:read',
    source: {
      at: Prisma.sql`p.created_at`,
      amount: ONE,
      from: () => Prisma.sql`app.person p`,
      where: () => locationScopeSql(Prisma.sql`p.location_id`),
    },
  },
  people_archived: {
    chart: 'people',
    permission: 'person:read',
    source: {
      at: Prisma.sql`p.archived_at`,
      amount: ONE,
      from: () => Prisma.sql`app.person p`,
      where: () => locationScopeSql(Prisma.sql`p.location_id`),
    },
  },
  accessories_out: {
    chart: 'stock',
    permission: 'accessory:read',
    source: {
      at: Prisma.sql`x.checked_out_at`,
      amount: Prisma.sql`x.quantity`,
      from: () =>
        isLocationScoped()
          ? Prisma.sql`app.assignment x join app.accessory k on k.tenant_id = x.tenant_id and k.id = x.accessory_id`
          : Prisma.sql`app.assignment x`,
      where: () =>
        Prisma.sql`x.accessory_id is not null and ${
          isLocationScoped() ? locationScopeSql(Prisma.sql`k.location_id`) : Prisma.sql`true`
        }`,
    },
  },
  consumables_out: {
    chart: 'stock',
    permission: 'consumable:read',
    source: {
      at: Prisma.sql`x.at`,
      amount: Prisma.sql`-x.qty_delta`,
      from: () =>
        isLocationScoped()
          ? Prisma.sql`app.stock_movement x join app.consumable k on k.tenant_id = x.tenant_id and k.id = x.consumable_id`
          : Prisma.sql`app.stock_movement x`,
      where: () =>
        Prisma.sql`x.reason = 'issue' and ${
          isLocationScoped() ? locationScopeSql(Prisma.sql`k.location_id`) : Prisma.sql`true`
        }`,
    },
  },
  consumables_received: {
    chart: 'stock',
    permission: 'consumable:read',
    source: {
      at: Prisma.sql`x.at`,
      amount: Prisma.sql`x.qty_delta`,
      from: () =>
        isLocationScoped()
          ? Prisma.sql`app.stock_movement x join app.consumable k on k.tenant_id = x.tenant_id and k.id = x.consumable_id`
          : Prisma.sql`app.stock_movement x`,
      where: () =>
        Prisma.sql`x.reason = 'receive' and ${
          isLocationScoped() ? locationScopeSql(Prisma.sql`k.location_id`) : Prisma.sql`true`
        }`,
    },
  },
  seats_given: {
    chart: 'licenses',
    permission: 'license:read',
    source: {
      at: Prisma.sql`x.assigned_at`,
      amount: ONE,
      from: seatFrom,
      where: seatScope,
    },
  },
  seats_freed: {
    chart: 'licenses',
    permission: 'license:read',
    source: {
      at: Prisma.sql`x.unassigned_at`,
      amount: ONE,
      from: seatFrom,
      where: seatScope,
    },
  },
};

export interface OverviewSeries {
  key: SeriesKey;
  values: number[];
  previous: number[];
  total: number;
  previous_total: number;
}

/**
 * One series: the events of the previous period and of the period in ONE range scan on the event's timestamp,
 * grouped by bucket. An event of the previous period is moved forward by the length of the period before it is
 * put in a bucket, so the faint line of the chart lines up day for day (or week, or month).
 */
export async function seriesCounts(
  trx: Tx,
  key: SeriesKey,
  period: OverviewPeriod,
): Promise<OverviewSeries> {
  const s = SERIES[key].source;
  const start = Prisma.sql`${period.at.start}::timestamptz`;
  const shifted = Prisma.sql`case when t.at >= ${start} then t.at
    else t.at + make_interval(days => ${period.days}::integer) end`;
  const day = Prisma.sql`((${shifted}) at time zone ${period.zone})::date`;
  // weeks start on the organisation's first day (ED-86): the day minus the days since that weekday
  const bucket =
    period.interval === 'week'
      ? Prisma.sql`(${day} - ((extract(isodow from ${day})::integer - ${period.firstDayOfWeek}::integer + 7) % 7))`
      : Prisma.sql`date_trunc(${period.interval}, ${day})::date`;
  const rows = await trx.$queryRaw<Array<{ cur: boolean; b: Date; n: bigint | number | null }>>`
    select (t.at >= ${start}) as cur,
           ${bucket} as b,
           sum(t.v)::bigint as n
      from (select ${s.at} as at, ${s.amount} as v
              from ${s.from()}
             where ${s.at} >= ${period.at.previousStart}::timestamptz
               and ${s.at} < ${period.at.end}::timestamptz
               and ${s.where()}) t
     group by 1, 2`;
  const index = new Map(period.buckets.map((b, i) => [b.key, i]));
  const values = period.buckets.map(() => 0);
  const previous = period.buckets.map(() => 0);
  for (const r of rows) {
    const i = index.get(r.b.toISOString().slice(0, 10));
    if (i === undefined) continue;
    (r.cur ? values : previous)[i]! += Number(r.n ?? 0);
  }
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  return { key, values, previous, total: sum(values), previous_total: sum(previous) };
}

// ------------------------------------------------------------------------------------------------ cards

export const CARD_KEYS = [
  'overdue_returns',
  'licenses_full',
  'licenses_expiring',
  'warranties_ending',
  'open_repairs',
  'stocktake_missing',
] as const;
export type CardKey = (typeof CARD_KEYS)[number];

export interface OverviewCard {
  key: CardKey;
  kind: 'point_in_time' | 'period';
  value: number;
  previous: number;
}

type Pair = Array<{ now_n: bigint | null; start_n: bigint | null }>;

/**
 * The moments a point-in-time card is counted at: the end of the period (now when it ends today) and its start. A
 * date ("due before", "ends within") is read as the organisation's day of that moment (its time zone, ED-84).
 */
function moments(period: OverviewPeriod, now: Date) {
  const end = new Date(period.at.end);
  const t = now < end ? now : end;
  return {
    t: Prisma.sql`${t.toISOString()}::timestamptz`,
    d: Prisma.sql`${dayInZone(period.zone, t)}::date`,
    t0: Prisma.sql`${period.at.start}::timestamptz`,
    d0: Prisma.sql`${period.from}::date`,
  };
}

const pair = (rows: Pair) => ({
  value: Number(rows[0]?.now_n ?? 0),
  previous: Number(rows[0]?.start_n ?? 0),
});

/** Assets checked out and not back at the moment, past their due date (the dashboard's overdue list, then and now). */
export async function overdueCard(trx: Tx, period: OverviewPeriod, now: Date) {
  const { t, d, t0, d0 } = moments(period, now);
  const outAt = (m: Prisma.Sql, day: Prisma.Sql) => Prisma.sql`s.checked_out_at < ${m}
    and (s.checked_in_at is null or s.checked_in_at >= ${m}) and s.expected_return < ${day}
    and a.created_at < ${m} and (a.archived_at is null or a.archived_at >= ${m})`;
  return pair(
    await trx.$queryRaw<Pair>`
      select count(*) filter (where ${outAt(t, d)}) as now_n,
             count(*) filter (where ${outAt(t0, d0)}) as start_n
        from app.assignment s
        join app.asset a on a.tenant_id = s.tenant_id and a.id = s.asset_id
       where s.asset_id is not null and s.expected_return is not null and s.expected_return < ${d}
         and (s.checked_in_at is null or s.checked_in_at >= ${t0}) and ${assetScope()}`,
  );
}

/** Licences with seats whose seats are all held at the moment (licences are organisation-wide, ED-66). */
export async function licensesFullCard(trx: Tx, period: OverviewPeriod, now: Date) {
  const { t, t0 } = moments(period, now);
  const held = (m: Prisma.Sql) =>
    Prisma.sql`count(*) filter (where s.assigned_at < ${m} and (s.unassigned_at is null or s.unassigned_at >= ${m}))`;
  const alive = (m: Prisma.Sql) =>
    Prisma.sql`li.created_at < ${m} and (li.archived_at is null or li.archived_at >= ${m})`;
  return pair(
    await trx.$queryRaw<Pair>`
      select count(*) filter (where ${alive(t)} and coalesce(u.now_n, 0) >= li.seats) as now_n,
             count(*) filter (where ${alive(t0)} and coalesce(u.start_n, 0) >= li.seats) as start_n
        from app.license li
        left join (select s.license_id, ${held(t)} as now_n, ${held(t0)} as start_n
                     from app.license_seat s
                    where s.unassigned_at is null or s.unassigned_at >= ${t0}
                    group by s.license_id) u on u.license_id = li.id
       where li.seats > 0 and (li.archived_at is null or li.archived_at >= ${t0})`,
  );
}

/** Licences ending within the next 30 days of the moment (organisation-wide, ED-66). */
export async function licensesExpiringCard(trx: Tx, period: OverviewPeriod, now: Date) {
  const { t, d, t0, d0 } = moments(period, now);
  const soon = (m: Prisma.Sql, day: Prisma.Sql) => Prisma.sql`li.expiration_date >= ${day}
    and li.expiration_date <= ${day} + ${OVERVIEW_SOON_DAYS}::integer
    and li.created_at < ${m} and (li.archived_at is null or li.archived_at >= ${m})`;
  return pair(
    await trx.$queryRaw<Pair>`
      select count(*) filter (where ${soon(t, d)}) as now_n,
             count(*) filter (where ${soon(t0, d0)}) as start_n
        from app.license li
       where li.expiration_date >= ${d0} and li.expiration_date <= ${d} + ${OVERVIEW_SOON_DAYS}::integer`,
  );
}

/** Asset warranties ending within the next 30 days of the moment. */
export async function warrantiesCard(trx: Tx, period: OverviewPeriod, now: Date) {
  const { t, d, t0, d0 } = moments(period, now);
  const soon = (m: Prisma.Sql, day: Prisma.Sql) => Prisma.sql`a.warranty_end >= ${day}
    and a.warranty_end <= ${day} + ${OVERVIEW_SOON_DAYS}::integer
    and a.created_at < ${m} and (a.archived_at is null or a.archived_at >= ${m})`;
  return pair(
    await trx.$queryRaw<Pair>`
      select count(*) filter (where ${soon(t, d)}) as now_n,
             count(*) filter (where ${soon(t0, d0)}) as start_n
        from app.asset a
       where a.warranty_end >= ${d0} and a.warranty_end <= ${d} + ${OVERVIEW_SOON_DAYS}::integer
         and ${assetScope()}`,
  );
}

/**
 * Repairs (any kind) open or in progress at the moment: reported before it and not completed by then. A cancelled
 * record has no cancel time, so it is never counted (also not before it was cancelled).
 */
export async function openRepairsCard(trx: Tx, period: OverviewPeriod, now: Date) {
  const { t, t0 } = moments(period, now);
  const open = (m: Prisma.Sql) => Prisma.sql`x.reported_at < ${m}
    and (x.status in ('open', 'in_progress') or (x.status = 'completed' and x.completed_at >= ${m}))
    and (x.archived_at is null or x.archived_at >= ${m})`;
  return pair(
    await trx.$queryRaw<Pair>`
      select count(*) filter (where ${open(t)}) as now_n,
             count(*) filter (where ${open(t0)}) as start_n
        from app.maintenance_record x
       where x.status <> 'cancelled'
         and (x.status in ('open', 'in_progress') or x.completed_at >= ${t0})
         and ${assetOf('x.asset_id')}`,
  );
}

/** Assets marked missing in the stocktakes completed in the period, and in the previous period. */
export async function stocktakeMissingCard(trx: Tx, period: OverviewPeriod) {
  const start = Prisma.sql`${period.at.start}::timestamptz`;
  return pair(
    await trx.$queryRaw<Pair>`
      select count(*) filter (where s.completed_at >= ${start}) as now_n,
             count(*) filter (where s.completed_at < ${start}) as start_n
        from app.stocktake_item i
        join app.stocktake s on s.tenant_id = i.tenant_id and s.id = i.stocktake_id
        left join app.asset a on a.tenant_id = i.tenant_id and a.id = i.asset_id
       where s.status = 'completed'
         and s.completed_at >= ${period.at.previousStart}::timestamptz
         and s.completed_at < ${period.at.end}::timestamptz
         and i.result = 'missing'
         and ${STOCKTAKE_SQL.stocktakeScope()} and ${STOCKTAKE_SQL.itemScope()}`,
  );
}

export const CARDS: Record<
  CardKey,
  {
    kind: OverviewCard['kind'];
    permission: string;
    count: (
      trx: Tx,
      period: OverviewPeriod,
      now: Date,
    ) => Promise<{ value: number; previous: number }>;
  }
> = {
  overdue_returns: { kind: 'point_in_time', permission: 'asset:read', count: overdueCard },
  licenses_full: { kind: 'point_in_time', permission: 'license:read', count: licensesFullCard },
  licenses_expiring: {
    kind: 'point_in_time',
    permission: 'license:read',
    count: licensesExpiringCard,
  },
  warranties_ending: { kind: 'point_in_time', permission: 'asset:read', count: warrantiesCard },
  open_repairs: { kind: 'point_in_time', permission: 'repair:read', count: openRepairsCard },
  stocktake_missing: {
    kind: 'period',
    permission: 'stocktake:read',
    count: (trx, period) => stocktakeMissingCard(trx, period),
  },
};
