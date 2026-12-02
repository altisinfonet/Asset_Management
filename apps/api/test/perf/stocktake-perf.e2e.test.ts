import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
} from '../registry/support.js';

/**
 * M3-STK-01 performance budget: a stocktake of a room holding 2,000 assets (the snapshot is one
 * INSERT ... SELECT in the start request) and 200 rapid scans of it (one keyed request each, the way
 * the phone sends them), through the full HTTP pipeline (`app.inject`):
 *
 *   POST /v1/stocktakes (2,000 expected)            < 2,000 ms
 *   POST /v1/stocktakes/{id}/scans, 200 scans       p95 < 150 ms
 *   GET  /v1/stocktakes/{id}/items?result=pending   < 300 ms (first page of 200)
 *   POST /v1/stocktakes/{id}/complete (1,800 missing, ignore) < 3,000 ms
 *
 * Enforced with PERF=1; otherwise recorded with a 10x sanity ceiling. Results:
 * `test-results/stocktake-perf.json`.
 */
const ENFORCE = !['', '0', 'false'].includes((process.env.PERF ?? '').toLowerCase());
const ASSETS = 2_000;
const SCANS = 200;
const BUDGET = { start: 2_000, scanP95: 150, items: 300, complete: 3_000 } as const;
const limit = (budget: number): number => (ENFORCE ? budget : budget * 10);
const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;

describe.skipIf(!dbEnabled)(`stocktake performance (${ASSETS} assets, ${SCANS} scans)`, () => {
  const tenancy = newTenancy();
  let app: App;
  let T: TenantFixture;
  let room = '';
  const results: Record<string, number> = {};

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    T = await createTenant(app, tenancy, 'stkperf');
    const category = await T.admin.post('/v1/categories', { name: 'Perf', tag_prefix: 'PF-' });
    room = (await T.admin.post('/v1/locations', { name: 'Perf room' })).body.id;
    const status = (await T.admin.get('/v1/status-labels')).body.data.find(
      (s: { is_default: boolean }) => s.is_default,
    ).id;
    await ownerTenantSql(
      T.tenantId,
      `insert into app.asset (id, tenant_id, company_id, asset_tag, serial, category_id, status_id,
                              location_id, created_at, updated_at)
       select gen_random_uuid(), $1::uuid, (select id from app.company where is_default),
              'STP' || lpad(g::text, 6, '0'), 'SNP' || g, $2::uuid, $3::uuid, $4::uuid, now(), now()
         from generate_series(1, $5::int) g`,
      [T.tenantId, category.body.id, status, room, ASSETS],
    );
  }, 120_000);
  afterAll(async () => {
    mkdirSync(join(process.cwd(), 'test-results'), { recursive: true });
    writeFileSync(
      join(process.cwd(), 'test-results', 'stocktake-perf.json'),
      JSON.stringify({ enforce: ENFORCE, assets: ASSETS, scans: SCANS, results }, null, 2),
    );
    await app.close();
    await tenancy.onModuleDestroy();
  });

  it('starts, scans, lists and completes within the budget', async () => {
    let t0 = performance.now();
    const start = await T.admin.post('/v1/stocktakes', { name: 'Perf count', location_id: room });
    results.startMs = Math.round(performance.now() - t0);
    expect(start.status, start.raw).toBe(201);
    expect(start.body.counts.expected).toBe(ASSETS);
    const id = start.body.id as string;

    const times: number[] = [];
    for (let i = 1; i <= SCANS; i++) {
      const code = `STP${String(i * 7).padStart(6, '0')}`;
      t0 = performance.now();
      const res = await T.admin.post(
        `/v1/stocktakes/${id}/scans`,
        { code },
        { headers: { 'idempotency-key': `perf-${randomUUID()}` } },
      );
      times.push(performance.now() - t0);
      expect(res.status).toBe(200);
      expect(res.body.outcome).toBe('found');
    }
    times.sort((x, y) => x - y);
    results.scanP50Ms = Math.round(pct(times, 50) * 10) / 10;
    results.scanP95Ms = Math.round(pct(times, 95) * 10) / 10;
    results.scanMaxMs = Math.round(times.at(-1)! * 10) / 10;

    t0 = performance.now();
    const page = await T.admin.get(`/v1/stocktakes/${id}/items?result=pending&limit=200`);
    results.itemsMs = Math.round(performance.now() - t0);
    expect(page.body.data).toHaveLength(200);

    t0 = performance.now();
    const done = await T.admin.post(
      `/v1/stocktakes/${id}/complete`,
      {},
      { headers: { 'idempotency-key': `perf-${randomUUID()}` } },
    );
    results.completeMs = Math.round(performance.now() - t0);
    expect(done.status, done.raw).toBe(200);
    expect(done.body.stocktake.counts).toMatchObject({ found: SCANS, missing: ASSETS - SCANS });

    expect(results.startMs).toBeLessThan(limit(BUDGET.start));
    expect(results.scanP95Ms).toBeLessThan(limit(BUDGET.scanP95));
    expect(results.itemsMs).toBeLessThan(limit(BUDGET.items));
    expect(results.completeMs).toBeLessThan(limit(BUDGET.complete));
  }, 180_000);
});
