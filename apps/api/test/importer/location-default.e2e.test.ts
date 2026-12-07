import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type ImportHarness,
  type TenantFixture,
  allRows,
  analyzed,
  contractViolations,
  createTenant,
  csv,
  dryRun,
  newLocation,
  newTenancy,
  patchImport,
  startImportApp,
} from './support.js';

/**
 * AT-036 (external test report 2026-12-04; founder decision 2026-12-07, ED-67 amendment): unknown
 * locations default to `must_exist` once the organisation has a location; its first import (no
 * location yet) keeps `create` and still builds the tree. The default is stored in the import's
 * options when it is created; a value given by the request or a template wins.
 */
describe.skipIf(!dbEnabled)(`imports: the default for unknown locations (${mode})`, () => {
  const tenancy = newTenancy();
  let ih: ImportHarness;
  let t: TenantFixture;
  const admin = () => t.admin;
  const body = csv([
    ['Serial', 'Category', 'Location'],
    ['LOC-DEF-1', 'Laptops', 'Unknown loc'],
  ]);

  beforeAll(async () => {
    ih = await startImportApp();
    t = await createTenant(ih.h.app, tenancy, 'imploc');
  });
  afterAll(async () => {
    await ih.h.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const created = async (create: Record<string, unknown> = {}) => {
    const res = await admin().post('/v1/imports', { entity_type: 'asset', ...create });
    expect(res.status, res.raw).toBe(201);
    return res.body as { id: string; options: { references: Record<string, string> } };
  };

  it('the first import of an organisation without locations creates them (the default stays create)', async () => {
    const live = await admin().get('/v1/locations?limit=1');
    expect(live.body.data).toHaveLength(0);
    const fresh = await created();
    expect(fresh.options.references.location).toBeUndefined();
    const job = await analyzed(ih, admin(), t.tenantId, 'asset', {
      filename: 'first.csv',
      body,
    });
    expect(job.options.references.location).toBeUndefined();
    const dry = await dryRun(ih, admin(), t.tenantId, job.id);
    expect(dry.counts.dry_run).toMatchObject({ create: 1, error: 0 });
    expect(dry.summary.will_create.map((w: { message: string }) => w.message)).toContain(
      'Will create location "Unknown loc"',
    );
  });

  it('once a location exists, an unknown location is an error unless the import says create', async () => {
    await newLocation(admin());
    const job = await analyzed(ih, admin(), t.tenantId, 'asset', { filename: 'later.csv', body });
    expect(job.options.references.location).toBe('must_exist');
    const dry = await dryRun(ih, admin(), t.tenantId, job.id);
    expect(dry.counts.dry_run).toMatchObject({ create: 0, error: 1 });
    const rows = await allRows(admin(), job.id);
    expect(rows[0]!.errors[0]).toMatchObject({ field: 'location', code: 'not-found' });
    // one choice away: "Create it" for locations
    const patched = await patchImport(admin(), job.id, {
      options: { references: { location: 'create' } },
    });
    expect(patched.status, patched.raw).toBe(200);
    const again = await dryRun(ih, admin(), t.tenantId, job.id);
    expect(again.counts.dry_run).toMatchObject({ create: 1, error: 0 });

    // people imports follow the same rule; a location import (it creates places) does not
    const people = await admin().post('/v1/imports', { entity_type: 'person' });
    expect(people.body.options.references.location).toBe('must_exist');
    const places = await admin().post('/v1/imports', { entity_type: 'location' });
    expect(places.body.options.references.location).toBeUndefined();
    // the Google Admin preset no longer forces create
    const google = await admin().post('/v1/imports', {
      entity_type: 'asset',
      preset_key: 'google_admin_chromeos',
    });
    expect(google.status, google.raw).toBe(201);
    expect(google.body.options.references).toMatchObject({
      location: 'must_exist',
      department: 'create',
    });
  });

  it('an explicit choice wins: on the request, and in a template (applied kind by kind)', async () => {
    expect(
      (await created({ options: { references: { location: 'create' } } })).options.references
        .location,
    ).toBe('create');

    const keep = await admin().post('/v1/import-templates', {
      name: 'Create places',
      entity_type: 'asset',
      columns: [{ header: 'Location', target: 'location' }],
      options: { references: { location: 'create' } },
    });
    expect(keep.status, keep.raw).toBe(201);
    const silent = await admin().post('/v1/import-templates', {
      name: 'Vendors only',
      entity_type: 'asset',
      columns: [{ header: 'Location', target: 'location' }],
      options: { references: { vendor: 'must_exist' } },
    });
    expect(silent.status, silent.raw).toBe(201);

    const a = await analyzed(ih, admin(), t.tenantId, 'asset', { filename: 'a.csv', body });
    const applied = await admin().post(`/v1/imports/${a.id}/apply-template`, {
      template_id: keep.body.id,
    });
    expect(applied.status, applied.raw).toBe(200);
    expect(applied.body.options.references.location).toBe('create');

    const b = await analyzed(ih, admin(), t.tenantId, 'asset', { filename: 'b.csv', body });
    const other = await admin().post(`/v1/imports/${b.id}/apply-template`, {
      template_id: silent.body.id,
    });
    expect(other.status, other.raw).toBe(200);
    expect(other.body.options.references).toMatchObject({
      location: 'must_exist',
      vendor: 'must_exist',
    });
  });
});
