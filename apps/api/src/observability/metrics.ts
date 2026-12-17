import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Prometheus metrics (M1-OPS-01). One registry per process, scraped on the internal ops port
 * (`/metrics`), never on the public API port.
 *
 * LABEL RULES: labels are low-cardinality and tenant-free. `tenant_id` is deliberately NOT a label
 * anywhere (one series per tenant would explode the TSDB and leak the tenant list into monitoring);
 * it is a span and log attribute instead. The one exception is opt-in and bounded: the top N organisations' usage
 * gauges (`USAGE_METRICS_TOP_N`, ED-96, below). `route` is the route PATTERN (`/v1/assets/:id`), never the
 * concrete URL.
 */
export const registry = new Registry();
registry.setDefaultLabels({ service: 'assettracker' });
collectDefaultMetrics({ register: registry });

/** RED: rate and errors from `http_requests_total`, duration from the histogram. */
export const httpRequests = new Counter({
  name: 'http_requests_total',
  help: 'HTTP requests by method, route pattern and status code',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [registry],
});

export const httpDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration by method, route pattern and status class',
  labelNames: ['method', 'route', 'status_class'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const jobsProcessed = new Counter({
  name: 'jobs_processed_total',
  help: 'Background jobs handled, by queue and result (completed|failed|skipped)',
  labelNames: ['queue', 'result'] as const,
  registers: [registry],
});

export const jobDuration = new Histogram({
  name: 'job_duration_seconds',
  help: 'Background job handler duration by queue',
  labelNames: ['queue'] as const,
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60, 300],
  registers: [registry],
});

export const outboxEvents = new Counter({
  name: 'outbox_events_total',
  help: 'Outbox relay outcomes (delivered|failed|dead_lettered)',
  labelNames: ['result'] as const,
  registers: [registry],
});

/**
 * M6-TOPS-05 (ED-94): the storage clean-up's files removed, and the organisations it had to stop for (only files that
 * are never removed left, still over the limit: alert `StorageCleanupBlocked`, an operator looks at it).
 */
const storageCleanup = new Counter({
  name: 'storage_cleanup_total',
  help: 'Storage clean-up after 12 months over the plan: files removed (removed) and organisations blocked (blocked)',
  labelNames: ['result'] as const,
  registers: [registry],
});
export function observeStorageCleanup(result: 'removed' | 'blocked'): void {
  storageCleanup.inc({ result });
}

/** M6-TOPS-02 (ED-94): the organisation lifecycle job: last notices sent, organisations purged, purges that failed. */
const organisationLifecycle = new Counter({
  name: 'organisation_lifecycle_total',
  help: 'Organisation lifecycle job: last notices before the purge (noticed), purges (purged), failures (failed)',
  labelNames: ['result'] as const,
  registers: [registry],
});
export function observeOrganisationLifecycle(
  result: 'noticed' | 'purged' | 'failed',
  count = 1,
): void {
  if (count > 0) organisationLifecycle.inc({ result }, count);
}

const dbPool = new Gauge({
  name: 'db_pool_connections',
  help: 'Database connection pool (state = max|total|idle|waiting)',
  labelNames: ['state'] as const,
  registers: [registry],
});

const queueDepth = new Gauge({
  name: 'jobs_queue_depth',
  help: 'Jobs per queue and state (ready|deferred|active|failed)',
  labelNames: ['queue', 'state'] as const,
  registers: [registry],
});

// ---- Dependencies and saturation (M6-MON-01, AUDIT B.117): set by the api role's DependencyStatusService on scrape.
const dependencyUp = new Gauge({
  name: 'dependency_up',
  help: 'Dependency check of the api role: 1 answers, 0 fails (database, identity_db, jobs, storage, mail)',
  labelNames: ['dependency'] as const,
  registers: [registry],
});

const queueOldestReady = new Gauge({
  name: 'jobs_oldest_ready_age_seconds',
  help: 'Age of the oldest job that is due and not yet started, per queue (0 = none waiting)',
  labelNames: ['queue'] as const,
  registers: [registry],
});

const queueFailedLastHour = new Gauge({
  name: 'jobs_failed_last_hour',
  help: 'Jobs that ended failed (no retries left) in the last hour, per queue',
  labelNames: ['queue'] as const,
  registers: [registry],
});

const workerLastJob = new Gauge({
  name: 'worker_last_job_completed_age_seconds',
  help: 'Seconds since any worker last completed a job (the per-tenant heartbeat runs every minute)',
  registers: [registry],
});

