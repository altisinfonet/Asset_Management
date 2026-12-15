import 'reflect-metadata';
import { Readable } from 'node:stream';
import { strFromU8, unzipSync } from 'fflate';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import { ExportRunner } from '../../src/exports/index.js';
import { XlsxWorkbook } from '../../src/importer/xlsx-reader.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { createScopedUser } from '../scoping/support.js';
import {
  type App,
  type Basics,
  type Client,
  type Json,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  createUser,
  key,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from '../lifecycle/support.js';

const DAY = 86_400_000;
const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const inDays = (n: number) => isoDay(new Date(today.getTime() + n * DAY));
/** The first day of the month `n` months before this one (whole months elapsed: exactly `n`). */
const monthsAgo = (n: number) =>
  isoDay(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - n, 1)));

const REPORT_KEYS = [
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

/** The tiny CSV reader (BOM, quotes, CRLF). */
function parseCsv(text: string): string[][] {
  const src = text.startsWith('﻿') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' && src[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else field += c;
  }
  return rows;
}

/**
 * M5-RPT-01..04 (ED-72): the standard reports, their CSV and XLSX exports, the dashboard widgets and straight-line
 * depreciation. Per report: the permission gate, the location scope, tenant isolation, filters and an unknown filter
 * refused; money is never added up across currencies.
 */
