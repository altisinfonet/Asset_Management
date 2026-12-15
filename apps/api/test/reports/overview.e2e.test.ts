import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import { createScopedUser, createUserWith } from '../scoping/support.js';
import {
  type App,
  type Basics,
  type Client,
  type Json,
  type TenantFixture,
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
  unique,
} from '../lifecycle/support.js';

const DAY = 86_400_000;
const todayMs = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const day = (n: number) => new Date(todayMs + n * DAY).toISOString().slice(0, 10);
/** An instant `n` days from today's midnight (UTC), as SQL text. */
const at = (n: number, extraMs = 0) => new Date(todayMs + n * DAY + extraMs).toISOString();

interface Overview {
  from: string;
  to: string;
  previous_from: string;
  previous_to: string;
  days: number;
  interval: 'day' | 'week' | 'month';
  time_zone: string;
  first_day_of_week: number;
  buckets: Array<{ start: string; end: string }>;
  cards: Array<{ key: string; kind: string; value: number; previous: number }>;
  charts: Array<{
    key: string;
    series: Array<{
      key: string;
      values: number[];
      previous: number[];
      total: number;
      previous_total: number;
    }>;
  }>;
}

/**
 * The Reports overview (founder request 2026-12-08, ED-72 amendment): `GET /v1/reports/overview`. Cards at the end
 * and the start of the period (point in time) or within it and the period before (stocktakes), series per day, week
 * or month with the previous period moved forward onto the same buckets, UTC days, the permission of each card and
 * series, the location scope (a site-limited Asset manager counts its sites only) and tenant isolation.
 */
