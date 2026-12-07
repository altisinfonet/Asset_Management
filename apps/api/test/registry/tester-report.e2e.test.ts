import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type App,
  type Basics,
  type TenantFixture,
  basics,
  contractViolations,
  createTenant,
  historyOf,
  ifMatch,
  keyed,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  startRegistryApp,
  unique,
} from '../lifecycle/support.js';
import { auditRows } from './support.js';

/**
 * The external test report of 2026-12-04 (build 94505e9), custody, inventory and data-integrity group
 * (docs/acceptance/bug-report-2026-12-04-triage.md): one case per finding that was fixed in the API,
 * plus the cases that pin a finding judged "by design" so a later change is a conscious one.
 */
describe.skipIf(!dbEnabled)(
  `tester report 2026-12-04: custody and data integrity (${mode})`,
  () => {
    const tenancy = newTenancy();
    let app: App;
    let t: TenantFixture;
    let b: Basics;
    const a = () => t.admin;

    beforeAll(async () => {
      ({ app } = await startRegistryApp());
      t = await createTenant(app, tenancy, 'atrep');
      b = await basics(t);
    });
    afterAll(async () => {
      await app.close();
      await tenancy.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it('AT-003: an ordinary check-in of a loaned device returns it to the pool home, as a loaner return does', async () => {
      const home = await newLocation(a());
      const elsewhere = await newLocation(a());
      const pool = await a().post('/v1/loaner-pools', {
        name: unique('Cart'),
        home_location_id: home.id,
      });
      expect(pool.status).toBe(201);
      // the device is registered away from the pool's home (added to the cart from another room)
      const device = await newAsset(a(), b.categoryId, { location_id: elsewhere.id });
      expect(
        (await a().post(`/v1/loaner-pools/${pool.body.id}/members`, { asset_id: device.id }))
          .status,
      ).toBe(201);
      const who = await newPerson(a());
      const lent = await a().post(
        `/v1/loaner-pools/${pool.body.id}/checkout`,
        { person_id: who.id, asset_id: device.id },
        keyed(),
      );
      expect(lent.status, lent.raw).toBe(201);
      expect(lent.body.assignment.loaner_pool_id).toBe(pool.body.id);

      const back = await a().post(`/v1/assets/${device.id}/checkin`, {}, keyed());
      expect(back.status, back.raw).toBe(200);
      expect(back.body.asset.location_id).toBe(home.id);
      expect(back.body.assignment.checked_in_at).not.toBeNull();
      const loan = await a().get(`/v1/loans/${lent.body.assignment.id}`);
      expect(loan.body.state).toBe('returned');

      // an explicit place still wins, and an ordinary (not loan) check-out keeps its old rule
      const again = await a().post(
        `/v1/loaner-pools/${pool.body.id}/checkout`,
        { person_id: who.id, asset_id: device.id },
        keyed(),
      );
      expect(again.status).toBe(201);
      const there = await a().post(
        `/v1/assets/${device.id}/checkin`,
        { checkin_location_id: elsewhere.id },
        keyed(),
      );
      expect(there.body.asset.location_id).toBe(elsewhere.id);
      const plain = await a().post(
        `/v1/assets/${device.id}/checkout`,
        { person_id: who.id },
        keyed(),
      );
      expect(plain.status).toBe(201);
      const plainBack = await a().post(`/v1/assets/${device.id}/checkin`, {}, keyed());
      expect(plainBack.body.asset.location_id).toBe(elsewhere.id);
    });

    it('AT-002 (by design): a transfer of an asset in stock hands it out, as the state table says', async () => {
      const asset = await newAsset(a(), b.categoryId);
      const who = await newPerson(a());
      const res = await a().post(`/v1/assets/${asset.id}/transfer`, { person_id: who.id }, keyed());
      expect(res.status).toBe(201);
      expect(res.body.transfer.from_assignment_id).toBeNull();
      expect(res.body.asset.current_assignment.target_id).toBe(who.id);
    });

    it('AT-006: an export with a filter the list does not know is refused, not a full export', async () => {
      const res = await a().post('/v1/exports', {
        resource: 'assets',
        filters: { statsu_id: 'x', category_id: [b.categoryId] },
      });
      expect(res.status, res.raw).toBe(422);
      expect(res.body.errors).toEqual([
        expect.objectContaining({ pointer: '/filters/statsu_id', code: 'unknown-filter' }),
      ]);
      for (const resource of ['people', 'locations']) {
        const other = await a().post('/v1/exports', { resource, filters: { nmae: 'x' } });
        expect(other.status, other.raw).toBe(422);
        expect(other.body.errors[0]).toMatchObject({ pointer: '/filters/nmae' });
      }
      // the known filters, the sort and a custom-field filter are still accepted
      const ok = await a().post('/v1/exports', {
        resource: 'assets',
        filters: { category_id: [b.categoryId], sort: 'asset_tag', q: 'x' },
      });
      expect(ok.status, ok.raw).toBe(202);
    });

    it('AT-016: a malformed path id names the parameter', async () => {
      const res = await a().get('/v1/assets/not-a-uuid');
      expect(res.status).toBe(400);
      expect(res.body.errors[0]).toMatchObject({ pointer: 'path:id' });
      expect(res.body.detail).toContain('Path parameter "id"');
    });

    it('AT-017: a duplicate tag is named as it is stored, whatever the case typed', async () => {
      const tag = unique('Tag-AB').toUpperCase();
      await newAsset(a(), b.categoryId, { asset_tag: tag });
      const res = await a().post('/v1/assets', {
        category_id: b.categoryId,
        asset_tag: tag.toLowerCase(),
      });
      expect(res.status).toBe(409);
      expect(res.body.detail).toBe(`Asset tag ${tag} is already used by another asset.`);
    });

    it('AT-013 (by design, ED-35; founder kept it 2026-12-07): two assets made by hand may share a serial number', async () => {
      const serial = unique('SN');
      await newAsset(a(), b.categoryId, { serial });
      const second = await a().post('/v1/assets', { category_id: b.categoryId, serial });
      expect(second.status).toBe(201);
    });

    it('AT-014 (founder decision 2026-12-07: warn, never block): a repair opened without moving the status leaves the asset deployable', async () => {
      const asset = await newAsset(a(), b.categoryId);
      const repair = await a().post('/v1/repairs', { asset_id: asset.id, title: 'Loose hinge' });
      expect(repair.status, repair.raw).toBe(201);
      // what the check-out dialogs read to warn: the asset's open repairs (existing list filters)
      const open = await a().get(
        `/v1/repairs?asset_id=${asset.id}&status=open,in_progress&limit=1&sort=-reported_at`,
      );
      expect(open.status, open.raw).toBe(200);
      expect(open.body.data).toEqual([
        expect.objectContaining({ id: repair.body.id, title: 'Loose hinge', status: 'open' }),
      ]);
      const who = await newPerson(a());
      const out = await a().post(`/v1/assets/${asset.id}/checkout`, { person_id: who.id }, keyed());
      expect(out.status).toBe(201);
      // with the in-repair status the check-out is refused (the A9 case of the report)
      const other = await newAsset(a(), b.categoryId);
      const moved = await a().post('/v1/repairs', {
        asset_id: other.id,
        title: 'Screen',
        set_status_id: b.status['In repair'],
      });
      expect(moved.status, moved.raw).toBe(201);
      const refused = await a().post(
        `/v1/assets/${other.id}/checkout`,
        { person_id: who.id },
        keyed(),
      );
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('asset-not-deployable');
    });

    it('AT-029 (founder decision 2026-12-07): a repair is edited and deleted by the rules of the API the web now uses', async () => {
      const asset = await newAsset(a(), b.categoryId);
      const made = await a().post('/v1/repairs', {
        asset_id: asset.id,
        title: 'Fan noise',
        set_status_id: b.status['In repair'],
      });
      expect(made.status, made.raw).toBe(201);
      const id = made.body.id as string;
      // an open repair: every field, the status after included (it moved the asset)
      const edited = await a().patch(
        `/v1/repairs/${id}`,
        {
          title: 'Fan noise (CPU fan)',
          description: 'Rattles at boot',
          reported_at: '2026-12-01T12:00:00.000Z',
          cost: { amount_minor: 4500, currency: 'EUR' },
          restore_status_id: b.status['Ready to deploy'],
        },
        ifMatch(made.headers.etag),
      );
      expect(edited.status, edited.raw).toBe(200);
      expect(edited.body).toMatchObject({
        title: 'Fan noise (CPU fan)',
        description: 'Rattles at boot',
        cost: { amount_minor: 4500, currency: 'EUR' },
        restore_status_id: b.status['Ready to deploy'],
      });
      // an open repair cannot be deleted: cancel or close it first
      const early = await a().del(`/v1/repairs/${id}`, undefined, ifMatch(edited.headers.etag));
      expect(early.status).toBe(409);
      const done = await a().post(`/v1/repairs/${id}/complete`, {}, ifMatch(edited.headers.etag));
      expect(done.status, done.raw).toBe(200);
      // a closed repair: the details and the cost stay editable, the status after does not
      const late = await a().patch(
        `/v1/repairs/${id}`,
        { cost: { amount_minor: 5000, currency: 'EUR' }, description: 'Fan replaced' },
        ifMatch(done.headers.etag),
      );
      expect(late.status, late.raw).toBe(200);
      expect(late.body.cost).toEqual({ amount_minor: 5000, currency: 'EUR' });
      const noRestore = await a().patch(
        `/v1/repairs/${id}`,
        { restore_status_id: b.status['Ready to deploy'] },
        ifMatch(late.headers.etag),
      );
      expect(noRestore.status).toBe(422);
      const reopen = await a().patch(
        `/v1/repairs/${id}`,
        { status: 'open' },
        ifMatch(late.headers.etag),
      );
      expect(reopen.status).toBe(409);
      const gone = await a().del(`/v1/repairs/${id}`, undefined, ifMatch(late.headers.etag));
      expect(gone.status, gone.raw).toBe(204);
      expect((await a().get(`/v1/repairs?asset_id=${asset.id}`)).body.data).toEqual([]);
      // both are audited; the asset's history keeps the repair's opening and closing
      const audit = await auditRows(t.tenantId, `entity_id = '${id}'`);
      expect(audit.map((r) => r.action)).toEqual(
        expect.arrayContaining(['repair.updated', 'repair.archived']),
      );
      const history = await historyOf(a(), asset.id);
      expect(JSON.stringify(history)).toContain('Fan noise');
    });

    it('AT-034 (founder decision 2026-12-07): a consumable or accessory with stock on hand is not archived', async () => {
      const cat = await a().post('/v1/categories', { name: unique('Toner'), kind: 'consumable' });
      expect(cat.status, cat.raw).toBe(201);
      const c = await a().post('/v1/consumables', {
        name: unique('Toner'),
        category_id: cat.body.id,
        initial_qty: 3,
      });
      expect(c.status, c.raw).toBe(201);
      const refused = await a().del(
        `/v1/consumables/${c.body.id}`,
        undefined,
        ifMatch(c.headers.etag),
      );
      expect(refused.status, refused.raw).toBe(409);
      expect(refused.body).toMatchObject({ code: 'stock-on-hand', qty_on_hand: 3 });
      const accCat = await a().post('/v1/categories', { name: unique('Cable'), kind: 'accessory' });
      const acc = await a().post('/v1/accessories', {
        name: unique('Cable'),
        category_id: accCat.body.id,
        qty_total: 2,
      });
      expect(acc.status, acc.raw).toBe(201);
      const accRefused = await a().del(
        `/v1/accessories/${acc.body.id}`,
        undefined,
        ifMatch(acc.headers.etag),
      );
      expect(accRefused.status).toBe(409);
      expect(accRefused.body).toMatchObject({ code: 'stock-on-hand', qty_on_hand: 2 });
    });
  },
);
