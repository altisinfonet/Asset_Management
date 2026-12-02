import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import { ExportRunner } from '../../src/exports/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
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
  historyOf,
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
import { createScopedUser } from '../scoping/support.js';

/**
 * Stocktakes (M3-STK-01, ED-51) against the real database: the snapshot, the classification of scans
 * (found, unexpected, unknown; another organisation's or an out-of-scope asset looks unknown), manual
 * marks, idempotent replay, two auditors scanning the same session at once, completion with mark lost /
 * move / ignore through the asset services (history and audit), cancel, the closed state, the roles
 * (never a Viewer; an Auditor completes with Ignore only), a site-limited user, a saved view as the
 * source, the item list and the variance CSV.
 */
describe.skipIf(!dbEnabled)(`stocktakes (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  let runtime: TenancyService;
  let runner: ExportRunner;
  let auditor: Client;
  let technician: Client;
  let viewer: Client;
  let manager: Client;
  const a = () => t.admin;

  // the building: Main > Library, Main > Gym; and another site with its own room
  let main: string;
  let library: string;
  let gym: string;
  let otherSite: string;
  let otherRoom: string;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'stk');
    other = await createTenant(app, tenancy, 'stk2');
    b = await basics(t);
    runtime = app.get(TenancyService, { strict: false });
    runner = app.get(ExportRunner, { strict: false });
    auditor = (await createUser(app, t, 'auditor')).client;
    technician = (await createUser(app, t, 'technician')).client;
    viewer = (await createUser(app, t, 'viewer')).client;
    manager = (await createUser(app, t, 'asset_manager')).client;
    main = (await newLocation(a(), { name: unique('Main') })).id;
    library = (await newLocation(a(), { name: unique('Library'), parent_id: main })).id;
    gym = (await newLocation(a(), { name: unique('Gym'), parent_id: main })).id;
    otherSite = (await newLocation(a(), { name: unique('Annex') })).id;
    otherRoom = (await newLocation(a(), { name: unique('Annex room'), parent_id: otherSite })).id;
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  // ---------------------------------------------------------------------------------- helpers

  interface Asset {
    id: string;
    tag: string;
    label: string;
    serial: string;
  }
  const asset = async (locationId: string | null, extra: Record<string, unknown> = {}) => {
    const serial = unique('SN');
    const res = await newAsset(a(), b.categoryId, {
      serial,
      ...(locationId ? { location_id: locationId } : {}),
      ...extra,
    });
    return {
      id: res.id,
      tag: res.body.asset_tag as string,
      label: res.body.label_code as string,
      serial,
    } satisfies Asset;
  };
  const assets = (locationId: string, n: number) =>
    Promise.all(Array.from({ length: n }, () => asset(locationId)));

  const start = async (client: Client, body: Record<string, unknown>) => {
    const res = await client.post('/v1/stocktakes', { name: unique('Count'), ...body });
    if (res.status !== 201) throw new Error(`start: ${res.status} ${res.raw}`);
    return res.body as Json;
  };
  const scan = (client: Client, id: string, code: string, extra: Record<string, unknown> = {}) =>
    client.post(`/v1/stocktakes/${id}/scans`, { code, ...extra }, key());
  const items = async (client: Client, id: string, query = '') => {
    const out: Json[] = [];
    let cursor: string | null = null;
    do {
      const res = await client.get(
        `/v1/stocktakes/${id}/items?limit=7${query}${cursor ? `&cursor=${cursor}` : ''}`,
      );
      if (res.status !== 200) throw new Error(`items: ${res.status} ${res.raw}`);
      out.push(...res.body.data);
      cursor = res.body.page.next_cursor;
    } while (cursor);
    return out;
  };
  const complete = (client: Client, id: string, body: Record<string, unknown> = {}) =>
    client.post(`/v1/stocktakes/${id}/complete`, body, key());

  // ------------------------------------------------------------------------------------ tests

  it('snapshots the place with its sublocations, leaving out archived, lost and checked-out-to-a-person assets', async () => {
    const room = (await newLocation(a(), { name: unique('Room'), parent_id: library })).id;
    const inLib = await assets(library, 3);
    const inRoom = await asset(room);
    const archived = await asset(library);
    expect(
      (await a().del(`/v1/assets/${archived.id}`, undefined, { headers: { 'if-match': '*' } }))
        .status,
    ).toBe(204);
    const lost = await asset(library);
    expect((await a().post(`/v1/assets/${lost.id}/mark-lost`, {})).status).toBe(200);
    const lent = await asset(library);
    const person = await newPerson(a());
    expect(
      (await a().post(`/v1/assets/${lent.id}/checkout`, { person_id: person.id }, key())).status,
    ).toBe(201);
    const inGym = await asset(gym);

    const s = await start(a(), { location_id: library });
    expect(s.status).toBe('open');
    expect(s.counts).toMatchObject({ expected: 4, found: 0, pending: 4, unexpected: 0 });
    expect(s.progress_percent).toBe(0);
    expect(s.location_id).toBe(library);
    expect(s.include_sublocations).toBe(true);
    const expected = (await items(a(), s.id, '&result=pending')).map((i) => i.asset_id).sort();
    expect(expected).toEqual([...inLib.map((x) => x.id), inRoom.id].sort());
    expect(expected).not.toContain(inGym.id);

    const flat = await start(a(), { location_id: library, include_sublocations: false });
    expect(flat.counts.expected).toBe(3);

    const audit = await auditRows(t.tenantId, `entity_id = '${s.id}'`);
    expect(audit.map((r) => r.action)).toContain('stocktake.created');
  });

  it('classifies scans: found by tag, label code, label URL or serial; duplicate; unexpected with its place; unknown', async () => {
    const room = (await newLocation(a(), { name: unique('Class'), parent_id: main })).id;
    const [x, y, z, w] = await assets(room, 4);
    const stray = await asset(gym);
    const foreign = await newAsset(other.admin, (await basics(other)).categoryId);
    const s = await start(technician, { location_id: room });

    let res = await scan(technician, s.id, x!.tag);
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({ outcome: 'found', duplicate: false });
    expect(res.body.item).toMatchObject({
      asset_id: x!.id,
      result: 'found',
      method: 'scan',
      expected: true,
    });
    expect(res.body.counts.found).toBe(1);
    expect((await a().get(`/v1/stocktakes/${s.id}`)).body.status).toBe('in_progress');

    expect((await scan(technician, s.id, y!.label)).body.outcome).toBe('found');
    expect(
      (await scan(technician, s.id, `https://labels.example/s/${z!.label}`)).body.outcome,
    ).toBe('found');
    expect((await scan(technician, s.id, w!.serial)).body.outcome).toBe('found');

    res = await scan(technician, s.id, x!.tag.toLowerCase());
    expect(res.body).toMatchObject({ outcome: 'found', duplicate: true });
    expect(res.body.counts.found).toBe(4);

    res = await scan(technician, s.id, stray.tag);
    expect(res.body).toMatchObject({ outcome: 'unexpected', duplicate: false });
    expect(res.body.item).toMatchObject({
      asset_id: stray.id,
      expected: false,
      result: 'unexpected',
      expected_location_id: gym,
      scanned_location_id: room,
    });
    expect((await scan(technician, s.id, stray.label)).body).toMatchObject({
      outcome: 'unexpected',
      duplicate: true,
    });

    // another organisation's asset and a code of no asset answer exactly alike
    // by its label code: tags are per organisation and the other one's may equal one of ours
    const foreignRes = await scan(technician, s.id, foreign.body.label_code);
    const noneRes = await scan(technician, s.id, 'NOPE-000001');
    for (const r of [foreignRes, noneRes]) {
      expect(r.status).toBe(200);
      expect(r.body.outcome).toBe('unknown');
      expect(r.body.item).toMatchObject({
        asset_id: null,
        asset_tag: null,
        asset_name: null,
        result: 'unknown',
      });
    }
    expect(foreignRes.raw).not.toContain(foreign.id);
    expect((await scan(technician, s.id, ' nope-000001 ')).body.duplicate).toBe(true);

    const counts = (await a().get(`/v1/stocktakes/${s.id}`)).body.counts;
    expect(counts).toMatchObject({ expected: 4, found: 4, pending: 0, unexpected: 1, unknown: 2 });
  });

  it('a replayed Idempotency-Key answers the stored result; the body is checked', async () => {
    const [x] = await assets(library, 1);
    const s = await start(a(), { location_id: library });
    const k = key(`stk-${randomUUID()}`);
    const first = await a().post(`/v1/stocktakes/${s.id}/scans`, { code: x!.tag }, k);
    const again = await a().post(`/v1/stocktakes/${s.id}/scans`, { code: x!.tag }, k);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect(again.body.duplicate).toBe(false);
    const reuse = await a().post(`/v1/stocktakes/${s.id}/scans`, { code: 'OTHER' }, k);
    expect(reuse.status).toBe(422);
    expect(reuse.body.code).toBe('idempotency-key-reuse');
    expect((await a().post(`/v1/stocktakes/${s.id}/scans`, { code: x!.tag })).body.code).toBe(
      'idempotency-key-required',
    );
  });

  it('two auditors scanning the same session at once never double count', async () => {
    const room = (await newLocation(a(), { name: unique('Hall'), parent_id: main })).id;
    const list = await assets(room, 20);
    const stray = await asset(gym);
    const s = await start(auditor, { location_id: room });
    const second = (await createUser(app, t, 'auditor', 'auditor2')).client;
    const codes = [...list.map((x) => x.tag), stray.tag, 'GHOST-1'];
    const [one, two] = await Promise.all([
      Promise.all(codes.map((c) => scan(auditor, s.id, c))),
      Promise.all([...codes].reverse().map((c) => scan(second, s.id, c))),
    ]);
    for (const r of [...one, ...two]) expect(r.status, r.raw).toBe(200);
    // exactly one of the two scans of each code counted it
    const fresh = [...one, ...two].filter((r) => !r.body.duplicate);
    expect(fresh).toHaveLength(codes.length);
    const counts = (await a().get(`/v1/stocktakes/${s.id}`)).body.counts;
    expect(counts).toMatchObject({
      expected: 20,
      found: 20,
      pending: 0,
      unexpected: 1,
      unknown: 1,
    });
    const [rows] = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n from app.stocktake_item where stocktake_id = $1`,
      [s.id],
    ).then((r) => r.rows as Array<{ n: number }>);
    expect(rows!.n).toBe(22);
  });

  it('marks by hand: found, missing, back to pending; never an unexpected item; a later scan finds a missing one', async () => {
    const [x, y] = await assets(library, 2);
    const stray = await asset(gym);
    const s = await start(a(), { location_id: library });
    const all = await items(a(), s.id);
    const ix = all.find((i) => i.asset_id === x!.id)!;
    const iy = all.find((i) => i.asset_id === y!.id)!;
    let res = await a().post(`/v1/stocktakes/${s.id}/items/${ix.id}/mark`, { result: 'missing' });
    expect(res.status, res.raw).toBe(200);
    expect(res.body.item).toMatchObject({ result: 'missing', method: 'manual' });
    res = await a().post(`/v1/stocktakes/${s.id}/items/${iy.id}/mark`, { result: 'found' });
    expect(res.body.item).toMatchObject({
      result: 'found',
      method: 'manual',
      scanned_location_id: library,
    });
    res = await a().post(`/v1/stocktakes/${s.id}/items/${iy.id}/mark`, { result: 'pending' });
    expect(res.body.item).toMatchObject({ result: 'pending', method: null, counted_at: null });
    expect((await scan(a(), s.id, x!.tag)).body).toMatchObject({
      outcome: 'found',
      duplicate: false,
    });
    const un = (await scan(a(), s.id, stray.tag)).body.item;
    res = await a().post(`/v1/stocktakes/${s.id}/items/${un.id}/mark`, { result: 'found' });
    expect(res.status).toBe(422);
    expect(res.body.errors[0]).toMatchObject({ pointer: '/result', code: 'not-expected' });
    expect(
      (await a().post(`/v1/stocktakes/${s.id}/items/${randomUUID()}/mark`, { result: 'found' }))
        .status,
    ).toBe(404);
  });

  it('a scan at a room of the place records it there; a misplaced asset is flagged; a place outside is refused', async () => {
    const roomA = (await newLocation(a(), { name: unique('RoomA'), parent_id: main })).id;
    const roomB = (await newLocation(a(), { name: unique('RoomB'), parent_id: main })).id;
    const [inA] = await assets(roomA, 1);
    const [inB] = await assets(roomB, 1);
    const s = await start(a(), { location_id: main });
    expect((await scan(a(), s.id, inA!.tag)).body.item.misplaced).toBe(false); // at Main, above Room A
    const moved = await scan(a(), s.id, inB!.tag, { location_id: roomA });
    expect(moved.body.item).toMatchObject({ scanned_location_id: roomA, misplaced: true });
    const outside = await scan(a(), s.id, inA!.tag, { location_id: otherRoom });
    expect(outside.status).toBe(422);
    expect(outside.body.errors[0].pointer).toBe('/location_id');
    expect((await a().get(`/v1/stocktakes/${s.id}/variance`)).body.counts.misplaced).toBe(1);
    expect((await items(a(), s.id, '&misplaced=true')).map((i) => i.asset_id)).toEqual([inB!.id]);
  });

  it('completes: missing marked lost, unexpected moved, misplaced and ignored recorded; history and audit say so; then closed', async () => {
    const room = (await newLocation(a(), { name: unique('Lab'), parent_id: main })).id;
    const [x, y, z] = await assets(room, 3);
    const stray = await asset(gym);
    const keep = await asset(gym);
    const lostElsewhere = await asset(otherRoom);
    expect((await a().post(`/v1/assets/${lostElsewhere.id}/mark-lost`, {})).status).toBe(200);
    const s = await start(technician, { location_id: room });
    await scan(technician, s.id, x!.tag);
    const strayItem = (await scan(technician, s.id, stray.tag)).body.item;
    const keepItem = (await scan(technician, s.id, keep.tag)).body.item;
    await scan(technician, s.id, lostElsewhere.tag);
    // y not scanned, z marked missing by hand
    const zItem = (await items(technician, s.id)).find((i) => i.asset_id === z!.id)!;
    await technician.post(`/v1/stocktakes/${s.id}/items/${zItem.id}/mark`, { result: 'missing' });

    const variance = (await technician.get(`/v1/stocktakes/${s.id}/variance`)).body;
    expect(variance).toMatchObject({ status: 'in_progress', variance: 5, resolutions: null });
    expect(variance.counts).toMatchObject({
      expected: 3,
      found: 1,
      missing: 1,
      pending: 1,
      unexpected: 3,
    });

    // a bad resolution is refused before anything changes
    const bad = await complete(technician, s.id, {
      resolutions: [{ item_id: strayItem.id, action: 'mark_lost' }],
    });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].pointer).toBe('/resolutions/0/action');

    const done = await complete(technician, s.id, {
      missing_action: 'mark_lost',
      unexpected_action: 'move',
      resolutions: [{ item_id: keepItem.id, action: 'ignore' }],
    });
    expect(done.status, done.raw).toBe(200);
    expect(done.body.stocktake).toMatchObject({ status: 'completed' });
    expect(done.body.stocktake.counts).toMatchObject({ found: 1, missing: 2, pending: 0 });
    expect(done.body.summary).toEqual({ applied: 4, failed: 0, ignored: 1 });

    const assetOf = async (id: string) => (await a().get(`/v1/assets/${id}`)).body;
    expect((await assetOf(y!.id)).status.state_type).toBe('lost');
    expect((await assetOf(z!.id)).status.state_type).toBe('lost');
    expect((await assetOf(x!.id)).status.state_type).not.toBe('lost');
    expect((await assetOf(stray.id)).location_id).toBe(room);
    expect((await assetOf(keep.id)).location_id).toBe(gym);
    const found = await assetOf(lostElsewhere.id);
    expect(found.location_id).toBe(room);
    expect(found.status.state_type).not.toBe('lost');

    const yHistory = await historyOf(a(), y!.id);
    expect(yHistory.at(-1)).toMatchObject({ event_type: 'status_changed' });
    expect(yHistory.at(-1)!.summary).toContain(s.name);
    const strayHistory = await historyOf(a(), stray.id);
    expect(strayHistory.at(-1)).toMatchObject({ event_type: 'location_changed' });
    const audit = await auditRows(t.tenantId);
    expect(audit.filter((r) => r.entity_id === y!.id).map((r) => r.action)).toContain(
      'asset.marked_lost',
    );
    expect(audit.filter((r) => r.entity_id === stray.id).map((r) => r.action)).toContain(
      'asset.moved',
    );
    expect(audit.filter((r) => r.entity_id === s.id).map((r) => r.action)).toContain(
      'stocktake.completed',
    );

    const after = (await technician.get(`/v1/stocktakes/${s.id}/variance`)).body;
    expect(after.resolutions).toEqual({
      marked_lost: 2,
      moved: 2,
      checked_in: 0,
      ignored: 1,
      failed: 0,
    });
    const resolved = await items(technician, s.id, '&variance=true');
    expect(resolved.find((i) => i.asset_id === keep.id)).toMatchObject({ resolution: 'ignore' });
    expect(resolved.find((i) => i.asset_id === y!.id)).toMatchObject({
      resolution: 'mark_lost',
      resolution_status: 'applied',
    });

    // closed for good
    const late = await scan(technician, s.id, y!.tag);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('stocktake-closed');
    expect((await complete(technician, s.id)).body.code).toBe('stocktake-closed');
    expect((await technician.post(`/v1/stocktakes/${s.id}/cancel`, {})).body.code).toBe(
      'stocktake-closed',
    );
  });

  it('a resolution that cannot apply is recorded on the item and the others still apply', async () => {
    const room = (await newLocation(a(), { name: unique('Store'), parent_id: main })).id;
    const [x, y] = await assets(room, 2);
    const s = await start(a(), { location_id: room });
    // x is checked out to a person after the snapshot: marking it lost still works (custody closed);
    // y is archived meanwhile: marking it lost fails
    expect(
      (await a().del(`/v1/assets/${y!.id}`, undefined, { headers: { 'if-match': '*' } })).status,
    ).toBe(204);
    const done = await complete(a(), s.id, { missing_action: 'mark_lost' });
    expect(done.status, done.raw).toBe(200);
    expect(done.body.summary).toMatchObject({ applied: 1, failed: 1 });
    expect(done.body.failures).toHaveLength(1);
    const failedItem = (await items(a(), s.id)).find((i) => i.asset_id === y!.id);
    expect(failedItem).toMatchObject({ resolution: 'mark_lost', resolution_status: 'failed' });
    expect(failedItem!.resolution_error).toBeTruthy();
    expect((await a().get(`/v1/assets/${x!.id}`)).body.status.state_type).toBe('lost');
  });

  it('roles: never a Viewer; an Auditor runs it and completes with Ignore only; a technician and a manager too', async () => {
    const [x] = await assets(library, 1);
    expect((await viewer.get('/v1/stocktakes')).status).toBe(403);
    expect((await viewer.post('/v1/stocktakes', { location_id: library })).status).toBe(403);
    const s = await start(auditor, { location_id: library });
    expect((await viewer.get(`/v1/stocktakes/${s.id}`)).status).toBe(403);
    expect((await scan(viewer, s.id, x!.tag)).status).toBe(403);
    expect((await scan(auditor, s.id, x!.tag)).body.outcome).toBe('found');
    const refused = await complete(auditor, s.id, { missing_action: 'mark_lost' });
    expect(refused.status).toBe(403);
    expect(refused.body.detail).toContain('asset:update');
    const ok = await complete(auditor, s.id);
    expect(ok.status, ok.raw).toBe(200);
    expect((await manager.get(`/v1/stocktakes/${s.id}`)).status).toBe(200);
    const mine = await start(manager, { location_id: gym });
    expect(
      (await technician.post(`/v1/stocktakes/${mine.id}/cancel`, { note: 'wrong room' })).body,
    ).toMatchObject({
      status: 'cancelled',
      note: 'wrong room',
    });
  });

  it('cancel changes no asset; the list filters by status and pages newest first', async () => {
    const [x] = await assets(gym, 1);
    const s = await start(a(), { location_id: gym });
    await scan(a(), s.id, x!.tag);
    const res = await a().post(`/v1/stocktakes/${s.id}/cancel`, {});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.counts.found).toBe(1);
    const list = await a().get('/v1/stocktakes?status=cancelled&limit=200');
    expect(list.body.data.map((r: Json) => r.id)).toContain(s.id);
    expect(list.body.data.every((r: Json) => r.status === 'cancelled')).toBe(true);
    const open = await a().get('/v1/stocktakes?status=open,in_progress&limit=200');
    expect(open.body.data.map((r: Json) => r.id)).not.toContain(s.id);
    // paging: two by two, newest first, nothing lost or repeated
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Json = (
        await a().get(`/v1/stocktakes?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      ).body;
      seen.push(...page.data.map((r: Json) => r.id));
      cursor = page.page.next_cursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    const all = (await a().get('/v1/stocktakes?limit=200')).body.data.map((r: Json) => r.id);
    expect(seen).toEqual(all);
    expect((await a().get('/v1/stocktakes?cursor=garbage')).status).toBe(400);
  });

  it('starts from a saved view (own or shared) or a category; refuses nothing to count and unknown references', async () => {
    const cat = (await a().post('/v1/categories', { name: unique('Tabs'), tag_prefix: 'TAB-' }))
      .body.id;
    const t1 = await newAsset(a(), cat, { location_id: gym });
    const t2 = await newAsset(a(), cat, { location_id: otherRoom });
    await asset(gym); // another category
    const view = await manager.post('/v1/saved-views', {
      name: unique('Tablets'),
      filters: { category_id: cat, q: '', person_id: '', assigned: '' },
    });
    expect(view.status, view.raw).toBe(201);
    const fromView = await start(manager, { saved_view_id: view.body.id });
    expect(fromView.counts.expected).toBe(2);
    expect(fromView.saved_view_name).toBe(view.body.name);
    expect(fromView.location_id).toBeNull();
    // a private view of somebody else is not usable (nor named)
    const privateUse = await technician.post('/v1/stocktakes', { saved_view_id: view.body.id });
    expect(privateUse.status).toBe(422);
    expect(privateUse.body.errors[0]).toMatchObject({
      pointer: '/saved_view_id',
      code: 'not-found',
    });
    expect((await technician.get(`/v1/stocktakes/${fromView.id}`)).body.saved_view_name).toBeNull();
    // narrowed by a place
    const narrowed = await start(manager, { saved_view_id: view.body.id, location_id: gym });
    expect(narrowed.counts.expected).toBe(1);
    const byCategory = (await a().post('/v1/stocktakes', { category_id: cat })).body as Json;
    expect((await items(a(), byCategory.id)).map((i) => i.asset_id).sort()).toEqual(
      [t1.id, t2.id].sort(),
    );
    expect(byCategory.name).toContain('Tabs');

    const nothing = await a().post('/v1/stocktakes', {});
    expect(nothing.status).toBe(422);
    expect(nothing.body.errors[0]).toMatchObject({ pointer: '/location_id', code: 'required' });
    const unknown = await a().post('/v1/stocktakes', {
      location_id: randomUUID(),
      category_id: randomUUID(),
    });
    expect(unknown.status).toBe(422);
    expect(unknown.body.errors.map((e: Json) => e.pointer).sort()).toEqual([
      '/category_id',
      '/location_id',
    ]);
    // another organisation's place is an unknown place
    const foreignPlace = (await newLocation(other.admin)).id;
    expect((await a().post('/v1/stocktakes', { location_id: foreignPlace })).status).toBe(422);
  });

  it('a site-limited technician sees and counts inside the site only; out-of-scope assets scan as unknown', async () => {
    const tech = await createScopedUser(app, t, 'technician', [otherSite]);
    const inside = await assets(otherRoom, 2);
    const outside = await asset(gym);
    const hqCount = await start(a(), { location_id: main });
    const noPlace = await start(a(), { category_id: b.categoryId });

    const refused = await tech.client.post('/v1/stocktakes', { category_id: b.categoryId });
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0]).toMatchObject({ pointer: '/location_id', code: 'required' });
    expect((await tech.client.post('/v1/stocktakes', { location_id: gym })).status).toBe(422);

    const s = await start(tech.client, { location_id: otherSite });
    expect(s.counts.expected).toBeGreaterThanOrEqual(2);
    const list = (await tech.client.get('/v1/stocktakes?limit=200')).body.data.map(
      (r: Json) => r.id,
    );
    expect(list).toContain(s.id);
    expect(list).not.toContain(hqCount.id);
    expect(list).not.toContain(noPlace.id);
    for (const url of [
      `/v1/stocktakes/${hqCount.id}`,
      `/v1/stocktakes/${hqCount.id}/items`,
      `/v1/stocktakes/${hqCount.id}/variance`,
    ]) {
      expect((await tech.client.get(url)).status, url).toBe(404);
    }
    expect((await scan(tech.client, hqCount.id, outside.tag)).status).toBe(404);
    expect((await tech.client.post(`/v1/stocktakes/${hqCount.id}/cancel`, {})).status).toBe(404);

    expect((await scan(tech.client, s.id, inside[0]!.tag)).body.outcome).toBe('found');
    const out = await scan(tech.client, s.id, outside.tag);
    expect(out.body.outcome).toBe('unknown');
    expect(out.raw).not.toContain(outside.id);
    // an org-wide auditor scans the out-of-site asset into the site's count: the technician does not see it
    expect((await scan(a(), s.id, outside.tag)).body.outcome).toBe('unexpected');
    const seen = await items(tech.client, s.id);
    expect(seen.map((i) => i.asset_id)).not.toContain(outside.id);
    // only the technician's own unknown scan carries the text they typed; no row names the asset
    expect(seen.filter((i) => i.asset_tag === outside.tag || i.asset_id === outside.id)).toEqual(
      [],
    );
    expect(seen.filter((i) => i.code === outside.tag).map((i) => i.result)).toEqual(['unknown']);
    expect(JSON.stringify(seen)).not.toContain(outside.id);
    expect((await tech.client.get(`/v1/stocktakes/${s.id}`)).body.counts.unexpected).toBe(0);
    expect((await a().get(`/v1/stocktakes/${s.id}`)).body.counts.unexpected).toBe(1);
  });

  it('another organisation cannot read, scan, mark, complete or cancel', async () => {
    const [x] = await assets(library, 1);
    const s = await start(a(), { location_id: library });
    const item = (await items(a(), s.id))[0]!;
    const B = other.admin;
    for (const res of [
      await B.get(`/v1/stocktakes/${s.id}`),
      await B.get(`/v1/stocktakes/${s.id}/items`),
      await B.get(`/v1/stocktakes/${s.id}/variance`),
      await scan(B, s.id, x!.tag),
      await B.post(`/v1/stocktakes/${s.id}/items/${item.id}/mark`, { result: 'found' }),
      await complete(B, s.id),
      await B.post(`/v1/stocktakes/${s.id}/cancel`, {}),
    ]) {
      expect(res.status).toBe(404);
      expect(res.raw).not.toContain(x!.tag);
    }
    expect(
      (await B.get('/v1/stocktakes?limit=200')).body.data.map((r: Json) => r.id),
    ).not.toContain(s.id);
    expect((await a().get(`/v1/stocktakes/${s.id}`)).body.status).toBe('open');
  });

  it('exports the variance to CSV through the export job (export:run and stocktake:read)', async () => {
    const [x, y] = await assets(gym, 2);
    const s = await start(a(), { location_id: gym });
    await scan(a(), s.id, x!.tag);
    await scan(a(), s.id, 'GHOST-CSV');
    const res = await a().post('/v1/exports', {
      resource: 'stocktake_items',
      filters: { stocktake_id: s.id, variance: true },
    });
    expect(res.status, res.raw).toBe(202);
    await runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      runner.run(
        { tenantId: t.tenantId, exportId: res.body.id },
        {
          tenantId: t.tenantId,
          tx,
          jobId: 'job-stk',
          queue: 'export.run',
          retryCount: 0,
          logger: pino({ level: 'silent' }),
        },
      ),
    );
    const got = await a().get(`/v1/exports/${res.body.id}`);
    expect(got.body.status, JSON.stringify(got.body)).toBe('succeeded');
    const objectKey = decodeURIComponent(
      new URL(got.body.download_url).pathname.replace('/get/', ''),
    );
    const text = testPorts.storage.objects.get(objectKey)!.body.toString('utf8');
    expect(text).toContain('asset_tag,asset_name,code,expected,result');
    expect(text).toContain(y!.tag);
    expect(text).toContain('GHOST-CSV');
    expect(text).not.toContain(`${x!.tag},`); // found in place: no variance
    // the stocktake must exist for the caller; a technician has no export:run
    const missing = await a().post('/v1/exports', {
      resource: 'stocktake_items',
      filters: { stocktake_id: randomUUID() },
    });
    expect(missing.status).toBe(422);
    expect(missing.body.errors[0].pointer).toBe('/filters/stocktake_id');
    expect(
      (
        await technician.post('/v1/exports', {
          resource: 'stocktake_items',
          filters: { stocktake_id: s.id },
        })
      ).status,
    ).toBe(403);
  });
});
