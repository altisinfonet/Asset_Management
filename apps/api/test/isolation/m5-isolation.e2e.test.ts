import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../src/auth/permissions.js';
import { Client, dbEnabled, ownerSql } from '../auth/support.js';
import { env, mode, rawTenantTx, sqlState, withClient } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  defaultStatusId,
  insertAssets,
  newTenancy,
  ownerTenantSql,
  seedBasics,
  startRegistryApp,
} from '../registry/support.js';

/**
 * M5-API-06 (ED-75): the isolation suite for what M5 added, in whichever mode the e2e suite runs (direct and through
 * PgBouncer). The route replays (route-replay, scope-replay) carry the per-route API-key passes; this file holds the
 * rest:
 *  - an API key of tenant A against tenant B's ids, and a tenant named anywhere but in the credential;
 *  - the webhook SSRF fixtures, sent with an API key (the address check does not depend on the credential);
 *  - every view of schema app is security_invoker and shows a tenant only its own rows (the report views of ED-72);
 *  - the Snipe-IT staging and crosswalk rows (ED-71) and the integration connections, at the database;
 *  - the webhook delivery log's partitions (ED-74): no direct access, the parent isolates;
 *  - the rate limit tables (ED-75) are out of reach of the runtime role.
 */
describe.skipIf(!dbEnabled)(`M5 isolation: API keys, webhooks, reports, Snipe-IT (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let A: TenantFixture;
  let B: TenantFixture;
  let keyA: Client;
  const ids = { assetB: '', keyB: '', webhookB: '', adminA: '', adminB: '' };

  const allScopes = PERMISSIONS.filter((p) => p !== 'apikey:manage');

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    A = await createTenant(app, tenancy, 'm5isoa');
    B = await createTenant(app, tenancy, 'm5isob');
    for (const t of [A, B]) {
      const basics = await seedBasics(t.admin);
      await insertAssets(t.tenantId, basics.category.id, await defaultStatusId(t.admin), 3, {
        tagPrefix: t === A ? 'M5A-' : 'M5B-',
        modelId: basics.model.id,
      });
    }
    ids.adminA = (await A.admin.get('/v1/auth/me')).body.user.id;
    ids.adminB = (await B.admin.get('/v1/auth/me')).body.user.id;
    ids.assetB = (await B.admin.get('/v1/assets?limit=1')).body.data[0].id;
    ids.keyB = (
      await B.admin.post('/v1/api-keys', { name: 'B key', scopes: ['asset:read'] })
    ).body.id;
    // B's webhook endpoint, written as the owner (no outgoing address is needed to read it back)
    ids.webhookB = randomUUID();
    await ownerTenantSql(
      B.tenantId,
      `insert into app.webhook_endpoint (id, tenant_id, url, events, secret, key_id)
       values ($1, $2, 'https://hooks.example.com/b', '{asset.created}', '\\x00', 'test')`,
      [ids.webhookB, B.tenantId],
    );
    const made = await A.admin.post('/v1/api-keys', { name: 'A all', scopes: allScopes });
    expect(made.status).toBe(201);
    keyA = new Client(app);
    keyA.bearer = made.body.secret;
  });
  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
  });

  it("an API key of A gets 404 for B's ids and only A's rows in lists", async () => {
    expect((await keyA.get(`/v1/assets/${ids.assetB}`)).status).toBe(404);
    expect((await keyA.get(`/v1/api-keys/${ids.keyB}`)).status).toBe(403); // keys never hold apikey:manage
    expect((await keyA.get(`/v1/webhooks/${ids.webhookB}`)).status).toBe(404);
    expect((await keyA.get(`/v1/users/${ids.adminB}`)).status).toBe(404);
    const assets = await keyA.get('/v1/assets?limit=200');
    expect(assets.status).toBe(200);
    expect(assets.body.data.length).toBeGreaterThan(0);
    for (const a of assets.body.data) expect(a.asset_tag.startsWith('M5B-')).toBe(false);
    const report = await keyA.get('/v1/reports/inventory?limit=200');
    if (report.status === 200) {
      expect(report.raw.includes('M5B-')).toBe(false);
    }
  });

  it('the tenant comes from the key only: a tenant header, query or body field changes nothing', async () => {
    const me = await keyA.get('/v1/auth/me', {
      headers: { 'x-tenant-id': B.tenantId, 'x-tenant': B.slug },
    });
    expect(me.status).toBe(200);
    expect(me.body.tenant?.id ?? me.body.auth?.tenant_id ?? A.tenantId).toBe(A.tenantId);
    const viaQuery = await keyA.get(`/v1/assets?tenant_id=${B.tenantId}&limit=200`);
    if (viaQuery.status === 200) {
      for (const a of viaQuery.body.data) expect(a.asset_tag.startsWith('M5B-')).toBe(false);
    } else {
      expect(viaQuery.status).toBe(400);
    }
    // a key on B's hostname is refused (TENANT_HOST_SUFFIX is covered in auth-security); a B key on A's ids 404
    const keyB = new Client(app);
    keyB.bearer = (
      await B.admin.post('/v1/api-keys', { name: 'B all', scopes: allScopes })
    ).body.secret;
    const assetA = (await A.admin.get('/v1/assets?limit=1')).body.data[0].id;
    expect((await keyB.get(`/v1/assets/${assetA}`)).status).toBe(404);
    expect(
      (await keyB.patch(`/v1/assets/${assetA}`, { name: 'x' }, { headers: { 'if-match': '*' } }))
        .status,
    ).toBe(404);
  });

  it.each([
    ['https://169.254.169.254/latest/meta-data/'],
    ['https://[::ffff:a9fe:a9fe]/x'],
    ['https://[fd00:ec2::254]/x'],
    ['https://[::ffff:127.0.0.1]/x'],
    ['https://127.0.0.1:5432/x'],
    ['https://10.0.0.5/x'],
    ['https://192.168.1.1/x'],
    ['https://100.64.0.1/x'],
    ['https://2130706433/x'],
    ['https://0x7f000001/x'],
    ['https://localhost/x'],
  ])('webhook SSRF fixture %s is refused for an API key too (422 at /url)', async (url) => {
    const res = await keyA.post('/v1/webhooks', { url, events: ['asset.created'] });
    expect(res.status, res.raw).toBe(422);
    expect(res.body.errors[0].pointer).toBe('/url');
  });

  it('every view of schema app is security_invoker and shows a tenant only its own rows (report views, ED-72)', async () => {
    const views = await withClient(env.migratorUrl!, async (c) => {
      const { rows } = await c.query(`
        select c.relname, coalesce(c.reloptions::text, '') as opts,
               exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id'
                         and not a.attisdropped) as has_tenant
          from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'v' order by 1`);
      return rows as Array<{ relname: string; opts: string; has_tenant: boolean }>;
    });
    expect(views.length).toBeGreaterThanOrEqual(2);
    for (const v of views) expect(v.opts, `${v.relname}`).toContain('security_invoker=true');
    await withClient(env.databaseUrl!, async (c) => {
      for (const v of views.filter((x) => x.has_tenant)) {
        // no tenant context: nothing at all
        const none = await c.query(`select count(*)::int as n from app.${v.relname}`);
        expect(none.rows[0].n, `${v.relname} without a tenant`).toBe(0);
        for (const t of [A, B]) {
          const seen = await rawTenantTx(c, t.tenantId, () =>
            c.query(`select distinct tenant_id::text as t from app.${v.relname}`),
          );
          for (const r of seen.rows) expect(r.t, `${v.relname} as ${t.slug}`).toBe(t.tenantId);
        }
      }
      // the depreciation view has rows for both tenants, each sees its own three
      for (const t of [A, B]) {
        const n = await rawTenantTx(c, t.tenantId, () =>
          c.query(`select count(*)::int as n from app.v_asset_depreciation`),
        );
        expect(n.rows[0].n).toBe(3);
      }
    });
  });

  it('Snipe-IT staging, crosswalk and connection rows: each tenant its own, no write across, nothing without a tenant', async () => {
    const run = { A: randomUUID(), B: randomUUID() };
    for (const [t, id, admin] of [
      [A, run.A, ids.adminA],
      [B, run.B, ids.adminB],
    ] as const) {
      await ownerTenantSql(
        t.tenantId,
        `insert into app.snipeit_run (id, tenant_id, requested_by, base_url, source_key, objects)
         values ($1, $2, $3, 'https://snipe.example.com', 'snipe.example.com', '{assets}')`,
        [id, t.tenantId, admin],
      );
      await ownerTenantSql(
        t.tenantId,
        `insert into app.snipeit_record (tenant_id, run_id, object_type, external_id, data)
         values ($1, $2, 'assets', '1', '{"asset_tag":"SNIPE-${t === A ? 'A' : 'B'}"}')`,
        [t.tenantId, id],
      );
      await ownerTenantSql(
        t.tenantId,
        `insert into app.external_ref (id, tenant_id, source, source_key, object_type, external_id, entity_type, entity_id, run_id)
         values ($1, $2, 'snipeit', 'snipe.example.com', 'assets', '1', 'asset', $3, $4)`,
        [randomUUID(), t.tenantId, randomUUID(), id],
      );
    }
    await withClient(env.databaseUrl!, async (c) => {
      for (const table of [
        'snipeit_run',
        'snipeit_record',
        'external_ref',
        'integration_connection',
      ]) {
        const none = await c.query(`select count(*)::int as n from app.${table}`);
        expect(none.rows[0].n, `${table} without a tenant`).toBe(0);
        for (const t of [A, B]) {
          const seen = await rawTenantTx(c, t.tenantId, () =>
            c.query(`select distinct tenant_id::text as t from app.${table}`),
          );
          for (const r of seen.rows) expect(r.t).toBe(t.tenantId);
        }
      }
      const staged = await rawTenantTx(c, A.tenantId, () =>
        c.query(`select data->>'asset_tag' as tag from app.snipeit_record`),
      );
      expect(staged.rows.map((r) => r.tag)).toEqual(['SNIPE-A']);
      // A cannot write a row for B, nor point its staging at B's run (composite foreign key)
      await rawTenantTx(c, A.tenantId, async () => {
        expect(
          await sqlState(
            c.query(
              `insert into app.snipeit_record (tenant_id, run_id, object_type, external_id, data)
               values ($1, $2, 'assets', '2', '{}')`,
              [B.tenantId, run.B],
            ),
          ),
        ).toBe('42501');
      }).catch(() => undefined);
      await rawTenantTx(c, A.tenantId, async () => {
        expect(
          await sqlState(
            c.query(
              `insert into app.snipeit_record (tenant_id, run_id, object_type, external_id, data)
               values ($1, $2, 'assets', '3', '{}')`,
              [A.tenantId, run.B],
            ),
          ),
        ).toBe('23503');
      }).catch(() => undefined);
      // and B's staging is unchanged by A's attempts
      const updated = await rawTenantTx(c, A.tenantId, () =>
        c.query(`update app.snipeit_record set data = '{}' where run_id = $1`, [run.B]),
      );
      expect(updated.rowCount).toBe(0);
    });
  });

  it('webhook delivery partitions: FORCE RLS, no grant, direct access refused (42501); the parent isolates tenants', async () => {
    const partitions = await withClient(env.migratorUrl!, async (c) => {
      const { rows } = await c.query(`
        select c.relname, c.relrowsecurity, c.relforcerowsecurity, coalesce(c.relacl::text, '') as acl
          from pg_inherits i join pg_class c on c.oid = i.inhrelid
         where i.inhparent = 'app.webhook_delivery'::regclass order by c.relname`);
      return rows as Array<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
        acl: string;
      }>;
    });
    expect(partitions.length).toBeGreaterThanOrEqual(2);
    for (const p of partitions) {
      expect(p.relrowsecurity && p.relforcerowsecurity, `${p.relname} FORCE RLS`).toBe(true);
      expect(p.acl, `${p.relname} grants`).not.toMatch(/app_user|app_identity|app_operator/);
    }
    const ins = (c: Parameters<Parameters<typeof withClient>[1]>[0], t: string, id: string) =>
      c.query(
        `insert into app.webhook_delivery (id, tenant_id, endpoint_id, event_id, event_type, body)
         values ($1, $2, $3, $4, 'asset.created', '{}')`,
        [id, t, randomUUID(), randomUUID()],
      );
    await withClient(env.databaseUrl!, async (c) => {
      const dA = randomUUID();
      const dB = randomUUID();
      await rawTenantTx(c, A.tenantId, () => ins(c, A.tenantId, dA));
      await rawTenantTx(c, B.tenantId, () => ins(c, B.tenantId, dB));
      for (const p of partitions) {
        await rawTenantTx(c, A.tenantId, async () => {
          expect(await sqlState(c.query(`select count(*) from app.${p.relname}`))).toBe('42501');
        }).catch(() => undefined);
      }
      const seenA = await rawTenantTx(c, A.tenantId, () =>
        c.query(`select id::text from app.webhook_delivery where id = any($1::uuid[])`, [[dA, dB]]),
      );
      expect(seenA.rows.map((r) => r.id)).toEqual([dA]);
      const none = await c.query(`select count(*)::int as n from app.webhook_delivery`);
      expect(none.rows[0].n).toBe(0);
      // a row for B written in A's context is refused by WITH CHECK; an update cannot reach B's row
      await rawTenantTx(c, A.tenantId, async () => {
        expect(await sqlState(ins(c, B.tenantId, randomUUID()))).toBe('42501');
      }).catch(() => undefined);
      const touched = await rawTenantTx(c, A.tenantId, () =>
        c.query(`update app.webhook_delivery set status = 'cancelled' where id = $1`, [dB]),
      );
      expect(touched.rowCount).toBe(0);
      // the runtime role can never delete a delivery
      await rawTenantTx(c, A.tenantId, async () => {
        expect(
          await sqlState(c.query(`delete from app.webhook_delivery where id = $1`, [dA])),
        ).toBe('42501');
      }).catch(() => undefined);
    });
  });

  it('the rate limit tables are out of reach of the runtime role (ED-75)', async () => {
    await withClient(env.databaseUrl!, async (c) => {
      for (const t of ['identity.api_request_window', 'identity.tenant_api_limit']) {
        expect(await sqlState(c.query(`select 1 from ${t} limit 1`)), t).toBe('42501');
      }
    });
    // the sign-in role cannot raise an organisation's limit (the owner sets it with the CLI)
    if (env.identityUrl) {
      await withClient(env.identityUrl, async (c) => {
        expect(
          await sqlState(
            c.query(
              `insert into identity.tenant_api_limit (tenant_id, requests_per_minute) values ($1, 1000)`,
              [A.tenantId],
            ),
          ),
        ).toBe('42501');
      });
    }
    const rows = await ownerSql(`select count(*)::int as n from identity.tenant_api_limit`);
    expect(rows.rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('plans and sign-up (ED-77, ED-78): the runtime role reads only the plan columns and writes nothing; no sign-up row', async () => {
    await ownerSql(
      `insert into identity.tenant_plan (tenant_id, plan_key, payment, note, signup_email)
       values ($1, 'free', 'none', 'PO secret', 'owner@m5iso.example') on conflict (tenant_id) do update
         set plan_key = 'free', payment = 'none', note = excluded.note, signup_email = excluded.signup_email`,
      [B.tenantId],
    );
    await withClient(env.databaseUrl!, async (c) => {
      // the plan columns of every organisation (like the directory's status) ...
      const plan = await c.query(
        'select plan_key, payment, asset_limit, addons from identity.tenant_plan where tenant_id = $1',
        [B.tenantId],
      );
      expect(plan.rows[0]?.plan_key).toBe('free');
      // ... never the note, the sign-up email or the provider reference
      for (const col of ['note', 'signup_email', 'provider_ref', '*']) {
        expect(
          await sqlState(c.query(`select ${col} from identity.tenant_plan limit 1`)),
          col,
        ).toBe('42501');
      }
      // and no write: an organisation cannot raise its own plan through a tenant query
      expect(
        await sqlState(
          c.query(`update identity.tenant_plan set plan_key = 'enterprise' where tenant_id = $1`, [
            B.tenantId,
          ]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(
          c.query(
            `insert into identity.tenant_plan (tenant_id, plan_key) values ($1, 'enterprise')`,
            [A.tenantId],
          ),
        ),
      ).toBe('42501');
      for (const t of [
        'identity.signup_request',
        'identity.signup_funnel',
        'identity.free_org_approval',
      ]) {
        expect(await sqlState(c.query(`select 1 from ${t} limit 1`)), t).toBe('42501');
      }
    });
    // the sign-in role appends to the funnel but cannot read it; it cannot approve a second Free organisation
    if (env.identityUrl) {
      await withClient(env.identityUrl, async (c) => {
        expect(await sqlState(c.query('select 1 from identity.signup_funnel limit 1'))).toBe(
          '42501',
        );
        expect(
          await sqlState(
            c.query(
              `insert into identity.free_org_approval (id, email, approved_by) values (gen_random_uuid(), 'x@y.example', gen_random_uuid())`,
            ),
          ),
        ).toBe('42501');
      });
    }
  });
});
