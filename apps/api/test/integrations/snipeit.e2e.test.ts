import 'reflect-metadata';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SnipeItRunner } from '../../src/integrations/index.js';
import { dbEnabled } from '../auth/support.js';
import {
  type Client,
  type ImportHarness,
  type Json,
  type TenantFixture,
  contractViolations,
  createTenant,
  createUser,
  newTenancy,
  ownerTenantSql,
  registryCounts,
  runStepOnce,
  startImportApp,
  unique,
} from '../importer/support.js';
import { mode } from '../support/db.js';
import {
  FAKE_TOKEN,
  type FakeSnipeIt,
  seedDataset,
  startFakeSnipeIt,
} from '../support/fake-snipeit.js';

const logger = pino({ level: 'silent' });
const RUNNING = new Set(['fetching', 'dry_running', 'committing']);
const ASSETS = 300;

/**
 * M5-SNIPE-01..05 (ED-71): the Snipe-IT importer end to end against a fake Snipe-IT (the recorded fixture set of
 * test/support/fake-snipeit.ts): connections and their credential, the connection test and the SSRF refusals, a
 * full import of every object type through the dry run and the commit, an idempotent re-run, 429 back-off, resume
 * after a crash and after a failure, and tenant isolation.
 */
// a full import plays the worker for hundreds of steps: minutes on a loaded machine
describe.skipIf(!dbEnabled)(`Snipe-IT importer (${mode})`, { timeout: 300_000 }, () => {
  const tenancy = newTenancy();
  let ih: ImportHarness;
  let runner: SnipeItRunner;
  let fake: FakeSnipeIt;
  let other: FakeSnipeIt; // a second instance (unlisted port: refused)
  let mixed: FakeSnipeIt; // a small instance for the organisation that has `mac_address` in another category
  let t: TenantFixture;
  let b: TenantFixture;
  let m: TenantFixture;
  const admin = () => t.admin;
  const sfx = unique('S')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(-6);

  beforeAll(async () => {
    fake = await startFakeSnipeIt(seedDataset({ assets: ASSETS, suffix: sfx }));
    other = await startFakeSnipeIt(seedDataset({ assets: 3, suffix: `${sfx}o` }));
    mixed = await startFakeSnipeIt(seedDataset({ assets: 12, suffix: `${sfx}m` }));
    ih = await startImportApp({
      OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port},127.0.0.1:${mixed.port}`,
      IMPORT_BATCH_ROWS: '200',
    });
    runner = ih.h.app.get(SnipeItRunner, { strict: false });
    t = await createTenant(ih.h.app, tenancy, 'snipe');
    b = await createTenant(ih.h.app, tenancy, 'snipeb');
    m = await createTenant(ih.h.app, tenancy, 'snipem');
  });
  afterAll(async () => {
    await ih.h.close();
    await tenancy.onModuleDestroy();
    await fake.close();
    await other.close();
    await mixed.close();
    expect(contractViolations()).toEqual([]);
  });

  const ctxOf = (tenantId: string, tx: never) => ({
    tenantId,
    tx,
    jobId: 'job-1',
    queue: 'snipeit.step',
    retryCount: 0,
    logger,
  });

  async function stepRun(tenantId: string, runId: string, crash = false): Promise<void> {
    await ih.runtime.withTenantTx({ tenantId }, async (tx) => {
      await runner.step({ tenantId, runId }, ctxOf(tenantId, tx as never) as never);
      if (crash) throw new Error('simulated crash');
    });
  }

  /** Plays the worker: the run's steps and its child imports' steps until the run waits or ends. */
  async function drive(
    client: Client,
    tenantId: string,
    runId: string,
    limit = 3000,
  ): Promise<Json> {
    for (let i = 0; i < limit; i++) {
      const res = await client.get(`/v1/integrations/snipeit/runs/${runId}`);
      if (res.status !== 200) throw new Error(`get run: ${res.status} ${res.raw}`);
      if (!RUNNING.has(res.body.state)) return res.body;
      const children = await ownerTenantSql(
        tenantId,
        `select id from app.import_job where source = 'snipeit' and state in ('dry_running','committing')`,
      );
      if (children.rows.length > 0) {
        for (const c of children.rows as Array<{ id: string }>)
          await runStepOnce(ih, tenantId, c.id);
        continue;
      }
      // time passes: a wait the run asked for (back-off) is over
      await ownerTenantSql(
        tenantId,
        `update app.snipeit_run set next_request_at = null where id = $1 and next_request_at is not null`,
        [runId],
      );
      await stepRun(tenantId, runId);
    }
    throw new Error('run did not settle');
  }

  const start = async (client: Client, body: Json) => {
    const res = await client.post('/v1/integrations/snipeit/runs', body);
    expect(res.status, res.raw).toBe(202);
    return res.body as Json;
  };
  const inline = (extra: Json = {}) => ({
    connection: { base_url: fake.url, token: FAKE_TOKEN, rate_per_minute: 6000, ...extra },
  });

  // ------------------------------------------------------------------------------------------ connections

  it('saves a connection: the token is encrypted, never returned, never audited; a new address needs a new token', async () => {
    const created = await admin().post('/v1/integrations/connections', {
      provider: 'snipeit',
      label: `Prod ${sfx}`,
      base_url: `${fake.url}/api/v1/`,
      token: FAKE_TOKEN,
    });
    expect(created.status, created.raw).toBe(201);
    expect(created.body.has_credential).toBe(true);
    expect(created.body.base_url).toBe(fake.url);
    expect(created.raw).not.toContain(FAKE_TOKEN);
    const id = created.body.id as string;
    const row = await ownerTenantSql(
      t.tenantId,
      `select credential_secret, key_id from app.integration_connection where id = $1`,
      [id],
    );
    expect(Buffer.from(row.rows[0].credential_secret).toString('latin1')).not.toContain(FAKE_TOKEN);
    expect(row.rows[0].key_id).toBeTruthy();

    const got = await admin().get(`/v1/integrations/connections/${id}`);
    expect(got.status).toBe(200);
    expect(got.raw).not.toContain(FAKE_TOKEN);
    const list = await admin().get('/v1/integrations/connections');
    expect((list.body.data as Json[]).map((c) => c.id)).toContain(id);

    const moved = await admin().patch(
      `/v1/integrations/connections/${id}`,
      { base_url: 'https://elsewhere.example.com' },
      { headers: { 'if-match': String(got.headers.etag) } },
    );
    expect(moved.status, moved.raw).toBe(422);
    const renamed = await admin().patch(
      `/v1/integrations/connections/${id}`,
      { label: `Prod 2 ${sfx}`, token: FAKE_TOKEN },
      { headers: { 'if-match': String(got.headers.etag) } },
    );
    expect(renamed.status, renamed.raw).toBe(200);

    const tested = await admin().post(`/v1/integrations/connections/${id}/test`, {});
    expect(tested.status, tested.raw).toBe(200);
    expect(tested.body).toMatchObject({ ok: true, assets_total: ASSETS });

    const audit = await ownerTenantSql(
      t.tenantId,
      `select coalesce(string_agg(row_to_json(a)::text, ''), '') as all from app.audit_log a where entity_type = 'integration_connection'`,
    );
    expect(audit.rows[0].all).toContain('integration_connection.created');
    expect(audit.rows[0].all).not.toContain(FAKE_TOKEN);

    // tenant B sees nothing of it
    expect((await b.admin.get(`/v1/integrations/connections/${id}`)).status).toBe(404);
    expect(
      ((await b.admin.get('/v1/integrations/connections')).body.data as Json[]).map((c) => c.id),
    ).not.toContain(id);

    const cur = await admin().get(`/v1/integrations/connections/${id}`);
    const del = await admin().del(`/v1/integrations/connections/${id}`, undefined, {
      headers: { 'if-match': String(cur.headers.etag) },
    });
    expect(del.status, del.raw).toBe(204);
    expect(
      (
        await ownerTenantSql(t.tenantId, `select 1 from app.integration_connection where id = $1`, [
          id,
        ])
      ).rows,
    ).toHaveLength(0);
  });

  it('tests a URL and token: plain answers, and the SSRF refusals (loopback, metadata, private, a name resolving to loopback)', async () => {
    const test = async (base_url: string, token = FAKE_TOKEN) => {
      const res = await admin().post('/v1/integrations/snipeit/test', { base_url, token });
      expect(res.status, res.raw).toBe(200);
      return res.body as Json;
    };
    expect(await test(fake.url)).toMatchObject({ ok: true, kind: null, assets_total: ASSETS });
    expect((await test(fake.url)).estimate.per_asset_history_minutes).toBe(Math.ceil(ASSETS / 120));
    expect(await test(fake.url, 'WRONG-TOKEN')).toMatchObject({ ok: false, kind: 'unauthorized' });
    expect(await test(`${fake.url}/notsnipe`)).toMatchObject({ ok: false, kind: 'not-snipeit' });
    expect(await test(other.url)).toMatchObject({ ok: false, kind: 'blocked-address' });
    expect(await test('http://169.254.169.254/latest')).toMatchObject({
      ok: false,
      kind: 'blocked-address',
    });
    expect(await test('http://10.1.2.3')).toMatchObject({ ok: false, kind: 'blocked-address' });
    expect(await test(`http://localhost:${fake.port}`)).toMatchObject({
      ok: false,
      kind: 'blocked-address',
    });
    expect(await test('http://[::1]:80')).toMatchObject({ ok: false, kind: 'blocked-address' });
    expect(await test('ftp://snipe.example.com')).toMatchObject({ ok: false, kind: 'invalid-url' });
    // a run against a refused address never gets a step that connects
    const run = await start(admin(), {
      connection: { base_url: 'http://169.254.169.254', token: FAKE_TOKEN },
    });
    const ended = await drive(admin(), t.tenantId, run.id);
    expect(ended.state).toBe('failed');
    expect(ended.error).toMatch(/private or reserved/);
    expect((await admin().post(`/v1/integrations/snipeit/runs/${run.id}/cancel`, {})).status).toBe(
      200,
    );
  });

  it('refuses a run without a connection, and other roles', async () => {
    const res = await admin().post('/v1/integrations/snipeit/runs', {
      connection_id: '0197a3c2-0000-7000-8000-000000000000',
    });
    expect(res.status, res.raw).toBe(422);
    const both = await admin().post('/v1/integrations/snipeit/runs', {});
    expect(both.status).toBe(422);
    const manager = await createUser(ih.h.app, t, 'asset_manager');
    expect((await manager.client.get('/v1/integrations/snipeit/runs')).status).toBe(403);
    expect(
      (
        await manager.client.post('/v1/integrations/snipeit/test', {
          base_url: fake.url,
          token: FAKE_TOKEN,
        })
      ).status,
    ).toBe(403);
  });

  // ------------------------------------------------------------------------------------------ the import

  let firstRun: Json;

  it('imports everything: read, dry run (nothing written), commit; the reconciliation adds up', async () => {
    const before = await registryCounts(t.tenantId);
    const run = await start(admin(), { ...inline(), include_history: true, include_files: true });
    expect(run.state).toBe('fetching');
    // a crash in the middle of reading: the step is rolled back and done again, nothing twice
    await stepRun(t.tenantId, run.id, true).catch(() => undefined);
    const fetched = await drive(admin(), t.tenantId, run.id);
    expect(fetched.state, fetched.error ?? '').toBe('fetched');
    const c = fetched.counts as Record<string, Json>;
    expect(c.assets).toMatchObject({ source: ASSETS, staged: ASSETS });
    expect(c.users!.staged).toBe(fake.dataset.users.length);
    expect(c.custom_fields!.staged).toBe(6);
    expect(c.license_seats!.staged).toBe(13);
    expect(c.history!.staged).toBe(fake.dataset.activity.length);
    expect(fetched.estimate.exact).toBe(true);
    const staged = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n, count(*) filter (where data::text like '%DEMO-KEY%')::int as keys, count(key_secret)::int as secrets from app.snipeit_record where run_id = $1`,
      [run.id],
    );
    expect(staged.rows[0].keys).toBe(0); // licence keys are never in the staged JSON
    expect(staged.rows[0].secrets).toBe(2);

    // the dry run: child imports through the M2 machinery, nothing written
    expect((await admin().post(`/v1/integrations/snipeit/runs/${run.id}/dry-run`, {})).status).toBe(
      202,
    );
    const dry = await drive(admin(), t.tenantId, run.id);
    expect(dry.state, dry.error ?? '').toBe('dry_run_done');
    const { audit_other: _a, outbox_other: _o, ...unchanged } = before;
    expect(await registryCounts(t.tenantId)).toMatchObject(unchanged);
    const dc = dry.counts as Record<string, Json>;
    expect(dc.assets!.plan.create).toBe(ASSETS);
    expect(dc.companies!.plan.skip).toBe(1);
    expect(dry.child_imports.asset).toBeTruthy();
    const childRows = await admin().get(`/v1/imports/${dry.child_imports.license}/rows?limit=50`);
    expect(childRows.status).toBe(200);
    expect(childRows.raw).not.toContain('DEMO-KEY');
    expect(dry.dry_run_digest).toMatch(/^[0-9a-f]{64}$/);
    // a child import is run by its Snipe-IT run, not through the imports API
    const direct = await admin().post(`/v1/imports/${dry.child_imports.asset}/dry-run`, {});
    expect(direct.status, direct.raw).toBe(409);

    // a stale digest is refused, then the import
    const stale = await admin().post(
      `/v1/integrations/snipeit/runs/${run.id}/commit`,
      { dry_run_digest: '0'.repeat(64) },
      { headers: { 'idempotency-key': `s-${run.id}` } },
    );
    expect(stale.status).toBe(409);
    const go = await admin().post(
      `/v1/integrations/snipeit/runs/${run.id}/commit`,
      { dry_run_digest: dry.dry_run_digest },
      { headers: { 'idempotency-key': `c-${run.id}` } },
    );
    expect(go.status, go.raw).toBe(202);
    // a crash during the commit: rolled back, done again without duplicates
    await stepRun(t.tenantId, run.id, true).catch(() => undefined);
    const done = await drive(admin(), t.tenantId, run.id);
    expect(done.state, done.error ?? JSON.stringify(done.counts)).toBe('completed');
    firstRun = done;
    const r = done.counts as Record<string, Json>;

    const assets = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n from app.asset where external_source = 'snipeit'`,
    );
    expect(assets.rows[0].n).toBe(ASSETS);
    expect(r.assets!.result.created).toBe(ASSETS);
    expect(r.users!.result.created + r.users!.result.error).toBe(fake.dataset.users.length);
    expect(r.locations!.result.created).toBeGreaterThanOrEqual(4);
    expect(r.licenses!.result.created).toBe(3);
    expect(r.license_seats!.result.created).toBe(4);
    expect(r.accessories!.result.created).toBe(1);
    expect(r.consumables!.result.created).toBe(1);
    expect(r.maintenances!.result.created).toBe(2);
    expect(r.maintenances!.result.skipped).toBe(1);
    expect(r.history!.result.created).toBe(fake.dataset.activity.length);
    expect(r.files!.result.created).toBe(2);
    expect(r.files!.result.error).toBe(1); // the .exe
    expect(r.custom_fields!.result.created).toBe(5);
    expect(r.custom_fields!.reasons.map((x: Json) => x.code)).toContain('encrypted-field');
    expect(r.companies!.result.skipped).toBe(1);

    // values landed where they belong
    const chrome = await ownerTenantSql(
      t.tenantId,
      `select a.serial, a.custom_data, m.name as model from app.asset a join app.asset_model m on m.id = a.model_id where a.external_id = $1`,
      [String(ASSETS)],
    );
    expect(chrome.rows[0].model).toBe(`Chromebook 314${sfx}`);
    expect(chrome.rows[0].custom_data).toMatchObject({
      org_unit_path: '/Students/Grade 5',
      os_version: '120.0.6099.235',
      auto_update_expiration: '2030-06-01',
    });
    // the org unit names the department, as in the Google Admin import (ED-71, founder 2026-12-08)
    const dept = await ownerTenantSql(
      t.tenantId,
      `select d.name from app.asset a join app.department d on d.id = a.department_id where a.external_id = $1`,
      [String(ASSETS)],
    );
    expect(dept.rows[0]?.name).toBe('Students / Grade 5');
    const six = await ownerTenantSql(
      t.tenantId,
      `select purchase_cost_minor::int as cost, warranty_end::text as w from app.asset where external_id = '6'`,
    );
    expect(six.rows[0]).toMatchObject({ cost: 229710, w: '2026-02-27' });
    const checkedOut = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n from app.assignment s join app.asset a on a.id = s.asset_id where a.external_source = 'snipeit' and s.checked_in_at is null and s.person_id is not null`,
    );
    expect(checkedOut.rows[0].n).toBeGreaterThan(50);
    const hist = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n, min(at)::text as first from app.asset_history where actor_type = 'integration' and payload->>'source' = 'snipeit'`,
    );
    expect(hist.rows[0].n).toBe(fake.dataset.activity.length);
    expect(hist.rows[0].first).toMatch(/^2023-03-01/);
    const lic = await admin().get(`/v1/licenses?q=${encodeURIComponent(`Office 365${sfx}`)}`);
    const office = (lic.body.data as Json[])[0]!;
    expect(office.has_key).toBe(true);
    const reveal = await admin().post(`/v1/licenses/${office.id}/reveal-key`, {});
    expect(reveal.body.key).toBe('DEMO-KEY-AAAA-BBBB');
    const keysInRows = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n from app.import_row where raw::text like '%DEMO-KEY%'`,
    );
    expect(keysInRows.rows[0].n).toBe(0);

    // the one-off connection and the staging are gone; the run keeps its report
    expect(done.connection_id).toBeNull();
    expect(
      (
        await ownerTenantSql(
          t.tenantId,
          `select count(*)::int as n from app.snipeit_record where run_id = $1 and object_type = 'users'`,
          [run.id],
        )
      ).rows[0].n,
    ).toBe(0);
    const conns = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n from app.integration_connection where not saved`,
    );
    expect(conns.rows[0].n).toBe(0);
    // the token is nowhere in the database
    const anywhere = await ownerTenantSql(
      t.tenantId,
      `select (select count(*) from app.audit_log a where a::text like '%' || $1 || '%')::int as audit, (select count(*) from app.snipeit_run r where r::text like '%' || $1 || '%')::int as runs`,
      [FAKE_TOKEN],
    );
    expect(anywhere.rows[0]).toEqual({ audit: 0, runs: 0 });

    // tenant B cannot see the run
    expect((await b.admin.get(`/v1/integrations/snipeit/runs/${run.id}`)).status).toBe(404);
    expect(((await b.admin.get('/v1/integrations/snipeit/runs')).body.data as Json[]).length).toBe(
      0,
    );
  });

  it('a field key that exists in another category only: the field is added to the category and every value kept (M5 run 2026-12-09, bug 2)', async () => {
    // as in the demo seed: `mac_address` is a field of Network equipment (a default category); the Snipe-IT laptops
    // have a MAC Address
    const net = (await m.admin.get('/v1/categories?q=Network%20equipment')).body.data[0] as Json;
    expect(net.name).toBe('Network equipment');
    const netField = await m.admin.post('/v1/custom-fields', {
      key: 'mac_address',
      label: 'MAC address',
      data_type: 'text',
      category_id: net.id,
      help_text: 'The MAC of the main interface',
    });
    expect(netField.status, netField.raw).toBe(201);
    const laptops = mixed.dataset.hardware.filter(
      (a) => (a.custom_fields as Json | undefined)?.['MAC Address'],
    );
    expect(laptops.length).toBe(10);

    const run = await start(m.admin, {
      connection: { base_url: mixed.url, token: FAKE_TOKEN, rate_per_minute: 6000 },
    });
    expect((await drive(m.admin, m.tenantId, run.id)).state).toBe('fetched');
    expect((await m.admin.post(`/v1/integrations/snipeit/runs/${run.id}/dry-run`, {})).status).toBe(
      202,
    );
    const dry = await drive(m.admin, m.tenantId, run.id);
    expect(dry.state, dry.error ?? '').toBe('dry_run_done');
    const dc = dry.counts as Record<string, Json>;
    expect(dc.custom_fields!.reasons).toContainEqual(
      expect.objectContaining({ phase: 'dry_run', code: 'exists-in-categories', n: 1 }),
    );
    // the dry run says what happens to each laptop's value; no row says it is ignored
    expect(dc.assets!.reasons).toContainEqual(
      expect.objectContaining({ phase: 'dry_run', code: 'custom-field-added', n: laptops.length }),
    );
    const ignored = await ownerTenantSql(
      m.tenantId,
      `select count(*)::int as n from app.import_row where job_id = $1 and warnings::text like '%mac_address%'`,
      [dry.child_imports.asset],
    );
    expect(ignored.rows[0].n).toBe(0);
    // nothing written by the dry run
    const before = await ownerTenantSql(
      m.tenantId,
      `select count(*)::int as n from app.custom_field_def where key = 'mac_address'`,
    );
    expect(before.rows[0].n).toBe(1);

    const go = await m.admin.post(
      `/v1/integrations/snipeit/runs/${run.id}/commit`,
      { dry_run_digest: dry.dry_run_digest },
      { headers: { 'idempotency-key': `c-${run.id}` } },
    );
    expect(go.status, go.raw).toBe(202);
    const done = await drive(m.admin, m.tenantId, run.id);
    expect(done.state, done.error ?? JSON.stringify(done.counts)).toBe('completed');
    const r = done.counts as Record<string, Json>;
    expect(r.assets!.result.created).toBe(12);
    expect(r.assets!.reasons).toContainEqual(
      expect.objectContaining({ phase: 'commit', code: 'custom-field-added', n: 1 }),
    );
    // a value that does not fit its type is reported too ("sixteen" for RAM (GB), a field the import creates)
    expect(r.assets!.reasons).toContainEqual(
      expect.objectContaining({ phase: 'commit', code: 'custom-value-dropped', n: 1 }),
    );
    const codes = (r.assets!.reasons as Json[]).map((x) => x.code);
    expect(codes).not.toContain('custom-value-not-imported');
    expect(codes).not.toContain('custom-field-not-added');

    // the field now exists for the laptops' category too, like the one of Network equipment (left as it was)
    const defs = await ownerTenantSql(
      m.tenantId,
      `select c.name as category, d.label, d.data_type, d.help_text, d.version from app.custom_field_def d join app.category c on c.id = d.category_id where d.key = 'mac_address' and d.archived_at is null order by c.name`,
    );
    expect(defs.rows).toEqual([
      {
        category: `Laptops${sfx}m`,
        label: 'MAC address',
        data_type: 'text',
        help_text: 'The MAC of the main interface',
        version: 1,
      },
      {
        category: 'Network equipment',
        label: 'MAC address',
        data_type: 'text',
        help_text: 'The MAC of the main interface',
        version: 1,
      },
    ]);
    // every laptop keeps its MAC address
    const values = await ownerTenantSql(
      m.tenantId,
      `select external_id, custom_data->>'mac_address' as mac from app.asset where external_source = 'snipeit' and custom_data ? 'mac_address' order by external_id::int`,
    );
    expect(values.rows).toHaveLength(laptops.length);
    for (const row of values.rows as Array<{ external_id: string; mac: string }>) {
      const src = laptops.find((a) => String(a.id) === row.external_id)!;
      expect(row.mac).toBe((src.custom_fields as Json)['MAC Address'].value);
    }
    const one = values.rows[0] as { external_id: string };
    const asset = await ownerTenantSql(
      m.tenantId,
      `select id from app.asset where external_source = 'snipeit' and external_id = $1`,
      [one.external_id],
    );
    const read = await m.admin.get(`/v1/assets/${asset.rows[0].id}`);
    expect(read.body.custom_data).toMatchObject({
      mac_address: expect.stringMatching(/^00:11:22:33:44:/),
    });
  });

  it('a re-run updates and never duplicates; 429 answers are waited out', async () => {
    expect(firstRun).toBeTruthy();
    const before = await registryCounts(t.tenantId);
    fake.throttleEvery = 7;
    fake.dataset.hardware[0]!.name = 'Renamed in Snipe-IT';
    const run = await start(admin(), { ...inline(), include_history: true });
    const fetched = await drive(admin(), t.tenantId, run.id);
    fake.throttleEvery = 0;
    expect(fetched.state, fetched.error ?? '').toBe('fetched');
    expect(fetched.throttled).toBeGreaterThan(0);
    await admin().post(`/v1/integrations/snipeit/runs/${run.id}/dry-run`, {});
    const dry = await drive(admin(), t.tenantId, run.id);
    expect(dry.counts.assets.plan.create).toBe(0);
    await admin().post(
      `/v1/integrations/snipeit/runs/${run.id}/commit`,
      { dry_run_digest: dry.dry_run_digest },
      { headers: { 'idempotency-key': `c2-${run.id}` } },
    );
    const done = await drive(admin(), t.tenantId, run.id);
    expect(done.state, done.error ?? '').toBe('completed');
    const after = await registryCounts(t.tenantId);
    expect(after.assets).toBe(before.assets);
    expect(after.people).toBe(before.people);
    expect(after.locations).toBe(before.locations);
    expect(after.models).toBe(before.models);
    expect(done.counts.assets.result.created).toBe(0);
    expect(done.counts.assets.result.updated).toBeGreaterThanOrEqual(1);
    expect(done.counts.history.result.created).toBe(0);
    const renamed = await ownerTenantSql(
      t.tenantId,
      `select name from app.asset where external_source = 'snipeit' and external_id = '1'`,
    );
    expect(renamed.rows[0].name).toBe('Renamed in Snipe-IT');
    const lic = await ownerTenantSql(
      t.tenantId,
      `select count(*)::int as n from app.license where name like $1`,
      [`%${sfx}%`],
    );
    expect(lic.rows[0].n).toBe(3);
  });

  it('a failed read resumes from its checkpoint after the source is back; cancel deletes a one-off connection', async () => {
    fake.failing.add('/users');
    const run = await start(admin(), { ...inline(), objects: ['users'] });
    const failed = await drive(admin(), t.tenantId, run.id);
    expect(failed.state).toBe('failed');
    expect(failed.failed_phase).toBe('fetching');
    expect(failed.error).toMatch(/server error/);
    fake.failing.clear();
    expect((await admin().post(`/v1/integrations/snipeit/runs/${run.id}/resume`, {})).status).toBe(
      202,
    );
    const fetched = await drive(admin(), t.tenantId, run.id);
    expect(fetched.state, fetched.error ?? '').toBe('fetched');
    expect(fetched.counts.users.staged).toBe(fake.dataset.users.length);
    const cancelled = await admin().post(`/v1/integrations/snipeit/runs/${run.id}/cancel`, {});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.state).toBe('cancelled');
    expect(cancelled.body.connection_id).toBeNull();
    expect((await admin().post(`/v1/integrations/snipeit/runs/${run.id}/resume`, {})).status).toBe(
      409,
    );
  });

  // ---------------------------------------------------------------- security review 2026-12-16: staging is bounded

  /** Ends the runs a test left (their staging is deleted), so the next test starts with nothing staged. */
  const cancelOpenRuns = async () => {
    const open = await ownerTenantSql(
      t.tenantId,
      `select id from app.snipeit_run where state not in ('completed', 'cancelled')`,
    );
    for (const r of open.rows as Array<{ id: string }>)
      await admin().post(`/v1/integrations/snipeit/runs/${r.id}/cancel`, {});
  };

  it('a source that answers more rows than asked for, forever: rows cut to the page, the run fails at the plan limit', async () => {
    fake.flood = { path: '/users', pad: 0 };
    try {
      const run = await start(admin(), { ...inline(), objects: ['users'] });
      // before the limits this read on without end (1,500 new users a request, a billion announced)
      const failed = await drive(admin(), t.tenantId, run.id, 20);
      expect(failed.state).toBe('failed');
      expect(failed.failed_phase).toBe('fetching');
      expect(failed.error).toMatch(/more users than one import takes/);
      const users = failed.counts.users;
      expect(users.reasons).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'staging-limit' })]),
      );
      const staged = await ownerTenantSql(
        t.tenantId,
        `select count(*)::int as n from app.snipeit_record where run_id = $1 and object_type = 'users'`,
        [run.id],
      );
      // at most one page (500, the page size) past the plan's rows of one import (Free: 5,000)
      expect(staged.rows[0].n).toBe(users.staged);
      expect(users.staged).toBeLessThanOrEqual(100_000 + 500);
      expect(users.staged % 500).toBe(0);
    } finally {
      fake.flood = null;
      await cancelOpenRuns();
    }
  });

  it('the bytes staged by the organisation are capped: the run fails with a plain sentence', async () => {
    const config = (runner as unknown as { d: { config: Record<string, unknown> } }).d;
    const before = config.config;
    config.config = { ...before, SNIPEIT_MAX_STAGED_BYTES: 1024 * 1024 };
    fake.flood = { path: '/users', pad: 4000 };
    try {
      const run = await start(admin(), { ...inline(), objects: ['users'] });
      const failed = await drive(admin(), t.tenantId, run.id, 20);
      expect(failed.state).toBe('failed');
      expect(failed.error).toMatch(
        /larger than your organisation may hold while it is imported \(1 MiB/,
      );
      // one page of 500 padded users (about 2 MB) went past the 1 MiB: the run stopped there
      expect(failed.counts.users.staged).toBe(500);
    } finally {
      fake.flood = null;
      config.config = before;
      await cancelOpenRuns();
    }
  });

  it('a source that ignores the offset: reading stops when a full page brings nothing new', async () => {
    fake.stuck = '/locations';
    try {
      const run = await start(admin(), { ...inline(), objects: ['locations'] });
      const fetched = await drive(admin(), t.tenantId, run.id, 20);
      expect(fetched.state, fetched.error ?? '').toBe('fetched');
      expect(fetched.counts.locations.staged).toBe(500);
      expect(fetched.counts.locations.reasons).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'source-not-advancing' })]),
      );
    } finally {
      fake.stuck = null;
      await cancelOpenRuns();
    }
  });
});
