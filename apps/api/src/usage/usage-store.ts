import { Prisma, TenancyService, type Tx } from '../tenancy/index.js';
import {
  BUCKETS,
  bucketsFrom,
  emptyCounters,
  jobsFromJson,
  mergeCounters,
  quantileMs,
  routesFromJson,
  type UsageCounters,
} from './usage-aggregate.js';
import type { UsageDelta } from './usage-recorder.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Hourly rows are kept this long (ED-96). */
export const HOURLY_RETENTION_DAYS = 30;
/** Daily rows are kept this long (ED-96). */
export const DAILY_RETENTION_MONTHS = 13;
/** Organisations rolled up per statement by the daily roll-up. */
const ROLLUP_CHUNK = 200;
/** Rows deleted per statement by the retention (short statements, no long lock). */
const DELETE_BATCH = 10_000;

/** A stored row (hourly or daily) as counters. */
export interface StoredRow {
  tenant_id: string;
  requests: number;
  errors_4xx: number;
  errors_5xx: number;
  throttled: number;
  duration_ms: number | string;
  latency_buckets: unknown;
  routes: unknown;
  jobs: unknown;
}

export function countersOf(r: StoredRow): UsageCounters {
  return {
    requests: Number(r.requests),
    errors4xx: Number(r.errors_4xx),
    errors5xx: Number(r.errors_5xx),
    throttled: Number(r.throttled),
    durationMs: Number(r.duration_ms),
    buckets: bucketsFrom(r.latency_buckets),
    routes: routesFromJson(r.routes),
    jobs: jobsFromJson(r.jobs),
  };
}

const round = (v: number) => Math.round(v);
/** Integers for the database (durations are fractions of a millisecond in memory). */
function roundedJson(c: UsageCounters): { routes: string; jobs: string } {
  const routes = Object.fromEntries(
    Object.entries(c.routes).map(([k, v]) => [k, { n: v.n, e4: v.e4, e5: v.e5, ms: round(v.ms) }]),
  );
  const jobs = Object.fromEntries(
    Object.entries(c.jobs).map(([k, v]) => [
      k,
      { ok: v.ok, failed: v.failed, skipped: v.skipped, ms: round(v.ms) },
    ]),
  );
  return { routes: JSON.stringify(routes), jobs: JSON.stringify(jobs) };
}

/** Column arrays of many counters for one `unnest(...)` statement. */
function columns(list: UsageCounters[]) {
  const json = list.map(roundedJson);
  return {
    requests: list.map((c) => c.requests),
    e4: list.map((c) => c.errors4xx),
    e5: list.map((c) => c.errors5xx),
    throttled: list.map((c) => c.throttled),
    ms: list.map((c) => round(c.durationMs)),
    buckets: list.map((c) => `{${c.buckets.join(',')}}`),
    routes: json.map((j) => j.routes),
    jobs: json.map((j) => j.jobs),
  };
}

/** UTC day `YYYY-MM-DD` of a time in milliseconds. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Where the usage counters are stored (M6-TOPS-03, ED-96): its own small pool on the operator role
 * (`OPERATOR_DATABASE_URL`, through PgBouncer), in every process that records (api, worker, scheduler), used through
 * `withPreTenantTx` only (control-plane rows, no tenant context).
 */
export class UsageStore {
  private readonly db: TenancyService;

  constructor(connectionString: string, applicationName: string) {
    this.db = new TenancyService({ connectionString, poolMax: 2, applicationName });
  }

  async close(): Promise<void> {
    await this.db.onModuleDestroy();
  }

