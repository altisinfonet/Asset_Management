import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contractViolations } from '../support/contract-observer.js';
import { dbEnabled } from '../auth/support.js';
import {
  type App,
  type TenantFixture,
  type UserFixture,
  auditRows,
  createTenant,
  createUser,
  newTenancy,
  startRegistryApp,
  unique,
} from './support.js';

/**
 * ED-43: categories of every kind are managed on one screen, so the API must give the web what it needs:
 * a kind chosen on create and fixed afterwards, an archive guard that counts the records of the
 * category's own kind, and `POST /v1/categories/{id}/restore`.
 */
describe.skipIf(!dbEnabled)('categories of every kind and restore (ED-43)', () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let viewer: UserFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'catkinds');
    other = await createTenant(app, tenancy, 'catkindsb');
    viewer = await createUser(app, t, 'viewer');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const etagOf = async (id: string) =>
    String((await t.admin.get(`/v1/categories/${id}`)).headers.etag);
  const archive = async (id: string) =>
    t.admin.del(`/v1/categories/${id}`, undefined, { headers: { 'if-match': await etagOf(id) } });
  const restore = async (id: string, etag?: string) =>
    t.admin.post(`/v1/categories/${id}/restore`, undefined, {
      headers: { 'if-match': etag ?? (await etagOf(id)) },
    });

  it('an accessory category is created, listed by kind, never offered to assets, and its kind is fixed', async () => {
    const name = unique('Cables');
    const created = await t.admin.post('/v1/categories', { name, kind: 'accessory' });
    expect(created.status, created.raw).toBe(201);
    expect(created.body.kind).toBe('accessory');

    const accessories = await t.admin.get('/v1/categories?kind=accessory&limit=200');
    expect(accessories.body.data.map((c: { id: string }) => c.id)).toContain(created.body.id);
    const assets = await t.admin.get('/v1/categories?kind=asset&limit=200');
    expect(assets.body.data.map((c: { id: string }) => c.id)).not.toContain(created.body.id);

    // an asset cannot use it
    const asset = await t.admin.post('/v1/assets', { category_id: created.body.id, name: 'x' });
    expect(asset.status).toBe(422);
    // the kind is fixed
    const patch = await t.admin.patch(
      `/v1/categories/${created.body.id}`,
      { kind: 'consumable' },
      { headers: { 'if-match': String(created.headers.etag) } },
    );
    expect(patch.status).toBe(422);
    expect(JSON.stringify(patch.body)).toContain('/kind');
    // the same name may exist once per kind
    const consumable = await t.admin.post('/v1/categories', { name, kind: 'consumable' });
    expect(consumable.status, consumable.raw).toBe(201);
    const twice = await t.admin.post('/v1/categories', { name, kind: 'accessory' });
    expect(twice.status).toBe(409);
  });

  it('the archive guard of an accessory category counts its accessories', async () => {
    const category = (
      await t.admin.post('/v1/categories', { name: unique('Docks'), kind: 'accessory' })
    ).body;
    const item = await t.admin.post('/v1/accessories', {
      name: unique('USB-C dock'),
      category_id: category.id,
      qty_total: 3,
    });
    expect(item.status, item.raw).toBe(201);
    const refused = await archive(category.id);
    expect(refused.status).toBe(409);
    expect(refused.body.detail).toContain('accessories: 1');
    expect(refused.body.usage).toMatchObject({ assets: 0, accessories: 1 });
  });

  it('restore takes an archived category of any kind back; refused when live, stale or a name clash', async () => {
    const name = unique('Toner');
    const category = (await t.admin.post('/v1/categories', { name, kind: 'consumable' })).body;
    // not archived yet
    const live = await restore(category.id);
    expect(live.status).toBe(409);

    expect((await archive(category.id)).status).toBe(204);
    const archivedEtag = await etagOf(category.id);
    // no If-Match, a stale one
    expect((await t.admin.post(`/v1/categories/${category.id}/restore`, undefined)).status).toBe(
      428,
    );
    expect((await restore(category.id, 'W/"1"')).status).toBe(412);
    // a viewer may not
    expect(
      (
        await viewer.client.post(`/v1/categories/${category.id}/restore`, undefined, {
          headers: { 'if-match': archivedEtag },
        })
      ).status,
    ).toBe(403);
    // another tenant cannot see it
    expect(
      (
        await other.admin.post(`/v1/categories/${category.id}/restore`, undefined, {
          headers: { 'if-match': '*' },
        })
      ).status,
    ).toBe(404);

    const back = await restore(category.id, archivedEtag);
    expect(back.status, back.raw).toBe(200);
    expect(back.body).toMatchObject({ id: category.id, kind: 'consumable', archived_at: null });
    expect(back.headers.etag).toBeTruthy();
    expect(back.headers.etag).not.toBe(archivedEtag);
    const usable = await t.admin.post('/v1/consumables', {
      name: unique('Toner black'),
      category_id: category.id,
    });
    expect(usable.status, usable.raw).toBe(201);
    const audit = await auditRows(
      t.tenantId,
      `entity_id = '${category.id}' and action = 'category.restored'`,
    );
    expect(audit).toHaveLength(1);

    // a live category of the same kind took the name meanwhile: 409 duplicate at /name
    const clash = (
      await t.admin.post('/v1/categories', { name: unique('Paper'), kind: 'consumable' })
    ).body;
    expect((await archive(clash.id)).status).toBe(204);
    const taken = await t.admin.post('/v1/categories', { name: clash.name, kind: 'consumable' });
    expect(taken.status).toBe(201);
    const dup = await restore(clash.id);
    expect(dup.status).toBe(409);
    expect(dup.body.errors?.[0]).toMatchObject({ pointer: '/name', code: 'duplicate' });

    // unknown id
    expect(
      (
        await t.admin.post(`/v1/categories/${crypto.randomUUID()}/restore`, undefined, {
          headers: { 'if-match': '*' },
        })
      ).status,
    ).toBe(404);
  });
});
