import { startOfDayInZone } from '@assettracker/schemas';
import { Prisma, TENANT_TODAY, TENANT_ZONE, type Tx } from '../tenancy/index.js';
import { assetConditions, assetCountSql } from './asset-queries.js';
import { assetListSchema, type AssetListQuery } from './schemas.js';

/**
 * `GET /v1/assets/summary` (the Home counts of the mobile app). Every count is the `page.total` of an
 * asset list query: each is the list's own count statement ({@link assetCountSql}, conditions from
 * {@link assetConditions}, location scope included), so a count and the list a tap opens cannot drift.
 * Tenant scoping is RLS (the transaction's `app.tenant_id`).
 */

/** The list query string behind each count (what the contract names on each field). */
export const SUMMARY_COUNT_QUERIES = {
  total: {},
  available: { state_type: 'deployable' },
  on_loan: { assigned: 'true' },
  overdue: { overdue: 'true' },
  in_repair: { state_type: 'undeployable' },
} as const satisfies Record<string, Record<string, string>>;

export type SummaryCount = keyof typeof SUMMARY_COUNT_QUERIES;
const COUNT_KEYS = Object.keys(SUMMARY_COUNT_QUERIES) as SummaryCount[];

/** Number of weekly points of the trend. */
export const TREND_WEEKS = 12;
const DAY_MS = 86_400_000;

/**
 * The last day of each of the {@link TREND_WEEKS} weeks, oldest first, as `YYYY-MM-DD`: the last one
 * is `today` (a UTC date), each earlier one 7 days before the next.
 */
export function trendWeekEnds(today: string): string[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(t)) throw new Error(`not a date: ${today}`);
  return Array.from({ length: TREND_WEEKS }, (_, i) =>
    new Date(t - (TREND_WEEKS - 1 - i) * 7 * DAY_MS).toISOString().slice(0, 10),
  );
}

/**
 * The instant a point is taken at: the start of the day after `end` in the organisation's time zone (ED-84; UTC when
 * not given), compared with `<`.
 */
export const pointCutoff = (end: string, zone = 'UTC'): string =>
  startOfDayInZone(
    zone,
    new Date(Date.parse(`${end}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10),
  ).toISOString();

const parsed = (query: Record<string, string>): AssetListQuery => assetListSchema.parse(query);
const whereOf = (conditions: Prisma.Sql[]): Prisma.Sql =>
  conditions.length > 0 ? Prisma.join(conditions, ' and ') : Prisma.sql`true`;

/**
 * One statement in the request's transaction:
 *
 * - each count is a scalar sub-select that is exactly the list's own count statement
 *   (`assetCountSql`, what `GET /v1/assets?include_total=true` runs for `page.total`), so a count
 *   cannot drift from the list a tap opens. In a WHERE clause Postgres turns the list's
 *   `exists (open assignment)` and `status_id in (state type)` conditions into hash / index
 *   semi-joins over the active assets; as `count(*) filter (where ...)` over one scan (the first
 *   version, ED-55) they stayed correlated sub-plans run once per row, and the estimated cost of
 *   ~650,000 at 50,000 assets switched on JIT compilation (~450 ms per call, AUDIT B.49 note
 *   2026-12-07).
 * - the trend is one scan of the assets in the scope, archived ones included (a point counts the
 *   assets created before it and not archived at it); assets archived before the first point can
 *   never count and are left out of the scan.
 */
export function assetSummarySql(weekEnds: string[], zone = 'UTC'): Prisma.Sql {
  const counts = COUNT_KEYS.map(
    (key) =>
      Prisma.sql`(${assetCountSql(parsed(SUMMARY_COUNT_QUERIES[key]), [])}) as ${Prisma.raw(`c_${key}`)}`,
  );
  const points = weekEnds.map((end, i) => {
    const cutoff = pointCutoff(end, zone);
    return Prisma.sql`count(*) filter (where a.created_at < ${cutoff}::timestamptz
      and (a.archived_at is null or a.archived_at >= ${cutoff}::timestamptz)) as ${Prisma.raw(`p${i}`)}`;
  });
  // archived=include: only the location scope (when the request is scoped) remains
  const scope = whereOf(assetConditions(parsed({ archived: 'include' }), []));
  const first = pointCutoff(weekEnds[0]!, zone);
  const last = pointCutoff(weekEnds.at(-1)!, zone);
  const trendNames = Prisma.raw(weekEnds.map((_, i) => `t.p${i}`).join(', '));
  return Prisma.sql`select ${Prisma.join(counts, ', ')}, ${trendNames}
    from (select ${Prisma.join(points, ', ')}
      from app.asset a where ${scope} and a.created_at < ${last}::timestamptz
        and (a.archived_at is null or a.archived_at >= ${first}::timestamptz)) t`;
}

export interface AssetSummaryDto {
  as_of: string;
  total: number;
  available: number;
  on_loan: number;
  overdue: number;
  in_repair: number;
  trend: { interval: 'week'; points: Array<{ end: string; total: number }> };
}

/**
 * Reads the summary in the caller's transaction. "Today" is the organisation's day of the transaction's clock (its
 * time zone, ED-84; `now()` is the transaction start, so it is the same instant the `overdue` condition compares with).
 */
export async function loadAssetSummary(trx: Tx): Promise<AssetSummaryDto> {
  const [clock] = await trx.$queryRaw<Array<{ as_of: Date; today: string; zone: string }>>`
    select now() as as_of, to_char(${TENANT_TODAY}, 'YYYY-MM-DD') as today, ${TENANT_ZONE} as zone`;
  const weekEnds = trendWeekEnds(clock!.today);
  const [row] = await trx.$queryRaw<Array<Record<string, bigint>>>(
    assetSummarySql(weekEnds, clock!.zone),
  );
  const n = (k: string) => Number(row?.[k] ?? 0);
  return {
    as_of: clock!.as_of.toISOString(),
    total: n('c_total'),
    available: n('c_available'),
    on_loan: n('c_on_loan'),
    overdue: n('c_overdue'),
    in_repair: n('c_in_repair'),
    trend: {
      interval: 'week',
      points: weekEnds.map((end, i) => ({ end, total: n(`p${i}`) })),
    },
  };
}