  private tx<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.db.withPreTenantTx(fn, { timeoutMs: 30_000 });
  }

  /**
   * Adds a process's counters to the stored hours in ONE transaction: the missing rows are created, every row is
   * locked in key order (so two processes flushing the same organisations wait for each other instead of
   * deadlocking), merged in memory and written back. Read-modify-write under the lock: the route and job maps merge
   * correctly, which an `on conflict do update` of the numbers alone could not do.
   */
  async flush(deltas: UsageDelta[]): Promise<number> {
    if (deltas.length === 0) return 0;
    const sorted = [...deltas].sort(
      (a, b) => a.tenantId.localeCompare(b.tenantId) || a.hour - b.hour,
    );
    const ids = sorted.map((d) => d.tenantId);
    const hours = sorted.map((d) => new Date(d.hour).toISOString());
    await this.tx(async (trx) => {
      await trx.$executeRaw`
        insert into identity.tenant_usage_hourly (tenant_id, hour)
        select k.t, k.h from unnest(${ids}::uuid[], ${hours}::timestamptz[]) as k(t, h) order by k.t, k.h
        on conflict do nothing`;
      const rows = await trx.$queryRaw<Array<StoredRow & { hour: Date }>>`
        select tenant_id::text as tenant_id, hour, requests, errors_4xx, errors_5xx, throttled,
               duration_ms::float8 as duration_ms, latency_buckets, routes, jobs
          from identity.tenant_usage_hourly
         where (tenant_id, hour) in (select k.t, k.h from unnest(${ids}::uuid[], ${hours}::timestamptz[]) as k(t, h))
         order by tenant_id, hour
         for update`;
      const stored = new Map(rows.map((r) => [`${r.tenant_id}|${r.hour.getTime()}`, r]));
      const merged = sorted.map((d) => {
        const row = stored.get(`${d.tenantId}|${d.hour}`);
        return mergeCounters(row ? countersOf(row) : emptyCounters(), d.counters);
      });
      const col = columns(merged);
      await trx.$executeRaw`
        update identity.tenant_usage_hourly u
           set requests = v.requests, errors_4xx = v.e4, errors_5xx = v.e5, throttled = v.thr,
               duration_ms = v.ms, latency_buckets = v.buckets::integer[], routes = v.routes, jobs = v.jobs,
               updated_at = now()
          from unnest(${ids}::uuid[], ${hours}::timestamptz[], ${col.requests}::integer[], ${col.e4}::integer[],
                      ${col.e5}::integer[], ${col.throttled}::integer[], ${col.ms}::bigint[], ${col.buckets}::text[],
                      ${col.routes}::jsonb[], ${col.jobs}::jsonb[])
               as v(tenant_id, hour, requests, e4, e5, thr, ms, buckets, routes, jobs)
         where u.tenant_id = v.tenant_id and u.hour = v.hour`;
    });
    return sorted.length;
  }

  /**
   * Recomputes every organisation's last 24 hours (the current hour and the 23 before) and last 7 days (168 hours)
   * into `tenant_usage_summary`; organisations with nothing in 7 days lose their row (the list shows 0).
   */
  async refreshSummary(now = Date.now()): Promise<number> {
    const current = Math.floor(now / HOUR) * HOUR;
    const since24h = new Date(current - 23 * HOUR);
    const since7d = new Date(current - 167 * HOUR);
    return this.tx(async (trx) => {
      const totals = await trx.$queryRaw<
        Array<{
          tenant_id: string;
          r24: number;
          e4_24: number;
          e5_24: number;
          t24: number;
          r7: number;
          e4_7: number;
          e5_7: number;
          t7: number;
        }>
      >`
        select tenant_id::text as tenant_id,
               coalesce(sum(requests) filter (where hour >= ${since24h}), 0)::float8 as r24,
               coalesce(sum(errors_4xx) filter (where hour >= ${since24h}), 0)::float8 as e4_24,
               coalesce(sum(errors_5xx) filter (where hour >= ${since24h}), 0)::float8 as e5_24,
               coalesce(sum(throttled) filter (where hour >= ${since24h}), 0)::float8 as t24,
               sum(requests)::float8 as r7, sum(errors_4xx)::float8 as e4_7, sum(errors_5xx)::float8 as e5_7,
               sum(throttled)::float8 as t7
          from identity.tenant_usage_hourly
         where hour >= ${since7d}
         group by tenant_id`;
      const hist = await trx.$queryRaw<
        Array<{ tenant_id: string; i: number; d: number; w: number }>
      >`
        select h.tenant_id::text as tenant_id, b.i::int as i,
               coalesce(sum(b.v) filter (where h.hour >= ${since24h}), 0)::float8 as d, sum(b.v)::float8 as w
          from identity.tenant_usage_hourly h, unnest(h.latency_buckets) with ordinality as b(v, i)
         where h.hour >= ${since7d}
         group by h.tenant_id, b.i`;
      const day = new Map<string, number[]>();
      const week = new Map<string, number[]>();
      for (const h of hist) {
        const d = day.get(h.tenant_id) ?? new Array<number>(BUCKETS).fill(0);
        const w = week.get(h.tenant_id) ?? new Array<number>(BUCKETS).fill(0);
        d[h.i - 1] = h.d;
        w[h.i - 1] = h.w;
        day.set(h.tenant_id, d);
        week.set(h.tenant_id, w);
      }
      const cap = (v: number) => Math.min(v, 2_147_483_647);
      const ids = totals.map((t) => t.tenant_id);
      const p95 = (m: Map<string, number[]>) =>
        totals.map((t) => quantileMs(m.get(t.tenant_id) ?? []));
      if (ids.length > 0) {
        await trx.$executeRaw`
          insert into identity.tenant_usage_summary
            (tenant_id, requests_24h, errors_4xx_24h, errors_5xx_24h, throttled_24h, p95_ms_24h,
             requests_7d, errors_4xx_7d, errors_5xx_7d, throttled_7d, p95_ms_7d, refreshed_at)
          select v.*, now()
            from unnest(${ids}::uuid[], ${totals.map((t) => cap(t.r24))}::integer[],
                        ${totals.map((t) => cap(t.e4_24))}::integer[], ${totals.map((t) => cap(t.e5_24))}::integer[],
                        ${totals.map((t) => cap(t.t24))}::integer[], ${p95(day)}::integer[],
                        ${totals.map((t) => cap(t.r7))}::integer[], ${totals.map((t) => cap(t.e4_7))}::integer[],
                        ${totals.map((t) => cap(t.e5_7))}::integer[], ${totals.map((t) => cap(t.t7))}::integer[],
                        ${p95(week)}::integer[]) as v
          on conflict (tenant_id) do update set
            requests_24h = excluded.requests_24h, errors_4xx_24h = excluded.errors_4xx_24h,
            errors_5xx_24h = excluded.errors_5xx_24h, throttled_24h = excluded.throttled_24h,
            p95_ms_24h = excluded.p95_ms_24h, requests_7d = excluded.requests_7d,
            errors_4xx_7d = excluded.errors_4xx_7d, errors_5xx_7d = excluded.errors_5xx_7d,
            throttled_7d = excluded.throttled_7d, p95_ms_7d = excluded.p95_ms_7d, refreshed_at = now()`;
      }
      await trx.$executeRaw`delete from identity.tenant_usage_summary where tenant_id <> all(${ids}::uuid[])`;
      return ids.length;
    });
  }

  /**
   * Rolls the hourly rows of one UTC day up into its daily rows (replacing them: idempotent, so a late flush or a
   * second run only corrects the day). Per chunk of organisations, one transaction each.
   */
  async rollupDay(day: string): Promise<number> {
    const from = new Date(`${day}T00:00:00.000Z`);
    const to = new Date(from.getTime() + DAY);
    const tenants = await this.tx(
      (trx) => trx.$queryRaw<Array<{ tenant_id: string }>>`
        select distinct tenant_id::text as tenant_id from identity.tenant_usage_hourly
         where hour >= ${from} and hour < ${to} order by 1`,
    );
    for (let i = 0; i < tenants.length; i += ROLLUP_CHUNK) {
      const chunk = tenants.slice(i, i + ROLLUP_CHUNK).map((t) => t.tenant_id);
      await this.tx(async (trx) => {
        const rows = await trx.$queryRaw<StoredRow[]>`
          select tenant_id::text as tenant_id, requests, errors_4xx, errors_5xx, throttled,
                 duration_ms::float8 as duration_ms, latency_buckets, routes, jobs
            from identity.tenant_usage_hourly
           where tenant_id = any(${chunk}::uuid[]) and hour >= ${from} and hour < ${to}
           order by tenant_id, hour`;
        const byTenant = new Map<string, UsageCounters>();
        for (const r of rows) {
          byTenant.set(
            r.tenant_id,
            mergeCounters(byTenant.get(r.tenant_id) ?? emptyCounters(), countersOf(r)),
          );
        }
        const ids = [...byTenant.keys()];
        const col = columns([...byTenant.values()]);
        await trx.$executeRaw`
          insert into identity.tenant_usage_daily
            (tenant_id, day, requests, errors_4xx, errors_5xx, throttled, duration_ms, latency_buckets, routes,
             jobs, updated_at)
          select v.tenant_id, ${day}::date, v.requests, v.e4, v.e5, v.thr, v.ms, v.buckets::integer[], v.routes,
                 v.jobs, now()
            from unnest(${ids}::uuid[], ${col.requests}::integer[], ${col.e4}::integer[], ${col.e5}::integer[],
                        ${col.throttled}::integer[], ${col.ms}::bigint[], ${col.buckets}::text[],
                        ${col.routes}::jsonb[], ${col.jobs}::jsonb[])
                 as v(tenant_id, requests, e4, e5, thr, ms, buckets, routes, jobs)
          on conflict (tenant_id, day) do update set
            requests = excluded.requests, errors_4xx = excluded.errors_4xx, errors_5xx = excluded.errors_5xx,
            throttled = excluded.throttled, duration_ms = excluded.duration_ms,
            latency_buckets = excluded.latency_buckets, routes = excluded.routes, jobs = excluded.jobs,
            updated_at = now()`;
      });
    }
    return tenants.length;
  }

  /** Deletes hourly rows older than 30 days and daily rows older than 13 months, in short batches. */
  async applyRetention(now = Date.now()): Promise<{ hourly: number; daily: number }> {
    const hourCutoff = new Date(Math.floor(now / HOUR) * HOUR - HOURLY_RETENTION_DAYS * DAY);
    const d = new Date(now);
    const dayCutoff = dayOf(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - DAILY_RETENTION_MONTHS, d.getUTCDate()),
    );
    const batches = async (statement: Prisma.Sql): Promise<number> => {
      let total = 0;
      for (;;) {
        const n = await this.tx((trx) => trx.$executeRaw(statement));
        total += n;
        if (n < DELETE_BATCH) return total;
      }
    };
    const hourly = await batches(Prisma.sql`
      delete from identity.tenant_usage_hourly where ctid = any (array(
        select ctid from identity.tenant_usage_hourly where hour < ${hourCutoff} limit ${DELETE_BATCH}))`);
    const daily = await batches(Prisma.sql`
      delete from identity.tenant_usage_daily where ctid = any (array(
        select ctid from identity.tenant_usage_daily where day < ${dayCutoff}::date limit ${DELETE_BATCH}))`);
    return { hourly, daily };
  }

  /** The organisations with the most requests in the last 24 hours (ids only), for the optional Prometheus gauges. */
  async top(
    limit: number,
  ): Promise<Array<{ tenant_id: string; requests: number; errors5xx: number }>> {
    const rows = await this.tx(
      (trx) => trx.$queryRaw<Array<{ tenant_id: string; r: number; e: number }>>`
        select tenant_id::text as tenant_id, requests_24h as r, errors_5xx_24h as e
          from identity.tenant_usage_summary
         where requests_24h > 0
         order by requests_24h desc, tenant_id
         limit ${limit}`,
    );
    return rows.map((r) => ({ tenant_id: r.tenant_id, requests: r.r, errors5xx: r.e }));
  }
}
