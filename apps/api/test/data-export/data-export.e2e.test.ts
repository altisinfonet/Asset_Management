import 'reflect-metadata';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXPORTED_TABLES, NOT_EXPORTED, SECRET_COLUMN } from '../../src/data-export/index.js';
import { allQueues, JobHandlerRegistry } from '../../src/jobs/index.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { Client, dbEnabled, ownerSql, testPorts } from '../auth/support.js';
import { fetchUrl, uploadFile } from '../files/support.js';
import {
  type ImportHarness,
  type Json,
  analyzed,
  commit,
  dryRun,
  mappingOf,
  patchImport,
  startImportApp,
} from '../importer/support.js';
import { keyed } from '../lifecycle/support.js';
import {
  type TenantFixture,
  auditRows,
  createTenant,
  createUser,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  unique,
} from '../registry/support.js';
import { createScopedUser } from '../scoping/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { csvObjects, runExportJob, runSweep, unzip } from './support.js';

/**
 * M4-SHA-02 (ED-63): the full data export of an organisation. Run directly and through PgBouncer like every e2e
 * suite. Organisation A holds a bit of everything (catalogue, a location tree, people, assets with a custom field,
 * a check-out, a file); B is another organisation whose rows must never appear in A's archive; the round trip
 * imports A's `import/*.csv` into a fresh organisation C through the M2 importers and exports C again.
 */
