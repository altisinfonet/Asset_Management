import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { problem } from './http';
import { audit, guard } from './operator-handlers';
import { MOCK_ORGANISATIONS, operatorState } from './operator-state';

/**
 * Mock of the per-organisation usage (M6-TOPS-03, ED-96), mirroring apps/api/src/operator/operator-usage.service.ts
 * and the `usage` member of the organisation list: MOCK DATA, made up and deterministic per organisation (the same
 * numbers on every load, so the screens and the tests are stable). Acme is the busy one, Globex has server errors,
 * Initech and Vandelay are idle.
 */
type Summary = components['schemas']['OperatorOrganisationUsageSummary'];
type Usage = components['schemas']['OperatorOrganisationUsage'];
type Range = Usage['range'];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RANGES: Record<Range, { interval: 'hour' | 'day'; points: number }> = {
  '24h': { interval: 'hour', points: 24 },
  '7d': { interval: 'hour', points: 168 },
  '30d': { interval: 'day', points: 30 },
  '90d': { interval: 'day', points: 90 },
  '13m': { interval: 'day', points: 395 },
};

/** Requests per hour, the share of 5xx and 4xx answers, 429s per hour, the typical latency (ms). */
const PROFILE: Record<
  string,
  { perHour: number; e5: number; e4: number; thr: number; ms: number }
> = {
  [MOCK_ORGANISATIONS.acme]: { perHour: 1800, e5: 0.001, e4: 0.02, thr: 12, ms: 60 },
  [MOCK_ORGANISATIONS.globex]: { perHour: 420, e5: 0.03, e4: 0.05, thr: 0, ms: 140 },
  [MOCK_ORGANISATIONS.hooli]: { perHour: 90, e5: 0, e4: 0.01, thr: 0, ms: 35 },
  [MOCK_ORGANISATIONS.stark]: { perHour: 260, e5: 0.002, e4: 0.03, thr: 3, ms: 220 },
};