const dbServerConnections = new Gauge({
  name: 'db_server_connections',
  help: 'PostgreSQL server connections (state = used|max), across every pool and role',
  labelNames: ['state'] as const,
  registers: [registry],
});

const dbSize = new Gauge({
  name: 'db_size_bytes',
  help: 'Size of the application database on disk',
  registers: [registry],
});

export function setDependencyUp(dependency: string, up: boolean): void {
  dependencyUp.set({ dependency }, up ? 1 : 0);
}

export function setJobQueueHealth(
  queue: string,
  stats: { oldestReadySeconds: number; failedLastHour: number },
): void {
  queueOldestReady.set({ queue }, stats.oldestReadySeconds);
  queueFailedLastHour.set({ queue }, stats.failedLastHour);
}

export function setWorkerLastJobAge(seconds: number | null): void {
  if (seconds === null) workerLastJob.reset();
  else workerLastJob.set(seconds);
}

const walLastArchived = new Gauge({
  name: 'db_wal_last_archived_timestamp_seconds',
  help: 'When PostgreSQL last archived a WAL file to the backup repository (pg_stat_archiver; RPO 15 min)',
  registers: [registry],
});

const walArchiveFailures = new Gauge({
  name: 'db_wal_archive_failures',
  help: 'Failed WAL archive attempts since the server statistics were reset (pg_stat_archiver.failed_count)',
  registers: [registry],
});

export function setDbServer(stats: {
  used: number;
  max: number;
  sizeBytes: number;
  walLastArchivedAt?: number | null;
  walArchiveFailures?: number;
}): void {
  dbServerConnections.set({ state: 'used' }, stats.used);
  dbServerConnections.set({ state: 'max' }, stats.max);
  dbSize.set(stats.sizeBytes);
  if (stats.walLastArchivedAt != null) walLastArchived.set(stats.walLastArchivedAt);
  if (stats.walArchiveFailures != null) walArchiveFailures.set(stats.walArchiveFailures);
}

// ---- Per-organisation usage (M6-TOPS-03, ED-96): OFF unless USAGE_METRICS_TOP_N > 0. The ONE place a tenant id is a
// label, bounded on purpose: only the top N organisations by requests of the last 24 hours (N <= 50), ids only (never
// a name), from the 5-minute summary, the series of an organisation that leaves the top N are removed.
const tenantRequests24h = new Gauge({
  name: 'tenant_usage_requests_24h',
  help: 'Requests of the last 24 hours of the top N organisations by requests (tenant id only; USAGE_METRICS_TOP_N)',
  labelNames: ['tenant_id'] as const,
  registers: [registry],
});

const tenantServerErrors24h = new Gauge({
  name: 'tenant_usage_server_errors_24h',
  help: '5xx answers of the last 24 hours of the same top N organisations (tenant id only)',
  labelNames: ['tenant_id'] as const,
  registers: [registry],
});

export function setTopTenantUsage(
  rows: ReadonlyArray<{ tenant_id: string; requests: number; errors5xx: number }>,
): void {
  tenantRequests24h.reset();
  tenantServerErrors24h.reset();
  for (const r of rows) {
    tenantRequests24h.set({ tenant_id: r.tenant_id }, r.requests);
    tenantServerErrors24h.set({ tenant_id: r.tenant_id }, r.errors5xx);
  }
}

/** Async work done right before each scrape (pool gauges, queue depth). Failures never fail a scrape. */
const scrapeHooks = new Set<() => Promise<void> | void>();

export function onScrape(hook: () => Promise<void> | void): () => void {
  scrapeHooks.add(hook);
  return () => scrapeHooks.delete(hook);
}

export function setDbPool(stats: {
  max: number;
  total: number;
  idle: number;
  waiting: number;
}): void {
  for (const [state, value] of Object.entries(stats)) dbPool.set({ state }, value);
}

export function setQueueDepth(
  queue: string,
  counts: { ready: number; deferred: number; active: number; failed: number },
): void {
  for (const [state, value] of Object.entries(counts)) queueDepth.set({ queue, state }, value);
}

/** Prometheus text exposition of everything, after running the scrape hooks. */
export async function renderMetrics(): Promise<{ contentType: string; body: string }> {
  await Promise.all(
    [...scrapeHooks].map(async (hook) => Promise.resolve(hook()).catch(() => undefined)),
  );
  return { contentType: registry.contentType, body: await registry.metrics() };
}

/** `2xx`..`5xx` for a numeric status code. */
export const statusClass = (status: number): string => `${Math.floor(status / 100)}xx`;
