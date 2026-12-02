import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createUser, dbEnabled } from '../auth/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { check } from '../support/schema-check.js';
import { createScopedUser } from '../scoping/support.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  newTenancy,
  ownerTenantSql,
  seedBasics,
  startRegistryApp,
  unique,
} from './support.js';

const DAY = 86_400_000;
type Summary = {
  as_of: string;
  total: number;
  available: number;
  on_loan: number;
  overdue: number;
  in_repair: number;
  trend: { interval: string; points: Array<{ end: string; total: number }> };
};

/** The list query whose `page.total` each count must equal (the contract names them). */
const LIST_OF: Record<Exclude<keyof Summary, 'as_of' | 'trend'>, string> = {
  total: '',
  available: 'state_type=deployable',
  on_loan: 'assigned=true',
  overdue: 'overdue=true',
  in_repair: 'state_type=undeployable',
};

/**
 * `GET /v1/assets/summary` (the Home counts of the mobile app): counts that equal the asset list's
 * totals, tenant isolation, location scope, the permission, and the weekly trend from `created_at` /
 * `archived_at`.
 */
describe.skipIf(!dbEnabled)('asset summary (GET /v1/assets/summary)', () => {
  const tenancy = newTenancy();
  let app: App;
  let a: TenantFixture;
  let b: TenantFixture;
  let siteIn: string;
  let siteOut: string;
  let status: Record<string, string>;
  const ids: Record<string, string> = {};

  async function newAsset(
    t: TenantFixture,
    categoryId: string,
    body: Record<string, unknown>,
  ): Promise<{ id: string; etag: string }> {
    const res = await t.admin.post('/v1/assets', {
      category_id: categoryId,
      name: unique('sum'),
      ...body,
    });
    expect(res.status, res.raw).toBe(201);
    return { id: res.body.id, etag: String(res.headers.etag) };
  }

  async function checkout(t: TenantFixture, assetId: string, locationId: string) {
    const res = await t.admin.post(
      `/v1/assets/${assetId}/checkout`,
      { location_id: locationId },
      { headers: { 'idempotency-key': randomUUID() } },
    );
    expect(res.status, res.raw).toBe(201);
  }

  const summaryOf = async (client: Client): Promise<Summary> => {
    const res = await client.get('/v1/assets/summary');
    expect(res.status, res.raw).toBe(200);
    expect(check({ $ref: '#/components/schemas/AssetSummary' }, res.body)).toEqual([]);
    return res.body as Summary;
  };
  const listTotal = async (client: Client, filter: string) => {
    const res = await client.get(`/v1/assets?limit=1&include_total=true&${filter}`);
    expect(res.status, res.raw).toBe(200);
    return res.body.page.total as number;
  };

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    a = await createTenant(app, tenancy, 'sumA');
    b = await createTenant(app, tenancy, 'sumB');
    const labels = await a.admin.get('/v1/status-labels?limit=100');
    status = {};
    for (const l of labels.body.data as Array<{ id: string; state_type: string; name: string }>) {
      status[l.state_type] ??= l.id;
    }
    const { category } = await seedBasics(a.admin);
    siteIn = (await a.admin.post('/v1/locations', { name: unique('In'), kind: 'site' })).body.id;
    siteOut = (await a.admin.post('/v1/locations', { name: unique('Out'), kind: 'site' })).body.id;
    const holder = (await a.admin.post('/v1/locations', { name: unique('Desk'), kind: 'site' }))
      .body.id;

    // inside siteIn: 2 ready, 1 in repair, 1 checked out (overdue), 1 checked out (not due)
    ids.readyIn1 = (await newAsset(a, category.id, { location_id: siteIn })).id;
    ids.readyIn2 = (await newAsset(a, category.id, { location_id: siteIn })).id;
    ids.repairIn = (
      await newAsset(a, category.id, { location_id: siteIn, status_id: status.undeployable })
    ).id;
    ids.overdueIn = (await newAsset(a, category.id, { location_id: siteIn })).id;
    ids.outIn = (await newAsset(a, category.id, { location_id: siteIn })).id;
    // outside: 1 ready, 1 pending, 1 checked out, and one archived (not counted)
    ids.readyOut = (await newAsset(a, category.id, { location_id: siteOut })).id;
    ids.pendingOut = (
      await newAsset(a, category.id, { location_id: siteOut, status_id: status.pending })
    ).id;
    ids.outOut = (await newAsset(a, category.id, { location_id: siteOut })).id;
    const archived = await newAsset(a, category.id, { location_id: siteOut });
    ids.archived = archived.id;
    expect(
      (
        await a.admin.del(`/v1/assets/${archived.id}`, undefined, {
          headers: { 'if-match': archived.etag },
        })
      ).status,
    ).toBe(204);

    await checkout(a, ids.overdueIn, holder);
    await checkout(a, ids.outIn, holder);
    await checkout(a, ids.outOut, holder);
    // the API refuses a past due date: make one check-out overdue the way time would
    await ownerTenantSql(
      a.tenantId,
      `update app.assignment set expected_return = (now() at time zone 'UTC')::date - 3
        where asset_id = $1 and checked_in_at is null`,
      [ids.overdueIn],
    );
    await ownerTenantSql(
      a.tenantId,
      `update app.assignment set expected_return = (now() at time zone 'UTC')::date + 30
        where asset_id = $1 and checked_in_at is null`,
      [ids.outOut],
    );

    // the other tenant: 3 assets, one checked out and overdue, one in repair
    const bc = (await seedBasics(b.admin)).category;
    const bLabels = await b.admin.get('/v1/status-labels?limit=100');
    const bRepair = bLabels.body.data.find(
      (l: { state_type: string }) => l.state_type === 'undeployable',
    ).id;
    const bSite = (await b.admin.post('/v1/locations', { name: unique('B'), kind: 'site' })).body
      .id;
    await newAsset(b, bc.id, { location_id: bSite });
    await newAsset(b, bc.id, { location_id: bSite, status_id: bRepair });
    const bOut = (await newAsset(b, bc.id, { location_id: bSite })).id;
    await checkout(b, bOut, bSite);
    await ownerTenantSql(
      b.tenantId,
      `update app.assignment set expected_return = (now() at time zone 'UTC')::date - 1
        where asset_id = $1 and checked_in_at is null`,
      [bOut],
    );
  });

  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('counts the seeded mix, and every count equals the total of its list query', async () => {
    const s = await summaryOf(a.admin);
    expect(s).toMatchObject({
      total: 8,
      available: 3, // readyIn1, readyIn2, readyOut (checked-out ones are deployed)
      on_loan: 3,
      overdue: 1,
      in_repair: 1,
    });
    expect(Math.abs(Date.parse(s.as_of) - Date.now())).toBeLessThan(60_000);
    for (const [key, filter] of Object.entries(LIST_OF)) {
      expect(s[key as keyof typeof LIST_OF], key).toBe(await listTotal(a.admin, filter));
    }
  });

  it("never counts another tenant's assets", async () => {
    const s = await summaryOf(b.admin);
    expect(s).toMatchObject({ total: 3, available: 1, on_loan: 1, overdue: 1, in_repair: 1 });
    expect(s.trend.points.at(-1)!.total).toBe(3);
    // and A's numbers did not move because of B's assets
    expect((await summaryOf(a.admin)).total).toBe(8);
  });

  it('a location-scoped user sees the counts of its scope, equal to its own list totals', async () => {
    const scoped = await createScopedUser(app, a, 'viewer', [siteIn]);
    const s = await summaryOf(scoped.client);
    expect(s).toMatchObject({ total: 5, available: 2, on_loan: 2, overdue: 1, in_repair: 1 });
    expect(s.trend.points.at(-1)!.total).toBe(5);
    for (const [key, filter] of Object.entries(LIST_OF)) {
      expect(s[key as keyof typeof LIST_OF], key).toBe(await listTotal(scoped.client, filter));
    }
  });

  it('every built-in role may read it; a credential without asset:read gets 403; no credential 401', async () => {
    const viewer = await createUser(app, a, 'viewer', 'sumviewer');
    expect((await summaryOf(viewer.client)).total).toBe(8);

    const key = await a.admin.post('/v1/api-keys', { name: unique('k'), scopes: ['user:read'] });
    expect(key.status, key.raw).toBe(201);
    const keyClient = new Client(app);
    keyClient.bearer = key.body.secret;
    const denied = await keyClient.get('/v1/assets/summary');
    expect(denied.status).toBe(403);
    expect(denied.headers['content-type']).toContain('application/problem+json');

    const anon = await new Client(app).get('/v1/assets/summary');
    expect(anon.status).toBe(401);
  });

  it('does not clash with GET /v1/assets/{id}: an asset id still answers, "summary" is no id', async () => {
    expect((await a.admin.get(`/v1/assets/${ids.readyIn1}`)).body.id).toBe(ids.readyIn1);
    // other methods on the path are the {id} routes, which refuse a non-uuid id
    expect(
      (await a.admin.patch('/v1/assets/summary', { name: 'x' }, { headers: { 'if-match': '*' } }))
        .status,
    ).toBe(400);
  });

  it('the trend: 12 weekly points, oldest first, the last one today and equal to the total', async () => {
    const s = await summaryOf(a.admin);
    expect(s.trend.interval).toBe('week');
    expect(s.trend.points).toHaveLength(12);
    const ends = s.trend.points.map((p) => Date.parse(`${p.end}T00:00:00Z`));
    for (let i = 1; i < ends.length; i++) expect(ends[i]! - ends[i - 1]!).toBe(7 * DAY);
    expect(s.trend.points.at(-1)!.end).toBe(s.as_of.slice(0, 10));
    expect(s.trend.points.at(-1)!.total).toBe(s.total);
    // everything was created today: the earlier weeks are empty
    expect(s.trend.points.slice(0, -1).every((p) => p.total === 0)).toBe(true);
  });

  it('a backdated asset counts from the week it was created; an archived one until the week it was archived', async () => {
    // readyIn1 created 30 days ago; the archived asset created 60 days ago and archived 20 days ago
    await ownerTenantSql(
      a.tenantId,
      `update app.asset set created_at = now() - interval '30 days' where id = $1`,
      [ids.readyIn1],
    );
    await ownerTenantSql(
      a.tenantId,
      `update app.asset set created_at = now() - interval '60 days',
                            archived_at = now() - interval '20 days' where id = $1`,
      [ids.archived],
    );
    const s = await summaryOf(a.admin);
    const now = Date.parse(s.as_of);
    const expected = s.trend.points.map((p) => {
      const cutoff = Date.parse(`${p.end}T00:00:00Z`) + DAY;
      let n = 0;
      if (now - 30 * DAY < cutoff) n += 1; // readyIn1
      if (now - 60 * DAY < cutoff && now - 20 * DAY >= cutoff) n += 1; // archived
      if (p === s.trend.points.at(-1)) n += 7; // the other live assets, created today
      return n;
    });
    expect(s.trend.points.map((p) => p.total)).toEqual(expected);
    // the shape the numbers must have: the archived asset is in some earlier weeks, not in the last
    expect(s.trend.points.some((p) => p.total === 2)).toBe(true);
    expect(s.trend.points.at(-1)!.total).toBe(8);
    expect(s.total).toBe(8);
    // the scoped view of the same history: readyIn1 is inside, the archived asset (siteOut) is not
    const scoped = await createScopedUser(app, a, 'viewer', [siteIn], 'trendscoped');
    const st = await summaryOf(scoped.client);
    expect(st.trend.points.map((p) => p.total)).toEqual(
      st.trend.points.map((p) => {
        const cutoff = Date.parse(`${p.end}T00:00:00Z`) + DAY;
        return (now - 30 * DAY < cutoff ? 1 : 0) + (p === st.trend.points.at(-1) ? 4 : 0);
      }),
    );
  });
});
