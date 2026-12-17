import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { allQueues } from '../jobs/index.js';
import type { MailTransport } from '../mail/index.js';
import {
  setDbServer,
  setDependencyUp,
  setJobQueueHealth,
  setWorkerLastJobAge,
} from '../observability/index.js';
import { MAIL_TRANSPORT } from '../platform/index.js';
import { STORAGE_ADAPTER, type StorageAdapter } from '../ports/index.js';
import { Prisma, TenancyService } from '../tenancy/index.js';

export interface DependencyCheck {
  status: 'ok' | 'error' | 'off';
  latency_ms?: number;
  /** The failure's message: shown on the INTERNAL ops port only, never on a public route. */
  error?: string;
}

export interface QueueHealth {
  queue: string;
  /** Due and not started. */
  ready: number;
  oldest_ready_seconds: number;
  failed_last_hour: number;
}

export interface DependencyStatus {
  /** Every dependency the api cannot serve without answers (database, sign-in database, jobs). */
  ok: boolean;
  checked_at: string;
  checks: {
    database: DependencyCheck & { through?: 'pgbouncer' | 'direct' };
    identity_db: DependencyCheck;
    jobs: DependencyCheck;
    storage: DependencyCheck;
    mail: DependencyCheck;
  };
  /** Seconds since any worker completed a job (null: none recorded). The per-tenant heartbeat runs every minute. */
  worker_last_job_seconds: number | null;
  queues: QueueHealth[];
  database: {
    connections_used: number;
    connections_max: number;
    size_bytes: number;
    /** When the server last archived a WAL file (Unix seconds; null: never, e.g. archiving off). RPO 15 min. */
    wal_last_archived_at: number | null;
    /** Failed archive attempts since the statistics were reset. */
    wal_archive_failures: number;
  } | null;
}

/** One check's budget: a dependency slower than this counts as failing. */
const CHECK_TIMEOUT_MS = 5_000;
/** Results are reused for this long: a scrape every 15 s must not open an SMTP session each time. */
const CACHE_MS = 30_000;
const SAFE_SCHEMA = /^[a-z_][a-z0-9_]*$/;

