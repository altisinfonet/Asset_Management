/**
 * Per-organisation usage (M6-TOPS-03, ED-96): the counters one organisation produces in one hour, and how two of them
 * are merged (a process's minute into the stored hour, the hours of a day into the day). Pure functions only: the
 * recorder (`usage-recorder.ts`) fills them on the request path, the store (`usage-store.ts`) persists them.
 *
 * NO PERSONAL DATA: a counter carries the organisation id, the hour, counts, durations, route PATTERNS
 * (`GET /v1/assets/:id`, never a URL with an id or a query string) and job queue names. Never an IP address, a user,
 * an email, a URL, a body or a header.
 */

/**
 * Upper bounds (milliseconds) of the latency histogram's buckets; the last bucket is everything above 10 s. Fixed:
 * the stored arrays are positional, so a change needs a new column (ED-96).
 */
export const LATENCY_BOUNDS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;
export const BUCKETS = LATENCY_BOUNDS_MS.length + 1;

/** Route patterns kept per organisation and hour; the rest are summed into {@link OTHER_ROUTE}. */
export const MAX_ROUTES = 25;
/** Job queues kept per organisation and hour (there are fewer than this in the catalogue). */
export const MAX_QUEUES = 40;
export const OTHER_ROUTE = '(other)';

export interface RouteCounters {
  /** requests */
  n: number;
  /** 4xx answers (429 included) */
  e4: number;
  /** 5xx answers */
  e5: number;
  /** total duration, milliseconds */
  ms: number;
}

export interface JobCounters {
  /** completed */
  ok: number;
  /** failed (each attempt that threw) */
  failed: number;
  /** skipped (the organisation was not active) */
  skipped: number;
  /** total duration, milliseconds */
  ms: number;
}

export interface UsageCounters {
  requests: number;
  errors4xx: number;
  errors5xx: number;
  /** `429` answers (also counted in `errors4xx`) */
  throttled: number;
  /** total request duration, milliseconds */
  durationMs: number;
  /** request count per latency bucket ({@link LATENCY_BOUNDS_MS}) */
  buckets: number[];
  /** by `"<METHOD> <route pattern>"` */
  routes: Record<string, RouteCounters>;
  /** by queue name */
  jobs: Record<string, JobCounters>;
}

export const emptyCounters = (): UsageCounters => ({
  requests: 0,
  errors4xx: 0,
  errors5xx: 0,
  throttled: 0,
  durationMs: 0,
  buckets: new Array<number>(BUCKETS).fill(0),
  routes: {},
  jobs: {},
});

/** The bucket of a duration (ms): the first upper bound it does not exceed. */
export function bucketOf(ms: number): number {
  for (let i = 0; i < LATENCY_BOUNDS_MS.length; i++) if (ms <= LATENCY_BOUNDS_MS[i]!) return i;
  return LATENCY_BOUNDS_MS.length;
}

/** Adds one answered request (route pattern and method only). */
export function addRequest(
  c: UsageCounters,
  routeKey: string,
  status: number,
  ms: number,
  maxRoutes = MAX_ROUTES,
): void {
  const e4 = status >= 400 && status < 500 ? 1 : 0;
  const e5 = status >= 500 ? 1 : 0;
  c.requests += 1;
  c.errors4xx += e4;
  c.errors5xx += e5;
  if (status === 429) c.throttled += 1;
  c.durationMs += ms;
  c.buckets[bucketOf(ms)]! += 1;
  let r = c.routes[routeKey];
  if (!r) {
    // a process keeps at most `maxRoutes` distinct patterns per organisation and hour: memory stays bounded
    const key = Object.keys(c.routes).length >= maxRoutes ? OTHER_ROUTE : routeKey;
    r = c.routes[key] ??= { n: 0, e4: 0, e5: 0, ms: 0 };
  }
  r.n += 1;
  r.e4 += e4;
  r.e5 += e5;
  r.ms += ms;
}

export type JobResult = 'completed' | 'failed' | 'skipped';

/** Adds one handled job of a tenant queue. */
export function addJob(c: UsageCounters, queue: string, result: JobResult, ms: number): void {
  let j = c.jobs[queue];
  if (!j) {
    if (Object.keys(c.jobs).length >= MAX_QUEUES) return;
    j = c.jobs[queue] = { ok: 0, failed: 0, skipped: 0, ms: 0 };
  }
  if (result === 'completed') j.ok += 1;
  else if (result === 'failed') j.failed += 1;
  else j.skipped += 1;
  j.ms += ms;
}

/**
 * `a + b` as a new value. Routes: the {@link MAX_ROUTES} with the most total time are kept, the others are summed
 * into {@link OTHER_ROUTE} (so the slowest routes survive and the row stays small); queues likewise.
 */
