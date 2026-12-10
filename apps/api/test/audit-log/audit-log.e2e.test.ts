import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOwnerClient } from '../../src/db/maintenance.js';
import { ExportRunner } from '../../src/exports/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { purgeExpiredAuditEntries, retentionCutoff } from '../../src/retention/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { dbEnabled } from '../auth/support.js';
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
  ifMatch,
  newAsset,
  newPerson,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from '../lifecycle/support.js';
import { env, mode, withClient } from '../support/db.js';

/** An audit row written as the owner under the tenant's context (a raw diff, an old time, an unknown record). */
async function insertEntry(
  tenantId: string,
  row: {
    action: string;
    entityType: string;
    entityId?: string | null;
    diff?: Json | null;
    at?: string;
    actorType?: string;
  },
): Promise<string> {
  const id = uuidv7();
  await ownerTenantSql(
    tenantId,
    `insert into app.audit_log (id, tenant_id, at, actor_type, action, entity_type, entity_id, diff)
     values ($1, $2, coalesce($3::timestamptz, now()), $4, $5, $6, $7, $8::jsonb)`,
    [
      id,
      tenantId,
      row.at ?? null,
      row.actorType ?? 'system',
      row.action,
      row.entityType,
      row.entityId ?? null,
      row.diff === undefined || row.diff === null ? null : JSON.stringify(row.diff),
    ],
  );
  return id;
}

/** The tiny CSV reader (BOM, quotes, CRLF). */
function parseCsv(text: string): string[][] {
  const src = text.startsWith('﻿') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' && src[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else field += c;
  }
  return rows;
}

const SECRETS = ['S3CRET-KEY-VALUE', 'LIC-KEY-0042', '$argon2id$hash-value', 'tok_live_99'];

/**
 * M5-AUD-01/02 (ED-73): the audit log screen's API (filters, paging, names, redaction on read, facets), its export
 * through the export job (audited as a sensitive read), the organisation's audit retention, and the purge of one
 * organisation's old entries by the retention role, never touching another organisation's rows.
 */
