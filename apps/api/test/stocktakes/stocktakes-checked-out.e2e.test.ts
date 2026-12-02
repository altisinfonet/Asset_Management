import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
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
  inDays,
  key,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  unique,
} from '../lifecycle/support.js';
import { createScopedUser } from '../scoping/support.js';

/**
 * Checked-out assets found during a stocktake (ED-54, the founder's report on 0.3.5): an asset that
 * is registered at the counted place but checked out to somebody is left out of the snapshot, so its
 * scan is unexpected. It reads as "checked out, found here" (with the holder and the due date), is
 * never offered a Move to the place it is already registered at, and can be checked in there on
 * completion through the custody service, exactly once. Flag for review is stored on the server and
 * can be set and cleared from the phone or the web. Items recorded before 0231 read the same way: the
 * classification is read from the asset's open custody period, not stored.
 */
describe.skipIf(!dbEnabled)(`stocktakes: checked out, found here (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  let auditor: Client;
  let technician: Client;
  let viewer: Client;
  const a = () => t.admin;

  // the founder's building: Lab 1 and Lab 2 on one site (a test that needs a shelf makes its own)
  let site: string;
  let lab1: string;
  let lab2: string;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'stkco');
    other = await createTenant(app, tenancy, 'stkco2');
    b = await basics(t);
    auditor = (await createUser(app, t, 'auditor')).client;
    technician = (await createUser(app, t, 'technician')).client;
    viewer = (await createUser(app, t, 'viewer')).client;
    site = (await newLocation(a(), { name: unique('Site') })).id;
    lab1 = (await newLocation(a(), { name: unique('Lab 1'), parent_id: site })).id;
    lab2 = (await newLocation(a(), { name: unique('Lab 2'), parent_id: site })).id;
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  // ---------------------------------------------------------------------------------- helpers

  const asset = async (locationId: string) => {
    const res = await newAsset(a(), b.categoryId, { location_id: locationId });
    return { id: res.id, tag: res.body.asset_tag as string };
  };
  const checkout = async (assetId: string, target: Record<string, unknown>) => {
    const res = await a().post(`/v1/assets/${assetId}/checkout`, target, key());
    if (res.status !== 201) throw new Error(`checkout: ${res.status} ${res.raw}`);
  };
  const start = async (client: Client, body: Record<string, unknown>) => {
    const res = await client.post('/v1/stocktakes', { name: unique('Count'), ...body });
    if (res.status !== 201) throw new Error(`start: ${res.status} ${res.raw}`);
    return res.body as Json;
  };
  const scan = (client: Client, id: string, code: string) =>
    client.post(`/v1/stocktakes/${id}/scans`, { code }, key());
  const items = async (client: Client, id: string, query = '') => {
    const res = await client.get(`/v1/stocktakes/${id}/items?limit=200${query}`);
    if (res.status !== 200) throw new Error(`items: ${res.status} ${res.raw}`);
    return res.body.data as Json[];
  };
  const flag = (client: Client, id: string, itemId: string, flagged: boolean) =>
    client.post(`/v1/stocktakes/${id}/items/${itemId}/flag`, { flagged }, key());
  const complete = (client: Client, id: string, body: Record<string, unknown>, k = key()) =>
    client.post(`/v1/stocktakes/${id}/complete`, body, k);

  // ------------------------------------------------------------------------------------ tests

  it('a checked-out asset registered at the counted place scans as "checked out, found here" with its holder and due date', async () => {
    const [onShelf, lent, late] = [await asset(lab1), await asset(lab1), await asset(lab1)];
    const julie = await newPerson(a(), { display_name: unique('Julie Dahl') });
    const david = await newPerson(a(), { display_name: unique('David Nilsen') });
    await checkout(lent.id, { person_id: julie.id, expected_return: inDays(7) });
    await checkout(late.id, { person_id: david.id, expected_return: inDays(3) });
    // overdue: due two days ago (a check-out cannot be made with a past due date)
    await ownerTenantSql(
      t.tenantId,
      `update app.assignment set expected_return = current_date - 2
        where asset_id = $1 and checked_in_at is null`,
      [late.id],
    );
    const s = await start(technician, { location_id: lab1 });
    expect(s.counts).toMatchObject({ expected: 1, checked_out: 0, flagged: 0, needs_attention: 1 });

    expect((await scan(technician, s.id, onShelf.tag)).body.outcome).toBe('found');
    const res = await scan(technician, s.id, lent.tag);
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({ outcome: 'unexpected', duplicate: false });
    expect(res.body.item).toMatchObject({
      asset_id: lent.id,
      result: 'unexpected',
      unexpected_reason: 'checked_out',
      expected_location_id: lab1,
      scanned_location_id: lab1,
      misplaced: false,
      flagged: false,
      checked_out: {
        holder_type: 'person',
        holder_id: julie.id,
        holder_name: julie.body.display_name,
        due_on: inDays(7),
        overdue: false,
      },
    });
    expect(res.body.counts).toMatchObject({ unexpected: 1, checked_out: 1, needs_attention: 1 });
    const overdue = (await scan(technician, s.id, late.tag)).body.item;
    expect(overdue.checked_out).toMatchObject({
      holder_name: david.body.display_name,
      due_on: inDays(-2),
      overdue: true,
    });
    // a second scan changes nothing and answers the same
    const again = await scan(auditor, s.id, lent.tag);
    expect(again.body).toMatchObject({ outcome: 'unexpected', duplicate: true });
    expect(again.body.item.unexpected_reason).toBe('checked_out');

    const listed = await items(technician, s.id, '&checked_out=true');
    expect(listed.map((i) => i.asset_id).sort()).toEqual([lent.id, late.id].sort());
    const variance = (await technician.get(`/v1/stocktakes/${s.id}/variance`)).body;
    expect(variance.variance).toBe(2);
    expect(variance.counts).toMatchObject({ checked_out: 2, needs_attention: 2 });
  });

  it('never moves an asset to the place it is registered at; Move stays for assets registered elsewhere', async () => {
    // a room of its own (the other tests' assets would be missing here)
    const lab1 = (await newLocation(a(), { name: unique('Lab 1'), parent_id: site })).id;
    const shelf = (await newLocation(a(), { name: unique('Shelf'), parent_id: lab1 })).id;
    const lent = await asset(lab1);
    const person = await newPerson(a());
    await checkout(lent.id, { person_id: person.id });
    const s = await start(a(), { location_id: lab1 });
    // registered on the shelf below Lab 1 after the start (not in the snapshot), and one from Lab 2
    const below = await asset(shelf);
    const stray = await asset(lab2);
    const lentItem = (await scan(a(), s.id, lent.tag)).body.item;
    const belowItem = (await scan(a(), s.id, below.tag)).body.item;
    const strayItem = (await scan(a(), s.id, stray.tag)).body.item;
    expect(lentItem.unexpected_reason).toBe('checked_out');
    expect(belowItem).toMatchObject({ unexpected_reason: 'in_place', checked_out: null });
    expect(strayItem).toMatchObject({ unexpected_reason: 'elsewhere', checked_out: null });

    for (const [item, message] of [
      [lentItem, 'check it in'],
      [belowItem, 'already registered'],
    ] as const) {
      const refused = await complete(a(), s.id, {
        resolutions: [{ item_id: item.id, action: 'move' }],
      });
      expect(refused.status, refused.raw).toBe(422);
      expect(refused.body.errors[0]).toMatchObject({ pointer: '/resolutions/0/action' });
      expect(refused.body.errors[0].message).toContain(message);
    }
    // check_in is only for a checked-out asset
    const wrong = await complete(a(), s.id, {
      resolutions: [{ item_id: strayItem.id, action: 'check_in' }],
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.errors[0].message).toContain('checked out');

    // "move every unexpected asset" moves the stray one only; the others are recorded as ignored
    const done = await complete(a(), s.id, { unexpected_action: 'move' });
    expect(done.status, done.raw).toBe(200);
    expect(done.body.summary).toEqual({ applied: 1, failed: 0, ignored: 2 });
    expect((await a().get(`/v1/assets/${stray.id}`)).body.location_id).toBe(lab1);
    expect((await a().get(`/v1/assets/${below.id}`)).body.location_id).toBe(shelf);
    const lentNow = (await a().get(`/v1/assets/${lent.id}`)).body;
    expect(lentNow.location_id).toBe(lab1);
    expect(lentNow.status.state_type).toBe('deployed');
    const after = await items(a(), s.id);
    expect(after.find((i) => i.asset_id === lent.id)).toMatchObject({ resolution: 'ignore' });
    expect(after.find((i) => i.asset_id === below.id)).toMatchObject({ resolution: 'ignore' });
  });

  it('Check in here checks the asset in at the counted place through the custody service, exactly once', async () => {
    const lab1 = (await newLocation(a(), { name: unique('Lab 1'), parent_id: site })).id;
    const lent = await asset(lab2); // registered next door, checked out, found in Lab 1
    const home = await asset(lab1);
    const person = await newPerson(a());
    const holder = await asset(lab2);
    await checkout(lent.id, { person_id: person.id, expected_return: inDays(5) });
    await checkout(home.id, { target_asset_id: holder.id });
    const s = await start(technician, { location_id: lab1 });
    const lentItem = (await scan(technician, s.id, lent.tag)).body.item;
    const homeItem = (await scan(technician, s.id, home.tag)).body.item;
    expect(lentItem.unexpected_reason).toBe('checked_out');
    expect(homeItem.checked_out).toMatchObject({ holder_type: 'asset', holder_id: holder.id });
    expect(homeItem.checked_out.holder_name).toContain(holder.tag);

    const k = key();
    const body = {
      resolutions: [
        { item_id: lentItem.id, action: 'check_in' },
        { item_id: homeItem.id, action: 'check_in' },
      ],
    };
    const done = await complete(technician, s.id, body, k);
    expect(done.status, done.raw).toBe(200);
    expect(done.body.summary).toEqual({ applied: 2, failed: 0, ignored: 0 });
    // the same key replays the stored answer: nothing is checked in twice
    const replay = await complete(technician, s.id, body, k);
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(done.body);
    expect((await complete(technician, s.id, body)).body.code).toBe('stocktake-closed');

    for (const x of [lent, home]) {
      const now = (await a().get(`/v1/assets/${x.id}`)).body;
      expect(now.location_id).toBe(lab1);
      expect(now.status.state_type).toBe('deployable');
      expect(now.assigned_to ?? null).toBeNull();
      const history = await historyOf(a(), x.id);
      expect(history.filter((h) => h.event_type === 'checked_in')).toHaveLength(1);
      const last = history.at(-1)!;
      expect(last.event_type).toBe('checked_in');
      expect(JSON.stringify(last)).toContain(s.name);
      const audit = (await auditRows(t.tenantId)).filter((r) => r.entity_id === x.id);
      expect(audit.filter((r) => r.action === 'asset.checked_in')).toHaveLength(1);
    }
    const [closed] = (
      await ownerTenantSql(
        t.tenantId,
        `select checkin_location_id, checkin_condition, checkin_note from app.assignment
          where asset_id = $1 and checked_in_at is not null`,
        [lent.id],
      )
    ).rows as Json[];
    expect(closed).toMatchObject({ checkin_location_id: lab1, checkin_condition: null });
    expect(closed!.checkin_note).toContain(s.name);

    const variance = (await technician.get(`/v1/stocktakes/${s.id}/variance`)).body;
    expect(variance.resolutions).toEqual({
      marked_lost: 0,
      moved: 0,
      checked_in: 2,
      ignored: 0,
      failed: 0,
    });
    const after = await items(technician, s.id);
    expect(after.find((i) => i.asset_id === lent.id)).toMatchObject({
      resolution: 'check_in',
      resolution_status: 'applied',
      checked_out: null,
    });
  });

  it('checking in needs asset:checkin: an Auditor is refused and completes with Ignore', async () => {
    const lent = await asset(lab1);
    await checkout(lent.id, { person_id: (await newPerson(a())).id });
    const s = await start(auditor, { location_id: lab1 });
    const item = (await scan(auditor, s.id, lent.tag)).body.item;
    const refused = await complete(auditor, s.id, {
      resolutions: [{ item_id: item.id, action: 'check_in' }],
    });
    expect(refused.status).toBe(403);
    expect(refused.body.detail).toContain('asset:checkin');
    const ok = await complete(auditor, s.id, {
      resolutions: [{ item_id: item.id, action: 'ignore' }],
    });
    expect(ok.status, ok.raw).toBe(200);
    expect((await a().get(`/v1/assets/${lent.id}`)).body.status.state_type).toBe('deployed');
  });

  it('items recorded before the fix (plain unexpected) read as checked out from the asset as it is now', async () => {
    const stray = await asset(lab1);
    const s = await start(a(), { location_id: lab2 });
    // a row exactly as 0.3.5 before 0231 wrote it: unexpected, registered at Lab 1, counted in Lab 2
    const itemId = randomUUID();
    await ownerTenantSql(
      t.tenantId,
      `insert into app.stocktake_item (id, tenant_id, stocktake_id, asset_id, expected, expected_location_id,
                                       result, method, scanned_location_id, counted_at, counted_by)
       values ($1, $2, $3, $4, false, $5, 'unexpected', 'scan', $6, now(), null)`,
      [itemId, t.tenantId, s.id, stray.id, lab1, lab2],
    );
    let item = (await items(a(), s.id)).find((i) => i.id === itemId)!;
    expect(item).toMatchObject({ unexpected_reason: 'elsewhere', checked_out: null });
    // checked out after the scan: the same row now reads as checked out, with Check in here possible
    const person = await newPerson(a());
    await checkout(stray.id, { person_id: person.id });
    item = (await items(a(), s.id)).find((i) => i.id === itemId)!;
    expect(item).toMatchObject({
      unexpected_reason: 'checked_out',
      checked_out: { holder_type: 'person', holder_id: person.id },
    });
    expect((await a().get(`/v1/stocktakes/${s.id}`)).body.counts.checked_out).toBe(1);
    const done = await complete(a(), s.id, {
      resolutions: [{ item_id: itemId, action: 'check_in' }],
    });
    expect(done.status, done.raw).toBe(200);
    expect((await a().get(`/v1/assets/${stray.id}`)).body.location_id).toBe(lab2);
  });

  it('Flag for review is set and cleared on any item, needs attention, and is kept with the first flagger', async () => {
    const [x, y] = [await asset(lab2), await asset(lab2)];
    const s = await start(technician, { location_id: lab2 });
    expect((await scan(technician, s.id, x.tag)).body.outcome).toBe('found');
    const ghost = (await scan(technician, s.id, 'GHOST-FLAG')).body.item;
    const xItem = (await items(technician, s.id)).find((i) => i.asset_id === x.id)!;
    const before = (await technician.get(`/v1/stocktakes/${s.id}/variance`)).body.variance;

    let res = await flag(technician, s.id, xItem.id, true);
    expect(res.status, res.raw).toBe(200);
    expect(res.body.item).toMatchObject({ flagged: true, flagged_by_name: expect.any(String) });
    const firstAt = res.body.item.flagged_at;
    expect(res.body.counts).toMatchObject({ flagged: 1 });
    // a found asset that is flagged needs attention; an item already needing it is counted once
    expect((await technician.get(`/v1/stocktakes/${s.id}/variance`)).body.variance).toBe(
      before + 1,
    );
    res = await flag(auditor, s.id, ghost.id, true);
    expect(res.body.counts).toMatchObject({ flagged: 2 });
    expect((await technician.get(`/v1/stocktakes/${s.id}/variance`)).body.variance).toBe(
      before + 1,
    );
    // flagging again keeps the first flagger
    res = await flag(auditor, s.id, xItem.id, true);
    expect(res.body.item.flagged_at).toBe(firstAt);
    expect(res.body.item.flagged_by).toBe(xItem.counted_by);
    expect((await items(technician, s.id, '&flagged=true')).map((i) => i.id).sort()).toEqual(
      [xItem.id, ghost.id].sort(),
    );
    expect((await items(technician, s.id, '&variance=true')).map((i) => i.id)).toContain(xItem.id);

    res = await flag(technician, s.id, xItem.id, false);
    expect(res.body.item).toMatchObject({ flagged: false, flagged_at: null, flagged_by: null });
    expect(res.body.counts.flagged).toBe(1);
    expect((await flag(technician, s.id, xItem.id, false)).status).toBe(200);

    // refusals: a Viewer, another organisation, an unknown item, a bad body, a closed stocktake
    expect((await flag(viewer, s.id, xItem.id, true)).status).toBe(403);
    expect((await flag(other.admin, s.id, xItem.id, true)).status).toBe(404);
    expect((await flag(technician, s.id, randomUUID(), true)).status).toBe(404);
    expect(
      (await technician.post(`/v1/stocktakes/${s.id}/items/${xItem.id}/flag`, { flagged: 'yes' }))
        .status,
    ).toBe(422);
    void y;
    expect((await complete(technician, s.id, {})).status).toBe(200);
    const closed = await flag(technician, s.id, xItem.id, true);
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe('stocktake-closed');
    // the flag survives completion and shows on the completed stocktake
    expect((await items(technician, s.id)).find((i) => i.id === ghost.id)).toMatchObject({
      flagged: true,
    });
  });

  it('a site-limited technician cannot flag or check in outside the site', async () => {
    const annex = (await newLocation(a(), { name: unique('Annex') })).id;
    const tech = await createScopedUser(app, t, 'technician', [annex]);
    const inLab = await asset(lab1);
    await checkout(inLab.id, { person_id: (await newPerson(a())).id });
    const hq = await start(a(), { location_id: lab1 });
    const item = (await scan(a(), hq.id, inLab.tag)).body.item;
    expect((await flag(tech.client, hq.id, item.id, true)).status).toBe(404);
    expect(
      (
        await complete(tech.client, hq.id, {
          resolutions: [{ item_id: item.id, action: 'check_in' }],
        })
      ).status,
    ).toBe(404);
    // inside the site's own stocktake the out-of-site checked-out asset scans as unknown
    const own = await start(tech.client, { location_id: annex });
    const out = await scan(tech.client, own.id, inLab.tag);
    expect(out.body.outcome).toBe('unknown');
    expect(out.raw).not.toContain(inLab.id);
    expect((await a().get(`/v1/assets/${inLab.id}`)).body.status.state_type).toBe('deployed');
  });
});