export function mergeCounters(a: UsageCounters, b: UsageCounters): UsageCounters {
  const routes: Record<string, RouteCounters> = {};
  for (const src of [a.routes, b.routes]) {
    for (const [k, v] of Object.entries(src)) {
      const r = (routes[k] ??= { n: 0, e4: 0, e5: 0, ms: 0 });
      r.n += v.n;
      r.e4 += v.e4;
      r.e5 += v.e5;
      r.ms += v.ms;
    }
  }
  const jobs: Record<string, JobCounters> = {};
  for (const src of [a.jobs, b.jobs]) {
    for (const [k, v] of Object.entries(src)) {
      const j = (jobs[k] ??= { ok: 0, failed: 0, skipped: 0, ms: 0 });
      j.ok += v.ok;
      j.failed += v.failed;
      j.skipped += v.skipped;
      j.ms += v.ms;
    }
  }
  return {
    requests: a.requests + b.requests,
    errors4xx: a.errors4xx + b.errors4xx,
    errors5xx: a.errors5xx + b.errors5xx,
    throttled: a.throttled + b.throttled,
    durationMs: a.durationMs + b.durationMs,
    buckets: a.buckets.map((v, i) => v + (b.buckets[i] ?? 0)),
    routes: capRoutes(routes),
    jobs: capJobs(jobs),
  };
}

function capRoutes(routes: Record<string, RouteCounters>): Record<string, RouteCounters> {
  const entries = Object.entries(routes);
  if (entries.length <= MAX_ROUTES) return routes;
  const other = routes[OTHER_ROUTE] ?? { n: 0, e4: 0, e5: 0, ms: 0 };
  const ranked = entries
    .filter(([k]) => k !== OTHER_ROUTE)
    .sort((x, y) => y[1].ms - x[1].ms || x[0].localeCompare(y[0]));
  const kept = Object.fromEntries(ranked.slice(0, MAX_ROUTES - 1));
  const rest = { ...other };
  for (const [, v] of ranked.slice(MAX_ROUTES - 1)) {
    rest.n += v.n;
    rest.e4 += v.e4;
    rest.e5 += v.e5;
    rest.ms += v.ms;
  }
  return { ...kept, [OTHER_ROUTE]: rest };
}

function capJobs(jobs: Record<string, JobCounters>): Record<string, JobCounters> {
  const entries = Object.entries(jobs);
  if (entries.length <= MAX_QUEUES) return jobs;
  return Object.fromEntries(
    entries.sort((x, y) => y[1].ms - x[1].ms || x[0].localeCompare(y[0])).slice(0, MAX_QUEUES),
  );
}

/**
 * The p95 (or another quantile) in milliseconds from a histogram, interpolated linearly inside its bucket; `null`
 * without requests. Above the last bound it answers the last bound (">10 s" is shown as 10000).
 */
export function quantileMs(buckets: readonly number[], q = 0.95): number | null {
  const total = buckets.reduce((s, v) => s + v, 0);
  if (total === 0) return null;
  const rank = q * total;
  let seen = 0;
  for (let i = 0; i < buckets.length; i++) {
    const n = buckets[i] ?? 0;
    if (n > 0 && seen + n >= rank) {
      if (i >= LATENCY_BOUNDS_MS.length) return LATENCY_BOUNDS_MS.at(-1)!;
      const lower = i === 0 ? 0 : LATENCY_BOUNDS_MS[i - 1]!;
      const upper = LATENCY_BOUNDS_MS[i]!;
      return Math.round(lower + ((rank - seen) / n) * (upper - lower));
    }
    seen += n;
  }
  return LATENCY_BOUNDS_MS.at(-1)!;
}

/** Numbers read back from JSON or the database, defended against anything unexpected. */
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function routesFromJson(value: unknown): Record<string, RouteCounters> {
  const out: Record<string, RouteCounters> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const o = (v ?? {}) as Record<string, unknown>;
    out[k] = { n: num(o.n), e4: num(o.e4), e5: num(o.e5), ms: num(o.ms) };
  }
  return out;
}

export function jobsFromJson(value: unknown): Record<string, JobCounters> {
  const out: Record<string, JobCounters> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const o = (v ?? {}) as Record<string, unknown>;
    out[k] = { ok: num(o.ok), failed: num(o.failed), skipped: num(o.skipped), ms: num(o.ms) };
  }
  return out;
}

/** A histogram read back from the database: always {@link BUCKETS} long. */
export function bucketsFrom(value: unknown): number[] {
  const arr = Array.isArray(value) ? value : [];
  return Array.from({ length: BUCKETS }, (_, i) => num(Number(arr[i] ?? 0)));
}

/** The UTC hour (its start) of a time in milliseconds. */
export const hourOf = (ms: number): number => Math.floor(ms / 3_600_000) * 3_600_000;