/** A stable number in [0, 1) for a key (no Math.random: the mock answers the same every time). */
function noise(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

interface Point {
  requests: number;
  errors_4xx: number;
  errors_5xx: number;
  throttled: number;
  ms: number;
}

/** One hour of an organisation: busier in the working day (UTC), a little noise. */
function hourOf(orgId: string, start: number): Point {
  const p = PROFILE[orgId];
  if (!p) return { requests: 0, errors_4xx: 0, errors_5xx: 0, throttled: 0, ms: 0 };
  const h = new Date(start).getUTCHours();
  const day = h >= 7 && h <= 18 ? 1.6 : 0.4;
  const n = noise(`${orgId}:${start}`);
  const requests = Math.round(p.perHour * day * (0.7 + n * 0.6));
  return {
    requests,
    errors_4xx: Math.round(requests * p.e4),
    errors_5xx: Math.round(requests * p.e5 * (n > 0.85 ? 4 : 1)),
    throttled: Math.round(p.thr * day * n),
    ms: Math.round(p.ms * (0.8 + n * 0.5)),
  };
}

function sum(points: Point[]): Point & { avg: number | null; p95: number | null } {
  const t = points.reduce(
    (s, p) => ({
      requests: s.requests + p.requests,
      errors_4xx: s.errors_4xx + p.errors_4xx,
      errors_5xx: s.errors_5xx + p.errors_5xx,
      throttled: s.throttled + p.throttled,
      ms: s.ms + p.ms * p.requests,
    }),
    { requests: 0, errors_4xx: 0, errors_5xx: 0, throttled: 0, ms: 0 },
  );
  const avg = t.requests > 0 ? Math.round(t.ms / t.requests) : null;
  return { ...t, avg, p95: avg === null ? null : Math.round(avg * 2.6) };
}

function hours(orgId: string, from: number, count: number): Point[] {
  return Array.from({ length: count }, (_, i) => hourOf(orgId, from + i * HOUR));
}

/** The `usage` member of an organisation in the list. */
export function mockUsageSummary(orgId: string, now = Date.now()): Summary {
  const current = Math.floor(now / HOUR) * HOUR;
  const day = sum(hours(orgId, current - 23 * HOUR, 24));
  const week = sum(hours(orgId, current - 167 * HOUR, 168));
  return {
    requests_24h: day.requests,
    errors_4xx_24h: day.errors_4xx,
    errors_5xx_24h: day.errors_5xx,
    throttled_24h: day.throttled,
    p95_ms_24h: day.p95,
    requests_7d: week.requests,
    errors_4xx_7d: week.errors_4xx,
    errors_5xx_7d: week.errors_5xx,
    throttled_7d: week.throttled,
    p95_ms_7d: week.p95,
    summarised_at: week.requests > 0 ? new Date(current).toISOString() : null,
  };
}

/** The list's usage sort value of an organisation (`errors` = 5xx answers). */
export function mockUsageSortValue(orgId: string, key: string): number {
  const s = mockUsageSummary(orgId);
  const map: Record<string, number> = {
    requests_24h: s.requests_24h,
    errors_24h: s.errors_5xx_24h,
    p95_24h: s.p95_ms_24h ?? 0,
    requests_7d: s.requests_7d,
    errors_7d: s.errors_5xx_7d,
    p95_7d: s.p95_ms_7d ?? 0,
  };
  return map[key] ?? 0;
}

/** The list's `usage` filter (the API's USAGE_FILTER_SQL). */
export function mockUsageMatches(orgId: string, filters: string[]): boolean {
  const s = mockUsageSummary(orgId);
  return filters.some((f) =>
    f === 'server_errors'
      ? s.errors_5xx_24h > 0
      : f === 'client_errors'
        ? s.errors_4xx_24h > 0
        : f === 'throttled'
          ? s.throttled_24h > 0
          : f === 'active'
            ? s.requests_24h > 0
            : s.requests_7d === 0,
  );
}

const ROUTES = [
  ['GET', '/v1/assets', 0.34, 1],
  ['GET', '/v1/assets/:id', 0.22, 0.8],
  ['GET', '/v1/scan/resolve', 0.14, 0.6],
  ['POST', '/v1/assets/:id/checkout', 0.06, 2.2],
  ['GET', '/v1/reports/overview', 0.03, 6],
  ['POST', '/v1/imports/:id/commit', 0.01, 18],
  ['GET', '/v1/people', 0.08, 0.9],
  ['PATCH', '/v1/assets/:id', 0.05, 1.6],
] as const;

function usage(orgId: string, range: Range, now = Date.now()): Usage {
  const org = operatorState().organisations.find((o) => o.id === orgId)!;
  const { interval, points } = RANGES[range];
  const step = interval === 'hour' ? HOUR : DAY;
  const start =
    interval === 'hour'
      ? Math.floor(now / HOUR) * HOUR - (points - 1) * HOUR
      : Math.floor(now / DAY) * DAY - (points - 1) * DAY;
  const series = Array.from({ length: points }, (_, i) => {
    const at = start + i * step;
    const s = sum(interval === 'hour' ? [hourOf(orgId, at)] : hours(orgId, at, 24));
    return {
      start: new Date(at).toISOString(),
      requests: s.requests,
      errors_4xx: s.errors_4xx,
      errors_5xx: s.errors_5xx,
      throttled: s.throttled,
      avg_ms: s.avg,
      p95_ms: s.p95,
    };
  });
  const t = series.reduce(
    (a, p) => ({
      requests: a.requests + p.requests,
      errors_4xx: a.errors_4xx + p.errors_4xx,
      errors_5xx: a.errors_5xx + p.errors_5xx,
      throttled: a.throttled + p.throttled,
      ms: a.ms + (p.avg_ms ?? 0) * p.requests,
    }),
    { requests: 0, errors_4xx: 0, errors_5xx: 0, throttled: 0, ms: 0 },
  );
  const avg = t.requests > 0 ? Math.round(t.ms / t.requests) : null;
  const base = PROFILE[orgId]?.ms ?? 0;
  return {
    organisation: { id: org.id, name: org.name, slug: org.slug, status: org.status },
    range,
    interval,
    from: new Date(start).toISOString(),
    to: new Date(start + points * step).toISOString(),
    as_of: t.requests > 0 ? new Date(Math.floor(now / 60_000) * 60_000).toISOString() : null,
    totals: {
      requests: t.requests,
      errors_4xx: t.errors_4xx,
      errors_5xx: t.errors_5xx,
      throttled: t.throttled,
      avg_ms: avg,
      p95_ms: avg === null ? null : Math.round(avg * 2.6),
    },
    series,
    routes:
      t.requests === 0
        ? []
        : ROUTES.map(([method, route, share, weight]) => {
            const n = Math.round(t.requests * share);
            const ms = Math.round(base * weight);
            return {
              method,
              route,
              requests: n,
              errors_4xx: Math.round(n * 0.02),
              errors_5xx: Math.round(t.errors_5xx * share),
              avg_ms: ms,
              total_ms: n * ms,
            };
          }).sort((a, b) => b.total_ms - a.total_ms),
    jobs:
      t.requests === 0
        ? []
        : [
            { queue: 'export.run', completed: 6, failed: 0, skipped: 0, avg_ms: 2400 },
            { queue: 'import.analyze', completed: 3, failed: 1, skipped: 0, avg_ms: 5100 },
            { queue: 'label.render', completed: 41, failed: 0, skipped: 0, avg_ms: 900 },
            { queue: 'mail.send', completed: 128, failed: 2, skipped: 0, avg_ms: 310 },
          ],
    imports: t.requests === 0 ? { runs: 0, failed: 0 } : { runs: 4, failed: 1 },
    exports: t.requests === 0 ? { runs: 0, failed: 0 } : { runs: 6, failed: 0 },
    size: {
      active_assets: org.active_assets,
      users: org.users,
      counted_at: new Date(now).toISOString(),
      storage_bytes: org.active_assets * 180_000,
    },
  };
}

export const operatorUsageHandlers: HttpHandler[] = [
  http.get('/v1/operator/organisations/:id/usage', ({ request, params }) => {
    const denied = guard(request);
    if (denied) return denied;
    const range = (new URL(request.url).searchParams.get('range') ?? '7d') as Range;
    if (!(range in RANGES)) {
      return problem(400, 'bad-request', 'Bad request', {
        detail: 'Query parameter "range": one of 24h, 7d, 30d, 90d, 13m',
        errors: [{ pointer: 'query:range', message: 'invalid value', code: 'invalid_value' }],
      });
    }
    const org = operatorState().organisations.find((o) => o.id === params.id);
    if (!org) return problem(404, 'not-found', 'Organisation not found.');
    audit('operator.organisation.usage_viewed', 'succeeded', org, { range });
    return HttpResponse.json(usage(org.id, range));
  }),
];
