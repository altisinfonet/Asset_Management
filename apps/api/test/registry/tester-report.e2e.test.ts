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
  keyed,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  startRegistryApp,
  unique,
} from '../lifecycle/support.js';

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

    it('AT-013 (by design, ED-35): two assets made by hand may share a serial number', async () => {
      const serial = unique('SN');
      await newAsset(a(), b.categoryId, { serial });
      const second = await a().post('/v1/assets', { category_id: b.categoryId, serial });
      expect(second.status).toBe(201);
    });

    it('AT-014 (by design, 0.2.3): a repair opened without moving the status leaves the asset deployable', async () => {
      const asset = await newAsset(a(), b.categoryId);
      const repair = await a().post('/v1/repairs', { asset_id: asset.id, title: 'Loose hinge' });
      expect(repair.status, repair.raw).toBe(201);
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
  },
);
