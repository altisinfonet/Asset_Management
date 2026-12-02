import { Prisma, type Tx } from '../tenancy/index.js';
import { assetConditions } from './asset-queries.js';
import { assetListSchema, type AssetListQuery } from './schemas.js';

/**
 * `GET /v1/assets/summary` (the Home counts of the mobile app). Every count is the `page.total` of an
 * asset list query: the conditions come from {@link assetConditions}, the same builder as
 * `GET /v1/assets` (location scope included), so a count and the list a tap opens cannot drift.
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

/** The instant a point is taken at: the start of the day after `end` (UTC), compared with `<`. */
export const pointCutoff = (end: string): string =>
  new Date(Date.parse(`${end}T00:00:00Z`) + DAY_MS).toISOString();

const parsed = (query: Record<string, string>): AssetListQuery => assetListSchema.parse(query);
const whereOf = (conditions: Prisma.Sql[]): Prisma.Sql =>
  conditions.length > 0 ? Prisma.join(conditions, ' and ') : Prisma.sql`true`;

/**
 * One scan of the tenant's assets (inside the scope): `count(*) filter (where <list conditions>)` per
 * count, and per trend point the assets created before the point and not archived at it. Archived
 * assets are read too (the trend needs them); the counts exclude them through the list's default
 * `archived=exclude` condition.
 */
export function assetSummarySql(weekEnds: string[]): Prisma.Sql {
  const counts = COUNT_KEYS.map(
    (key) =>
      Prisma.sql`count(*) filter (where ${whereOf(assetConditions(parsed(SUMMARY_COUNT_QUERIES[key]), []))}) as ${Prisma.raw(`c_${key}`)}`,
  );
  const points = weekEnds.map((end, i) => {
    const cutoff = pointCutoff(end);
    return Prisma.sql`count(*) filter (where a.created_at < ${cutoff}::timestamptz
      and (a.archived_at is null or a.archived_at >= ${cutoff}::timestamptz)) as ${Prisma.raw(`p${i}`)}`;
  });
  // archived=include: only the location scope (when the request is scoped) remains
  const scope = whereOf(assetConditions(parsed({ archived: 'include' }), []));
  return Prisma.sql`select ${Prisma.join([...counts, ...points], ', ')}
    from app.asset a where ${scope}`;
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
 * Reads the summary in the caller's transaction. "Today" is the transaction's UTC date (`now()` is the
 * transaction start, so it is the same instant the `overdue` condition compares with).
 */
export async function loadAssetSummary(trx: Tx): Promise<AssetSummaryDto> {
  const [clock] = await trx.$queryRaw<Array<{ as_of: Date; today: string }>>`
    select now() as as_of, to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') as today`;
  const weekEnds = trendWeekEnds(clock!.today);
  const [row] = await trx.$queryRaw<Array<Record<string, bigint>>>(assetSummarySql(weekEnds));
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
