import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type ImportHarness,
  type Json,
  type TenantFixture,
  allRows,
  analyzed,
  auditRows,
  basics,
  commit,
  contractViolations,
  createTenant,
  createUser,
  csv,
  dryRun,
  newAsset,
  newPerson,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  startImportApp,
  unique,
} from './support.js';

/** M5-LIC-04 (ED-66): licence and licence seat imports, through the licence service. */
describe.skipIf(!dbEnabled)(`licence and licence seat imports (${mode})`, () => {
  const tenancy = newTenancy();
  let ih: ImportHarness;
  let t: TenantFixture;
  const admin = () => t.admin;
  const KEY = `SECRET-KEY-${unique('k').replace(/[^A-Za-z0-9]/g, '')}`;
  const PRODUCT = unique('Creative Suite');
  const SMALL = unique('Tiny Tool');

  beforeAll(async () => {
    ih = await startImportApp();
    t = await createTenant(ih.h.app, tenancy, 'implic');
  });
  afterAll(async () => {
    await ih.h.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  async function run(entity: string, body: string, create: Record<string, unknown> = {}) {
    const job = await analyzed(
      ih,
      admin(),
      t.tenantId,
      entity,
      { filename: `${entity}.csv`, body },
      create,
    );
    expect(job.state, job.error ?? '').toBe('analyzed');
    const dry = await dryRun(ih, admin(), t.tenantId, job.id);
    expect(dry.state, dry.error ?? '').toBe('dry_run_done');
    return { job, dry };
  }

  const licenceByName = async (name: string): Promise<Json> => {
    const res = await admin().get(`/v1/licenses?q=${encodeURIComponent(name)}`);
    expect(res.status, res.raw).toBe(200);
    return (res.body.data as Json[]).find((l) => l.name === name)!;
  };

  it('imports licences: the key is encrypted, revealed only by the reveal, and gone from the import rows', async () => {
    const body = csv([
      [
        'Name',
        'Product Key',
        'Seats',
        'Manufacturer',
        'Supplier',
        'Category',
        'Order Number',
        'Purchase Date',
        'Purchase Cost',
        'Expiration Date',
        'Licensed to Name',
        'Notes',
      ],
      [
        PRODUCT,
        KEY,
        '3',
        'Adobe',
        'ABC Systems',
        'Design software',
        'PO-7',
        '2026-04-01',
        '440.50',
        '2027-03-31',
        'Design team',
        'first',
      ],
      [SMALL, '', '1', '', '', '', '', '', '', '', '', ''],
      ['', 'X', '2', '', '', '', '', '', '', '', '', ''],
    ]);
    const { job, dry } = await run('license', body);
    expect(dry.counts.dry_run).toEqual({ create: 2, update: 0, skip: 0, error: 1 });
    // the row report of the dry run (import:read) shows the key cell masked, never the key
    const dryRows = await allRows(admin(), job.id);
    expect(JSON.stringify(dryRows)).not.toContain(KEY);
    expect(dryRows[0]!.source['Product Key']).toBe('[hidden]');
    expect((await admin().get(`/v1/imports/${job.id}/errors.csv`)).raw).not.toContain(KEY);
    // nothing written by the dry run
    expect((await admin().get(`/v1/licenses?q=${encodeURIComponent(PRODUCT)}`)).body.data).toEqual(
      [],
    );

    const fin = await commit(ih, admin(), t.tenantId, job.id, dry.dry_run_digest);
    expect(fin.counts.commit).toEqual({ created: 2, updated: 0, skipped: 0, error: 1 });

    const lic = await licenceByName(PRODUCT);
    expect(lic).toMatchObject({
      seats: 3,
      has_key: true,
      order_number: 'PO-7',
      expiration_date: '2027-03-31',
      licensed_to: 'Design team',
      purchase_cost: { amount_minor: 44050 },
    });
    expect(JSON.stringify(lic)).not.toContain(KEY);
    // the category was created as a licence category, the publisher as a manufacturer
    const cat = (await admin().get(`/v1/categories/${lic.category_id}`)).body;
    expect(cat).toMatchObject({ name: 'Design software', kind: 'license' });
    expect(lic.manufacturer_id).toBeTruthy();
    expect(lic.vendor_id).toBeTruthy();

    // stored encrypted (no clear text in the table), shown by the reveal
    const {
      rows: [stored],
    } = await ownerTenantSql(
      t.tenantId,
      "select encode(key_secret, 'escape') as k from app.license where id = $1",
      [lic.id],
    );
    expect(String(stored.k)).not.toContain(KEY);
    const reveal = await admin().post(`/v1/licenses/${lic.id}/reveal-key`, {});
    expect(reveal.status, reveal.raw).toBe(200);
    expect(reveal.body.key).toBe(KEY);

    // the import's copy of the rows, its row report and its error report never hold the key after the commit
    const {
      rows: [raw],
    } = await ownerTenantSql(
      t.tenantId,
      'select count(*)::int as n from app.import_row where job_id = $1 and (raw::text like $2 or mapped::text like $2)',
      [job.id, `%${KEY}%`],
    );
    expect(raw.n).toBe(0);
    const rows = await allRows(admin(), job.id);
    expect(JSON.stringify(rows)).not.toContain(KEY);
    const report = await admin().get(`/v1/imports/${job.id}/errors.csv`);
    expect(report.raw).not.toContain(KEY);
    // the audit and the events never name it either
    const audit = await auditRows(t.tenantId, `entity_id = '${lic.id}'`);
    expect(audit.map((a: Json) => a.action)).toContain('license.created');
    expect(JSON.stringify(audit)).not.toContain(KEY);
    expect(JSON.stringify(await outboxRows(t.tenantId))).not.toContain(KEY);

    // a re-import of the same file: the licences exist (matched by name, ignoring case) and are skipped
    const again = await run(
      'license',
      csv([
        ['Name', 'Seats'],
        [PRODUCT.toUpperCase(), '3'],
      ]),
    );
    expect(again.dry.counts.dry_run).toEqual({ create: 0, update: 0, skip: 1, error: 0 });
  });

  it('imports seats for people and assets; over-assignment is a row error; a re-import skips', async () => {
    const b = await basics(t);
    const anna = await newPerson(admin(), { email: `${unique('anna')}@example.com`.toLowerCase() });
    const omar = await newPerson(admin(), { email: `${unique('omar')}@example.com`.toLowerCase() });
    const tag = unique('LIC')
      .replace(/[^A-Za-z0-9-]/g, '')
      .slice(0, 30);
    const laptop = await newAsset(admin(), b.categoryId, { asset_tag: tag });
    const body = csv([
      ['Licence', 'Email', 'Asset tag', 'Note'],
      [PRODUCT, anna.body.email, '', 'Design team'],
      [PRODUCT.toLowerCase(), '', tag, ''],
      [PRODUCT, omar.body.email, '', ''],
      [SMALL, anna.body.email, '', ''],
      [SMALL, omar.body.email, '', ''],
      ['No such licence', anna.body.email, '', ''],
      [PRODUCT, anna.body.email, tag, ''],
    ]);
    const { job, dry } = await run('license_seat', body);
    // PRODUCT has 3 seats (3 rows fit), SMALL 1 (its second row is past the last seat), an unknown licence,
    // and a row naming both a person and an asset
    expect(dry.counts.dry_run).toEqual({ create: 4, update: 0, skip: 0, error: 3 });
    const dryRows = await allRows(admin(), job.id);
    const errorOf = (n: number) => (dryRows.find((r) => r.row_no === n)!.errors as Json[])[0];
    expect(errorOf(5)).toMatchObject({ code: 'no-free-seat' });
    expect(errorOf(6)).toMatchObject({ field: 'license', code: 'not-found' });
    expect(errorOf(7)).toMatchObject({ field: 'asset', code: 'invalid' });
    // nothing assigned by the dry run
    const lic = await licenceByName(PRODUCT);
    expect(lic.seats_used).toBe(0);

    const fin = await commit(ih, admin(), t.tenantId, job.id, dry.dry_run_digest);
    expect(fin.counts.commit).toEqual({ created: 4, updated: 0, skipped: 0, error: 3 });
    const after = await licenceByName(PRODUCT);
    expect(after).toMatchObject({ seats_used: 3, seats_available: 0 });
    const seats = (await admin().get(`/v1/licenses/${after.id}/seats`)).body.data as Json[];
    expect(seats.map((s) => s.person_id ?? s.asset_id).sort()).toEqual(
      [anna.id, omar.id, laptop.id].sort(),
    );
    expect(seats.find((s) => s.person_id === anna.id)!.note).toBe('Design team');
    const assigned = await auditRows(t.tenantId, `action = 'license.seat_assigned'`);
    expect(assigned.length).toBeGreaterThanOrEqual(4);

    // the same seats again: every holder has its seat already
    const again = await run(
      'license_seat',
      csv([
        ['Licence', 'Email', 'Asset tag'],
        [PRODUCT, anna.body.email, ''],
        [PRODUCT, '', tag],
      ]),
    );
    expect(again.dry.counts.dry_run).toEqual({ create: 0, update: 0, skip: 2, error: 0 });
  });

  it('a viewer cannot import licences (license:manage)', async () => {
    const viewer = await createUser(ih.h.app, t, 'viewer');
    const res = await viewer.client.post('/v1/imports', { entity_type: 'license' });
    expect(res.status).toBe(403);
  });
});
