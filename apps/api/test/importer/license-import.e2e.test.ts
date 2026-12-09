import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type Client,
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
  newLocation,
  newPerson,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  patchImport,
  startImportApp,
  unique,
} from './support.js';
import { createScopedUser, createUserWith } from '../scoping/support.js';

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

  describe('the key never leaves an import (ED-66; the 0.5.1 checklist run, AUDIT B.64)', () => {
    const suffix = unique('s').replace(/[^A-Za-z0-9]/g, '');
    const K1 = `DEMO-TEST-KEY-${suffix}`;
    const K2 = `DEMO-TEST-SERIAL-${suffix}`;

    /** Every import response a caller can get, as text (status codes ignored: a 403 / 404 says nothing). */
    async function everything(c: Client, job: Json): Promise<string> {
      const parts: string[] = [];
      const get = async (path: string) => {
        const res = await c.get(path);
        parts.push(`${path} ${res.status} ${res.raw}`);
        return res;
      };
      await get(`/v1/imports/${job.id}`);
      await get('/v1/imports?limit=100');
      await get(`/v1/imports/${job.id}/rows?limit=200`);
      await get(`/v1/imports/${job.id}/rows?limit=200&phase=dry_run`);
      await get(`/v1/imports/${job.id}/errors.csv`);
      for (const field of ['category', 'manufacturer', 'vendor'])
        await get(`/v1/imports/${job.id}/values?field=${field}`);
      return parts.join('\n');
    }

    /** A signed file link without its expiry and signature: the file, type and name it serves. */
    function linkTarget(url: string | null): unknown {
      if (url === null) return null;
      const token = url.slice(url.lastIndexOf('/') + 1).split('.')[0]!;
      const { exp: _exp, ...target } = JSON.parse(
        Buffer.from(token, 'base64url').toString('utf8'),
      ) as Json;
      return { path: url.slice(0, url.lastIndexOf('/')), ...target };
    }

    /** The download URL of the uploaded file, as this caller gets it (null: none, undefined: not visible). */
    async function fileUrl(c: Client, job: Json): Promise<string | null | undefined> {
      const one = await c.get(`/v1/attachments/${job.file_attachment_id}`);
      const list = await c.get(`/v1/attachments?entity_type=import_job&entity_id=${job.id}`);
      if (one.status !== 200) {
        expect([403, 404]).toContain(one.status);
        return undefined;
      }
      expect(list.status, list.raw).toBe(200);
      // the two answers sign their links a moment apart, so a second boundary between them changes `exp` (and the
      // signature): compare what the links point to, not when they expire
      expect(linkTarget(list.body.data[0]?.download_url ?? null)).toEqual(
        linkTarget(one.body.download_url ?? null),
      );
      return one.body.download_url ?? null;
    }

    it('no role sees the key in any import response, before or after the commit; the file only with license:reveal', async () => {
      // an importer who may manage licences but not show keys (a custom role, org-wide)
      const roleId = crypto.randomUUID();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.role (id, tenant_id, key, name, permissions, is_builtin)
         values ($1, $2, $3, 'Licence importer', $4, false)`,
        [
          roleId,
          t.tenantId,
          `lic_importer_${suffix}`.toLowerCase(),
          [
            'import:read',
            'import:run',
            'license:read',
            'license:manage',
            'catalog:read',
            'catalog:manage',
            'attachment:read',
            'attachment:write',
          ],
        ],
      );
      const importer = await createUserWith(ih.h.app, t, [{ role_id: roleId }], 'licimp');
      const manager = await createUser(ih.h.app, t, 'asset_manager', 'licmgr');
      const viewer = await createUser(ih.h.app, t, 'viewer', 'licviewer');
      const tech = await createUser(ih.h.app, t, 'technician', 'lictech');
      const site = await newLocation(admin(), { name: unique('Lic site') });
      const scoped = await createScopedUser(ih.h.app, t, 'asset_manager', [site.id], 'licscoped');
      const everyone: Array<[string, Client]> = [
        ['admin', admin()],
        ['importer', importer.client],
        ['manager', manager.client],
        ['viewer', viewer.client],
        ['technician', tech.client],
        ['scoped', scoped.client],
      ];
      // a site-limited asset manager cannot start a licence import at all (license:manage is org-only)
      expect((await scoped.client.post('/v1/imports', { entity_type: 'license' })).status).toBe(
        403,
      );

      const P1 = unique('Office Suite');
      const P2 = unique('Chat Pro');
      const body = csv([
        ['Product', 'Seats', 'Product Key', 'Expiration Date', 'Serial key'],
        [P1, '25', K1, '2027-06-30', K2],
        [P2, '10', '', '', ''],
        ['', '1', K1, '', K2], // no product: an error row, in the error report
      ]);
      const job = await analyzed(ih, importer.client, t.tenantId, 'license', {
        filename: 'licences.csv',
        body,
      });
      expect(job.state, job.error ?? '').toBe('analyzed');
      // Match columns: the key columns' examples and the first rows show [hidden], to the uploader too
      const keyCol = (job.profile as Json[]).find((c) => c.header === 'Product Key')!;
      expect(keyCol.samples).toContain('[hidden]');
      expect((job.profile as Json[]).find((c) => c.header === 'Serial key')!.samples).toContain(
        '[hidden]',
      );
      expect((job.samples as string[][])[0]).toEqual([
        P1,
        '25',
        '[hidden]',
        '2027-06-30',
        '[hidden]',
      ]);
      expect(JSON.stringify(job)).not.toContain(K1);
      for (const [who, c] of everyone) {
        const text = await everything(c, job);
        expect(text, who).not.toContain(K1);
        expect(text, who).not.toContain(K2);
      }
      // stored masked from the analysis on (the rows keep the cells until the commit)
      const stored = async () =>
        (
          await ownerTenantSql(
            t.tenantId,
            "select coalesce(profile::text, '') || coalesce(samples::text, '') as t from app.import_job where id = $1",
            [job.id],
          )
        ).rows[0].t as string;
      expect(await stored()).not.toContain(K1);

      const dry = await dryRun(ih, importer.client, t.tenantId, job.id);
      expect(dry.counts.dry_run).toEqual({ create: 2, update: 0, skip: 0, error: 1 });
      for (const [who, c] of everyone) {
        const text = await everything(c, job);
        expect(text, who).not.toContain(K1);
        expect(text, who).not.toContain(K2);
      }
      expect((await importer.client.get(`/v1/imports/${job.id}/errors.csv`)).raw).toContain(
        '[hidden]',
      );

      // the uploaded file: only those who may reveal keys get its download URL
      expect(await fileUrl(admin(), job)).toEqual(expect.any(String));
      expect(await fileUrl(manager.client, job)).toEqual(expect.any(String));
      expect(await fileUrl(importer.client, job)).toBeNull();
      expect(await fileUrl(viewer.client, job)).toBeNull();
      expect(await fileUrl(tech.client, job)).toBeNull();
      expect(await fileUrl(scoped.client, job)).toBeUndefined();

      const fin = await commit(ih, importer.client, t.tenantId, job.id, dry.dry_run_digest);
      expect(fin.counts.commit).toEqual({ created: 2, updated: 0, skipped: 0, error: 1 });
      for (const [who, c] of everyone) {
        const text = await everything(c, job);
        expect(text, who).not.toContain(K1);
        expect(text, who).not.toContain(K2);
      }
      // nothing of the keys is left in the import's own tables
      expect(await stored()).not.toContain(K1);
      const {
        rows: [left],
      } = await ownerTenantSql(
        t.tenantId,
        'select count(*)::int as n from app.import_row where job_id = $1 and (raw::text like $2 or raw::text like $3 or mapped::text like $2)',
        [job.id, `%${K1}%`, `%${K2}%`],
      );
      expect(left.n).toBe(0);
      // the key went where it belongs: revealed by those allowed to
      const lic = await licenceByName(P1);
      expect((await admin().post(`/v1/licenses/${lic.id}/reveal-key`, {})).body.key).toBe(K1);
      expect((await importer.client.post(`/v1/licenses/${lic.id}/reveal-key`, {})).status).toBe(
        403,
      );
    });

    it('a cancelled licence import forgets the key in its stored samples at once', async () => {
      const job = await analyzed(ih, admin(), t.tenantId, 'license', {
        filename: 'cancel.csv',
        body: csv([
          ['Product', 'Seats', 'Code'],
          [unique('Cancelled'), '2', K1],
        ]),
      });
      expect(job.state, job.error ?? '').toBe('analyzed');
      // a column mapped to the key by hand whose header names no key: masked too
      const remapped = await patchImport(admin(), job.id, {
        mapping: {
          columns: [
            { index: 0, target: 'name' },
            { index: 1, target: 'seats' },
            { index: 2, target: 'key' },
          ],
        },
      });
      expect(remapped.status, remapped.raw).toBe(200);
      expect(remapped.raw).not.toContain(K1);
      expect(remapped.raw).toContain('[hidden]');
      const cancelled = await admin().post(`/v1/imports/${job.id}/cancel`, {});
      expect(cancelled.status, cancelled.raw).toBe(200);
      expect(cancelled.raw).not.toContain(K1);
      const {
        rows: [row],
      } = await ownerTenantSql(
        t.tenantId,
        'select profile::text as p, samples::text as s from app.import_job where id = $1',
        [job.id],
      );
      expect(`${row.p}${row.s}`).not.toContain(K1);
      expect(String(row.s)).toContain('[hidden]');
    });
  });

  it('a viewer cannot import licences (license:manage)', async () => {
    const viewer = await createUser(ih.h.app, t, 'viewer');
    const res = await viewer.client.post('/v1/imports', { entity_type: 'license' });
    expect(res.status).toBe(403);
  });
});