async function timed(fn: () => Promise<unknown>): Promise<DependencyCheck> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`no answer within ${CHECK_TIMEOUT_MS} ms`)),
          CHECK_TIMEOUT_MS,
        );
      }),
    ]);
    return { status: 'ok', latency_ms: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      status: 'error',
      latency_ms: Math.round(performance.now() - started),
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The api role's dependencies in detail (M6-MON-01, AUDIT B.117), for the INTERNAL ops port only: `GET /status`
 * (people, the uptime monitor through a private check) and the gauges `dependency_up`, `jobs_oldest_ready_age_seconds`,
 * `jobs_failed_last_hour`, `worker_last_job_completed_age_seconds`, `db_server_connections` and `db_size_bytes` on
 * `/metrics`. The public `/readyz` stays narrow (database, sign-in database, migrations) and never shows an error's
 * text. No tenant data is read: the job table's counts per queue, the server's connection count and size.
 */
@Injectable()
export class DependencyStatusService {
  private cached?: { at: number; value: Promise<DependencyStatus> };

  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The status, at most {@link CACHE_MS} old; the metrics are updated with it. */
  status(): Promise<DependencyStatus> {
    const now = Date.now();
    if (!this.cached || now - this.cached.at > CACHE_MS) {
      this.cached = { at: now, value: this.check().then((s) => (this.export(s), s)) };
    }
    return this.cached.value;
  }

  async check(): Promise<DependencyStatus> {
    const schema = this.config.JOBS_SCHEMA;
    let queues: QueueHealth[] = [];
    let workerLast: number | null = null;
    let database: DependencyStatus['database'] = null;

    const [db, identity, jobs, storage, mail] = await Promise.all([
      timed(async () => {
        database = await this.tenancy.withPreTenantTx(async (trx) => {
          const rows = await trx.$queryRaw<
            Array<{
              used: number;
              max: number;
              size: bigint;
              archived: number | null;
              failed: bigint;
            }>
          >`
            select (select count(*)::int from pg_stat_activity where backend_type = 'client backend') as used,
                   current_setting('max_connections')::int as max,
                   pg_database_size(current_database()) as size,
                   extract(epoch from a.last_archived_time)::float8 as archived,
                   a.failed_count as failed
              from pg_stat_archiver a`;
          const r = rows[0]!;
          return {
            connections_used: r.used,
            connections_max: r.max,
            size_bytes: Number(r.size),
            wal_last_archived_at: r.archived == null ? null : Math.round(r.archived),
            wal_archive_failures: Number(r.failed),
          };
        });
      }),
      this.identity.enabled
        ? timed(() => this.identity.ping())
        : Promise.resolve<DependencyCheck>({ status: 'off' }),
      timed(async () => {
        if (!SAFE_SCHEMA.test(schema)) throw new Error('unexpected jobs schema name');
        const known = new Set(allQueues().map((q) => q.name));
        const job = Prisma.raw(`"${schema}".job`);
        const rows = await this.tenancy.withPreTenantTx(
          (trx) => trx.$queryRaw<
            Array<{ name: string; ready: number; oldest: number | null; failed: number }>
          >`select name,
                count(*) filter (where state in ('created', 'retry') and start_after <= now())::int as ready,
                extract(epoch from now() - min(start_after)
                  filter (where state in ('created', 'retry') and start_after <= now()))::float8 as oldest,
                count(*) filter (where state = 'failed' and completed_on > now() - interval '1 hour')::int as failed
           from ${job} group by name`,
        );
        queues = rows
          .filter((r) => known.has(r.name) || r.name === 'dead-letter')
          .map((r) => ({
            queue: r.name,
            ready: r.ready,
            oldest_ready_seconds: Math.max(0, Math.round(r.oldest ?? 0)),
            failed_last_hour: r.failed,
          }))
          .sort((a, b) => a.queue.localeCompare(b.queue));
        const last = await this.tenancy.withPreTenantTx(
          (trx) => trx.$queryRaw<Array<{ age: number | null }>>`
            select extract(epoch from now() - max(completed_on))::float8 as age
              from ${job} where state = 'completed'`,
        );
        workerLast = last[0]?.age == null ? null : Math.max(0, Math.round(last[0].age));
      }),
      timed(() => this.storage.ensureReady()),
      this.mail.verify
        ? timed(() => this.mail.verify!())
        : Promise.resolve<DependencyCheck>({ status: 'off' }),
    ]);

    // PgBouncer listens on 6432 (docker-compose.yml, the Cloud); the database check above went through it then
    const through =
      URL.parse(this.config.DATABASE_URL ?? '')?.port === '6432' ? 'pgbouncer' : 'direct';
    return {
      ok: db.status === 'ok' && identity.status !== 'error' && jobs.status === 'ok',
      checked_at: new Date().toISOString(),
      checks: { database: { ...db, through }, identity_db: identity, jobs, storage, mail },
      worker_last_job_seconds: workerLast,
      queues,
      database,
    };
  }

  private export(s: DependencyStatus): void {
    for (const [name, check] of Object.entries(s.checks)) {
      if (check.status !== 'off') setDependencyUp(name, check.status === 'ok');
    }
    for (const q of s.queues) {
      setJobQueueHealth(q.queue, {
        oldestReadySeconds: q.oldest_ready_seconds,
        failedLastHour: q.failed_last_hour,
      });
    }
    setWorkerLastJobAge(s.worker_last_job_seconds);
    if (s.database) {
      setDbServer({
        used: s.database.connections_used,
        max: s.database.connections_max,
        sizeBytes: s.database.size_bytes,
        walLastArchivedAt: s.database.wal_last_archived_at,
        walArchiveFailures: s.database.wal_archive_failures,
      });
    }
  }
}
