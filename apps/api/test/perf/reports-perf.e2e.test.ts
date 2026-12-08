import 'reflect-metadata';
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
 * M5-RPT-01 / M5-RPT-03 (ED-72) speed check: every report's first page and every dashboard widget p95 < 500 ms
 * server side (through `app.inject`: authentication, tenant transaction, SQL, serialisation) on an organisation of
 * 50,000 assets (PERF_ASSETS) in 125 places with 10,000 open check-outs (half overdue), 20,000 returned ones,
 * 5,000 repairs in two currencies, 500 licences, a stocktake of one site and 30 consumables, next to a second
 * organisation of the same size. Budgets are enforced with `PERF=1` (a quiet machine); otherwise they are ten times
 * wider (the shared e2e run). Results: `test-results/reports-perf.json` and the table printed at the end.
 */
const ASSETS = Number(process.env.PERF_ASSETS ?? 50_000);
const SAMPLES = Number(process.env.PERF_SAMPLES ?? 30);
const BUDGET = 500;
const ENFORCE = !['', '0', 'false'].includes((process.env.PERF ?? '').toLowerCase());
const limit = ENFORCE ? BUDGET : BUDGET * 10;

const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;

describe.skipIf(!dbEnabled)(`reports and dashboard performance (${ASSETS} assets)`, () => {
  const tenancy = newTenancy();
  let app: App;
  let A: TenantFixture;
  let B: TenantFixture;
  const results: Array<{ name: string; p50: number; p95: number; max: number }> = [];
  let siteId = '';
  let stocktakeId = '';

  async function seed(T: TenantFixture, label: string, full: boolean): Promise<void> {
    const cats: string[] = [];
    const models: string[] = [];
    for (const name of ['Laptops', 'Desktops', 'Monitors', 'Phones', 'Printers']) {
      const c = await T.admin.post('/v1/categories', { name: `${name} ${label}` });
      cats.push(c.body.id);
      for (let m = 0; m < 4; m++) {
        const model = await T.admin.post('/v1/models', {
          category_id: c.body.id,
          name: `Model ${label} ${name} ${m}`,
          default_depreciation_months: 24 + m * 12,
          residual_percent: m * 5,
          ...(m === 0 ? { min_in_stock: 100000 } : {}),
        });
        models.push(model.body.id);
      }
    }
    const sites: string[] = [];
    const rooms: string[] = [];
    for (let s = 0; s < 5; s++) {
      const site = await T.admin.post('/v1/locations', {
        name: `Site ${label} ${s}`,
        kind: 'site',
      });
      sites.push(site.body.id);
      for (let r = 0; r < 24; r++) {
        const room = await T.admin.post('/v1/locations', {
          name: `Room ${label} ${s}-${r}`,
          parent_id: site.body.id,
        });
        rooms.push(room.body.id);
      }
    }
    if (full) siteId = sites[0]!;
    const statuses = (await T.admin.get('/v1/status-labels')).body.data as Array<{
      id: string;
      state_type: string;
    }>;
    const ready = statuses.find((s) => s.state_type === 'deployable')!.id;
    const deployed = statuses.find((s) => s.state_type === 'deployed')!.id;
    const others = statuses.map((s) => s.id);
    await ownerTenantSql(
      T.tenantId,
      `insert into app.asset (id, tenant_id, company_id, asset_tag, name, serial, category_id, model_id, status_id,
                              location_id, purchase_date, purchase_cost_minor, currency, warranty_end,
                              depreciation_months, created_at, updated_at, archived_at)
       select gen_random_uuid(), $1::uuid, (select id from app.company where is_default),
              'RPT-' || lpad(g::text, 6, '0'), 'Report device ' || g, 'SN' || upper(substr(md5(g::text), 1, 10)),
              ($2::uuid[])[1 + (g / 4) % 5], ($3::uuid[])[1 + ((g / 4) % 5) * 4 + g % 4],
              case when g <= $7::int / 5 then $4::uuid else ($5::uuid[])[1 + g % array_length($5::uuid[], 1)] end,
              case when g % 97 = 0 then null else ($6::uuid[])[1 + g % array_length($6::uuid[], 1)] end,
              case when g % 11 = 0 then null else current_date - (g % 2500) end,
              case when g % 13 = 0 then null else 20000 + (g % 300) * 700 end,
              case when g % 13 = 0 then null when g % 5 = 0 then 'EUR' else 'USD' end,
              current_date - 200 + (g % 1500),
              case when g % 17 = 0 then 18 else null end,
              now() - (g * 7 || ' seconds')::interval, now() - (g * 7 || ' seconds')::interval,
              case when g % 41 = 0 then now() else null end
         from generate_series(1, $7::int) g`,
      [
        T.tenantId,
        `{${cats.join(',')}}`,
        `{${models.join(',')}}`,
        deployed,
        `{${others.join(',')}}`,
        `{${rooms.join(',')}}`,
        ASSETS,
      ],
    );
    void ready;
    if (!full) return;
    await ownerTenantSql(
      T.tenantId,
      `insert into app.person (id, tenant_id, company_id, display_name, kind)
       select gen_random_uuid(), $1::uuid, (select id from app.company where is_default), 'Perf holder ' || g, 'employee'
         from generate_series(1, 300) g`,
      [T.tenantId],
    );
    // 10,000 open check-outs (the first fifth of the assets, in a Deployed status), half of them overdue
    await ownerTenantSql(
      T.tenantId,
      `insert into app.assignment (id, tenant_id, asset_id, person_id, checked_out_at, expected_return)
       select gen_random_uuid(), $1::uuid, a.id, p.id, now() - (a.rn || ' minutes')::interval,
              current_date + (a.rn % 30)::integer - 15
         from (select id, row_number() over (order by asset_tag) as rn from app.asset
                where archived_at is null order by asset_tag limit $2::int) a
         join (select id, row_number() over (order by display_name) - 1 as k from app.person) p on p.k = a.rn % 300`,
      [T.tenantId, Math.min(10_000, Math.floor(ASSETS / 5))],
    );
    // 20,000 returned check-outs of other assets
    await ownerTenantSql(
      T.tenantId,
      `insert into app.assignment (id, tenant_id, asset_id, person_id, checked_out_at, expected_return,
                                   checked_in_at, quantity_returned)
       select gen_random_uuid(), $1::uuid, a.id, p.id, now() - ((a.rn * 3) || ' hours')::interval,
              (now() - ((a.rn * 3) || ' hours')::interval)::date + 7,
              now() - ((a.rn * 3) || ' hours')::interval + ((a.rn % 15) || ' days')::interval, 1
         from (select id, row_number() over (order by asset_tag desc) as rn from app.asset
                order by asset_tag desc limit $2::int) a
         join (select id, row_number() over (order by display_name) - 1 as k from app.person) p on p.k = a.rn % 300`,
      [T.tenantId, Math.min(20_000, Math.floor(ASSETS * 0.4))],
    );
    await ownerTenantSql(
      T.tenantId,
      `insert into app.maintenance_record (id, tenant_id, asset_id, title, status, completed_at, cost_minor, currency)
       select gen_random_uuid(), $1::uuid, a.id, 'Perf repair', 'completed', now(), 1000 + a.rn * 3,
              case when a.rn % 2 = 0 then 'EUR' else 'USD' end
         from (select id, row_number() over (order by serial) as rn from app.asset order by serial limit 5000) a`,
      [T.tenantId],
    );
    await ownerTenantSql(
      T.tenantId,
      `insert into app.asset_history (id, tenant_id, asset_id, at, event_type, summary)
       select gen_random_uuid(), $1::uuid, a.id, now() - ((a.rn % 5000) || ' seconds')::interval, 'updated', 'Perf change'
         from (select id, row_number() over (order by asset_tag) as rn from app.asset order by asset_tag limit 20000) a`,
      [T.tenantId],
    );
    await ownerTenantSql(
      T.tenantId,
      `insert into app.license (id, tenant_id, company_id, name, seats, expiration_date, purchase_cost_minor, currency)
       select gen_random_uuid(), $1::uuid, (select id from app.company where is_default), 'Perf licence ' || g, 50,
              current_date + (g % 400) - 30, 10000 + g, 'USD'
         from generate_series(1, 500) g`,
      [T.tenantId],
    );
    const cat = await T.admin.post('/v1/categories', {
      name: `Toner ${label}`,
      kind: 'consumable',
    });
    for (let i = 0; i < 30; i++) {
      await T.admin.post('/v1/consumables', {
        category_id: cat.body.id,
        name: `Toner ${label} ${i}`,
        min_qty: 10,
        initial_qty: i,
        location_id: rooms[i]!,
      });
    }
    await ownerTenantSql(
      T.tenantId,
      'analyze app.asset; analyze app.assignment; analyze app.maintenance_record; analyze app.license; analyze app.person',
    );
    const st = await T.admin.post('/v1/stocktakes', { name: 'Perf count', location_id: siteId });
    expect(st.status, st.raw).toBe(201);
    stocktakeId = st.body.id;
    await ownerTenantSql(T.tenantId, 'analyze app.stocktake_item');
  }

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    A = await createTenant(app, tenancy, 'rptperf');
    B = await createTenant(app, tenancy, 'rptperf2');
    await seed(A, 'A', true);
    await seed(B, 'B', false);
  }, 900_000);

  afterAll(async () => {
    mkdirSync(join(process.cwd(), 'test-results'), { recursive: true });
    writeFileSync(
      join(process.cwd(), 'test-results', 'reports-perf.json'),
      JSON.stringify({ enforce: ENFORCE, assets: ASSETS, samples: SAMPLES, results }, null, 2),
    );
    console.log(
      `\nreports and dashboard (${ASSETS} assets, ${SAMPLES} samples, ms):\n` +
        results
          .map(
            (r) =>
              `  ${r.name.padEnd(46)} p50 ${String(r.p50).padStart(6)}  p95 ${String(r.p95).padStart(6)}  max ${String(r.max).padStart(6)}`,
          )
          .join('\n'),
    );
    await app.close();
    await tenancy.onModuleDestroy();
  });

  async function measure(name: string, url: string): Promise<void> {
    for (let i = 0; i < 3; i++) {
      const res = await A.admin.get(url);
      expect(res.status, `${url}: ${res.raw.slice(0, 300)}`).toBe(200);
    }
    const times: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const t0 = performance.now();
      const res = await A.admin.get(url);
      times.push(performance.now() - t0);
      expect(res.status).toBe(200);
    }
    times.sort((x, y) => x - y);
    const r = {
      name,
      p50: Math.round(pct(times, 50)),
      p95: Math.round(pct(times, 95)),
      max: Math.round(times.at(-1)!),
    };
    results.push(r);
  }

  it(`every report's first page p95 < ${BUDGET} ms`, async () => {
    const reports = [
      'inventory',
      'assets_by_location',
      'assets_by_assignee',
      'asset_aging',
      'warranty_expiry',
      'license_expiry',
      'checkout_history',
      'stocktake_variance',
      'cost_summary',
      'loaners_overdue',
      'depreciation',
    ];
    for (const r of reports) await measure(`report ${r}`, `/v1/reports/${r}?limit=50`);
    // the variants the web sends: a total, another sort, a filter, a grouping
    await measure('report inventory + total', '/v1/reports/inventory?limit=50&include_total=true');
    await measure(
      'report inventory by -purchase_date',
      '/v1/reports/inventory?limit=50&sort=-purchase_date',
    );
    await measure(
      'report inventory at one site',
      `/v1/reports/inventory?limit=50&location_id=${siteId}`,
    );
    await measure(
      'report cost_summary by location',
      '/v1/reports/cost_summary?limit=50&group_by=location',
    );
    await measure(
      'report checkout_history late',
      '/v1/reports/checkout_history?limit=50&late=true',
    );
    await measure(
      'report stocktake_variance of one count',
      `/v1/reports/stocktake_variance?limit=50&stocktake_id=${stocktakeId}`,
    );
    await measure(
      'report depreciation + total',
      '/v1/reports/depreciation?limit=50&include_total=true',
    );
    for (const r of results) expect(r.p95, r.name).toBeLessThan(limit);
  }, 900_000);

  it(`every dashboard widget p95 < ${BUDGET} ms`, async () => {
    const before = results.length;
    for (const w of ['counts', 'expiring', 'overdue', 'activity', 'low-stock']) {
      await measure(`dashboard ${w}`, `/v1/dashboard/${w}`);
    }
    for (const r of results.slice(before)) expect(r.p95, r.name).toBeLessThan(limit);
    // sanity: the widgets see the data
    const counts = (await A.admin.get('/v1/dashboard/counts')).body;
    expect(counts.total).toBe(ASSETS - Math.floor(ASSETS / 41));
    expect((await A.admin.get('/v1/dashboard/overdue')).body.count).toBeGreaterThan(0);
    expect((await B.admin.get('/v1/dashboard/overdue')).body.count).toBe(0);
  }, 900_000);
});