describe.skipIf(!dbEnabled)(`full data export (${mode})`, () => {
  const tenancy = newTenancy();
  let ih: ImportHarness;
  let A: TenantFixture;
  let B: TenantFixture;
  const MARKER = `ZZ-OTHER-ORG-${unique('m')}`;
  const LICENSE_KEY = `LICKEY-${unique('k')}-SECRET9`;
  const FILE_BYTES = Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n% ${unique('w')}\n%%EOF\n`,
  );
  let fileId = '';
  let archive: Map<string, Buffer>;
  let exportA: Json;

  const h = () => ih.h;
  const request = async (client: Client) => {
    const res = await client.post('/v1/data-exports', {});
    expect(res.status, res.raw).toBe(202);
    return res.body as Json;
  };
  const relay = (tenantId: string) =>
    new OutboxRelay({
      tenancy: h().app.get(TenancyService, { strict: false }),
      tenants: async () => [{ tenantId }],
      subscribers: h().app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    }).runOnce();
  /** Downloads the archive of a succeeded export through its signed link. */
  const download = async (client: Client, id: string) => {
    const link = await client.post(`/v1/data-exports/${id}/download`, {});
    expect(link.status, link.raw).toBe(200);
    const res = await fetchUrl(h(), link.body.url as string);
    expect(res.status).toBe(200);
    return { link: link.body as Json, zip: res.body };
  };
  const exportAndDownload = async (t: TenantFixture) => {
    const created = await request(t.admin);
    await runExportJob(h(), t.tenantId, created.id as string);
    const got = await t.admin.get(`/v1/data-exports/${created.id}`);
    expect(got.body.status, JSON.stringify(got.body)).toBe('succeeded');
    const { zip } = await download(t.admin, created.id as string);
    return { meta: got.body as Json, files: await unzip(zip), zip };
  };

  /** Row counts of every exported table of a tenant, read as the owner under the tenant context. */
  const tableCounts = async (tenantId: string) => {
    const out: Record<string, number> = {};
    for (const t of EXPORTED_TABLES) {
      const where = t.window
        ? `where ${t.window.column} >= now() - interval '${t.window.days} days'`
        : '';
      const res = await ownerTenantSql(
        tenantId,
        `select count(*)::int as n from app.${t.table} ${where}`,
      );
      out[t.file] = (res.rows[0] as { n: number }).n;
    }
    return out;
  };

  beforeAll(async () => {
    ih = await startImportApp();
    A = await createTenant(h().app, tenancy, 'dxa');
    B = await createTenant(h().app, tenancy, 'dxb');

    // ---- A: a bit of everything
    const a = A.admin;
    const field = await a.post('/v1/custom-fields', {
      key: 'tier',
      label: 'Tier',
      data_type: 'text',
    });
    expect(field.status, field.raw).toBe(201);
    const cat = await a.post('/v1/categories', { name: 'Field laptops', tag_prefix: 'FLD-' });
    expect(cat.status, cat.raw).toBe(201);
    const category = cat.body;
    const maker = (await a.post('/v1/manufacturers', { name: 'Dellux' })).body;
    const model = (
      await a.post('/v1/models', {
        category_id: category.id,
        manufacturer_id: maker.id,
        name: 'Latitude 5440',
        model_number: 'L5440',
      })
    ).body;
    const vendor = (await a.post('/v1/vendors', { name: 'CDW Direct' })).body;
    const dept = await a.post('/v1/departments', { name: 'Field finance', code: 'FFIN' });
    expect(dept.status, dept.raw).toBe(201);
    const hq = (await a.post('/v1/locations', { name: 'HQ', kind: 'site' })).body;
    const building = (
      await a.post('/v1/locations', { name: 'Building 2', kind: 'building', parent_id: hq.id })
    ).body;
    const room = (
      await a.post('/v1/locations', { name: 'Room 14', kind: 'room', parent_id: building.id })
    ).body;
    const ada = await a.post('/v1/people', {
      display_name: 'Ada Lovelace',
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: `ada-${unique('p')}@example.com`,
      employee_ref: unique('E'),
      department_id: dept.body.id,
      job_title: 'Analyst',
      location_id: room.id,
    });
    expect(ada.status, ada.raw).toBe(201);
    const grace = await a.post('/v1/people', { display_name: 'Grace Hopper', kind: 'contractor' });
    expect(grace.status, grace.raw).toBe(201);
    const laptop = await a.post('/v1/assets', {
      category_id: category.id,
      model_id: model.id,
      vendor_id: vendor.id,
      location_id: room.id,
      department_id: dept.body.id,
      name: 'Laptop, 14"',
      serial: unique('SN'),
      purchase_date: '2025-03-07',
      purchase_cost: { amount_minor: 123456, currency: 'EUR' },
      order_number: 'PO-42',
      warranty_end: '2028-03-07',
      notes: 'line one\nline two',
      custom_data: { tier: 'gold' },
    });
    expect(laptop.status, laptop.raw).toBe(201);
    const out = await a.post(
      `/v1/assets/${laptop.body.id}/checkout`,
      { person_id: ada.body.id },
      keyed(String(laptop.headers.etag)),
    );
    expect(out.status, out.raw).toBe(201);
    const plain = await a.post('/v1/assets', {
      category_id: category.id,
      name: '=HYPERLINK("http://evil","x")',
      location_id: building.id,
    });
    expect(plain.status, plain.raw).toBe(201);
    const gone = await a.post('/v1/assets', { category_id: category.id, name: 'Archived one' });
    await ownerTenantSql(A.tenantId, 'update app.asset set archived_at = now() where id = $1', [
      gone.body.id,
    ]);
    const up = await uploadFile(
      h(),
      a,
      A.tenantId,
      { entity_type: 'asset', entity_id: laptop.body.id as string },
      { filename: 'warranty card.pdf', content_type: 'application/pdf', body: FILE_BYTES },
    );
    await ownerTenantSql(
      A.tenantId,
      "update app.attachment set scan_status = 'clean', scanned_at = now() where id = $1",
      [up.id],
    );
    fileId = up.id;
    // [M5-LIC] a licence with a key and a seat: the licence and the seat are exported, the key never is (ED-66)
    const lic = await a.post('/v1/licenses', {
      name: 'Office suite',
      seats: 3,
      key: LICENSE_KEY,
      vendor_id: vendor.id,
      expiration_date: '2027-06-30',
    });
    expect(lic.status, lic.raw).toBe(201);
    const seat = await a.post(
      `/v1/licenses/${lic.body.id}/seats`,
      { person_id: ada.body.id },
      keyed(),
    );
    expect(seat.status, seat.raw).toBe(201);

    // ---- B: another organisation with recognisable rows
    await B.admin.post('/v1/people', {
      display_name: MARKER,
      email: `${MARKER.toLowerCase()}@example.com`,
    });
    const bCat = (await B.admin.post('/v1/categories', { name: MARKER, tag_prefix: 'ZZ-' })).body;
    await B.admin.post('/v1/assets', { category_id: bCat.id, name: MARKER });
  });
  afterAll(async () => {
    await ih.h.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('the worker has handlers for both queues, declared in the catalogue and the scheduler', () => {
    const registry = h().app.get(JobHandlerRegistry, { strict: false });
    for (const queue of ['data_export.run', 'data_export.sweep']) {
      expect(registry.get(queue), queue).toMatchObject({ tenantScoped: true, runsIn: 'worker' });
      expect(allQueues().map((q) => q.name)).toContain(queue);
    }
  });

  describe('who may ask', () => {
    it('only an organisation-wide administrator: every other role 403, a location administrator 403, an API key 403', async () => {
      const first = await request(A.admin);
      // nothing of it is visible to anyone else
      for (const role of ['asset_manager', 'technician', 'auditor', 'viewer']) {
        const user = await createUser(h().app, A, role);
        expect((await user.client.post('/v1/data-exports', {})).status, role).toBe(403);
        expect((await user.client.get('/v1/data-exports')).status, role).toBe(403);
        expect((await user.client.get(`/v1/data-exports/${first.id}`)).status, role).toBe(403);
        expect(
          (await user.client.post(`/v1/data-exports/${first.id}/download`, {})).status,
          role,
        ).toBe(403);
      }
      const loc = await A.admin.post('/v1/locations', { name: unique('Scoped site') });
      const scoped = await createScopedUser(h().app, A, 'tenant_admin', [loc.body.id as string]);
      expect((await scoped.client.post('/v1/data-exports', {})).status).toBe(403);
      expect((await scoped.client.get('/v1/data-exports')).status).toBe(403);
      expect((await scoped.client.get(`/v1/data-exports/${first.id}`)).status).toBe(403);
      expect((await scoped.client.post(`/v1/data-exports/${first.id}/download`, {})).status).toBe(
        403,
      );
      // an API key, even one scoped to organisation:manage, never asks for everything
      const key = await A.admin.post('/v1/api-keys', {
        name: 'export',
        scopes: ['organisation:manage'],
      });
      expect(key.status, key.raw).toBe(201);
      const bearer = {
        headers: { authorization: `Bearer ${key.body.secret}` },
        cookie: false,
        csrf: false,
      } as const;
      const viaKey = await new Client(h().app).post('/v1/data-exports', {}, bearer);
      expect(viaKey.status, viaKey.raw).toBe(403);
      // one at a time per organisation
      const second = await A.admin.post('/v1/data-exports', {});
      expect(second.status).toBe(409);
      // run the first so the organisation can ask again
      await runExportJob(h(), A.tenantId, first.id as string);
      // ...and the key never reads the history or gets a link to the finished archive (SR-02, ED-65)
      const viaKeyClient = new Client(h().app);
      expect((await viaKeyClient.get('/v1/data-exports', bearer)).status).toBe(403);
      expect((await viaKeyClient.get(`/v1/data-exports/${first.id}`, bearer)).status).toBe(403);
      const link = await viaKeyClient.post(`/v1/data-exports/${first.id}/download`, {}, bearer);
      expect(link.status, link.raw).toBe(403);
      expect(link.body.url).toBeUndefined();
    });

    it('another organisation sees nothing: 404 on the id and the link, an empty history', async () => {
      const list = await A.admin.get('/v1/data-exports');
      const id = list.body.data[0].id as string;
      expect((await B.admin.get(`/v1/data-exports/${id}`)).status).toBe(404);
      expect((await B.admin.post(`/v1/data-exports/${id}/download`, {})).status).toBe(404);
      const theirs = await B.admin.get('/v1/data-exports');
      expect(theirs.status).toBe(200);
      expect(theirs.body.data).toEqual([]);
    });
  });

  describe('the export', () => {
    it('is queued (ids only), run by the worker, audited and announced with a notification and an email', async () => {
      const created = await request(A.admin);
      expect(created).toMatchObject({
        status: 'queued',
        progress: 0,
        size_bytes: null,
        counts: {},
      });
      const jobs = h().jobs.jobs.filter(
        (j) => j.name === 'data_export.run' && j.payload.exportId === created.id,
      );
      expect(jobs).toHaveLength(1);
      expect(Object.keys(jobs[0]!.payload).sort()).toEqual(['exportId', 'tenantId']);
      expect((await A.admin.post(`/v1/data-exports/${created.id}/download`, {})).status).toBe(409);

      const expected = await tableCounts(A.tenantId);
      await runExportJob(h(), A.tenantId, created.id as string);
      const done = (await A.admin.get(`/v1/data-exports/${created.id}`)).body as Json;
      expect(done).toMatchObject({
        status: 'succeeded',
        progress: 100,
        phase: null,
        file_count: 1,
        filename: expect.stringMatching(/^data-export-\d{4}-\d{2}-\d{2}\.zip$/),
        requested_by_name: 'Admin dxa',
      });
      expect(done.counts).toEqual({ ...expected, files: 1 });
      exportA = done;

      const { link, zip } = await download(A.admin, created.id as string);
      expect(zip.length).toBe(done.size_bytes);
      archive = await unzip(zip);
      // the link is short-lived: the configured download TTL (2 minutes by default)
      const ttl = (new Date(link.expires_at as string).getTime() - Date.now()) / 1000;
      expect(ttl).toBeGreaterThan(60);
      expect(ttl).toBeLessThanOrEqual(120);

      const audit = await auditRows(A.tenantId, `entity_id = '${created.id}'`);
      expect(audit.map((r) => r.action)).toEqual([
        'export.requested',
        'data_export.completed',
        'export.downloaded',
      ]);
      expect(audit[0]!.diff?.meta).toMatchObject({ sensitive_read: true, kind: 'full' });
      expect(audit[2]!.diff?.meta).toMatchObject({ sensitive_read: true });
      const events = await outboxRows(A.tenantId, `aggregate_id = '${created.id}'`);
      expect(events.map((e) => e.event_type)).toEqual(['data_export.ready']);

      const before = testPorts.mail.sent.length;
      await relay(A.tenantId);
      const bell = (await A.admin.get('/v1/notifications')).body.data as Json[];
      expect(bell).toContainEqual(
        expect.objectContaining({ type: 'data_export.ready', title: 'Your data export is ready' }),
      );
      const mail = testPorts.mail.sent
        .slice(before)
        .filter((m) => m.to === A.adminEmail && m.template === 'notification.message');
      expect(mail.length).toBeGreaterThanOrEqual(1);
    });

    it('the archive: README, manifest, one CSV per entity and the JSON bundle with the same rows, import files, the original file', () => {
      const names = [...archive.keys()];
      for (const t of EXPORTED_TABLES) expect(names, t.file).toContain(`data/${t.file}.csv`);
      for (const f of ['README.md', 'manifest.json', 'data.json']) expect(names).toContain(f);
      for (const f of ['locations', 'departments', 'people', 'assets']) {
        expect(names).toContain(`import/${f}.csv`);
      }
      const manifest = JSON.parse(archive.get('manifest.json')!.toString('utf8')) as Json;
      expect(manifest).toMatchObject({
        format: 'asset-tracker-data-export',
        format_version: 1,
        app_version: expect.any(String),
        database_schema: expect.stringMatching(/^0[2-9]\d\d_[a-z0-9_]+$/),
        organisation: { id: A.tenantId, name: A.name },
        audit_log_window_days: 365,
        files: { count: 1, missing: [] },
        not_exported: NOT_EXPORTED,
      });
      expect(new Date(manifest.created_at as string).getTime()).toBeLessThanOrEqual(Date.now());
      const bundle = JSON.parse(archive.get('data.json')!.toString('utf8')) as Json;
      for (const t of EXPORTED_TABLES) {
        const rows = csvObjects(archive.get(`data/${t.file}.csv`));
        expect(rows.length, t.file).toBe(exportA.counts[t.file]);
        expect(bundle.entities[t.file], t.file).toHaveLength(rows.length);
        expect(manifest.entities[t.file].rows, t.file).toBe(rows.length);
      }
      // custom fields and the custody: the asset row and the bundle carry them
      const asset = (bundle.entities.assets as Json[]).find((r) => r.name === 'Laptop, 14"')!;
      expect(asset.custom_data).toEqual({ tier: 'gold' });
      expect(asset.purchase_cost_minor).toBe(123456);
      expect(
        (bundle.entities.assignments as Json[]).some(
          (g) => g.asset_id === asset.id && g.checked_in_at === null,
        ),
      ).toBe(true);
      // generated search columns are left out, the CSV guards formulas (the JSON keeps the exact text)
      const assetsCsv = archive.get('data/assets.csv')!.toString('utf8');
      expect(assetsCsv.split('\r\n')[0]).not.toMatch(/search_text|asset_tag_key|serial_key/);
      expect(assetsCsv).toContain(`"'=HYPERLINK(""http://evil""`);
      expect((bundle.entities.assets as Json[]).map((r) => r.name)).toContain(
        '=HYPERLINK("http://evil","x")',
      );
      // the file: the attachment row points at it, the bytes are the original
      const attachment = csvObjects(archive.get('data/attachments.csv')).find(
        (r) => r.id === fileId,
      )!;
      expect(attachment.file).toBe(`files/${fileId}/warranty card.pdf`);
      expect(attachment).not.toHaveProperty('storage_key');
      expect(archive.get(attachment.file!)).toEqual(FILE_BYTES);
      // the README explains the files and the import order
      const readme = archive.get('README.md')!.toString('utf8');
      expect(readme).toContain('import/locations.csv');
      expect(readme).toContain('`cf:<key>`');
      expect(readme).toMatch(/Passwords, two-factor secrets, recovery codes/);
    });

    it('holds no secret: no password hash, MFA secret, session, token or recovery code, no secret-looking column', async () => {
      // what the database holds for A's people, read as the owner
      const creds = await ownerSql(
        'select password_hash from identity.credential where tenant_id = $1',
        [A.tenantId],
      );
      const secrets = (creds.rows as Array<{ password_hash: string }>).map((r) => r.password_hash);
      expect(secrets.length).toBeGreaterThan(0);
      const sessions = await ownerSql(
        "select encode(token_hash, 'hex') as h, encode(token_hash, 'base64') as b from identity.session where tenant_id = $1 and token_hash is not null",
        [A.tenantId],
      );
      for (const s of sessions.rows as Array<{ h: string; b: string }>) secrets.push(s.h, s.b);
      const patterns = [
        /\$argon2(id|i|d)\$/,
        /password_hash|secret_encrypted|token_hash|code_hash|key_hash/i,
      ];
      secrets.push(LICENSE_KEY);
      for (const [name, body] of archive) {
        if (name.startsWith('files/') || name === 'README.md') continue;
        const text = body.toString('utf8');
        for (const p of patterns) expect(text, `${name} ${String(p)}`).not.toMatch(p);
        for (const s of secrets) expect(text.includes(s), `${name} holds a secret`).toBe(false);
      }
      const manifest = JSON.parse(archive.get('manifest.json')!.toString('utf8')) as Json;
      for (const [file, entity] of Object.entries(manifest.entities as Record<string, Json>)) {
        for (const column of entity.columns as string[]) {
          expect(SECRET_COLUMN.test(column), `${file}.${column}`).toBe(false);
        }
      }
      // [M5-LIC] the licence and its seat are there, without the key column
      const licences = csvObjects(archive.get('data/licenses.csv'));
      expect(licences.map((l) => l.name)).toContain('Office suite');
      expect(Object.keys(licences[0]!)).not.toContain('key_secret');
      expect(csvObjects(archive.get('data/license_seats.csv'))).toHaveLength(1);
      // the users file has the people who sign in, and nothing about how
      const users = csvObjects(archive.get('data/users.csv'));
      expect(users.map((u) => u.email)).toContain(A.adminEmail);
      expect(Object.keys(users[0]!).sort()).not.toContain('password');
    });

    it('holds only the organisation: every tenant_id is A, nothing of B anywhere', () => {
      const bundle = JSON.parse(archive.get('data.json')!.toString('utf8')) as Json;
      for (const [entity, rows] of Object.entries(bundle.entities as Record<string, Json[]>)) {
        for (const row of rows) {
          if ('tenant_id' in row) expect(row.tenant_id, entity).toBe(A.tenantId);
        }
      }
      expect((bundle.entities.organisation as Json[]).map((o) => o.id)).toEqual([A.tenantId]);
      for (const [name, body] of archive) {
        const text = body.toString('utf8');
        expect(text.includes(B.tenantId), `${name} names B`).toBe(false);
        expect(text.includes(MARKER), `${name} holds B's data`).toBe(false);
      }
    });

    it('every table of schema app is exported or listed as not exported, with every column accounted for', async () => {
      const res = await ownerSql(
        `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relispartition order by 1`,
      );
      const tables = (res.rows as Array<{ name: string }>).map((r) => r.name);
      const classified = new Set([
        ...EXPORTED_TABLES.map((t) => t.table),
        ...Object.keys(NOT_EXPORTED),
      ]);
      expect(tables.filter((t) => !classified.has(t))).toEqual([]);
      expect([...classified].filter((t) => !tables.includes(t))).toEqual([]);
    });
  });

  describe('the link and the retention', () => {
    it("the history lists the organisation's exports for every administrator; the archive is deleted after the retention", async () => {
      const other = await createUser(h().app, A, 'tenant_admin', 'second-admin');
      const list = await other.client.get('/v1/data-exports');
      expect(list.status).toBe(200);
      expect(list.body.data.map((e: Json) => e.id)).toContain(exportA.id);
      // the second administrator may download the archive too (audited under their name)
      const link = await other.client.post(`/v1/data-exports/${exportA.id}/download`, {});
      expect(link.status, link.raw).toBe(200);

      const [row] = (
        await ownerTenantSql(A.tenantId, 'select storage_key from app.data_export where id = $1', [
          exportA.id,
        ])
      ).rows as Array<{ storage_key: string }>;
      expect(await h().storage.head(row!.storage_key)).not.toBeNull();
      // not due yet: the sweep leaves it
      await runSweep(h(), A.tenantId);
      expect((await A.admin.get(`/v1/data-exports/${exportA.id}`)).body.status).toBe('succeeded');
      // due: the object goes, the row stays as history
      await ownerTenantSql(
        A.tenantId,
        "update app.data_export set expires_at = now() - interval '1 minute' where id = $1",
        [exportA.id],
      );
      expect((await A.admin.get(`/v1/data-exports/${exportA.id}`)).body.status).toBe('expired');
      expect((await A.admin.post(`/v1/data-exports/${exportA.id}/download`, {})).status).toBe(409);
      await runSweep(h(), A.tenantId);
      expect(await h().storage.head(row!.storage_key)).toBeNull();
      const after = (
        await ownerTenantSql(
          A.tenantId,
          'select status, storage_key from app.data_export where id = $1',
          [exportA.id],
        )
      ).rows[0] as Json;
      expect(after).toEqual({ status: 'expired', storage_key: null });
      expect(
        (await auditRows(A.tenantId, `entity_id = '${exportA.id}'`)).map((r) => r.action),
      ).toContain('data_export.expired');
      // the link of an expired export was signed for minutes only: the object behind it is gone as well
      const dead = await fetchUrl(h(), link.body.url as string);
      expect(dead.status).toBe(404);
    });

    it('a run lost with its worker is ended by the sweep, so the organisation can ask again', async () => {
      const created = await request(A.admin);
      await ownerTenantSql(
        A.tenantId,
        "update app.data_export set status = 'running', started_at = now() - interval '3 hours' where id = $1",
        [created.id],
      );
      expect((await A.admin.post('/v1/data-exports', {})).status).toBe(409);
      await runSweep(h(), A.tenantId);
      const ended = (await A.admin.get(`/v1/data-exports/${created.id}`)).body as Json;
      expect(ended).toMatchObject({ status: 'failed', error: expect.stringContaining('stopped') });
      const again = await request(A.admin);
      await runExportJob(h(), A.tenantId, again.id as string);
      expect((await A.admin.get(`/v1/data-exports/${again.id}`)).body.status).toBe('succeeded');
    });

    it('an export whose worker fails twice is failed with a sentence and the requester is told', async () => {
      const created = await request(A.admin);
      const storage = h().storage;
      const original = storage.writeFile.bind(storage);
      storage.writeFile = () => Promise.reject(new Error('storage down'));
      try {
        await expect(runExportJob(h(), A.tenantId, created.id as string, 0)).rejects.toThrow(
          'storage down',
        );
        expect((await A.admin.get(`/v1/data-exports/${created.id}`)).body.status).toBe('running');
        await runExportJob(h(), A.tenantId, created.id as string, 1);
      } finally {
        storage.writeFile = original;
      }
      const failed = (await A.admin.get(`/v1/data-exports/${created.id}`)).body as Json;
      expect(failed).toMatchObject({
        status: 'failed',
        error: 'The export could not be made. Try again later.',
      });
      const events = await outboxRows(A.tenantId, `aggregate_id = '${created.id}'`);
      expect(events.map((e) => e.event_type)).toEqual(['data_export.failed']);
    });
  });

  describe('round trip through the M2 importers', () => {
    it('locations, departments, people and assets (catalogue, custom field, holder) import into a new organisation and export the same', async () => {
      const C = await createTenant(h().app, tenancy, 'dxc');
      // custom fields are settings, not imported: create the field the asset file has a column for
      const field = await C.admin.post('/v1/custom-fields', {
        key: 'tier',
        label: 'Tier',
        data_type: 'text',
      });
      expect(field.status, field.raw).toBe(201);
      const fresh = await exportAndDownload(A);
      for (const [name, entity] of [
        ['locations', 'location'],
        ['departments', 'department'],
        ['people', 'person'],
        ['assets', 'asset'],
      ] as const) {
        const body = fresh.files.get(`import/${name}.csv`)!;
        const job = await analyzed(ih, C.admin, C.tenantId, entity, {
          filename: `${name}.csv`,
          body,
        });
        expect(job.state, JSON.stringify(job)).toBe('analyzed');
        const headers = job.headers as string[];
        const mapped = await patchImport(C.admin, job.id as string, {
          mapping: mappingOf(job, Object.fromEntries(headers.map((h) => [h, h]))),
        });
        expect(mapped.status, mapped.raw).toBe(200);
        const dry = await dryRun(ih, C.admin, C.tenantId, job.id as string);
        expect(dry.counts.dry_run.error, `${name}: ${JSON.stringify(dry.counts)}`).toBe(0);
        const done = await commit(
          ih,
          C.admin,
          C.tenantId,
          job.id as string,
          dry.dry_run_digest as string,
        );
        expect(done.state, name).toBe('completed');
        expect(done.counts.commit.error, name).toBe(0);
      }
      const back = await exportAndDownload(C);
      const sorted = (rows: Array<Record<string, string>>) =>
        rows.map((r) => JSON.stringify(r)).sort();
      for (const name of ['locations', 'departments', 'people', 'assets']) {
        const original = csvObjects(fresh.files.get(`import/${name}.csv`));
        // C's own administrator was there before the import (the person behind its login)
        const again = csvObjects(back.files.get(`import/${name}.csv`)).filter(
          (r) => r.email !== C.adminEmail,
        );
        expect(original.length, name).toBeGreaterThan(0);
        expect(sorted(again), name).toEqual(sorted(original));
      }
      // and the catalogue came along by name
      const names = (file: string) =>
        csvObjects(back.files.get(`data/${file}.csv`)).map((r) => r.name);
      expect(names('categories')).toContain('Field laptops');
      expect(names('manufacturers')).toContain('Dellux');
      expect(names('models')).toContain('Latitude 5440');
      expect(names('vendors')).toContain('CDW Direct');
    });
  });

  // security review 2026-12-16: a file replaced in the storage after its scan never ships in the archive
  it('a stored file that changed after its scan is left out of the archive and listed in the manifest', async () => {
    const D = await createTenant(h().app, tenancy, 'dxd');
    const asset = await D.admin.post('/v1/assets', {
      category_id: (await D.admin.post('/v1/categories', { name: 'Kit', tag_prefix: 'KIT-' })).body
        .id,
      name: 'Kit one',
    });
    expect(asset.status, asset.raw).toBe(201);
    const pdfOf = (s: string) =>
      Buffer.from(
        `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n% ${s}\n%%EOF\n`,
      );
    const up = async (name: string, body: Buffer) => {
      const u = await uploadFile(
        h(),
        D.admin,
        D.tenantId,
        { entity_type: 'asset', entity_id: asset.body.id as string },
        { filename: name, content_type: 'application/pdf', body },
      );
      await ownerTenantSql(
        D.tenantId,
        "update app.attachment set scan_status = 'clean', scanned_at = now() where id = $1",
        [u.id],
      );
      return u;
    };
    const kept = await up('kept.pdf', pdfOf('kept'));
    const swapped = await up('swapped.pdf', pdfOf('swapped'));
    // the object is replaced behind the scan's back (another size, so its ETag changes)
    await h().storage.write(swapped.key, pdfOf('EVIL replacement bytes'), {
      contentType: 'application/pdf',
    });
    const { files } = await exportAndDownload(D);
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as Json;
    expect(manifest.files).toMatchObject({ count: 1, missing: [], changed: [swapped.id] });
    const names = [...files.keys()];
    expect(names.some((n) => n.startsWith(`files/${kept.id}/`))).toBe(true);
    expect(names.some((n) => n.startsWith(`files/${swapped.id}/`))).toBe(false);
    for (const [, body] of files)
      expect(body.includes(Buffer.from('EVIL replacement'))).toBe(false);
  });
});
