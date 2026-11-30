import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { modelStockListSql } from '../../src/registry/model-stock.js';
import { modelStockListSchema } from '../../src/registry/schemas.js';
import { dbEnabled, env, withClient } from '../auth/support.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
} from '../registry/support.js';
import { createScopedUser } from '../scoping/support.js';

/**
 * M2-REG-04 (ED-42) performance budget of the model stock counts on the perf dataset: two tenants of
 * 50,000 assets each (PERF_ASSETS), 40 models, 90% of the assets in 5 sites x 5 rooms. Measured server
 * side through the full HTTP pipeline (`app.inject`), as `registry-perf.e2e.test.ts` does:
 *
 *   GET /v1/model-stock (first page, low_stock filter, a scoped user) p95 < 300 ms,
 *   GET /v1/models/{id}/stock p95 < 150 ms,
 *
 * and the grouped count is an index-only scan of `asset_model_stock_idx` (no sequential scan of
 * app.asset). Enforced with PERF=1; otherwise recorded with a 10x sanity ceiling. Results:
 * `test-results/model-stock-perf.json`.
 */
const ENFORCE = !['', '0', 'false'].includes((process.env.PERF ?? '').toLowerCase());
// The ordinary e2e run (PERF unset) seeds 5,000 per tenant: two long 50,000-row seeds next to
// registry-perf's own kept `app.asset` locked long enough for the partition test's NOWAIT attempts
// (`ensurePartitions`, AUDIT section C) to run out in pooled mode. The budget run uses 50,000.
const PER_TENANT = Number(process.env.PERF_ASSETS ?? (ENFORCE ? 50_000 : 5_000));
const SAMPLES = Number(process.env.PERF_SAMPLES ?? 120);
const BUDGET = { list: 300, one: 150 } as const;
const limit = (budget: number): number => (ENFORCE ? budget : budget * 10);
const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;

interface Stat {
  name: string;
  samples: number;
  p50: number;
  p95: number;
  max: number;
}

