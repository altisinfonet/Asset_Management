import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureReviewTenant, ReviewTenantRefusedError } from '../../src/app-review/index.js';
import { PasswordService } from '../../src/auth/index.js';
import { IdentityDb } from '../../src/identity/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { ASSETS_PER_TENANT } from '../../src/seed/seed.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import {
  DEFAULT_STATUS_LABELS,
  ensureSalesTenant,
  resetSalesDemoTenant,
  SalesDemoRefusedError,
} from '../../src/sales-demo/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { Client, dbEnabled, enrolMfa, ownerSql } from '../auth/support.js';
import { env, mode, newTenancy as newPool } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  contractViolations,
  createTenant,
  ifMatch,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
} from '../lifecycle/support.js';

/**
 * ED-110: the sales demo organisation. `cli demo:sales-tenant` creates it (Pro, marked `sales_demo`, one Owner login
 * with a password shown once) and its reset puts the demo data and the default settings back while the Owner keeps the
 * login, the sessions and two-step sign-in. A slug that is not the sales demo organisation is refused, untouched.
 */
/** The demo data's 200 assets and its loaner pool of ten Chromebooks. */
const DEMO_ASSETS = ASSETS_PER_TENANT + 10;

describe.skipIf(!dbEnabled)(`Sales demo organisation (${mode})`, () => {
  const tenancy = newTenancy();
  const retention = newPool(env.retentionUrl!, 2);
  const storage = new FakeStorageAdapter();
  const slug = `sd-${randomBytes(4).toString('hex')}`;
  const email = 'Founder@Example.com';
  let app: App;
  let other: TenantFixture;
  let password: string;
  let tenantId: string;
  let ownerId: string;
  let deps: Parameters<typeof ensureSalesTenant>[0];

  const counts = (id: string) =>
    ownerTenantSql(
      id,
      `select (select count(*) from app.asset)::int as assets,
              (select count(*) from app.person)::int as people,
              (select count(*) from app.location)::int as locations,
              (select count(*) from app.assignment)::int as loans,
              (select count(*) from app.license)::int as licences,
              (select count(*) from app.stocktake)::int as stocktakes,
              (select count(*) from app.user_account)::int as users,
              (select count(*) from app.role where is_builtin is not true)::int as custom_roles,
              (select count(*) from app.api_key)::int as api_keys,
              (select count(*) from app.status_label)::int as status_labels`,
    ).then((r) => r.rows[0] as Record<string, number>);
  const logins = async (id: string) =>
    (
      await ownerSql(
        `select (select count(*) from identity.login_identity where tenant_id = $1)::int as logins,
                (select count(*) from identity.api_key_lookup where tenant_id = $1)::int as key_lookups,
                (select count(*) from identity.mfa_factor where tenant_id = $1)::int as factors`,
        [id],
      )
    ).rows[0] as Record<string, number>;
  const labelsOf = async (id: string) =>
    (
      await ownerTenantSql(
        id,
        `select name, state_type, color, position, is_default from app.status_label
          where archived_at is null order by position`,
      )
    ).rows;
  const tenantRow = async (id: string) =>
    (await ownerTenantSql(id, `select name, language, base_currency, settings from app.tenant`))
      .rows[0];
  const signIn = async () => {
    const web = new Client(app);
    const res = await web.login(email, password, { tenant_slug: slug });
    expect(res.status, res.raw).toBe(200);
    expect(res.body.status).toBe('authenticated');
    return web;
  };

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    other = await createTenant(app, tenancy, 'sdother');
    const passwords = app.get(PasswordService, { strict: false });
    deps = {
      tenancy: tenancy as TenancyService,
      retention,
      identity: app.get(IdentityDb, { strict: false }),
      storage,
      secretBox: testPorts.secretBox,
      hashPassword: (p) => passwords.hash(p),
    };
    const created = await ensureSalesTenant(deps, { slug, email });
    expect(created.created).toBe(true);
    expect(created.password).toMatch(/^Demo-[A-Za-z0-9_-]{20}$/);
    expect(created.ownerEmail).toBe('founder@example.com');
    password = created.password!;
    tenantId = created.tenantId;
    ownerId = (await ownerTenantSql(tenantId, `select id from app.user_account`)).rows[0].id;
  }, 240_000);
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await retention.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('is created marked, on Pro, with one Owner login, the demo data and the default status labels', async () => {
    expect((await tenantRow(tenantId)).settings).toEqual({
      sales_demo: true,
      sales_demo_owner: ownerId,
    });
    const plan = await ownerSql(
      `select plan_key, payment, note, updated_by from identity.tenant_plan where tenant_id = $1`,
      [tenantId],
    );
    expect(plan.rows[0]).toEqual({
      plan_key: 'pro',
      payment: 'none',
      note: 'Sales demo organisation',
      updated_by: 'cli:demo:sales-tenant',
    });
    const c = await counts(tenantId);
    expect(c).toMatchObject({ users: 1, assets: DEMO_ASSETS, stocktakes: 1 });
    const roles = await ownerTenantSql(
      tenantId,
      `select r.key, ra.scope_type, u.status from app.role_assignment ra
         join app.role r on r.id = ra.role_id join app.user_account u on u.id = ra.user_id`,
    );
    expect(roles.rows).toEqual([{ key: 'tenant_admin', scope_type: 'tenant', status: 'active' }]);
    const labels = await labelsOf(tenantId);
    expect(labels.map((l) => [l.name, l.position])).toEqual(
      DEFAULT_STATUS_LABELS.map((l) => [l.name, l.position]),
    );
    // the labels of an organisation created the ordinary way
    expect(labels).toEqual(await labelsOf(other.tenantId));
    const credential = await ownerSql(
      `select must_change from identity.credential where tenant_id = $1 and user_id = $2`,
      [tenantId, ownerId],
    );
    expect(credential.rows).toEqual([{ must_change: false }]);
  });

  it('Review Focus 2: a reset while the Owner is signed in keeps the session; an old asset id answers 404', async () => {
    const web = await signIn();
    const assets = await web.get('/v1/assets?limit=1');
    expect(assets.status).toBe(200);
    const oldId = assets.body.data[0].id as string;

    const result = await resetSalesDemoTenant(deps, { slug });
    expect(result.attempts).toBe(1);

    expect((await web.get('/v1/auth/me')).status).toBe(200);
    expect((await web.get(`/v1/assets/${oldId}`)).status).toBe(404);
  }, 180_000);

  it('Review Focus 3: a reset undoes the changed settings, labels, roles, logins and keys; a second reset gives the same counts', async () => {
    const web = await signIn();
    const list = await web.get('/v1/status-labels?limit=200');
    const byName = (name: string) =>
      list.body.data.find((l: { name: string }) => l.name === name) as { id: string };
    const deployed = await web.get(`/v1/status-labels/${byName('Deployed').id}`);
    const renamed = await web.patch(
      `/v1/status-labels/${deployed.body.id}`,
      { name: 'In use' },
      ifMatch(deployed.headers.etag),
    );
    expect(renamed.status, renamed.raw).toBe(200);
    // a label in use cannot be archived: its few assets move to the other undeployable label first
    await ownerTenantSql(tenantId, `update app.asset set status_id = $1 where status_id = $2`, [
      byName('In repair').id,
      byName('Broken').id,
    ]);
    const broken = await web.get(`/v1/status-labels/${byName('Broken').id}`);
    expect(
      (
        await web.del(
          `/v1/status-labels/${broken.body.id}`,
          undefined,
          ifMatch(broken.headers.etag),
        )
      ).status,
    ).toBe(204);
    await ownerTenantSql(
      tenantId,
      `insert into app.role (id, tenant_id, key, name, is_builtin) values ($1, $2, 'custom_x', 'Custom X', false)`,
      [uuidv7(), tenantId],
    );
    const roles = await web.get('/v1/roles');
    const viewer = roles.body.data.find((r: { key: string }) => r.key === 'viewer');
    const user = await web.post('/v1/users', {
      email: `second@${slug}.example`,
      display_name: 'Second login',
      role_assignments: [{ role_id: viewer.id }],
    });
    expect(user.status, user.raw).toBe(201);
    const key = await web.post('/v1/api-keys', { name: 'script', scopes: ['asset:read'] });
    expect(key.status, key.raw).toBe(201);
    const settings = await web.get('/v1/settings/organisation');
    const put = await web.put(
      '/v1/settings/organisation',
      { name: 'Renamed by a prospect', base_currency: 'EUR' },
      ifMatch(settings.headers.etag),
    );
    expect(put.status, put.raw).toBe(200);
    // German is switched off on the test platform (and switching it on would race the language suite): set directly
    await ownerTenantSql(tenantId, `update app.tenant set language = 'de'`);
    expect(await counts(tenantId)).toMatchObject({ users: 2, custom_roles: 1, api_keys: 1 });
    expect(await logins(tenantId)).toMatchObject({ logins: 2, key_lookups: 1 });

    const first = await resetSalesDemoTenant(deps, { slug });
    const assertDefaults = async () => {
      const labels = await labelsOf(tenantId);
      expect(labels.map((l) => [l.name, l.position])).toEqual(
        DEFAULT_STATUS_LABELS.map((l) => [l.name, l.position]),
      );
      const c = await counts(tenantId);
      expect(c).toMatchObject({
        users: 1,
        custom_roles: 0,
        api_keys: 0,
        status_labels: DEFAULT_STATUS_LABELS.length,
        assets: DEMO_ASSETS,
      });
      expect(await logins(tenantId)).toMatchObject({ logins: 1, key_lookups: 0 });
      expect(await tenantRow(tenantId)).toEqual({
        name: 'Axemtra Sales Demo',
        language: 'en',
        base_currency: 'USD',
        settings: { sales_demo: true, sales_demo_owner: ownerId },
      });
      const users = await ownerTenantSql(tenantId, `select id from app.user_account`);
      expect(users.rows).toEqual([{ id: ownerId }]);
    };
    await assertDefaults();
    expect(first.written.assets).toBe(DEMO_ASSETS);
    expect(first.written.records).toBe(
      first.written.assets +
        first.written.people +
        first.written.locations +
        first.written.loans +
        first.written.licences,
    );

    const second = await resetSalesDemoTenant(deps, { tenantId });
    expect(second.written).toEqual(first.written);
    expect(second.slug).toBe(slug);
    await assertDefaults();
  }, 300_000);

  it("a support grant of another login goes with its ended sessions and sign-in copies; the Owner's stays", async () => {
    const web = await signIn();
    const roles = await web.get('/v1/roles');
    const viewer = roles.body.data.find((r: { key: string }) => r.key === 'viewer');
    const user = await web.post('/v1/users', {
      email: `granter@${slug}.example`,
      display_name: 'Granter',
      role_assignments: [{ role_id: viewer.id }],
    });
    expect(user.status, user.raw).toBe(201);
    const operatorId = uuidv7();
    await ownerSql(
      `insert into identity.operator_account (id, email, display_name, password_hash, totp_secret_encrypted)
       values ($1, $2, 'Support operator', 'not-a-hash', $3)`,
      [operatorId, `op-${randomBytes(4).toString('hex')}@operators.example`, randomBytes(16)],
    );
    /** A grant by `by`, ended, with an ended support session, on both sides (as the support console leaves them). */
    const grantWithSession = async (by: string) => {
      const grantId = uuidv7();
      const sessionId = uuidv7();
      await ownerTenantSql(
        tenantId,
        `insert into app.support_grant (id, tenant_id, level, duration, granted_by, granted_at, expires_at, ended_at, end_reason)
         values ($1, $2, 'read_only', '1h', $3, now() - interval '2 hours', now() - interval '1 hour',
                 now() - interval '90 minutes', 'revoked')`,
        [grantId, tenantId, by],
      );
      await ownerTenantSql(
        tenantId,
        `insert into app.support_session (id, tenant_id, grant_id, operator_name, level, reason, started_at, expires_at, ended_at, end_reason)
         values ($1, $2, $3, 'Support operator', 'read_only', 'Checking a report', now() - interval '2 hours',
                 now() - interval '1 hour', now() - interval '100 minutes', 'grant_revoked')`,
        [sessionId, tenantId, grantId],
      );
      await ownerSql(
        `insert into identity.support_grant_lookup (id, tenant_id, level, granted_by, granted_at, expires_at, revoked_at)
         values ($1, $2, 'read_only', $3, now() - interval '2 hours', now() - interval '1 hour', now() - interval '90 minutes')`,
        [grantId, tenantId, by],
      );
      await ownerSql(
        `insert into identity.support_session_lookup (id, tenant_id, grant_id, operator_id, operator_name, operator_email,
           level, reason, token_hash, started_at, expires_at, ended_at, end_reason)
         values ($1, $2, $3, $4, 'Support operator', 'op@operators.example', 'read_only', 'Checking a report', $5,
                 now() - interval '2 hours', now() - interval '1 hour', now() - interval '100 minutes', 'grant_revoked')`,
        [
          sessionId,
          tenantId,
          grantId,
          operatorId,
          createHash('sha256').update(randomBytes(32)).digest(),
        ],
      );
      return grantId;
    };
    const support = async () => {
      const app = await ownerTenantSql(
        tenantId,
        `select g.granted_by, (select count(*) from app.support_session s where s.grant_id = g.id)::int as sessions
           from app.support_grant g order by g.granted_by`,
      );
      const identity = await ownerSql(
        `select g.granted_by,
                (select count(*) from identity.support_session_lookup s where s.grant_id = g.id)::int as sessions
           from identity.support_grant_lookup g where g.tenant_id = $1 order by g.granted_by`,
        [tenantId],
      );
      return { app: app.rows, identity: identity.rows };
    };
    try {
      await grantWithSession(user.body.id);
      await grantWithSession(ownerId);
      expect((await support()).app).toHaveLength(2);

      const result = await resetSalesDemoTenant(deps, { slug });
      expect(result.deleted['app.support_session']).toBe(1);
      expect(await support()).toEqual({
        app: [{ granted_by: ownerId, sessions: 1 }],
        identity: [{ granted_by: ownerId, sessions: 1 }],
      });
      expect((await counts(tenantId)).users).toBe(1);
      // and the next reset is not blocked by anything left behind
      expect((await resetSalesDemoTenant(deps, { slug })).attempts).toBe(1);
    } finally {
      await ownerSql(`delete from identity.support_session_lookup where operator_id = $1`, [
        operatorId,
      ]);
      await ownerSql(`delete from identity.operator_account where id = $1`, [operatorId]);
    }
  }, 240_000);

  it('a refill that fails is tried again from the wiped state', async () => {
    const warnings: string[] = [];
    const result = await resetSalesDemoTenant(
      {
        ...deps,
        warn: (m) => warnings.push(m),
        beforeRefill: (n) => (n === 1 ? Promise.reject(new Error('boom')) : Promise.resolve()),
      },
      { slug },
    );
    expect(result.attempts).toBe(2);
    expect(warnings).toEqual([`sales demo reset of ${slug}: refill attempt 1 of 3 failed: boom`]);
    expect(result.written.assets).toBe(DEMO_ASSETS);
    expect(await counts(tenantId)).toMatchObject({
      assets: DEMO_ASSETS,
      status_labels: DEFAULT_STATUS_LABELS.length,
    });
  }, 180_000);

  it('the Owner enrols two-step sign-in and a reset keeps it', async () => {
    const web = await signIn();
    await enrolMfa(web, password);
    await resetSalesDemoTenant(deps, { slug });
    const mfa = await ownerTenantSql(tenantId, `select mfa_enabled from app.user_account`);
    expect(mfa.rows).toEqual([{ mfa_enabled: true }]);
    expect((await logins(tenantId)).factors).toBeGreaterThanOrEqual(1);
    expect((await web.get('/v1/auth/me')).status).toBe(200);
    const next = await new Client(app).login(email, password, { tenant_slug: slug });
    expect(next.body.status).toBe('mfa_required');

    // a new password ends the sign-ins and keeps two-step sign-in
    const renewed = await ensureSalesTenant(deps, { slug, newPassword: true });
    expect(renewed.created).toBe(false);
    expect(renewed.password).toMatch(/^Demo-[A-Za-z0-9_-]{20}$/);
    expect(renewed.password).not.toBe(password);
    expect((await web.get('/v1/auth/me')).status).toBe(401);
    expect(
      (await ownerTenantSql(tenantId, `select mfa_enabled from app.user_account`)).rows,
    ).toEqual([{ mfa_enabled: true }]);
    expect((await logins(tenantId)).factors).toBeGreaterThanOrEqual(1);
    password = renewed.password!;
    expect((await new Client(app).login(email, password, { tenant_slug: slug })).body.status).toBe(
      'mfa_required',
    );
  }, 180_000);

  it('another --email changes the one Owner login instead of adding one', async () => {
    // an address another login of the organisation already uses is refused, not a database error
    const takenId = uuidv7();
    await ownerTenantSql(
      tenantId,
      `insert into app.user_account (id, tenant_id, email, display_name, status) values ($1, $2, $3, 'Taken', 'active')`,
      [takenId, tenantId, `taken@${slug}.example`],
    );
    try {
      await expect(
        ensureSalesTenant(deps, { slug, email: `Taken@${slug}.example` }),
      ).rejects.toThrow(
        `Another login of the organisation ${slug} already uses taken@${slug}.example: nothing was changed.`,
      );
    } finally {
      // its person row (written with the login) first
      await ownerTenantSql(tenantId, `delete from app.person where user_id = $1`, [takenId]);
      await ownerTenantSql(tenantId, `delete from app.user_account where id = $1`, [takenId]);
    }
    const again = await ensureSalesTenant(deps, { slug, email: 'Sales.Founder@Example.com' });
    expect(again).toMatchObject({ created: false, password: null });
    expect(again.ownerEmail).toBe('sales.founder@example.com');
    const users = await ownerTenantSql(tenantId, `select id, email from app.user_account`);
    expect(users.rows).toEqual([{ id: ownerId, email: 'sales.founder@example.com' }]);
    const identities = await ownerSql(
      `select user_id, email_lower from identity.login_identity where tenant_id = $1`,
      [tenantId],
    );
    expect(identities.rows).toEqual([
      { user_id: ownerId, email_lower: 'sales.founder@example.com' },
    ]);
  });

  it('a reset is refused while another one holds the lock, and nothing is deleted', async () => {
    const holder = newPool(env.retentionUrl!, 1);
    const marker = uuidv7();
    await ownerTenantSql(
      tenantId,
      `insert into app.role (id, tenant_id, key, name, is_builtin) values ($1, $2, 'custom_lock', 'Kept by a refusal', false)`,
      [marker, tenantId],
    );
    try {
      const before = await counts(tenantId);
      await holder.withPreTenantTx(
        async (trx) => {
          await trx.$executeRaw`
            select pg_advisory_xact_lock(hashtextextended(${`sales_demo.reset.run:${tenantId}`}, 0))`;
          await expect(resetSalesDemoTenant(deps, { slug })).rejects.toThrow(
            new SalesDemoRefusedError('A reset of this organisation is already running.'),
          );
        },
        { timeoutMs: 60_000 },
      );
      expect(await counts(tenantId)).toEqual(before);
    } finally {
      await holder.onModuleDestroy();
    }
    // the lock is gone with its holder
    const result = await resetSalesDemoTenant(deps, { slug });
    expect(result.deleted['app.role']).toBe(1);
  }, 180_000);

  it('a reset removes the billing details typed during a demo', async () => {
    await ownerSql(
      `insert into identity.billing_profile (tenant_id, legal_name, address_line1, city, country, updated_by)
       values ($1, 'A prospect', '1 Example Street', 'Springfield', 'US', 'test')`,
      [tenantId],
    );
    const result = await resetSalesDemoTenant(deps, { slug });
    expect(result.deleted['identity.billing_profile']).toBe(1);
    const left = await ownerSql(`select 1 from identity.billing_profile where tenant_id = $1`, [
      tenantId,
    ]);
    expect(left.rows).toEqual([]);
  }, 180_000);

  it('refuses an ordinary organisation, the App Review organisation and a wrong Owner, and leaves them untouched', async () => {
    const before = await counts(other.tenantId);
    await expect(resetSalesDemoTenant(deps, { slug: other.slug })).rejects.toBeInstanceOf(
      SalesDemoRefusedError,
    );
    await expect(ensureSalesTenant(deps, { slug: other.slug, reset: true })).rejects.toThrow(
      `The organisation ${other.slug} exists and is not the sales demo organisation: nothing was changed.`,
    );
    await expect(resetSalesDemoTenant(deps, { slug: 'no-such-org-xyz' })).rejects.toBeInstanceOf(
      SalesDemoRefusedError,
    );
    expect(await counts(other.tenantId)).toEqual(before);

    // marked, but its Owner is a login of another organisation: the wipe would delete every login
    await ownerTenantSql(
      other.tenantId,
      `update app.tenant set settings = coalesce(settings, '{}'::jsonb)
         || jsonb_build_object('sales_demo', true, 'sales_demo_owner', $1::text)`,
      [ownerId],
    );
    try {
      await expect(resetSalesDemoTenant(deps, { slug: other.slug })).rejects.toBeInstanceOf(
        SalesDemoRefusedError,
      );
      expect(await counts(other.tenantId)).toEqual(before);
      expect((await logins(other.tenantId)).logins).toBe(1);
    } finally {
      await ownerTenantSql(
        other.tenantId,
        `update app.tenant set settings = settings - 'sales_demo' - 'sales_demo_owner'`,
      );
    }

    // the App Review organisation
    const review = await createTenant(app, tenancy, 'sdreview');
    await ownerTenantSql(
      review.tenantId,
      `update app.tenant set settings = coalesce(settings, '{}'::jsonb) || '{"app_review": true}'::jsonb`,
    );
    const reviewBefore = await counts(review.tenantId);
    await expect(resetSalesDemoTenant(deps, { slug: review.slug })).rejects.toBeInstanceOf(
      SalesDemoRefusedError,
    );
    await expect(ensureSalesTenant(deps, { slug: review.slug })).rejects.toThrow(
      `The organisation ${review.slug} is the App Review demo organisation: nothing was changed.`,
    );
    expect(await counts(review.tenantId)).toEqual(reviewBefore);

    // App Review's command refuses the sales demo organisation
    await expect(
      ensureReviewTenant(deps, { slug, email: `x@${slug}.example` }),
    ).rejects.toBeInstanceOf(ReviewTenantRefusedError);

    // creating without an address
    await expect(
      ensureSalesTenant(deps, { slug: `sd-${randomBytes(4).toString('hex')}` }),
    ).rejects.toThrow(
      '--email is needed the first time: use an address you read (the demo sends mail only to it).',
    );
  }, 180_000);
});