describe.skipIf(!dbEnabled)(`reports overview (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  const a = () => t.admin;
  let scopedA: Client;
  let auditor: Client;
  let viewer: Client;
  let technician: Client;
  let assetsOnly: Client;
  const fx = {} as Record<string, string>;

  const sql = (text: string, params: unknown[] = []) => ownerTenantSql(t.tenantId, text, params);
  const overview = async (client: Client, query = '') => {
    const res = await client.get(`/v1/reports/overview${query ? `?${query}` : ''}`);
    expect(res.status, res.raw).toBe(200);
    return res.body as Overview;
  };
  const card = (o: Overview, k: string) => o.cards.find((c) => c.key === k);
  const series = (o: Overview, k: string) =>
    o.charts.flatMap((c) => c.series).find((s) => s.key === k);

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'overview');
    other = await createTenant(app, tenancy, 'overview2');
    b = await basics(t);

    fx.siteA = (await newLocation(a(), { name: unique('Ov site A') })).id;
    fx.roomA = (await newLocation(a(), { name: unique('Ov room A'), parent_id: fx.siteA })).id;
    fx.siteB = (await newLocation(a(), { name: unique('Ov site B') })).id;
    fx.roomB = (await newLocation(a(), { name: unique('Ov room B'), parent_id: fx.siteB })).id;
    fx.pA = (
      await newPerson(a(), { display_name: unique('Ov person A'), location_id: fx.siteA })
    ).id;
    fx.pB = (
      await newPerson(a(), { display_name: unique('Ov person B'), location_id: fx.siteB })
    ).id;
    fx.pGone = (
      await newPerson(a(), { display_name: unique('Ov person gone'), location_id: fx.siteB })
    ).id;
    await sql(`update app.person set archived_at = $2::timestamptz where id = $1`, [
      fx.pGone,
      at(-2),
    ]);

    // ---- the series in a past period (today-9 .. today-3) and its bucket boundaries
    const created = async (location: string, when: string) => {
      const id = (await newAsset(a(), b.categoryId, { location_id: location })).body.id as string;
      await sql(`update app.asset set created_at = $2::timestamptz where id = $1`, [id, when]);
      return id;
    };
    await created(fx.siteA, at(-9)); // the first instant of the period: its first day
    await created(fx.siteA, at(-9, -1)); // the last instant of the previous period: its last day
    await created(fx.siteA, at(-2)); // the first instant after the period: nowhere
    // 2 days into the period at 03:00 in UTC+5 is 22:00 UTC the day before: the UTC day counts
    await created(fx.siteB, `${day(-7)}T03:00:00+05:00`);

    // ---- the cards (the default period: today-29 .. today) and the series in it
    fx.cA = await created(fx.siteA, at(-100));
    fx.cB = await created(fx.siteB, at(-100));
    // the repairs of site B (cB stays checked out, which blocks a repair)
    fx.cB2 = await created(fx.siteB, at(-100));
    await sql(`update app.asset set warranty_end = $2::date where id = $1`, [fx.cA, day(5)]);
    await sql(`update app.asset set warranty_end = $2::date where id = $1`, [fx.cB, day(-15)]);
    // X on cA: out 40 days ago, due 35 days ago, back 10 days ago (overdue at the start, not at the end)
    let res = await a().post(
      `/v1/assets/${fx.cA}/checkout`,
      { person_id: fx.pA, expected_return: day(5) },
      key(),
    );
    expect(res.status, res.raw).toBe(201);
    res = await a().post(`/v1/assets/${fx.cA}/checkin`, {}, key());
    expect(res.status, res.raw).toBe(200);
    await sql(
      `update app.assignment set checked_out_at = $2::timestamptz, expected_return = $3::date,
              checked_in_at = $4::timestamptz where asset_id = $1`,
      [fx.cA, at(-40), day(-35), at(-10)],
    );
    // Y on cB: out 20 days ago, due 2 days ago, still out (overdue at the end only)
    res = await a().post(
      `/v1/assets/${fx.cB}/checkout`,
      { person_id: fx.pB, expected_return: day(5) },
      key(),
    );
    expect(res.status, res.raw).toBe(201);
    await sql(
      `update app.assignment set checked_out_at = $2::timestamptz, expected_return = $3::date
        where asset_id = $1 and checked_in_at is null`,
      [fx.cB, at(-20), day(-2)],
    );

    // repairs: R1 on cA open since 40 days ago; R2 on cB2 10 .. 5 days ago; R3 on cB2 40 .. 3 days ago
    const repair = async (asset: string, complete: boolean) => {
      const r = await a().post('/v1/repairs', { asset_id: asset, title: unique('Ov repair') });
      expect(r.status, r.raw).toBe(201);
      if (complete) {
        const done = await a().post(
          `/v1/repairs/${r.body.id}/complete`,
          {},
          { headers: { 'if-match': String(r.headers.etag) } },
        );
        expect(done.status, done.raw).toBe(200);
      }
      return r.body.id as string;
    };
    const r1 = await repair(fx.cA, false);
    const r2 = await repair(fx.cB2, true);
    const r3 = await repair(fx.cB2, true);
    await sql(`update app.maintenance_record set reported_at = $2::timestamptz where id = $1`, [
      r1,
      at(-40),
    ]);
    for (const [id, reported, completed] of [
      [r2, at(-10), at(-5)],
      [r3, at(-40), at(-3)],
    ] as const) {
      await sql(
        `update app.maintenance_record set reported_at = $2::timestamptz, completed_at = $3::timestamptz,
                started_at = null where id = $1`,
        [id, reported, completed],
      );
    }

    // licences: L1 one seat, given to A's person 20 days ago (full at the end only); L2 ends in 10 days;
    // L3 a seat to B's person given and freed today
    const licence = async (body: Json) => {
      const l = await a().post('/v1/licenses', { name: unique('Ov licence'), ...body });
      expect(l.status, l.raw).toBe(201);
      await sql(`update app.license set created_at = $2::timestamptz where id = $1`, [
        l.body.id,
        at(-50),
      ]);
      return l.body.id as string;
    };
    fx.l1 = await licence({ seats: 1 });
    await licence({ seats: 3, expiration_date: day(10) });
    fx.l3 = await licence({ seats: 5 });
    // a seat keeps its start (a trigger): planted as given 20 days ago
    await sql(
      `insert into app.license_seat (id, tenant_id, license_id, person_id, assigned_at)
       values ($1, $2, $3, $4, $5::timestamptz)`,
      [randomUUID(), t.tenantId, fx.l1, fx.pA, at(-20)],
    );
    res = await a().post(`/v1/licenses/${fx.l3}/seats`, { person_id: fx.pB }, key());
    expect(res.status, res.raw).toBe(201);
    await sql(`update app.license_seat set unassigned_at = now() where id = $1`, [res.body.id]);

    // stock: an accessory in each site handed out (2 in A, 1 in B); consumables received (10 in A, 7 in B), 3 issued in A
    for (const [site, units] of [
      [fx.siteA, 2],
      [fx.siteB, 1],
    ] as const) {
      const cat = await a().post('/v1/categories', { name: unique('Ov acc'), kind: 'accessory' });
      const acc = await a().post('/v1/accessories', {
        category_id: cat.body.id,
        name: unique('Ov charger'),
        qty_total: 5,
        location_id: site,
      });
      expect(acc.status, acc.raw).toBe(201);
      const out = await a().post(
        `/v1/accessories/${acc.body.id}/checkout`,
        { person_id: site === fx.siteA ? fx.pA : fx.pB, quantity: units },
        key(),
      );
      expect(out.status, out.raw).toBe(201);
    }
    for (const [site, received, issued] of [
      [fx.siteA, 10, 3],
      [fx.siteB, 7, 0],
    ] as const) {
      const cat = await a().post('/v1/categories', { name: unique('Ov con'), kind: 'consumable' });
      const con = await a().post('/v1/consumables', {
        category_id: cat.body.id,
        name: unique('Ov toner'),
        location_id: site,
      });
      expect(con.status, con.raw).toBe(201);
      const m = await a().post(
        `/v1/consumables/${con.body.id}/movements`,
        { reason: 'receive', qty_delta: received },
        key(),
      );
      expect(m.status, m.raw).toBe(201);
      if (issued) {
        const i = await a().post(
          `/v1/consumables/${con.body.id}/movements`,
          { reason: 'issue', qty_delta: -issued },
          key(),
        );
        expect(i.status, i.raw).toBe(201);
      }
    }

    // stocktakes: one asset missing in a count of room A completed 5 days ago, one in room B 40 days ago
    for (const [room, completed] of [
      [fx.roomA, at(-5)],
      [fx.roomB, at(-40)],
    ] as const) {
      const asset = (await newAsset(a(), b.categoryId, { location_id: room })).body.id as string;
      const st = await a().post('/v1/stocktakes', { name: unique('Ov count'), location_id: room });
      expect(st.status, st.raw).toBe(201);
      const items = await a().get(`/v1/stocktakes/${st.body.id}/items?limit=200`);
      const item = (items.body.data as Json[]).find((i) => i.asset_id === asset)!;
      const mark = await a().post(`/v1/stocktakes/${st.body.id}/items/${item.id}/mark`, {
        result: 'missing',
      });
      expect(mark.status, mark.raw).toBe(200);
      const done = await a().post(`/v1/stocktakes/${st.body.id}/complete`, {}, key());
      expect(done.status, done.raw).toBe(200);
      await sql(`update app.stocktake set completed_at = $2::timestamptz where id = $1`, [
        st.body.id,
        completed,
      ]);
    }

    scopedA = (await createScopedUser(app, t, 'asset_manager', [fx.siteA])).client;
    auditor = (await createUser(app, t, 'auditor')).client;
    viewer = (await createUser(app, t, 'viewer')).client;
    technician = (await createUser(app, t, 'technician')).client;
    // a custom role: reports and assets only
    const roleId = randomUUID();
    await sql(
      `insert into app.role (id, tenant_id, key, name, permissions, is_builtin)
       values ($1, $2, $3, 'Asset reports', $4, false)`,
      [roleId, t.tenantId, `ov_assets_${roleId.slice(0, 8)}`, ['report:read', 'asset:read']],
    );
    assetsOnly = (await createUserWith(app, t, [{ role_id: roleId }], 'ovassets')).client;
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  // ------------------------------------------------------------------------------------------ permissions

  it('needs report:read: the Administrator, the Asset manager and the Auditor; never the Viewer or the Technician', async () => {
    for (const client of [viewer, technician]) {
      expect((await client.get('/v1/reports/overview')).status).toBe(403);
    }
    const o = await overview(auditor);
    expect(o.cards.map((c) => c.key)).toEqual([
      'overdue_returns',
      'licenses_full',
      'licenses_expiring',
      'warranties_ending',
      'open_repairs',
      'stocktake_missing',
    ]);
    expect(o.charts.map((c) => [c.key, c.series.map((s) => s.key)])).toEqual([
      ['assets', ['checkouts', 'checkins', 'new_assets', 'repairs']],
      ['people', ['people_added', 'people_archived']],
      ['stock', ['accessories_out', 'consumables_out', 'consumables_received']],
      ['licenses', ['seats_given', 'seats_freed']],
    ]);
  });

  it('leaves out every card and series the caller may not read', async () => {
    const o = await overview(assetsOnly);
    expect(o.cards.map((c) => c.key)).toEqual(['overdue_returns', 'warranties_ending']);
    expect(o.charts.map((c) => [c.key, c.series.map((s) => s.key)])).toEqual([
      ['assets', ['checkouts', 'checkins', 'new_assets']],
    ]);
  });

  // ------------------------------------------------------------------------------------------ the period

  it('defaults to the last 30 days by day, in UTC, compared with the 30 days before', async () => {
    const o = await overview(a());
    expect(o).toMatchObject({
      from: day(-29),
      to: day(0),
      previous_from: day(-59),
      previous_to: day(-30),
      days: 30,
      interval: 'day',
      time_zone: 'UTC',
    });
    expect(o.buckets).toHaveLength(30);
    expect(o.buckets[0]).toEqual({ start: day(-29), end: day(-29) });
    for (const s of o.charts.flatMap((c) => c.series)) {
      expect(s.values).toHaveLength(30);
      expect(s.previous).toHaveLength(30);
      expect(s.total).toBe(s.values.reduce((x, y) => x + y, 0));
      expect(s.previous_total).toBe(s.previous.reduce((x, y) => x + y, 0));
    }
  });

  it('puts events on bucket boundaries in the right bucket and moves the previous period onto the same buckets', async () => {
    const q = `from=${day(-9)}&to=${day(-3)}`;
    const o = await overview(a(), q);
    expect(o.days).toBe(7);
    expect(o.previous_from).toBe(day(-16));
    const created = series(o, 'new_assets')!;
    // first instant of the period: day 1; 22:00 UTC (03:00 next day in UTC+5): day 2; after the period: nowhere
    expect(created.values).toEqual([1, 1, 0, 0, 0, 0, 0]);
    // the last instant of the previous period, moved forward by 7 days: its last day
    expect(created.previous).toEqual([0, 0, 0, 0, 0, 0, 1]);
    // a site-limited Asset manager counts site A only
    const scoped = series(await overview(scopedA, q), 'new_assets')!;
    expect(scoped.values).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(scoped.previous).toEqual([0, 0, 0, 0, 0, 0, 1]);
    // the other organisation counts none of them
    const theirs = series(await overview(other.admin, q), 'new_assets')!;
    expect(theirs.total + theirs.previous_total).toBe(0);
  });

  it("buckets by week (on the organisation's first day, ED-86) and by month, the first and last cut to the period", async () => {
    for (const interval of ['week', 'month'] as const) {
      const o = await overview(a(), `from=${day(-9)}&to=${day(-3)}&interval=${interval}`);
      expect(o.interval).toBe(interval);
      expect(o.buckets[0]!.start).toBe(day(-9));
      expect(o.buckets.at(-1)!.end).toBe(day(-3));
      for (let i = 1; i < o.buckets.length; i++) {
        expect(Date.parse(o.buckets[i]!.start) - Date.parse(o.buckets[i - 1]!.end)).toBe(DAY);
        // ISO day number of the bucket's start: the organisation's first day of the week
        const isoDay = ((new Date(o.buckets[i]!.start).getUTCDay() + 6) % 7) + 1;
        if (interval === 'week') expect(isoDay).toBe(o.first_day_of_week);
        else expect(o.buckets[i]!.start.slice(8)).toBe('01');
      }
      const created = series(o, 'new_assets')!;
      const bucketOf = (d: string) => o.buckets.findIndex((bk) => bk.start <= d && d <= bk.end);
      const expected = o.buckets.map(() => 0);
      expected[bucketOf(day(-9))]! += 1;
      expected[bucketOf(day(-8))]! += 1;
      expect(created.values).toEqual(expected);
      expect(created.total).toBe(2);
      expect(created.previous_total).toBe(1);
    }
    // 12 months by day is allowed (the perf budget is measured on it)
    const year = await overview(a(), `from=${day(-364)}&to=${day(0)}&interval=day`);
    expect(year.buckets).toHaveLength(365);
  });

  it('refuses a period after today, reversed, too long, too many buckets or an unknown interval', async () => {
    for (const q of [
      `to=${day(1)}`,
      `from=${day(-1)}&to=${day(-3)}`,
      `from=${day(-800)}`,
      `from=${day(-500)}&interval=day`,
      'interval=year',
      'from=2026-02-30',
    ]) {
      const res = await a().get(`/v1/reports/overview?${q}`);
      expect(res.status, q).toBe(400);
    }
  });

  // ------------------------------------------------------------------------------------------ the cards

  it('point-in-time cards: the value at the end of the period and at its start; scoped to the sites', async () => {
    const o = await overview(a());
    const kinds = Object.fromEntries(o.cards.map((c) => [c.key, c.kind]));
    expect(kinds.stocktake_missing).toBe('period');
    expect(kinds.overdue_returns).toBe('point_in_time');
    // Y overdue now; X was overdue at the start
    expect(card(o, 'overdue_returns')).toMatchObject({ value: 1, previous: 1 });
    // the card agrees with the dashboard's overdue list now
    expect((await a().get('/v1/dashboard/overdue')).body.count).toBe(1);
    // cA ends in 5 days; cB ended 15 days ago, within 30 days of the start
    expect(card(o, 'warranties_ending')).toMatchObject({ value: 1, previous: 1 });
    // R1 open now; R1 and R3 were open at the start
    expect(card(o, 'open_repairs')).toMatchObject({ value: 1, previous: 2 });
    // L1's one seat was given 20 days ago; L2 ends in 10 days, not within 30 days of the start
    expect(card(o, 'licenses_full')).toMatchObject({ value: 1, previous: 0 });
    expect(card(o, 'licenses_expiring')).toMatchObject({ value: 1, previous: 0 });
    // room A's count completed 5 days ago; room B's 40 days ago (the previous 30 days)
    expect(card(o, 'stocktake_missing')).toMatchObject({ value: 1, previous: 1 });

    const s = await overview(scopedA);
    expect(card(s, 'overdue_returns')).toMatchObject({ value: 0, previous: 1 });
    expect(card(s, 'warranties_ending')).toMatchObject({ value: 1, previous: 0 });
    expect(card(s, 'open_repairs')).toMatchObject({ value: 1, previous: 1 });
    expect(card(s, 'stocktake_missing')).toMatchObject({ value: 1, previous: 0 });
    // licences are organisation-wide (ED-66)
    expect(card(s, 'licenses_full')).toMatchObject({ value: 1, previous: 0 });
    expect(card(s, 'licenses_expiring')).toMatchObject({ value: 1, previous: 0 });

    // a period that ended before Y was due: the end of that period is the moment counted
    const past = await overview(a(), `from=${day(-60)}&to=${day(-31)}`);
    // at the end of day -31: X out (due day -35, back day -10), Y not yet out
    expect(card(past, 'overdue_returns')).toMatchObject({ value: 1, previous: 0 });

    const theirs = await overview(other.admin);
    expect(theirs.cards.every((c) => c.value === 0 && c.previous === 0)).toBe(true);
  });

  // ------------------------------------------------------------------------------------------ the series

  it('series of the default period: check-outs, returns, repairs, people, stock and seats, inside the scope', async () => {
    const o = await overview(a());
    const idx = (n: number) => 29 + n; // today is the last bucket
    // Y out 20 days ago; X out 40 days ago is the previous period, moved forward 30 days
    expect(series(o, 'checkouts')!.values[idx(-20)]).toBe(1);
    expect(series(o, 'checkouts')!.previous[idx(-10)]).toBe(1);
    expect(series(o, 'checkins')!.values[idx(-10)]).toBe(1);
    expect(series(o, 'repairs')!.values[idx(-10)]).toBe(1);
    expect(series(o, 'repairs')!.previous[idx(-10)]).toBe(2);
    expect(series(o, 'people_archived')!.values[idx(-2)]).toBe(1);
    expect(series(o, 'people_added')!.values[idx(0)]).toBeGreaterThanOrEqual(3);
    expect(series(o, 'accessories_out')!.total).toBe(3);
    expect(series(o, 'consumables_received')!.total).toBe(17);
    expect(series(o, 'consumables_out')!.total).toBe(3);
    expect(series(o, 'seats_given')!.values[idx(-20)]).toBe(1);
    expect(series(o, 'seats_given')!.values[idx(0)]).toBe(1);
    expect(series(o, 'seats_freed')!.total).toBe(1);

    const s = await overview(scopedA);
    expect(series(s, 'checkouts')!.total).toBe(0);
    expect(series(s, 'checkouts')!.previous_total).toBe(1);
    expect(series(s, 'checkins')!.total).toBe(1);
    expect(series(s, 'repairs')!.total).toBe(0);
    expect(series(s, 'repairs')!.previous_total).toBe(1);
    expect(series(s, 'people_added')!.total).toBe(1);
    expect(series(s, 'people_archived')!.total).toBe(0);
    expect(series(s, 'accessories_out')!.total).toBe(2);
    expect(series(s, 'consumables_received')!.total).toBe(10);
    expect(series(s, 'consumables_out')!.total).toBe(3);
    // the seats of people inside the scope (the seat list's rule)
    expect(series(s, 'seats_given')!.total).toBe(1);
    expect(series(s, 'seats_freed')!.total).toBe(0);

    const theirs = await overview(other.admin);
    for (const k of ['checkouts', 'checkins', 'repairs', 'accessories_out', 'seats_given']) {
      expect(series(theirs, k)!.total + series(theirs, k)!.previous_total, k).toBe(0);
    }
  });
});