describe.skipIf(!dbEnabled)(`model stock performance (${PER_TENANT} assets x 2 tenants)`, () => {
  const tenancy = newTenancy();
  let app: App;
  let A: TenantFixture;
  let B: TenantFixture;
  const stats: Stat[] = [];
  let models: string[] = [];
  let site = '';
  let plan = '';

  async function measure(name: string, call: () => Promise<void>): Promise<Stat> {
    for (let i = 0; i < 10; i++) await call();
    const times: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const t0 = performance.now();
      await call();
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const s = {
      name,
      samples: SAMPLES,
      p50: Math.round(pct(times, 50) * 10) / 10,
      p95: Math.round(pct(times, 95) * 10) / 10,
      max: Math.round(times.at(-1)! * 10) / 10,
    };
    stats.push(s);
    return s;
  }

  async function seed(T: TenantFixture, label: string): Promise<string[]> {
    const cats: string[] = [];
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const c = await T.admin.post('/v1/categories', {
        name: `Cat ${label} ${i}`,
        tag_prefix: `C${i}-`,
      });
      cats.push(c.body.id);
      for (let m = 0; m < 5; m++) {
        const model = await T.admin.post('/v1/models', {
          category_id: c.body.id,
          name: `Model ${label} ${i}-${m}`,
          // a quarter of the models have a minimum (the low-stock filter's candidates)
          ...(m === 0 || m === 3 ? { min_in_stock: m === 0 ? 100_000 : 10 } : {}),
        });
        ids.push(model.body.id);
      }
    }
    const statuses = (await T.admin.get('/v1/status-labels')).body.data.map(
      (s: { id: string }) => s.id,
    ) as string[];
    const sites: string[] = [];
    for (let s = 0; s < 5; s++) {
      const siteRow = (await T.admin.post('/v1/locations', { name: `Site ${label} ${s}` })).body;
      sites.push(siteRow.id);
      for (let r = 0; r < 5; r++) {
        sites.push(
          (await T.admin.post('/v1/locations', { name: `Room ${s}.${r}`, parent_id: siteRow.id }))
            .body.id,
        );
      }
    }
    await ownerTenantSql(
      T.tenantId,
      `insert into app.asset (id, tenant_id, company_id, asset_tag, serial, category_id, model_id, status_id,
                              location_id, created_at, updated_at, archived_at)
       select gen_random_uuid(), $1::uuid, (select id from app.company where is_default),
              'MS' || lpad(g::text, 7, '0'), 'SN' || upper(substr(md5(g::text), 1, 10)),
              ($2::uuid[])[1 + ((g % 40) / 5)], ($3::uuid[])[1 + g % 40], ($4::uuid[])[1 + (g * 31 % 7)],
              case when g % 10 = 0 then null else ($5::uuid[])[1 + g % 30] end,
              now(), now(), case when g % 33 = 0 then now() else null end
         from generate_series(1, $6::int) g`,
      [
        T.tenantId,
        `{${cats.join(',')}}`,
        `{${ids.join(',')}}`,
        `{${statuses.join(',')}}`,
        `{${sites.join(',')}}`,
        PER_TENANT,
      ],
    );
    return ids;
  }

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    A = await createTenant(app, tenancy, 'mperfa');
    B = await createTenant(app, tenancy, 'mperfb');
    models = await seed(A, 'A');
    await seed(B, 'B');
    await withClient(env.migratorUrl!, async (c) => {
      for (const t of ['asset', 'asset_model', 'status_label', 'location'])
        await c.query(`vacuum (analyze) app.${t}`);
    });
    site = (await ownerTenantSql(A.tenantId, `select id from app.location where name = 'Site A 0'`))
      .rows[0].id as string;
  }, 600_000);

  afterAll(async () => {
    for (const T of [A, B]) {
      if (!T) continue;
      for (const table of ['asset_history', 'asset']) {
        await ownerTenantSql(T.tenantId, `delete from app.${table}`).catch(() => undefined);
      }
      await ownerTenantSql(T.tenantId, `delete from app.outbox_event`).catch(() => undefined);
    }
    await app?.close();
    await tenancy.onModuleDestroy();
    const dir = join(process.cwd(), 'test-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'model-stock-perf.json'),
      JSON.stringify(
        { perTenant: PER_TENANT, budgetsMs: BUDGET, enforced: ENFORCE, stats, plan },
        null,
        2,
      ),
    );
    console.log(
      `\nmodel stock perf (${PER_TENANT} assets x 2 tenants, ${SAMPLES} samples, ms; ${ENFORCE ? 'budgets ENFORCED' : 'recorded, 10x ceiling'}):\n` +
        stats
          .map(
            (s) =>
              `  ${s.name.padEnd(40)} p50 ${String(s.p50).padStart(7)}  p95 ${String(s.p95).padStart(7)}  max ${String(s.max).padStart(7)}`,
          )
          .join('\n') +
        `\nplan of the first page:\n${plan}`,
    );
  }, 300_000);

  it('the counts add up to the seeded assets and leave the other tenant out', async () => {
    let total = 0;
    let archived = 0;
    let cursor: string | null = null;
    do {
      const res = await A.admin.get(`/v1/model-stock?limit=50${cursor ? `&cursor=${cursor}` : ''}`);
      expect(res.status).toBe(200);
      for (const r of res.body.data) {
        total += r.counts.total;
        archived += r.counts.archived;
      }
      cursor = res.body.page.next_cursor;
    } while (cursor);
    expect(total + archived).toBe(PER_TENANT);
  }, 120_000);

  it(`model stock p95 < ${BUDGET.list} ms (list, low-stock filter, scoped), one model < ${BUDGET.one} ms`, async () => {
    const get = async (c: TenantFixture['admin'], url: string) => {
      const res = await c.get(url);
      if (res.status !== 200) throw new Error(`${url} -> ${res.status} ${res.raw.slice(0, 300)}`);
    };
    const scoped = await createScopedUser(app, A, 'technician', [site], 'mperf-site');
    const list = await measure('model-stock first page (50)', () =>
      get(A.admin, '/v1/model-stock?limit=50'),
    );
    const total = await measure('model-stock include_total', () =>
      get(A.admin, '/v1/model-stock?limit=50&include_total=true'),
    );
    const low = await measure('model-stock low_stock=true', () =>
      get(A.admin, '/v1/model-stock?low_stock=true'),
    );
    const notLow = await measure('model-stock low_stock=false', () =>
      get(A.admin, '/v1/model-stock?low_stock=false'),
    );
    const scopedList = await measure('model-stock scoped (one site)', () =>
      get(scoped.client, '/v1/model-stock?limit=50'),
    );
    let i = 0;
    const one = await measure('models/{id}/stock', () =>
      get(A.admin, `/v1/models/${models[i++ % models.length]}/stock`),
    );
    for (const s of [list, total, low, notLow, scopedList])
      expect(s.p95, s.name).toBeLessThan(limit(BUDGET.list));
    expect(one.p95, one.name).toBeLessThan(limit(BUDGET.one));
  }, 300_000);

  it('the grouped count is an index-only scan of asset_model_stock_idx', async () => {
    const q = modelStockListSchema.parse({ limit: '50' });
    const stmt = modelStockListSql(q);
    plan = await withClient(env.migratorUrl!, async (c) => {
      await c.query('begin');
      try {
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        const res = await c.query(`explain (costs off) ${stmt.text}`, stmt.values);
        return res.rows.map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN']).join('\n');
      } finally {
        await c.query('rollback');
      }
    });
    expect(plan).toMatch(/Index Only Scan using asset_model_stock_idx on asset/);
    expect(plan).not.toMatch(/Seq Scan on asset /);
  }, 120_000);
});
