import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type ImportHarness,
  type Json,
  type TenantFixture,
  basics,
  contractViolations,
  createTenant,
  ifMatch,
  newAsset,
  newTenancy,
  startImportApp,
  unique,
} from '../importer/support.js';
import { createScopedUser } from '../scoping/support.js';

/**
 * 0.8.6 (AUDIT B.127): an organisation's main site (head office). At most one location of an organisation carries
 * `is_main_site` (the partial unique index of migration 0960); setting it moves the mark; `main_site=true` answers it
 * (what the web form and the phone app preselect for a new asset; the API never fills a location in); archiving it
 * clears it; another organisation neither sees nor sets it; a location-scoped user cannot move it.
 */
describe.skipIf(!dbEnabled)(`locations: the main site (${mode})`, () => {
  const tenancy = newTenancy();
  let ih: ImportHarness;
  let t: TenantFixture;
  let other: TenantFixture;
  let categoryId: string;
  const admin = () => t.admin;
  const marker = unique('main');

  const create = async (client: TenantFixture['admin'], body: Json) => {
    const res = await client.post('/v1/locations', { kind: 'site', ...body });
    expect(res.status, res.raw).toBe(201);
    return res as { body: Json; headers: Record<string, string> };
  };
  const mainSites = async (client: TenantFixture['admin']) => {
    const res = await client.get('/v1/locations?main_site=true&archived=include');
    expect(res.status, res.raw).toBe(200);
    return (res.body.data as Json[]).map((l) => l.id as string);
  };
  const setMain = (
    client: TenantFixture['admin'],
    id: string,
    value: boolean,
    etag: string | undefined = '*',
  ) => client.patch(`/v1/locations/${id}`, { is_main_site: value }, ifMatch(etag));

  beforeAll(async () => {
    ih = await startImportApp();
    t = await createTenant(ih.h.app, tenancy, 'mainsite');
    other = await createTenant(ih.h.app, tenancy, 'mainother');
    categoryId = (await basics(t)).categoryId;
  });
  afterAll(async () => {
    await ih.h.app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('a new location is not the main site; the organisation has none at first', async () => {
    const plain = await create(admin(), { name: `${marker} plain` });
    expect(plain.body.is_main_site).toBe(false);
    expect(await mainSites(admin())).toEqual([]);
  });

  it('only one main site: setting another moves the mark (both audited), and the filter answers it', async () => {
    const hq = await create(admin(), { name: `${marker} HQ`, is_main_site: true });
    expect(hq.body.is_main_site).toBe(true);
    expect(await mainSites(admin())).toEqual([hq.body.id]);

    const branch = await create(admin(), { name: `${marker} Branch` });
    const moved = await setMain(admin(), branch.body.id, true, branch.headers.etag);
    expect(moved.status, moved.raw).toBe(200);
    expect(moved.body.is_main_site).toBe(true);
    expect(await mainSites(admin())).toEqual([branch.body.id]);

    // the previous main site lost the mark, with a new version and its own audit entry
    const before = await admin().get(`/v1/locations/${hq.body.id}`);
    expect(before.body.is_main_site).toBe(false);
    expect(before.headers.etag).not.toBe(hq.headers.etag);
    const audit = await admin().get(
      `/v1/audit-log?entity_type=location&entity_id=${hq.body.id}&action=location.updated`,
    );
    expect(audit.status, audit.raw).toBe(200);
    expect(audit.body.data.length).toBeGreaterThanOrEqual(1);

    // `main_site=false` lists every other location
    const others = await admin().get('/v1/locations?main_site=false&limit=200');
    expect((others.body.data as Json[]).map((l) => l.id)).not.toContain(branch.body.id);
    expect((others.body.data as Json[]).map((l) => l.id)).toContain(hq.body.id);

    // a new asset may then be placed there by the client; the API never fills a location in itself
    const asset = await newAsset(admin(), categoryId, { name: `${marker} laptop` });
    const where = (a: Json) => (a.location as Json | null | undefined)?.id ?? a.location_id ?? null;
    expect(where(asset.body)).toBeNull();
    const placed = await newAsset(admin(), categoryId, {
      name: `${marker} laptop 2`,
      location_id: branch.body.id,
    });
    expect(where(placed.body)).toBe(branch.body.id);

    // clearing leaves the organisation without one
    const cleared = await setMain(admin(), branch.body.id, false);
    expect(cleared.status, cleared.raw).toBe(200);
    expect(await mainSites(admin())).toEqual([]);
    // setting it back on an unchanged value twice is a no-op the second time
    expect((await setMain(admin(), branch.body.id, true)).status).toBe(200);
    const again = await setMain(admin(), branch.body.id, true);
    expect(again.status).toBe(200);
    expect(await mainSites(admin())).toEqual([branch.body.id]);
  });

  it('the database refuses a second main site and an archived one, whatever the code does', async () => {
    const [current] = await mainSites(admin());
    expect(current).toBeDefined();
    const loose = await create(admin(), { name: `${marker} loose` });
    // straight SQL as the runtime role, inside the tenant's RLS context
    await expect(
      ih.runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        (
          tx as unknown as { $executeRawUnsafe: (q: string, ...v: unknown[]) => Promise<number> }
        ).$executeRawUnsafe(
          'update app.location set is_main_site = true where id = $1::uuid',
          loose.body.id,
        ),
      ),
    ).rejects.toThrow(/location_one_main_site_uq|unique/i);
    await expect(
      ih.runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        (
          tx as unknown as { $executeRawUnsafe: (q: string, ...v: unknown[]) => Promise<number> }
        ).$executeRawUnsafe(
          'update app.location set archived_at = now() where id = $1::uuid',
          current,
        ),
      ),
    ).rejects.toThrow(/location_main_site_live|check/i);
  });

  it('archiving the main site clears the mark: the organisation has none until another is chosen', async () => {
    const hq = await create(admin(), { name: `${marker} closing`, is_main_site: true });
    expect(await mainSites(admin())).toEqual([hq.body.id]);
    const archived = await admin().del(
      `/v1/locations/${hq.body.id}`,
      undefined,
      ifMatch(hq.headers.etag),
    );
    expect(archived.status, archived.raw).toBe(204);
    expect(await mainSites(admin())).toEqual([]);
    const gone = await admin().get(`/v1/locations/${hq.body.id}`);
    expect(gone.body.is_main_site).toBe(false);
    expect(gone.body.archived_at).not.toBeNull();
    // an archived location cannot be made the main site (it is not found for updates)
    expect((await setMain(admin(), hq.body.id, true)).status).toBe(404);
  });

  it('another organisation neither sees nor sets it, and has its own', async () => {
    const mine = await create(admin(), { name: `${marker} mine`, is_main_site: true });
    expect(await mainSites(other.admin)).toEqual([]);
    expect((await other.admin.get(`/v1/locations/${mine.body.id}`)).status).toBe(404);
    expect((await setMain(other.admin, mine.body.id, false)).status).toBe(404);
    // its own main site does not touch ours (one per organisation, not one overall)
    const theirs = await create(other.admin, { name: `${marker} theirs`, is_main_site: true });
    expect(await mainSites(other.admin)).toEqual([theirs.body.id]);
    expect(await mainSites(admin())).toEqual([mine.body.id]);
  });

  it('a location-scoped user cannot move the organisation-wide mark (403) but sees it inside the scope', async () => {
    const [current] = await mainSites(admin());
    const inside = await create(admin(), { name: `${marker} scoped site` });
    const locAdmin = await createScopedUser(
      ih.h.app,
      t,
      'tenant_admin',
      [inside.body.id],
      'msadmin',
    );
    const refused = await setMain(locAdmin.client, inside.body.id, true);
    expect(refused.status, refused.raw).toBe(403);
    const child = await locAdmin.client.post('/v1/locations', {
      name: `${marker} scoped room`,
      parent_id: inside.body.id,
      is_main_site: true,
    });
    expect(child.status, child.raw).toBe(403);
    // the main site is outside the scope: the filter answers nothing (not a leak)
    expect(await mainSites(locAdmin.client)).toEqual([]);
    expect(await mainSites(admin())).toEqual([current]);
  });
});