describe.skipIf(!dbEnabled)(`reports and dashboard (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  let runtime: TenancyService;
  let runner: ExportRunner;
  const a = () => t.admin;
  const fx = {} as {
    siteA: string;
    siteA2: string;
    siteB: string;
    modelId: string;
    a1: Json;
    a2: Json;
    a3: Json;
    person: string;
    licenseId: string;
    stocktakeId: string;
  };
  let manager: Client;
  let auditor: Client;
  let viewer: Client;
  let technician: Client;
  let scoped: Client;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'reports');
    other = await createTenant(app, tenancy, 'reports2');
    b = await basics(t);
    runtime = app.get(TenancyService, { strict: false });
    runner = app.get(ExportRunner, { strict: false });

    fx.siteA = (await newLocation(a(), { name: unique('Site A') })).id;
    fx.siteA2 = (await newLocation(a(), { name: unique('Room A2'), parent_id: fx.siteA })).id;
    fx.siteB = (await newLocation(a(), { name: unique('Site B') })).id;
    const model = await a().post('/v1/models', {
      category_id: b.categoryId,
      name: unique('Laptop'),
      default_depreciation_months: 36,
      residual_percent: 10,
    });
    expect(model.status, model.raw).toBe(201);
    expect(model.body.residual_percent).toBe(10);
    fx.modelId = model.body.id;
    // a1: USD 1,000.00 bought 25 months ago, the model's 36 months and 10 %; warranty in 20 days
    fx.a1 = (
      await newAsset(a(), b.categoryId, {
        name: 'Report laptop',
        model_id: fx.modelId,
        location_id: fx.siteA,
        purchase_date: monthsAgo(25),
        purchase_cost: { amount_minor: 100000, currency: 'USD' },
        warranty_end: inDays(20),
      })
    ).body;
    // a2: EUR 500.00 bought 6 months ago, its own 12 months and EUR 100.00 residual; warranty ended 10 days ago
    fx.a2 = (
      await newAsset(a(), b.categoryId, {
        name: 'Report printer',
        location_id: fx.siteB,
        purchase_date: monthsAgo(6),
        purchase_cost: { amount_minor: 50000, currency: 'EUR' },
        depreciation_months: 12,
        residual_value: { amount_minor: 10000, currency: 'EUR' },
        warranty_end: inDays(-10),
      })
    ).body;
    expect(fx.a2.depreciation_months).toBe(12);
    expect(fx.a2.residual_value).toEqual({ amount_minor: 10000, currency: 'EUR' });
    // a3: no cost, no purchase date, in a room of site A
    fx.a3 = (
      await newAsset(a(), b.categoryId, { name: 'Report cable', location_id: fx.siteA2 })
    ).body;

    for (const [asset, cost] of [
      [fx.a1.id, { amount_minor: 5000, currency: 'USD' }],
      [fx.a2.id, { amount_minor: 2000, currency: 'EUR' }],
    ] as const) {
      const r = await a().post('/v1/repairs', { asset_id: asset, title: 'Report fix', cost });
      expect(r.status, r.raw).toBe(201);
      const done = await a().post(
        `/v1/repairs/${r.body.id}/complete`,
        {},
        { headers: { 'if-match': String(r.headers.etag) } },
      );
      expect(done.status, done.raw).toBe(200);
    }
    fx.person = (await newPerson(a(), { display_name: unique('Report person') })).id;
    const out = await a().post(
      `/v1/assets/${fx.a1.id}/checkout`,
      { person_id: fx.person, expected_return: inDays(5) },
      key(),
    );
    expect(out.status, out.raw).toBe(201);
    // overdue by three days
    await ownerTenantSql(
      t.tenantId,
      `update app.assignment set expected_return = current_date - 3 where asset_id = $1 and checked_in_at is null`,
      [fx.a1.id],
    );
    const lic = await a().post('/v1/licenses', {
      name: unique('Report licence'),
      seats: 5,
      expiration_date: inDays(30),
    });
    expect(lic.status, lic.raw).toBe(201);
    fx.licenseId = lic.body.id;
    const seat = await a().post(
      `/v1/licenses/${fx.licenseId}/seats`,
      { person_id: fx.person },
      key(),
    );
    expect(seat.status, seat.raw).toBe(201);
    const st = await a().post('/v1/stocktakes', { name: unique('Count A'), location_id: fx.siteA });
    expect(st.status, st.raw).toBe(201);
    fx.stocktakeId = st.body.id;

    manager = (await createUser(app, t, 'asset_manager')).client;
    auditor = (await createUser(app, t, 'auditor')).client;
    viewer = (await createUser(app, t, 'viewer')).client;
    technician = (await createUser(app, t, 'technician')).client;
    scoped = (await createScopedUser(app, t, 'asset_manager', [fx.siteA])).client;
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const run = async (client: Client, report: string, query = '') => {
    const res = await client.get(`/v1/reports/${report}${query ? `?${query}` : ''}`);
    expect(res.status, res.raw).toBe(200);
    return res.body as { data: Json[]; page: Json; totals: Json[] | null; report: string };
  };
  const tags = (rows: Json[]) => rows.map((r) => r.values.asset_tag as string).sort();

  // ------------------------------------------------------------------------------------------ permissions

  it('the catalogue: the Administrator, the Asset manager and the Auditor see the eleven reports; the Viewer and the Technician none', async () => {
    for (const client of [a(), manager, auditor]) {
      const res = await client.get('/v1/reports');
      expect(res.status, res.raw).toBe(200);
      expect(res.body.data.map((r: Json) => r.key)).toEqual(REPORT_KEYS);
    }
    const inv = (await a().get('/v1/reports')).body.data[0];
    expect(inv.requires).toEqual(['report:read', 'asset:read']);
    expect(inv.columns[0]).toEqual({
      key: 'asset_tag',
      label: 'Asset tag',
      type: 'text',
      sortable: true,
      default_visible: true,
      labels: null,
    });
    // a column that holds a code gives the words of each code; the rows keep the code
    const byKey = Object.fromEntries(
      ((await a().get('/v1/reports')).body.data as Json[]).map((d) => [d.key, d]),
    );
    const labelsOf = (report: string, column: string) =>
      byKey[report].columns.find((c: Json) => c.key === column).labels;
    expect(labelsOf('loaners_overdue', 'kind')).toEqual({ loan: 'Loan', checkout: 'Check-out' });
    expect(labelsOf('assets_by_assignee', 'holder_type')).toEqual({
      person: 'Person',
      location: 'Location',
      asset: 'Asset',
    });
    expect(labelsOf('asset_aging', 'age_band')).toMatchObject({ '3_to_5': '3 to 5 years' });
    expect(labelsOf('stocktake_variance', 'result')).toMatchObject({ pending: 'Not counted' });
    expect(labelsOf('depreciation', 'months_source')).toEqual({
      asset: 'This asset',
      model: 'Its model',
    });
    for (const client of [viewer, technician]) {
      expect((await client.get('/v1/reports')).status).toBe(403);
      for (const report of REPORT_KEYS) {
        expect((await client.get(`/v1/reports/${report}`)).status).toBe(403);
      }
    }
    expect((await a().get('/v1/reports/no_such_report')).status).toBe(404);
  });

  it('every report runs for the Administrator and the Auditor with one value per column', async () => {
    const catalogue = (await a().get('/v1/reports')).body.data as Json[];
    for (const def of catalogue) {
      for (const client of [a(), auditor]) {
        const page = await run(client, def.key, 'include_total=true');
        expect(page.report).toBe(def.key);
        expect(page.page.total).toBe(page.data.length);
        for (const row of page.data) {
          expect(Object.keys(row.values).sort()).toEqual(
            def.columns.map((c: Json) => c.key).sort(),
          );
        }
        expect(page.totals === null).toBe(!def.has_totals);
      }
    }
  });

  // ------------------------------------------------------------------------------------------ filters and paging

  it('inventory: filters (a location with the places below, a category, a status type), sort and exact paging', async () => {
    expect(tags((await run(a(), 'inventory')).data)).toEqual(
      [fx.a1.asset_tag, fx.a2.asset_tag, fx.a3.asset_tag].sort(),
    );
    expect(tags((await run(a(), 'inventory', `location_id=${fx.siteA}`)).data)).toEqual(
      [fx.a1.asset_tag, fx.a3.asset_tag].sort(),
    );
    expect(tags((await run(a(), 'inventory', `q=printer`)).data)).toEqual([fx.a2.asset_tag]);
    // a check-out moves the asset to a Deployed status
    expect(tags((await run(a(), 'inventory', `state_type=deployed`)).data)).toEqual([
      fx.a1.asset_tag,
    ]);
    expect(
      tags((await run(a(), 'inventory', `state_type=deployable&location_id=${fx.siteA}`)).data),
    ).toEqual([fx.a3.asset_tag]);
    const sorted = await run(a(), 'inventory', 'sort=-purchase_date');
    // empty purchase dates last whatever the direction
    expect(sorted.data.map((r) => r.values.asset_tag)).toEqual([
      fx.a2.asset_tag,
      fx.a1.asset_tag,
      fx.a3.asset_tag,
    ]);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await run(
        a(),
        'inventory',
        `limit=1&sort=-purchase_date${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...page.data.map((r) => r.values.asset_tag as string));
      cursor = page.page.next_cursor as string | null;
    } while (cursor);
    expect(seen).toEqual(sorted.data.map((r) => r.values.asset_tag));
    const row = sorted.data.find((r) => r.ref_id === fx.a1.id)!;
    expect(row.values).toMatchObject({
      name: 'Report laptop',
      location: expect.any(String),
      assigned_to: expect.stringContaining('Report person'),
      purchase_cost: { amount_minor: 100000, currency: 'USD' },
      currency: 'USD',
      purchase_date: monthsAgo(25),
    });
  });

  it('an unknown filter, a bad value, an unsortable column and a foreign cursor are refused', async () => {
    const unknown = await a().get('/v1/reports/inventory?locaton_id=x');
    expect(unknown.status).toBe(400);
    expect(unknown.body.errors[0]).toMatchObject({
      pointer: 'query:locaton_id',
      code: 'unknown-filter',
    });
    // a filter of ANOTHER report is unknown here too
    expect((await a().get('/v1/reports/inventory?within_days=3')).status).toBe(400);
    const bad = await a().get('/v1/reports/warranty_expiry?within_days=-4');
    expect(bad.status).toBe(400);
    expect(bad.body.errors[0].pointer).toBe('query:within_days');
    expect((await a().get('/v1/reports/inventory?location_id=nope')).status).toBe(400);
    expect((await a().get('/v1/reports/inventory?sort=serial,purchase_cost')).status).toBe(400);
    const p1 = await run(a(), 'inventory', 'limit=1');
    const foreign = await a().get(`/v1/reports/asset_aging?limit=1&cursor=${p1.page.next_cursor}`);
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe('invalid-cursor');
    const otherFilter = await a().get(
      `/v1/reports/inventory?limit=1&location_id=${fx.siteA}&cursor=${p1.page.next_cursor}`,
    );
    expect(otherFilter.status).toBe(400);
    expect((await a().get('/v1/reports/inventory?limit=0')).status).toBe(400);
    expect((await a().get('/v1/reports/inventory?location_id=a&location_id=b')).status).toBe(400);
  });

  it('by location, by assignee, aging, warranty, licence, history, stocktake, loaners: their rows and filters', async () => {
    const byLoc = (await run(a(), 'assets_by_location')).data;
    const siteA = byLoc.find((r) => r.ref_id === fx.siteA)!;
    expect(siteA.values).toMatchObject({
      total: 1,
      deployed: 1,
      deployable: 0,
      checked_out: 1,
      overdue: 1,
    });
    expect(byLoc.reduce((s, r) => s + (r.values.total as number), 0)).toBe(3);

    const assignees = (await run(a(), 'assets_by_assignee')).data;
    expect(assignees).toHaveLength(1);
    expect(assignees[0]!.values).toMatchObject({
      holder_type: 'person',
      asset_tag: fx.a1.asset_tag,
      expected_return: inDays(-3),
      overdue: true,
    });
    expect((await run(a(), 'assets_by_assignee', 'overdue=false')).data).toHaveLength(0);
    expect((await run(a(), 'assets_by_assignee', 'holder_type=location')).data).toHaveLength(0);

    const aging = (await run(a(), 'asset_aging')).data;
    const age = (id: string) => aging.find((r) => r.ref_id === id)!.values;
    expect(age(fx.a1.id)).toMatchObject({ age_months: 25, age_band: '2_to_3' });
    expect(age(fx.a2.id)).toMatchObject({ age_months: 6, age_band: 'under_1' });
    expect(age(fx.a3.id)).toMatchObject({ age_months: null, age_band: 'unknown' });
    expect(tags((await run(a(), 'asset_aging', 'age_band=unknown,2_to_3')).data)).toEqual(
      [fx.a1.asset_tag, fx.a3.asset_tag].sort(),
    );
    expect(tags((await run(a(), 'asset_aging', 'min_age_months=24')).data)).toEqual([
      fx.a1.asset_tag,
    ]);

    const warranty = (await run(a(), 'warranty_expiry')).data;
    expect(warranty.map((r) => r.ref_id)).toEqual([fx.a1.id]);
    expect(warranty[0]!.values).toMatchObject({ warranty_end: inDays(20), days_left: 20 });
    expect((await run(a(), 'warranty_expiry', 'within_days=10')).data).toHaveLength(0);
    const ended = (await run(a(), 'warranty_expiry', 'include_expired=true')).data;
    expect(ended.map((r) => r.ref_id)).toEqual([fx.a2.id, fx.a1.id]);
    expect(ended[0]!.values).toMatchObject({ days_left: -10, expired: true });

    const lic = (await run(a(), 'license_expiry')).data;
    const mine = lic.find((r) => r.ref_id === fx.licenseId)!;
    expect(mine.values).toMatchObject({ seats: 5, seats_used: 1, seats_free: 4, days_left: 30 });
    expect((await run(a(), 'license_expiry', 'within_days=29')).data).toHaveLength(0);

    const history = (await run(a(), 'checkout_history')).data;
    expect(history).toHaveLength(1);
    expect(history[0]!.values).toMatchObject({
      asset_tag: fx.a1.asset_tag,
      holder_type: 'person',
      checked_in_at: null,
      late: true,
      loan: false,
    });
    expect((await run(a(), 'checkout_history', 'open=false')).data).toHaveLength(0);
    expect((await run(a(), 'checkout_history', `from=${inDays(1)}`)).data).toHaveLength(0);
    expect((await run(a(), 'checkout_history', `to=${inDays(0)}&late=true`)).data).toHaveLength(1);

    // the stocktake of site A: nothing counted yet, so the expected asset is a difference ("pending")
    const variance = (await run(a(), 'stocktake_variance', `stocktake_id=${fx.stocktakeId}`)).data;
    // (a1 is checked out: a stocktake does not expect it on the shelf, ED-54)
    expect(tags(variance)).toEqual([fx.a3.asset_tag]);
    expect(variance[0]!.values.result).toBe('pending');
    expect(
      (await run(a(), 'stocktake_variance', `stocktake_id=${fx.stocktakeId}&result=missing`)).data,
    ).toHaveLength(0);

    const loaners = (await run(a(), 'loaners_overdue')).data;
    expect(loaners).toHaveLength(1);
    expect(loaners[0]!.values).toMatchObject({ kind: 'checkout', overdue: true, days_overdue: 3 });
    expect((await run(a(), 'loaners_overdue', 'kind=loan')).data).toHaveLength(0);
  });

  // ------------------------------------------------------------------------------------------ money and depreciation

  it('cost summary: one row per group and currency, totals per currency, never one sum across currencies', async () => {
    const page = await run(a(), 'cost_summary');
    const rows = page.data.map((r) => r.values);
    const usd = rows.find((r) => r.currency === 'USD')!;
    const eur = rows.find((r) => r.currency === 'EUR')!;
    expect(usd).toMatchObject({
      assets: 1,
      purchase_total: { amount_minor: 100000, currency: 'USD' },
      repairs_total: { amount_minor: 5000, currency: 'USD' },
      total_cost: { amount_minor: 105000, currency: 'USD' },
    });
    expect(eur).toMatchObject({
      assets: 1,
      purchase_total: { amount_minor: 50000, currency: 'EUR' },
      total_cost: { amount_minor: 52000, currency: 'EUR' },
    });
    const noCost = rows.find((r) => r.currency === null)!;
    expect(noCost).toMatchObject({ assets: 1, purchase_total: null, total_cost: null });
    // every money value carries the row's currency
    for (const r of rows) {
      for (const v of Object.values(r)) {
        if (v && typeof v === 'object') expect((v as Json).currency).toBe(r.currency);
      }
    }
    expect(page.totals).toEqual([
      {
        currency: 'EUR',
        values: {
          assets: 1,
          purchase_total: { amount_minor: 50000, currency: 'EUR' },
          repairs_total: { amount_minor: 2000, currency: 'EUR' },
          total_cost: { amount_minor: 52000, currency: 'EUR' },
        },
      },
      {
        currency: 'USD',
        values: {
          assets: 1,
          purchase_total: { amount_minor: 100000, currency: 'USD' },
          repairs_total: { amount_minor: 5000, currency: 'USD' },
          total_cost: { amount_minor: 105000, currency: 'USD' },
        },
      },
    ]);
    const byLocation = await run(a(), 'cost_summary', 'group_by=location');
    expect(byLocation.data.find((r) => r.ref_id === fx.siteB)!.values.currency).toBe('EUR');
  });

  it('depreciation: straight line to the residual value, computed on read, the report and the asset agree', async () => {
    // a1: 100000 - round((100000 - 10000) x 25 / 36) = 37500; a2: 50000 - round((50000 - 10000) x 6 / 12) = 30000
    const one = await a().get(`/v1/assets/${fx.a1.id}/depreciation`);
    expect(one.status, one.raw).toBe(200);
    expect(one.body).toEqual({
      asset_id: fx.a1.id,
      purchase_cost: { amount_minor: 100000, currency: 'USD' },
      purchase_date: monthsAgo(25),
      months: 36,
      months_source: 'model',
      residual_value: { amount_minor: 10000, currency: 'USD' },
      elapsed_months: 25,
      current_value: { amount_minor: 37500, currency: 'USD' },
      depreciated: { amount_minor: 62500, currency: 'USD' },
      fully_depreciated_on: monthsAgo(25 - 36),
      fully_depreciated: false,
      // ED-86 (0.8.0): the organisation's financial year (organisation-country.e2e.test.ts checks the amounts)
      financial_year_start: expect.stringMatching(/^\d{4}-\d{2}-01$/),
      depreciated_this_financial_year: expect.objectContaining({ currency: 'USD' }),
    });
    const two = (await a().get(`/v1/assets/${fx.a2.id}/depreciation`)).body;
    expect(two).toMatchObject({
      months: 12,
      months_source: 'asset',
      current_value: { amount_minor: 30000, currency: 'EUR' },
    });
    const none = (await a().get(`/v1/assets/${fx.a3.id}/depreciation`)).body;
    expect(none).toMatchObject({ months: null, current_value: null, purchase_cost: null });

    const report = await run(a(), 'depreciation');
    expect(report.data.map((r) => r.ref_id).sort()).toEqual([fx.a1.id, fx.a2.id].sort());
    const r1 = report.data.find((r) => r.ref_id === fx.a1.id)!.values;
    expect(r1).toMatchObject({
      current_value: { amount_minor: 37500, currency: 'USD' },
      depreciated: { amount_minor: 62500, currency: 'USD' },
      months: 36,
      fully_depreciated: false,
    });
    expect(report.totals!.map((x) => x.currency)).toEqual(['EUR', 'USD']);
    expect(report.totals![1]!.values.current_value).toEqual({
      amount_minor: 37500,
      currency: 'USD',
    });
    expect(
      (await run(a(), 'depreciation', 'months_source=asset')).data.map((r) => r.ref_id),
    ).toEqual([fx.a2.id]);

    // a schedule of 0 months: fully depreciated at once
    const zero = await a().patch(
      `/v1/assets/${fx.a2.id}`,
      { depreciation_months: 0 },
      { headers: { 'if-match': String((await a().get(`/v1/assets/${fx.a2.id}`)).headers.etag) } },
    );
    expect(zero.status, zero.raw).toBe(200);
    expect((await a().get(`/v1/assets/${fx.a2.id}/depreciation`)).body).toMatchObject({
      current_value: { amount_minor: 10000, currency: 'EUR' },
      fully_depreciated: true,
    });
  });

  it("a residual value is in the purchase cost's currency and not above it", async () => {
    for (const body of [
      { residual_value: { amount_minor: 100, currency: 'USD' } },
      { residual_value: { amount_minor: 90000, currency: 'EUR' } },
      { purchase_cost: { amount_minor: 100, currency: 'EUR' } },
    ]) {
      const etag = String((await a().get(`/v1/assets/${fx.a2.id}`)).headers.etag);
      const res = await a().patch(`/v1/assets/${fx.a2.id}`, body, {
        headers: { 'if-match': etag },
      });
      expect(res.status, res.raw).toBe(422);
      expect(res.body.errors[0].pointer).toBe('/residual_value');
    }
    const res = await a().post('/v1/assets', {
      category_id: b.categoryId,
      residual_value: { amount_minor: 1, currency: 'USD' },
    });
    expect(res.status).toBe(422);
    const bad = await a().patch(
      `/v1/models/${fx.modelId}`,
      { residual_percent: 10.555 },
      { headers: { 'if-match': String((await a().get(`/v1/models/${fx.modelId}`)).headers.etag) } },
    );
    expect(bad.status).toBe(422);
  });

  // ------------------------------------------------------------------------------------------ scope and isolation

  it('a site-limited Asset manager reports on their site only', async () => {
    expect(tags((await run(scoped, 'inventory')).data)).toEqual(
      [fx.a1.asset_tag, fx.a3.asset_tag].sort(),
    );
    expect((await run(scoped, 'assets_by_location')).data.map((r) => r.ref_id).sort()).toEqual(
      [fx.siteA, fx.siteA2].sort(),
    );
    const cost = await run(scoped, 'cost_summary');
    expect(cost.data.map((r) => r.values.currency).sort()).toEqual(['USD', null].sort());
    expect(cost.totals!.map((x) => x.currency)).toEqual(['USD']);
    expect(
      (await run(scoped, 'warranty_expiry', 'include_expired=true')).data.map((r) => r.ref_id),
    ).toEqual([fx.a1.id]);
    expect((await run(scoped, 'depreciation')).data.map((r) => r.ref_id)).toEqual([fx.a1.id]);
    expect((await run(scoped, 'loaners_overdue')).data).toHaveLength(1);
    expect((await scoped.get(`/v1/assets/${fx.a2.id}/depreciation`)).status).toBe(404);
    // asking for the other site's place gives nothing (not an error, not its rows)
    expect((await run(scoped, 'inventory', `location_id=${fx.siteB}`)).data).toHaveLength(0);
    const counts = (await scoped.get('/v1/dashboard/counts')).body;
    expect(counts.total).toBe(2);
  });

  it('another organisation sees none of these rows, ids or names', async () => {
    const markers = [
      fx.a1.asset_tag,
      fx.a2.asset_tag,
      fx.a1.id,
      fx.licenseId,
      fx.stocktakeId,
      fx.siteA,
    ];
    for (const report of REPORT_KEYS) {
      const res = await other.admin.get(`/v1/reports/${report}`);
      expect(res.status, res.raw).toBe(200);
      for (const m of markers) expect(res.raw).not.toContain(m);
    }
    expect(
      (await other.admin.get(`/v1/reports/inventory?location_id=${fx.siteA}`)).body.data,
    ).toEqual([]);
    expect((await other.admin.get(`/v1/assets/${fx.a1.id}/depreciation`)).status).toBe(404);
    for (const w of ['counts', 'expiring', 'overdue', 'activity', 'low-stock']) {
      const res = await other.admin.get(`/v1/dashboard/${w}`);
      expect(res.status).toBe(200);
      for (const m of markers) expect(res.raw).not.toContain(m);
    }
  });

  // ------------------------------------------------------------------------------------------ exports

  async function runJob(exportId: string) {
    await runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      runner.run(
        { tenantId: t.tenantId, exportId },
        {
          tenantId: t.tenantId,
          tx,
          jobId: 'job-1',
          queue: 'export.run',
          retryCount: 0,
          logger: pino({ level: 'silent' }),
        },
      ),
    );
  }
  async function exported(client: Client, body: Json) {
    const res = await client.post('/v1/exports', { resource: 'report', ...body });
    expect(res.status, res.raw).toBe(202);
    await runJob(res.body.id);
    const done = await client.get(`/v1/exports/${res.body.id}`);
    expect(done.body.status, done.raw).toBe('succeeded');
    const storageKey = decodeURIComponent(
      new URL(done.body.download_url).pathname.replace('/get/', ''),
    );
    return { meta: done.body as Json, object: testPorts.storage.objects.get(storageKey)! };
  }

  it('exports a report to CSV: the chosen columns with their labels, money as decimals next to the currency', async () => {
    const { meta, object } = await exported(a(), {
      format: 'csv',
      filters: { report: 'cost_summary', group_by: 'category' },
      columns: ['group_name', 'purchase_total', 'assets'],
    });
    expect(meta).toMatchObject({ resource: 'report', format: 'csv', row_count: 3 });
    expect(meta.filename).toMatch(/^cost-summary-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(meta.columns).toEqual(['group_name', 'purchase_total', 'assets']);
    const rows = parseCsv(object.body.toString('utf8'));
    expect(rows[0]).toEqual(['Group', 'Purchase cost', 'Currency', 'Assets']);
    const byCurrency = Object.fromEntries(rows.slice(1).map((r) => [r[2], r]));
    expect(byCurrency.USD![1]).toBe('1000.00');
    expect(byCurrency.EUR![1]).toBe('500.00');
    expect(byCurrency['']![1]).toBe('');
  });

  it('exports the words of a code column, not the code (M5 run 2026-12-09, bug 3)', async () => {
    const aging = await exported(a(), {
      format: 'csv',
      filters: { report: 'asset_aging' },
      columns: ['asset_tag', 'age_band'],
    });
    const rows = parseCsv(aging.object.body.toString('utf8'));
    expect(rows[0]).toEqual(['Asset tag', 'Age band']);
    const band = (tag: string) => rows.find((r) => r[0] === tag)![1];
    expect(band(fx.a1.asset_tag)).toBe('2 to 3 years');
    expect(band(fx.a2.asset_tag)).toBe('Under 1 year');
    expect(band(fx.a3.asset_tag)).toBe('Unknown');

    const loaners = await exported(a(), {
      format: 'xlsx',
      filters: { report: 'loaners_overdue' },
      columns: ['asset_tag', 'kind', 'holder_type'],
    });
    const book = await XlsxWorkbook.open(Readable.from([loaners.object.body]));
    try {
      const sheet: string[][] = [];
      for await (const r of book.rows(book.pick())) sheet.push(r.cells);
      expect(sheet[0]).toEqual(['Asset tag', 'Kind', 'Holder type']);
      expect(sheet[1]).toEqual([fx.a1.asset_tag, 'Check-out', 'Person']);
    } finally {
      await book.close();
    }
  });

  it('exports a report to XLSX: a real workbook with numbers, dates and the labels', async () => {
    const { meta, object } = await exported(manager, {
      format: 'xlsx',
      filters: { report: 'depreciation' },
      columns: ['asset_tag', 'purchase_date', 'current_value', 'months'],
    });
    expect(meta.filename).toMatch(/^depreciation-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(object.contentType).toContain('spreadsheetml');
    const files = unzipSync(new Uint8Array(object.body));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(sheet).not.toContain('<f>');
    // the current value of a1 as a number (USD 375.00), its purchase date as a date cell (style 2)
    expect(sheet).toMatch(/<c r="B\d" s="2"><v>\d+<\/v><\/c>/);
    expect(sheet).toContain('<v>375</v>');
    const book = await XlsxWorkbook.open(Readable.from([object.body]));
    try {
      const rows: string[][] = [];
      for await (const r of book.rows(book.pick())) rows.push(r.cells);
      expect(rows[0]).toEqual(['Asset tag', 'Purchase date', 'Book value', 'Currency', 'Months']);
      const a1 = rows.find((r) => r[0] === fx.a1.asset_tag)!;
      expect(a1[1]).toMatch(new RegExp(`^${monthsAgo(25)}`));
      expect(a1[2]).toBe('375');
      expect(a1[3]).toBe('USD');
      expect(a1[4]).toBe('36');
    } finally {
      await book.close();
    }
  });

  it('a report export: audited, refused for an unknown filter or column, a missing report, a report the caller may not run', async () => {
    const res = await auditor.post('/v1/exports', {
      resource: 'report',
      format: 'xlsx',
      filters: { report: 'license_expiry', within_days: 60 },
    });
    expect(res.status, res.raw).toBe(202);
    const audits = await auditRows(t.tenantId, `entity_id = '${res.body.id}'`);
    expect(audits[0]).toMatchObject({ action: 'export.requested' });
    expect(JSON.stringify(audits[0])).toContain('license_expiry');

    const unknown = await a().post('/v1/exports', {
      resource: 'report',
      filters: { report: 'inventory', locaton_id: fx.siteA },
    });
    expect(unknown.status).toBe(422);
    expect(unknown.body.errors[0]).toMatchObject({
      pointer: '/filters/locaton_id',
      code: 'unknown-filter',
    });
    const badValue = await a().post('/v1/exports', {
      resource: 'report',
      filters: { report: 'warranty_expiry', within_days: 'soon' },
    });
    expect(badValue.status).toBe(422);
    const badColumn = await a().post('/v1/exports', {
      resource: 'report',
      filters: { report: 'inventory' },
      columns: ['secret'],
    });
    expect(badColumn.status).toBe(422);
    expect((await a().post('/v1/exports', { resource: 'report', filters: {} })).status).toBe(422);
    expect(
      (await a().post('/v1/exports', { resource: 'report', filters: { report: 'nope' } })).status,
    ).toBe(422);
    expect(
      (await a().post('/v1/exports', { resource: 'assets', columns: ['asset_tag'] })).status,
    ).toBe(422);
    // a Viewer has neither export:run nor report:read; a Technician no export:run
    expect(
      (await viewer.post('/v1/exports', { resource: 'report', filters: { report: 'inventory' } }))
        .status,
    ).toBe(403);
    expect(
      (
        await technician.post('/v1/exports', {
          resource: 'report',
          filters: { report: 'inventory' },
        })
      ).status,
    ).toBe(403);
  });

  it('a site-limited export keeps the site: the worker writes only the rows inside it', async () => {
    const { object } = await exported(scoped, { filters: { report: 'inventory' } });
    const rows = parseCsv(object.body.toString('utf8'));
    expect(
      rows
        .slice(1)
        .map((r) => r[0])
        .sort(),
    ).toEqual([fx.a1.asset_tag, fx.a3.asset_tag].sort());
  });

  // ------------------------------------------------------------------------------------------ dashboard

  it('the dashboard widgets: counts, expiring, overdue, activity and low stock, for every reader', async () => {
    const counts = (await viewer.get('/v1/dashboard/counts')).body;
    expect(counts.total).toBe(3);
    expect(counts.by_status.reduce((s: number, x: Json) => s + x.count, 0)).toBe(3);
    expect(counts.by_category[0]).toMatchObject({ category_id: b.categoryId, count: 3 });
    expect(counts.by_location.map((x: Json) => x.location_id).sort()).toEqual(
      [fx.siteA, fx.siteA2, fx.siteB].sort(),
    );

    const expiring = (await viewer.get('/v1/dashboard/expiring')).body;
    expect(expiring.days).toBe(30);
    expect(expiring.warranties).toMatchObject({ count: 1 });
    expect(expiring.warranties.items[0]).toMatchObject({ asset_id: fx.a1.id, days_left: 20 });
    expect(expiring.licenses.items.map((l: Json) => l.license_id)).toContain(fx.licenseId);
    expect((await viewer.get('/v1/dashboard/expiring?days=10')).body.warranties.count).toBe(0);
    expect((await viewer.get('/v1/dashboard/expiring?days=0')).status).toBe(400);

    const overdue = (await technician.get('/v1/dashboard/overdue')).body;
    expect(overdue).toMatchObject({ count: 1 });
    expect(overdue.items[0]).toMatchObject({ asset_id: fx.a1.id, days_overdue: 3, loan: false });

    const activity = (await viewer.get('/v1/dashboard/activity')).body;
    expect(activity.items.length).toBeGreaterThan(0);
    expect(activity.items.map((x: Json) => x.asset_id)).toContain(fx.a1.id);

    const cat = await a().post('/v1/categories', { name: unique('Toner'), kind: 'consumable' });
    const toner = await a().post('/v1/consumables', {
      category_id: cat.body.id,
      name: unique('Toner'),
      min_qty: 5,
      initial_qty: 2,
      location_id: fx.siteB,
    });
    expect(toner.status, toner.raw).toBe(201);
    const low = (await a().get('/v1/dashboard/low-stock')).body;
    expect(low.items).toContainEqual(
      expect.objectContaining({ kind: 'consumable', id: toner.body.id, quantity: 2, minimum: 5 }),
    );
    // the toner is at site B: not in the site A manager's widget
    const scopedLow = (await scoped.get('/v1/dashboard/low-stock')).body;
    expect(scopedLow.items.map((x: Json) => x.id)).not.toContain(toner.body.id);
  });
});
