import { describe, expect, it } from 'vitest';
import {
  addJob,
  addRequest,
  bucketOf,
  BUCKETS,
  emptyCounters,
  MAX_ROUTES,
  mergeCounters,
  OTHER_ROUTE,
  quantileMs,
} from './usage-aggregate.js';
import { UsageRecorder } from './usage-recorder.js';

const T1 = '0193c1a0-0000-7000-8000-000000000001';
const T2 = '0193c1a0-0000-7000-8000-000000000002';
const AT = Date.UTC(2026, 11, 17, 10, 30);

describe('usage counters (M6-TOPS-03, ED-96)', () => {
  it('buckets durations by their upper bound', () => {
    expect(bucketOf(0)).toBe(0);
    expect(bucketOf(5)).toBe(0);
    expect(bucketOf(5.1)).toBe(1);
    expect(bucketOf(10_000)).toBe(BUCKETS - 2);
    expect(bucketOf(60_000)).toBe(BUCKETS - 1);
  });

  it('counts 4xx, 5xx and 429 answers apart', () => {
    const c = emptyCounters();
    addRequest(c, 'GET /v1/assets', 200, 12);
    addRequest(c, 'GET /v1/assets', 404, 3);
    addRequest(c, 'POST /v1/assets', 429, 1);
    addRequest(c, 'POST /v1/assets', 500, 900);
    expect(c).toMatchObject({
      requests: 4,
      errors4xx: 2,
      errors5xx: 1,
      throttled: 1,
      durationMs: 916,
    });
    expect(c.routes['GET /v1/assets']).toEqual({ n: 2, e4: 1, e5: 0, ms: 15 });
    expect(c.routes['POST /v1/assets']).toEqual({ n: 2, e4: 1, e5: 1, ms: 901 });
  });

  it('keeps a bounded number of routes per hour (the rest as "(other)")', () => {
    const c = emptyCounters();
    for (let i = 0; i < MAX_ROUTES + 10; i++) addRequest(c, `GET /v1/r${i}`, 200, 1);
    expect(Object.keys(c.routes)).toHaveLength(MAX_ROUTES + 1);
    expect(c.routes[OTHER_ROUTE]!.n).toBe(10);
  });

  it('merges two hours: numbers add up, the slowest routes survive the cap', () => {
    const a = emptyCounters();
    const b = emptyCounters();
    for (let i = 0; i < MAX_ROUTES; i++) addRequest(a, `GET /v1/a${i}`, 200, 1);
    addRequest(b, 'GET /v1/slow', 200, 5000);
    addJob(b, 'import.analyze', 'completed', 100);
    addJob(b, 'import.analyze', 'failed', 50);
    const m = mergeCounters(a, b);
    expect(m.requests).toBe(MAX_ROUTES + 1);
    expect(Object.keys(m.routes)).toHaveLength(MAX_ROUTES);
    expect(m.routes['GET /v1/slow']!.ms).toBe(5000);
    expect(m.routes[OTHER_ROUTE]!.n).toBe(2);
    expect(m.jobs['import.analyze']).toEqual({ ok: 1, failed: 1, skipped: 0, ms: 150 });
    expect(m.buckets.reduce((s, v) => s + v, 0)).toBe(MAX_ROUTES + 1);
  });

  it('estimates the p95 from the histogram', () => {
    expect(quantileMs(emptyCounters().buckets)).toBeNull();
    const c = emptyCounters();
    for (let i = 0; i < 95; i++) addRequest(c, 'GET /x', 200, 3);
    for (let i = 0; i < 5; i++) addRequest(c, 'GET /x', 200, 400);
    expect(quantileMs(c.buckets)).toBe(5); // the 95th of 100 is the last fast one
    addRequest(c, 'GET /x', 200, 400);
    expect(quantileMs(c.buckets)).toBeGreaterThan(250);
    expect(quantileMs(c.buckets)).toBeLessThanOrEqual(500);
    const slow = emptyCounters();
    addRequest(slow, 'GET /x', 200, 99_000);
    expect(quantileMs(slow.buckets)).toBe(10_000);
  });
});

describe('UsageRecorder', () => {
  it('counts per organisation and hour, never a URL', () => {
    const r = new UsageRecorder();
    r.recordHttp(T1, 'GET', '/v1/assets/:id', 200, 10, AT);
    r.recordHttp(T1, 'GET', '/v1/assets/:id', 200, 10, AT + 3_600_000);
    r.recordHttp(T2, 'GET', '/v1/assets', 503, 10, AT);
    r.recordJob(T2, 'export.run', 'completed', 20, AT);
    r.recordJob(T2, 'tenant.heartbeat', 'completed', 1, AT); // our own tick: not the organisation's work
    const out = r.drain();
    expect(out).toHaveLength(3);
    const t2 = out.find((d) => d.tenantId === T2)!;
    expect(t2.hour).toBe(Date.UTC(2026, 11, 17, 10));
    expect(Object.keys(t2.counters.routes)).toEqual(['GET /v1/assets']);
    expect(Object.keys(t2.counters.jobs)).toEqual(['export.run']);
    expect(r.drain()).toEqual([]);
  });

  it('keeps the counts of a failed flush for the next one', () => {
    const r = new UsageRecorder();
    r.recordHttp(T1, 'GET', '/v1/assets', 200, 10, AT);
    const first = r.drain();
    r.recordHttp(T1, 'GET', '/v1/assets', 200, 10, AT);
    r.restore(first);
    const [again] = r.drain();
    expect(again!.counters.requests).toBe(2);
  });

  it('records nothing when switched off', () => {
    const r = new UsageRecorder();
    r.enabled = false;
    r.recordHttp(T1, 'GET', '/v1/assets', 200, 10, AT);
    expect(r.size).toBe(0);
  });

  it('costs about a microsecond per request (the overhead budget)', () => {
    const r = new UsageRecorder();
    const routes = ['/v1/assets', '/v1/assets/:id', '/v1/people', '/v1/locations/:id'];
    const n = 200_000;
    const started = performance.now();
    for (let i = 0; i < n; i++) {
      r.recordHttp(i % 2 ? T1 : T2, 'GET', routes[i % 4]!, i % 50 ? 200 : 500, (i % 300) / 3, AT);
    }
    const perCallUs = ((performance.now() - started) * 1000) / n;
    // generous bound for a loaded CI runner; the measured figure is in docs/engineering/monitoring.md
    expect(perCallUs).toBeLessThan(20);
  });
});
