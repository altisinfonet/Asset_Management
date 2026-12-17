import {
  addJob,
  addRequest,
  emptyCounters,
  hourOf,
  type JobResult,
  mergeCounters,
  type UsageCounters,
} from './usage-aggregate.js';

/** One organisation's counters of one hour, as the recorder hands them to the store. */
export interface UsageDelta {
  tenantId: string;
  /** start of the UTC hour, epoch milliseconds */
  hour: number;
  counters: UsageCounters;
}

/**
 * Most organisation-hours one process keeps between two flushes. A process sees each active organisation once per
 * hour, so this is only reached if the database is unreachable for a long time: then the oldest are dropped
 * (usage is statistics; losing some is acceptable, running out of memory is not).
 */
const MAX_PENDING = 20_000;

/** The queues that are our own ticks, not the organisation's work (one per organisation and minute). */
const IGNORED_QUEUES = new Set(['tenant.heartbeat']);

/**
 * The in-memory usage counters of THIS process (api, worker, scheduler), per organisation and UTC hour (M6-TOPS-03,
 * ED-96). The request path only touches memory: a map lookup and a few additions (measured overhead in
 * docs/engineering/monitoring.md). Every minute the store takes what was gathered ({@link drain}) and adds it to the
 * stored hour in one transaction; several processes add to the same rows.
 *
 * Module-level (like the Prometheus registry), so the Fastify hooks and the job worker record without DI.
 */
export class UsageRecorder {
  private pending = new Map<string, UsageDelta>();
  enabled = true;

  private entry(tenantId: string, now: number): UsageCounters {
    const hour = hourOf(now);
    const key = `${tenantId}|${hour}`;
    let d = this.pending.get(key);
    if (!d) {
      if (this.pending.size >= MAX_PENDING) {
        const oldest = this.pending.keys().next().value;
        if (oldest !== undefined) this.pending.delete(oldest);
      }
      d = { tenantId, hour, counters: emptyCounters() };
      this.pending.set(key, d);
    }
    return d.counters;
  }

  /** An answered request of an organisation: the route PATTERN and method, the status, the duration. */
  recordHttp(
    tenantId: string,
    method: string,
    route: string,
    status: number,
    ms: number,
    now = Date.now(),
  ): void {
    if (!this.enabled) return;
    addRequest(this.entry(tenantId, now), `${method} ${route}`, status, ms);
  }

  /** A handled job of an organisation's queue. */
  recordJob(
    tenantId: string,
    queue: string,
    result: JobResult,
    ms: number,
    now = Date.now(),
  ): void {
    if (!this.enabled || IGNORED_QUEUES.has(queue)) return;
    addJob(this.entry(tenantId, now), queue, result, ms);
  }

  /** Takes everything gathered so far (the map starts empty again). */
  drain(): UsageDelta[] {
    if (this.pending.size === 0) return [];
    const out = [...this.pending.values()];
    this.pending = new Map();
    return out;
  }

  /** Puts back what a failed flush could not store (merged with what arrived meanwhile). */
  restore(deltas: UsageDelta[]): void {
    for (const d of deltas) {
      const key = `${d.tenantId}|${d.hour}`;
      const now = this.pending.get(key);
      if (now) now.counters = mergeCounters(d.counters, now.counters);
      else if (this.pending.size < MAX_PENDING) this.pending.set(key, d);
    }
  }

  get size(): number {
    return this.pending.size;
  }
}

export const usageRecorder = new UsageRecorder();