describe.skipIf(!dbEnabled)(`audit log screen (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  let runtime: TenancyService;
  let runner: ExportRunner;
  let auditor: Client;
  let manager: Client;
  let viewer: Client;
  let technician: Client;
  const a = () => t.admin;
  const fx = {} as {
    assetId: string;
    personId: string;
    licenceId: string;
    goneId: string;
    marker: string;
    adminId: string;
  };

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'auditlog');
    other = await createTenant(app, tenancy, 'auditlog2');
    b = await basics(t);
    runtime = app.get(TenancyService, { strict: false });
    runner = app.get(ExportRunner, { strict: false });
    auditor = (await createUser(app, t, 'auditor')).client;
    manager = (await createUser(app, t, 'asset_manager')).client;
    viewer = (await createUser(app, t, 'viewer')).client;
    technician = (await createUser(app, t, 'technician')).client;

    const asset = await newAsset(a(), b.categoryId, { name: 'Audit laptop' });
    fx.assetId = asset.id;
    const upd = await a().patch(
      `/v1/assets/${asset.id}`,
      { notes: 'moved desks' },
      ifMatch(asset.etag),
    );
    expect(upd.status, upd.raw).toBe(200);
    fx.personId = (await newPerson(a(), { display_name: unique('Audit person') })).id;
    fx.marker = `e2e.marker_${randomUUID().slice(0, 8)}`;
    // an entry written before redaction knew some of these keys: the reader hides them all the same
    fx.licenceId = randomUUID();
    await insertEntry(t.tenantId, {
      action: 'license.updated',
      entityType: 'license',
      entityId: fx.licenceId,
      diff: {
        before: { key_secret: SECRETS[0], notes: 'old notes' },
        after: {
          license_key: SECRETS[1],
          password_hash: SECRETS[2],
          nested: { refresh_token: SECRETS[3] },
          notes: 'plain notes',
        },
      },
    });
    // a record that no longer exists
    fx.goneId = randomUUID();
    await insertEntry(t.tenantId, { action: fx.marker, entityType: 'asset', entityId: fx.goneId });
    // the other organisation's entry of the same action
    await insertEntry(other.tenantId, {
      action: `${fx.marker}_other`,
      entityType: 'asset',
      entityId: randomUUID(),
    });
    const created = await auditRows(
      t.tenantId,
      `action = 'asset.created' and entity_id = '${fx.assetId}'`,
    );
    fx.adminId = String(
      (
        await ownerTenantSql(
          t.tenantId,
          `select actor_user_id::text as id from app.audit_log where action = 'asset.created' and entity_id = $1`,
          [fx.assetId],
        )
      ).rows[0]!.id,
    );
    expect(created).toHaveLength(1);
  });

  afterAll(async () => {
    expect(contractViolations()).toEqual([]);
    await app?.close();
    await tenancy.onModuleDestroy();
  });

  it("lists the organisation's entries newest first with the actor's and the record's names", async () => {
    const res = await auditor.get(`/v1/audit-log?entity_type=asset&entity_id=${fx.assetId}`);
    expect(res.status, res.raw).toBe(200);
    const actions = res.body.data.map((e: Json) => e.action);
    expect(actions).toEqual(['asset.updated', 'asset.created']);
    const [updated] = res.body.data;
    expect(updated.entity_name).toMatch(/Audit laptop/);
    expect(updated.actor_type).toBe('user');
    expect(updated.actor_name).toBeTruthy();
    expect(updated.diff.after).toMatchObject({ notes: 'moved desks' });
    // a record that no longer exists has no name (the screen shows no link)
    const gone = await auditor.get(`/v1/audit-log?action=${fx.marker}`);
    expect(gone.body.data).toHaveLength(1);
    expect(gone.body.data[0]).toMatchObject({
      entity_id: fx.goneId,
      entity_name: null,
      actor_type: 'system',
      actor_name: null,
    });
  });

  it('names an archived record (it still exists) with its tag and name; only a gone record has no name', async () => {
    const asset = await newAsset(a(), b.categoryId, { name: 'Retired projector' });
    const archived = await a().del(`/v1/assets/${asset.id}`, undefined, ifMatch(asset.etag));
    expect(archived.status, archived.raw).toBe(204);
    const res = await auditor.get(`/v1/audit-log?entity_id=${asset.id}&action=asset.archived`);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].entity_name).toBe(`${asset.body.asset_tag} - Retired projector`);
    // the same for another kind of record that is archived, not deleted
    const person = await newPerson(a(), { display_name: unique('Leaver') });
    const got = await a().get(`/v1/people/${person.id}`);
    const gone = await a().del(`/v1/people/${person.id}`, undefined, ifMatch(got.headers.etag));
    expect(gone.status, gone.raw).toBe(204);
    const entries = await auditor.get(`/v1/audit-log?entity_id=${person.id}`);
    expect(entries.body.data.length).toBeGreaterThanOrEqual(2);
    for (const e of entries.body.data) expect(e.entity_name).toMatch(/^Leaver/);
  });

  it('filters by actor, kind of actor, action and dates; pages with a cursor bound to the filters', async () => {
    const byActor = await auditor.get(`/v1/audit-log?actor_user_id=${fx.adminId}&limit=200`);
    expect(byActor.status, byActor.raw).toBe(200);
    expect(byActor.body.data.length).toBeGreaterThan(2);
    for (const e of byActor.body.data) expect(e.actor_user_id).toBe(fx.adminId);

    const system = await auditor.get('/v1/audit-log?actor_type=system&limit=200');
    for (const e of system.body.data) expect(e.actor_type).toBe('system');
    expect(system.body.data.map((e: Json) => e.action)).toContain(fx.marker);

    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await auditor.get(`/v1/audit-log?from=${future}`)).body.data).toEqual([]);
    const past = (
      await auditor.get(`/v1/audit-log?to=${encodeURIComponent('2000-01-01T00:00:00Z')}`)
    ).body.data;
    expect(past).toEqual([]);

    const p1 = await auditor.get('/v1/audit-log?limit=2');
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.page.has_more).toBe(true);
    const p2 = await auditor.get(`/v1/audit-log?limit=2&cursor=${p1.body.page.next_cursor}`);
    expect(p2.status, p2.raw).toBe(200);
    const ids = [...p1.body.data, ...p2.body.data].map((e: Json) => e.id);
    expect(new Set(ids).size).toBe(4);
    const all = (await auditor.get('/v1/audit-log?limit=4')).body.data.map((e: Json) => e.id);
    expect(ids).toEqual(all);
    // the cursor belongs to its filters
    const wrong = await auditor.get(
      `/v1/audit-log?limit=2&action=asset.created&cursor=${p1.body.page.next_cursor}`,
    );
    expect(wrong.status).toBe(400);
    expect((await auditor.get('/v1/audit-log?entity_id=nope')).status).toBe(400);
    expect((await auditor.get('/v1/audit-log?actor_type=robot')).status).toBe(400);
  });

  it('never shows a secret: the diff is redacted again on every read', async () => {
    const res = await auditor.get(`/v1/audit-log?entity_id=${fx.licenceId}`);
    expect(res.status, res.raw).toBe(200);
    for (const s of SECRETS) expect(res.raw).not.toContain(s);
    const { diff } = res.body.data[0];
    expect(diff.before).toEqual({ key_secret: '[REDACTED]', notes: 'old notes' });
    expect(diff.after).toEqual({
      license_key: '[REDACTED]',
      password_hash: '[REDACTED]',
      nested: { refresh_token: '[REDACTED]' },
      notes: 'plain notes',
    });
  });

  it("offers the entity types and actions the organisation's log holds, never another's", async () => {
    const res = await auditor.get('/v1/audit-log/facets');
    expect(res.status, res.raw).toBe(200);
    expect(res.body.entity_types).toEqual(expect.arrayContaining(['asset', 'license', 'person']));
    expect(res.body.actions).toEqual(
      expect.arrayContaining(['asset.created', 'asset.updated', fx.marker]),
    );
    expect(res.body.actions).not.toContain(`${fx.marker}_other`);
    expect([...res.body.actions].sort()).toEqual(res.body.actions);
    const theirs = await other.admin.get('/v1/audit-log/facets');
    expect(theirs.body.actions).toContain(`${fx.marker}_other`);
    expect(theirs.body.actions).not.toContain(fx.marker);
  });

  it('is organisation-wide: another organisation sees none of these entries', async () => {
    const res = await other.admin.get('/v1/audit-log?limit=200');
    expect(res.status).toBe(200);
    for (const id of [fx.assetId, fx.personId, fx.licenceId, fx.goneId]) {
      expect(res.raw).not.toContain(id);
    }
    expect((await other.admin.get(`/v1/audit-log?entity_id=${fx.assetId}`)).body.data).toEqual([]);
  });

  it('needs audit:read: Administrator, Asset manager and Auditor read it, Technician and Viewer do not', async () => {
    for (const c of [a(), manager, auditor]) {
      expect((await c.get('/v1/audit-log?limit=1')).status).toBe(200);
      expect((await c.get('/v1/audit-log/facets')).status).toBe(200);
      expect((await c.get('/v1/settings/audit-log')).status).toBe(200);
    }
    for (const c of [viewer, technician]) {
      expect((await c.get('/v1/audit-log')).status).toBe(403);
      expect((await c.get('/v1/audit-log/facets')).status).toBe(403);
      expect((await c.get('/v1/settings/audit-log')).status).toBe(403);
    }
  });

  describe('retention setting', () => {
    it('defaults to as long as the service keeps it; only an Administrator changes it, with If-Match; audited', async () => {
      const got = await auditor.get('/v1/settings/audit-log');
      expect(got.status, got.raw).toBe(200);
      // the test organisation is on Enterprise (36 months, ED-81): every choice available
      expect(got.body).toMatchObject({
        retention_months: null,
        effective_months: 36,
        max_months: 36,
        service_max_months: 36,
        in_force_months: 36,
        pending: null,
        keeps_from: retentionCutoff(new Date(), 36),
      });
      expect(got.body.options.every((o: { available: boolean }) => o.available)).toBe(true);
      const etag = String(got.headers.etag);
      expect(
        (await auditor.put('/v1/settings/audit-log', { retention_months: 12 }, ifMatch(etag)))
          .status,
      ).toBe(403);
      expect(
        (await manager.put('/v1/settings/audit-log', { retention_months: 12 }, ifMatch(etag)))
          .status,
      ).toBe(403);
      expect((await a().put('/v1/settings/audit-log', { retention_months: 12 })).status).toBe(428);
      const tooLong = await a().put(
        '/v1/settings/audit-log',
        { retention_months: 37 },
        ifMatch(etag),
      );
      expect(tooLong.status).toBe(422);
      expect(tooLong.body.errors[0].pointer).toBe('/retention_months');
      expect(
        (await a().put('/v1/settings/audit-log', { retention_months: 0 }, ifMatch(etag))).status,
      ).toBe(422);

      const put = await a().put('/v1/settings/audit-log', { retention_months: 12 }, ifMatch(etag));
      expect(put.status, put.raw).toBe(200);
      expect(put.body).toMatchObject({
        retention_months: 12,
        effective_months: 12,
        max_months: 36,
      });
      expect(put.body.keeps_from).toBe(retentionCutoff(new Date(), 12));
      expect(put.headers.etag).not.toBe(etag);
      expect(
        (await a().put('/v1/settings/audit-log', { retention_months: 6 }, ifMatch(etag))).status,
      ).toBe(412);
      const rows = await auditRows(t.tenantId, `action = 'tenant_settings.audit_log_updated'`);
      expect(rows.at(-1)?.diff).toMatchObject({
        before: { retention_months: null },
        after: { retention_months: 12 },
      });
      // back to the default
      const reset = await a().put(
        '/v1/settings/audit-log',
        { retention_months: null },
        ifMatch(put.headers.etag),
      );
      expect(reset.status, reset.raw).toBe(200);
      expect(reset.body.effective_months).toBe(36);
    });
  });

  describe('export', () => {
    async function runJob(exportId: string) {
      await runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        runner.run(
          { tenantId: t.tenantId, exportId },
          {
            tenantId: t.tenantId,
            tx,
            jobId: 'job-1',
            queue: 'export.run',
            retryCount: 0,
            logger: pino({ level: 'silent' }),
          },
        ),
      );
    }
    async function exported(client: Client, body: Json) {
      const res = await client.post('/v1/exports', { resource: 'audit_log', ...body });
      expect(res.status, res.raw).toBe(202);
      await runJob(res.body.id);
      const done = await client.get(`/v1/exports/${res.body.id}`);
      expect(done.body.status, done.raw).toBe('succeeded');
      const storageKey = decodeURIComponent(
        new URL(done.body.download_url).pathname.replace('/get/', ''),
      );
      return { meta: done.body as Json, object: testPorts.storage.objects.get(storageKey)! };
    }

    it('writes the filtered log to CSV without a secret, audited as a sensitive read', async () => {
      const { meta, object } = await exported(auditor, {
        format: 'csv',
        filters: { entity_type: 'license' },
      });
      expect(meta.filename).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
      const text = Buffer.from(object.body).toString('utf8');
      for (const s of SECRETS) expect(text).not.toContain(s);
      const rows = parseCsv(text);
      expect(rows[0]).toEqual([
        'at',
        'actor',
        'actor_type',
        'actor_user_id',
        'action',
        'entity_type',
        'entity_id',
        'entity_name',
        'ip',
        'user_agent',
        'request_id',
        'changes',
      ]);
      const licence = rows.find((r) => r[6] === fx.licenceId)!;
      expect(licence[4]).toBe('license.updated');
      expect(JSON.parse(licence[11]!).after.license_key).toBe('[REDACTED]');
      for (const r of rows.slice(1)) expect(r[5]).toBe('license');
      const requested = await auditRows(
        t.tenantId,
        `action = 'export.requested' and entity_id = '${meta.id}'`,
      );
      expect(requested[0]?.diff?.meta).toMatchObject({ sensitive_read: true });
      expect(requested[0]?.diff?.after).toMatchObject({ resource: 'audit_log' });
      const downloaded = await auditRows(
        t.tenantId,
        `action = 'export.downloaded' and entity_id = '${meta.id}'`,
      );
      expect(downloaded[0]?.diff?.meta).toMatchObject({
        sensitive_read: true,
        resource: 'audit_log',
      });
    });

    it('writes XLSX too; refuses an unknown filter, a bad value and a caller without audit:read', async () => {
      const { object } = await exported(a(), {
        format: 'xlsx',
        filters: { entity_id: fx.assetId },
      });
      const sheet = strFromU8(unzipSync(object.body)['xl/worksheets/sheet1.xml']!);
      expect(sheet).toContain('asset.updated');
      const unknown = await auditor.post('/v1/exports', {
        resource: 'audit_log',
        filters: { entity: 'asset' },
      });
      expect(unknown.status).toBe(422);
      expect(unknown.body.errors[0]).toMatchObject({
        pointer: '/filters/entity',
        code: 'unknown-filter',
      });
      const bad = await auditor.post('/v1/exports', {
        resource: 'audit_log',
        filters: { from: 'yesterday' },
      });
      expect(bad.status).toBe(422);
      // the Technician cannot export at all; an Asset manager without... reads it, so may
      expect(
        (await technician.post('/v1/exports', { resource: 'audit_log', filters: {} })).status,
      ).toBe(403);
      expect(
        (await viewer.post('/v1/exports', { resource: 'audit_log', filters: {} })).status,
      ).toBe(403);
    });
  });

  describe.skipIf(!env.retentionUrl)('retention purge', () => {
    it(
      "removes only this organisation's entries older than its retention, as the retention role, and records it",
      { timeout: 60_000 },
      async () => {
        const threeMonthsAgo = new Date(Date.now() - 95 * 86_400_000).toISOString();
        const oldOwn = await insertEntry(t.tenantId, {
          action: 'e2e.old_entry',
          entityType: 'asset',
          at: threeMonthsAgo,
        });
        const oldOther = await insertEntry(other.tenantId, {
          action: 'e2e.old_entry',
          entityType: 'asset',
          at: threeMonthsAgo,
        });
        const settings = await a().get('/v1/settings/audit-log');
        const put = await a().put(
          '/v1/settings/audit-log',
          { retention_months: 1 },
          ifMatch(settings.headers.etag),
        );
        expect(put.status, put.raw).toBe(200);
        // the other organisation keeps the maximum
        expect((await other.admin.get('/v1/settings/audit-log')).body.retention_months).toBeNull();

        // the runtime role still cannot delete an entry, even its own organisation's
        const denied = await withClient(env.databaseUrl!, async (c) => {
          await c.query('begin');
          try {
            await c.query(`select set_config('app.tenant_id', $1, true)`, [t.tenantId]);
            await c.query('delete from app.audit_log where id = $1', [oldOwn]);
            return null;
          } catch (err) {
            return (err as { code?: string }).code;
          } finally {
            await c.query('rollback');
          }
        });
        expect(denied).toBe('42501');

        await withOwnerClient(env.retentionUrl!, (c) =>
          purgeExpiredAuditEntries(c, 36, { subject: 'e2e-audit' }),
        );
        const left = async (tenantId: string, id: string) =>
          (await ownerTenantSql(tenantId, 'select 1 from app.audit_log where id = $1', [id]))
            .rowCount;
        expect(await left(t.tenantId, oldOwn)).toBe(0);
        expect(await left(other.tenantId, oldOther)).toBe(1);
        // this month's entries stay
        expect((await auditor.get(`/v1/audit-log?entity_id=${fx.assetId}`)).body.data.length).toBe(
          2,
        );
        // the purge is on record in the organisation's own log and in the control plane
        const purged = await auditRows(t.tenantId, `action = 'audit_log.purged'`);
        expect(purged.length).toBeGreaterThanOrEqual(1);
        expect(purged.at(-1)).toMatchObject({ actor_type: 'system', entity_type: 'audit_log' });
        expect(purged.at(-1)?.diff?.meta).toMatchObject({
          retention_months: 1,
          before: retentionCutoff(new Date(), 1),
        });
        expect(Number(purged.at(-1)?.diff?.meta?.deleted)).toBeGreaterThanOrEqual(1);
        expect(await auditRows(other.tenantId, `action = 'audit_log.purged'`)).toEqual([]);
        const control = await withClient(env.migratorUrl!, (c) =>
          c.query<{ tenant_id: string }>(
            `select tenant_id::text as tenant_id from identity.operator_audit
              where action = 'operator.retention.audit_purged' and tenant_id = $1`,
            [t.tenantId],
          ),
        );
        expect(control.rows.length).toBeGreaterThanOrEqual(1);
        const screen = await auditor.get('/v1/audit-log?action=audit_log.purged');
        expect(screen.body.data[0]).toMatchObject({ actor_type: 'system', entity_name: null });

        // a second run finds nothing more to remove and records nothing
        const again = await withOwnerClient(env.retentionUrl!, (c) =>
          purgeExpiredAuditEntries(c, 36, { subject: 'e2e-audit' }),
        );
        expect(again.find((p) => p.tenantId === t.tenantId)).toBeUndefined();
        expect((await auditRows(t.tenantId, `action = 'audit_log.purged'`)).length).toBe(
          purged.length,
        );
      },
    );
  });
});
