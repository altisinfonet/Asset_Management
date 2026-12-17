import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../auth/index.js';
import { storageInUse } from '../control-plane/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import { TenancyService } from '../tenancy/index.js';
import {
  countersOf,
  emptyCounters,
  mergeCounters,
  OTHER_ROUTE,
  quantileMs,
  type StoredRow,
  type UsageCounters,
} from '../usage/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Hourly rows exist for this many days; older days come from the daily roll-up (ED-96). */
const HOURLY_DAYS = 30;

export const USAGE_RANGES = ['24h', '7d', '30d', '90d', '13m'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

/** The period of a range: hourly points for the last day and week, daily points beyond. */
const RANGE: Record<UsageRange, { interval: 'hour' | 'day'; points: number }> = {
  '24h': { interval: 'hour', points: 24 },
  '7d': { interval: 'hour', points: 168 },
  '30d': { interval: 'day', points: 30 },
  '90d': { interval: 'day', points: 90 },
  '13m': { interval: 'day', points: 395 },
};

/** The queues that are an import run or an export run (one job per run). */
const IMPORT_QUEUES = ['import.analyze'];
const EXPORT_QUEUES = ['export.run', 'data_export.run'];
/** Routes shown on the page (by total time). */
const TOP_ROUTES = 10;

interface OverviewRow {
  name: string | null;
  slug: string;
  status: string;
  active_assets: number | null;
  users: number | null;
  refreshed_at: Date | null;
}

/** The usage DTO numbers of one set of counters. */
function totalsDto(c: UsageCounters) {
  return {
    requests: c.requests,
    errors_4xx: c.errors4xx,
    errors_5xx: c.errors5xx,
    throttled: c.throttled,
    avg_ms: c.requests > 0 ? Math.round(c.durationMs / c.requests) : null,
    p95_ms: quantileMs(c.buckets),
  };
}

/**
 * The operator console's Usage of one organisation (M6-TOPS-03, ED-96): requests, errors and latency over time, the
 * slowest route patterns, the jobs per queue, the import and export runs, and its current size (active assets,
 * users from the last count; stored bytes from its plan counter). Read from the control-plane usage rows on the
 * operator pool; the stored bytes as the system under the organisation's RLS (the counter row only), like the Plan
 * dialog. Every read is written to the operator audit log (`operator.organisation.usage_viewed`, ED-96).
 */
@Injectable()
export class OperatorUsageService {
  private readonly logger = new Logger(OperatorUsageService.name);

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    private readonly tenancy: TenancyService,
    private readonly audit: OperatorAuditService,
  ) {}

  async organisationUsage(
    tenantId: string,
    range: UsageRange,
    operator: OperatorContext,
    client: ClientInfo,
    now = Date.now(),
  ) {
    const info = { ip: client.ip, userAgent: client.userAgent };
    try {
      const result = await this.read(tenantId, range, now);
      await this.audit.record({
        action: 'operator.organisation.usage_viewed',
        operatorId: operator.operatorId,
        subject: operator.email,
        tenantId,
        client: info,
        detail: { range },
      });
      return result;
    } catch (err) {
      await this.audit
        .record({
          action: 'operator.organisation.usage_viewed',
          outcome: 'failed',
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId,
          client: info,
          detail: { range, error: err instanceof ApiProblem ? err.code : 'internal' },
        })
        .catch((e: unknown) => this.logger.error(`operator audit write failed: ${String(e)}`));
      throw err;
    }
  }

  private async read(tenantId: string, range: UsageRange, now: number) {
    const { interval, points } = RANGE[range];
    const currentHour = Math.floor(now / HOUR) * HOUR;
    const today = Math.floor(now / DAY) * DAY;
    const start =
      interval === 'hour' ? currentHour - (points - 1) * HOUR : today - (points - 1) * DAY;
    // days before this come from the daily roll-up, from it on from the hourly rows
    const hourlyFrom = Math.max(start, today - (HOURLY_DAYS - 1) * DAY);

    const data = await operatorTx(this.db, async (trx) => {
      const [overview] = await trx.$queryRaw<OverviewRow[]>`
        select v.name, d.slug, d.status, v.active_assets, v.users, v.refreshed_at
          from identity.tenant_directory d
          left join identity.tenant_overview v on v.tenant_id = d.tenant_id
         where d.tenant_id = ${tenantId}::uuid`;
      if (!overview) throw problem.notFound('Organisation not found.');
      const hourly = await trx.$queryRaw<Array<StoredRow & { hour: Date; updated_at: Date }>>`
        select tenant_id::text as tenant_id, hour, requests, errors_4xx, errors_5xx, throttled,
               duration_ms::float8 as duration_ms, latency_buckets, routes, jobs, updated_at
          from identity.tenant_usage_hourly
         where tenant_id = ${tenantId}::uuid and hour >= ${new Date(hourlyFrom)}
         order by hour`;
      const daily =
        start < hourlyFrom
          ? await trx.$queryRaw<Array<StoredRow & { day: Date }>>`
              select tenant_id::text as tenant_id, day, requests, errors_4xx, errors_5xx, throttled,
                     duration_ms::float8 as duration_ms, latency_buckets, routes, jobs
                from identity.tenant_usage_daily
               where tenant_id = ${tenantId}::uuid
                 and day >= ${new Date(start)}::date and day < ${new Date(hourlyFrom)}::date
               order by day`
          : [];
      return { overview, hourly, daily };
    });

    // the points, empty ones included
    const step = interval === 'hour' ? HOUR : DAY;
    const series = Array.from({ length: points }, (_, i) => ({
      start: start + i * step,
      counters: emptyCounters(),
    }));
    const add = (at: number, c: UsageCounters) => {
      const i = Math.floor((at - start) / step);
      const p = series[i];
      if (p) p.counters = mergeCounters(p.counters, c);
    };
    for (const r of data.hourly) add(r.hour.getTime(), countersOf(r));
    for (const r of data.daily) add(r.day.getTime(), countersOf(r));

    const total = series.reduce((sum, p) => mergeCounters(sum, p.counters), emptyCounters());
    const asOf = data.hourly.reduce<Date | null>(
      (latest, r) => (!latest || r.updated_at > latest ? r.updated_at : latest),
      null,
    );
    const job = (queues: string[]) =>
      queues.reduce(
        (s, q) => {
          const j = total.jobs[q];
          return j ? { runs: s.runs + j.ok + j.failed, failed: s.failed + j.failed } : s;
        },
        { runs: 0, failed: 0 },
      );

    return {
      organisation: {
        id: tenantId,
        name: data.overview.name ?? data.overview.slug,
        slug: data.overview.slug,
        status: data.overview.status,
      },
      range,
      interval,
      from: new Date(start).toISOString(),
      to: new Date(start + points * step).toISOString(),
      as_of: asOf?.toISOString() ?? null,
      totals: totalsDto(total),
      series: series.map((p) => ({
        start: new Date(p.start).toISOString(),
        ...totalsDto(p.counters),
      })),
      routes: Object.entries(total.routes)
        .sort((a, b) => b[1].ms - a[1].ms || a[0].localeCompare(b[0]))
        .slice(0, TOP_ROUTES)
        .map(([key, r]) => {
          const space = key.indexOf(' ');
          const other = key === OTHER_ROUTE;
          return {
            method: other || space < 0 ? null : key.slice(0, space),
            route: other || space < 0 ? key : key.slice(space + 1),
            requests: r.n,
            errors_4xx: r.e4,
            errors_5xx: r.e5,
            avg_ms: r.n > 0 ? Math.round(r.ms / r.n) : null,
            total_ms: Math.round(r.ms),
          };
        }),
      jobs: Object.entries(total.jobs)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([queue, j]) => ({
          queue,
          completed: j.ok,
          failed: j.failed,
          skipped: j.skipped,
          avg_ms:
            j.ok + j.failed + j.skipped > 0
              ? Math.round(j.ms / (j.ok + j.failed + j.skipped))
              : null,
        })),
      imports: job(IMPORT_QUEUES),
      exports: job(EXPORT_QUEUES),
      size: {
        active_assets: data.overview.active_assets,
        users: data.overview.users,
        counted_at: data.overview.refreshed_at?.toISOString() ?? null,
        storage_bytes: await this.storedBytes(tenantId),
      },
    };
  }

  /** The organisation's stored bytes (its plan counter, read as the system under its RLS); null when unreadable. */
  private async storedBytes(tenantId: string): Promise<number | null> {
    try {
      return await this.tenancy.withTenantTx({ tenantId }, (trx) => storageInUse(trx));
    } catch (err) {
      this.logger.warn(`could not read the stored bytes of ${tenantId}: ${String(err)}`);
      return null;
    }
  }
}
