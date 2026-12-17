import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapTenant } from '../../src/bootstrap/bootstrap-tenant.js';
import { Client, dbEnabled, newPassword, ownerTenantSql, uniq } from '../auth/support.js';
import { createScopedUser } from '../scoping/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode, withClient, env } from '../support/db.js';
import { IdentityDb } from '../../src/identity/index.js';
import {
  type TenantFixture,
  auditRows,
  createTenant,
  createUser,
  defaultStatusId,
  insertAssets,
  newTenancy,
  outboxRows,
  seedBasics,
  unique,
} from '../registry/support.js';
import {
  type FilesHarness,
  WEB_BASE,
  requestBatch,
  runLabelJob,
  startFilesApp,
  takeRenderJobs,
} from '../tagging/support.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const STEPS = ['details', 'currency', 'team', 'import', 'labels'];

/**
 * M4-TOPS-03 (ED-60): the first-run set-up guide of an organisation, its name and currency, and the activation
 * events of the beta metrics. Direct and through PgBouncer like every e2e suite (the onboarding row is a FORCE RLS
 * tenant table; the activation writes never wait for another transaction).
 */
describe.skipIf(!dbEnabled)(`first-run onboarding (${mode})`, () => {
  const tenancy = newTenancy();
  let h: FilesHarness;
  let A: TenantFixture;
  let B: TenantFixture;
  let categoryA: string;

  const onboarding = async (client: Client) => {
    const res = await client.get('/v1/onboarding');
    expect(res.status, res.raw).toBe(200);
    return res.body as Json;
  };
  const step = (client: Client, key: string, state: string) =>
    client.put(`/v1/onboarding/steps/${key}`, { state });
  const newAsset = async (t: TenantFixture, categoryId: string) => {
    const res = await t.admin.post('/v1/assets', {
      category_id: categoryId,
      name: unique('Laptop'),
    });
    expect(res.status, res.raw).toBe(201);
    return res.body as Json;
  };
  /** The onboarding row as the database holds it (owner, under the tenant context). */
  const row = async (tenantId: string) =>
    (
      await ownerTenantSql(
        tenantId,
        `select guide_status, first_asset_at, hundred_assets_at, first_label_printed_at
           from app.tenant_onboarding`,
      )
    ).rows as Array<Json>;

  beforeAll(async () => {
    h = await startFilesApp({
      driver: 'local',
      scanner: 'fake',
      extra: { WEB_BASE_URL: WEB_BASE },
    });
    A = await createTenant(h.app, tenancy, 'onba');
    B = await createTenant(h.app, tenancy, 'onbb');
    ({
      category: { id: categoryA },
    } = await seedBasics(A.admin));
  });
  afterAll(async () => {
    await h.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  describe('the guide', () => {
    it('a new organisation offers its administrators the guide: open, five steps to do, no activation yet', async () => {
      const fresh = await createTenant(h.app, tenancy, 'onbfresh');
      const body = await onboarding(fresh.admin);
      expect(body).toEqual({
        status: 'open',
        started_at: null,
        completed_at: null,
        dismissed_at: null,
        steps: STEPS.map((key) => ({ key, state: 'pending', at: null })),
        activation: { first_asset_at: null, hundred_assets_at: null, first_label_printed_at: null },
      });
    });

    it('only administrators (organisation:manage, organisation-wide) see or change it and the organisation settings', async () => {
      for (const role of ['asset_manager', 'technician', 'auditor', 'viewer']) {
        const user = await createUser(h.app, A, role);
        expect((await user.client.get('/v1/onboarding')).status, role).toBe(403);
        expect((await user.client.post('/v1/onboarding/start', {})).status, role).toBe(403);
        expect((await user.client.post('/v1/onboarding/dismiss', {})).status, role).toBe(403);
        expect((await step(user.client, 'details', 'done')).status, role).toBe(403);
        expect((await user.client.get('/v1/settings/organisation')).status, role).toBe(403);
      }
      // a location-scoped Administrator is a location administrator: never the organisation's settings
      const loc = await A.admin.post('/v1/locations', { name: unique('Site') });
      expect(loc.status, loc.raw).toBe(201);
      const scoped = await createScopedUser(h.app, A, 'tenant_admin', [loc.body.id as string]);
      expect((await scoped.client.get('/v1/onboarding')).status).toBe(403);
      expect((await step(scoped.client, 'details', 'done')).status).toBe(403);
      expect((await scoped.client.get('/v1/settings/organisation')).status).toBe(403);
      // nothing of the guide changed through the refused calls
      expect((await onboarding(A.admin)).status).toBe('open');
      expect((await onboarding(A.admin)).started_at).toBeNull();
    });

    it('every step can be skipped; the last one completes the guide, once; pending reopens it', async () => {
      const t = await createTenant(h.app, tenancy, 'onbsteps');
      let body = (await step(t.admin, 'details', 'done')).body as Json;
      expect(body.status).toBe('open');
      expect(body.started_at).not.toBeNull();
      expect(body.steps[0]).toMatchObject({ key: 'details', state: 'done' });
      expect(body.steps[0].at).not.toBeNull();
      for (const key of ['currency', 'team', 'import']) {
        const res = await step(t.admin, key, 'skipped');
        expect(res.status, res.raw).toBe(200);
        expect(res.body.status).toBe('open');
      }
      const last = await step(t.admin, 'labels', 'skipped');
      expect(last.status, last.raw).toBe(200);
      body = last.body;
      expect(body.status).toBe('completed');
      const completedAt = body.completed_at as string;
      expect(completedAt).not.toBeNull();
      expect(body.steps.map((s: Json) => s.state)).toEqual([
        'done',
        'skipped',
        'skipped',
        'skipped',
        'skipped',
      ]);

      // the same state again changes nothing (idempotent)
      const again = await step(t.admin, 'labels', 'skipped');
      expect(again.body).toEqual(body);

      // a step put back on the list reopens the guide; finishing it again keeps the first completion time
      const reopened = await step(t.admin, 'team', 'pending');
      expect(reopened.body.status).toBe('open');
      expect(reopened.body.steps[2]).toEqual({ key: 'team', state: 'pending', at: null });
      const done = await step(t.admin, 'team', 'done');
      expect(done.body.status).toBe('completed');
      expect(done.body.completed_at).toBe(completedAt);

      const actions = (await auditRows(t.tenantId, `action like 'onboarding.%'`)).map(
        (r) => r.action,
      );
      expect(actions.filter((a) => a === 'onboarding.step_updated')).toHaveLength(7);
    });

    it('an unknown step is 404, a bad state 422', async () => {
      expect((await step(A.admin, 'payroll', 'done')).status).toBe(404);
      expect((await step(A.admin, 'details', 'finished')).status).toBe(422);
      expect(
        (await A.admin.put('/v1/onboarding/steps/details', { state: 'done', x: 1 })).status,
      ).toBe(422);
    });

    it('dismiss hides it, start opens it again from Settings with the steps kept', async () => {
      const t = await createTenant(h.app, tenancy, 'onbdismiss');
      await step(t.admin, 'details', 'done');
      const dismissed = await t.admin.post('/v1/onboarding/dismiss', {});
      expect(dismissed.status, dismissed.raw).toBe(200);
      expect(dismissed.body.status).toBe('dismissed');
      const firstDismissal = dismissed.body.dismissed_at as string;
      expect(firstDismissal).not.toBeNull();
      // idempotent
      expect((await t.admin.post('/v1/onboarding/dismiss', {})).body).toEqual(dismissed.body);

      const started = await t.admin.post('/v1/onboarding/start', {});
      expect(started.status, started.raw).toBe(200);
      expect(started.body.status).toBe('open');
      expect(started.body.started_at).toBe(dismissed.body.started_at);
      expect(started.body.steps[0].state).toBe('done');
      // dismissing again keeps the first dismissal time
      const twice = await t.admin.post('/v1/onboarding/dismiss', {});
      expect(twice.body.dismissed_at).toBe(firstDismissal);
      const actions = (await auditRows(t.tenantId, `action like 'onboarding.%'`)).map(
        (r) => r.action,
      );
      expect(actions).toEqual([
        'onboarding.step_updated',
        'onboarding.dismissed',
        'onboarding.opened',
        'onboarding.dismissed',
      ]);
    });

    it('start records the first opening once and opens a completed guide again', async () => {
      const t = await createTenant(h.app, tenancy, 'onbstart');
      const first = await t.admin.post('/v1/onboarding/start', {});
      expect(first.body.status).toBe('open');
      expect(first.body.started_at).not.toBeNull();
      const second = await t.admin.post('/v1/onboarding/start', {});
      expect(second.body.started_at).toBe(first.body.started_at);
      for (const key of STEPS) await step(t.admin, key, 'skipped');
      expect((await onboarding(t.admin)).status).toBe('completed');
      const reopened = await t.admin.post('/v1/onboarding/start', {});
      expect(reopened.body.status).toBe('open');
      expect(reopened.body.completed_at).not.toBeNull();
    });

    it('the demo seed and an organisation from before 0.4.0 are not offered the guide; an administrator can still open it', async () => {
      const id = uniq();
      const seeded = await bootstrapTenant(
        { tenancy, identity: h.app.get(IdentityDb) },
        { name: `Seeded ${id}`, slug: `a-onbseed-${id}`, adminEmail: `owner-${id}@seed.example` },
        { offerSetupGuide: false },
      );
      expect(await row(seeded.tenantId)).toMatchObject([{ guide_status: 'not_offered' }]);

      // "before 0.4.0": no onboarding row at all
      const old = await createTenant(h.app, tenancy, 'onbold');
      await ownerTenantSql(old.tenantId, `delete from app.tenant_onboarding`);
      expect((await onboarding(old.admin)).status).toBe('not_offered');
      const { category } = await seedBasics(old.admin);
      await newAsset(old, category.id as string);
      // the first event creates the row, without offering the guide
      const after = await onboarding(old.admin);
      expect(after.status).toBe('not_offered');
      expect(after.activation.first_asset_at).not.toBeNull();
      expect((await old.admin.post('/v1/onboarding/start', {})).body.status).toBe('open');
    });
  });

  describe('organisation name and currency', () => {
    it('GET has an ETag; PUT needs If-Match, changes /v1/auth/me, is audited, and refuses an unknown currency', async () => {
      const t = await createTenant(h.app, tenancy, 'onborg');
      const got = await t.admin.get('/v1/settings/organisation');
      expect(got.status, got.raw).toBe(200);
      expect(got.body).toEqual({
        name: t.name,
        base_currency: 'USD',
        time_zone: 'UTC',
        // ED-86 (0.8.0): a fixture without a country hint is in India
        country: 'IN',
        first_day_of_week: 7,
        financial_year_start_month: 4,
        language: 'en',
        locale: 'en-IN',
      });
      const etag = String(got.headers.etag);

      const body = { name: `  Acme Schools ${uniq()}  `, base_currency: 'INR' };
      expect((await t.admin.put('/v1/settings/organisation', body)).status).toBe(428);
      expect(
        (
          await t.admin.put('/v1/settings/organisation', body, {
            headers: { 'if-match': 'W/"999"' },
          })
        ).status,
      ).toBe(412);
      const bad = await t.admin.put(
        '/v1/settings/organisation',
        { name: 'X', base_currency: 'ABC' },
        { headers: { 'if-match': etag } },
      );
      expect(bad.status).toBe(422);
      expect(bad.body.errors[0].pointer).toBe('/base_currency');
      expect(
        (
          await t.admin.put(
            '/v1/settings/organisation',
            { name: '   ', base_currency: 'EUR' },
            { headers: { 'if-match': etag } },
          )
        ).status,
      ).toBe(422);

      const put = await t.admin.put('/v1/settings/organisation', body, {
        headers: { 'if-match': etag },
      });
      expect(put.status, put.raw).toBe(200);
      expect(put.body).toEqual({
        name: body.name.trim(),
        base_currency: 'INR',
        time_zone: 'UTC',
        country: 'IN',
        first_day_of_week: 7,
        financial_year_start_month: 4,
        language: 'en',
        locale: 'en-IN',
      });
      expect(put.headers.etag).not.toBe(etag);
      const me = await t.admin.get('/v1/auth/me');
      expect(me.body.tenant).toMatchObject({ name: body.name.trim(), base_currency: 'INR' });

      const audit = await auditRows(t.tenantId, `action = 'tenant.updated'`);
      expect(audit).toHaveLength(1);
      expect(audit[0]!.diff?.after).toMatchObject({ base_currency: 'INR' });
      expect(await outboxRows(t.tenantId, `event_type = 'tenant.updated'`)).toHaveLength(1);

      // the custody settings share the organisation's version: their old ETag is stale now
      const custody = await t.admin.put(
        '/v1/settings/custody',
        { loan_reminder_days: 3 },
        { headers: { 'if-match': etag } },
      );
      expect(custody.status).toBe(412);
    });
  });

  describe('activation events', () => {
    it('the first asset is recorded once', async () => {
      expect((await onboarding(A.admin)).activation.first_asset_at).toBeNull();
      await newAsset(A, categoryA);
      const first = (await onboarding(A.admin)).activation.first_asset_at as string;
      expect(first).not.toBeNull();
      await newAsset(A, categoryA);
      const again = await onboarding(A.admin);
      expect(again.activation.first_asset_at).toBe(first);
      expect(again.activation.hundred_assets_at).toBeNull();
    });

    it('the 100th asset that is not archived is recorded once, by whatever path creates it', async () => {
      const statusId = await defaultStatusId(A.admin);
      const before = (
        await ownerTenantSql(
          A.tenantId,
          `select count(*)::int as n from app.asset where archived_at is null`,
        )
      ).rows[0].n as number;
      // straight SQL (as an earlier import or the demo data would have) up to 99, then the API makes the 100th
      await insertAssets(A.tenantId, categoryA, statusId, 99 - before, { tagPrefix: 'ONB-' });
      expect((await onboarding(A.admin)).activation.hundred_assets_at).toBeNull();
      await newAsset(A, categoryA);
      const reached = await onboarding(A.admin);
      expect(reached.activation.hundred_assets_at).not.toBeNull();
      await newAsset(A, categoryA);
      expect((await onboarding(A.admin)).activation.hundred_assets_at).toBe(
        reached.activation.hundred_assets_at,
      );
    });

    it('99 assets are not 100: archived ones do not count', async () => {
      const t = await createTenant(h.app, tenancy, 'onb99');
      const { category } = await seedBasics(t.admin);
      const statusId = await defaultStatusId(t.admin);
      await insertAssets(t.tenantId, category.id as string, statusId, 98, { tagPrefix: 'N-' });
      await ownerTenantSql(
        t.tenantId,
        `update app.asset set archived_at = now() where asset_tag = 'N-000001'`,
      );
      await newAsset(t, category.id as string); // 97 + 1 = 98 not archived
      await newAsset(t, category.id as string); // 99
      const body = await onboarding(t.admin);
      expect(body.activation.first_asset_at).not.toBeNull();
      expect(body.activation.hundred_assets_at).toBeNull();
      await newAsset(t, category.id as string); // 100
      expect((await onboarding(t.admin)).activation.hundred_assets_at).not.toBeNull();
    });

    it('the first label sheet rendered is recorded once', async () => {
      const asset = await newAsset(A, categoryA);
      const render = async () => {
        const res = await requestBatch(A.admin, {
          template_key: 'a4-21up-qr',
          asset_ids: [asset.id],
        });
        expect(res.status, res.raw).toBe(202);
        const mine = takeRenderJobs(h).filter((j) => j.batchId === res.body.id);
        expect(mine).toHaveLength(1);
        await runLabelJob(h, 'label.render', mine[0]!);
      };
      expect((await onboarding(A.admin)).activation.first_label_printed_at).toBeNull();
      await render();
      const first = (await onboarding(A.admin)).activation.first_label_printed_at as string;
      expect(first).not.toBeNull();
      await render();
      expect((await onboarding(A.admin)).activation.first_label_printed_at).toBe(first);
    });

    it('stay in their own organisation: B saw none of A', async () => {
      const b = await onboarding(B.admin);
      expect(b.activation).toEqual({
        first_asset_at: null,
        hundred_assets_at: null,
        first_label_printed_at: null,
      });
      expect(b.steps.every((s: Json) => s.state === 'pending')).toBe(true);
      // RLS: in B's context the table has exactly B's row; with no context, none
      await withClient(env.databaseUrl!, async (c) => {
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [B.tenantId]);
        const rows = await c.query(`select tenant_id::text as t from app.tenant_onboarding`);
        expect(rows.rows).toEqual([{ t: B.tenantId }]);
        await c.query('rollback');
        const none = await c.query(`select count(*)::int as n from app.tenant_onboarding`);
        expect(none.rows[0].n).toBe(0);
        // and a write into another organisation's row is refused by the policy
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [B.tenantId]);
        const touched = await c.query(
          `update app.tenant_onboarding set first_asset_at = now() where tenant_id = $1`,
          [A.tenantId],
        );
        expect(touched.rowCount).toBe(0);
        await expect(
          c.query(`insert into app.tenant_onboarding (tenant_id) values ($1)`, [A.tenantId]),
        ).rejects.toThrow(/row-level security/);
        await c.query('rollback');
      });
      // B's own guide works independently
      expect((await step(B.admin, 'currency', 'skipped')).body.steps[1].state).toBe('skipped');
      expect((await onboarding(A.admin)).steps[1].state).toBe('pending');
    });

    it('an invited owner signs in for the first time and finds the guide open', async () => {
      const id = uniq();
      const boot = await bootstrapTenant(
        { tenancy, identity: h.app.get(IdentityDb) },
        {
          name: `Invited ${id}`,
          slug: `a-onbinv-${id}`,
          adminEmail: `owner-${id}@invited.example`,
        },
      );
      const owner = new Client(h.app);
      const accepted = await owner.post('/v1/auth/invitations/accept', {
        token: boot.invitationToken,
        password: newPassword(),
        display_name: 'Owner',
        accept_terms: true,
      });
      expect(accepted.status, accepted.raw).toBe(200);
      owner.csrf = accepted.body.csrf_token;
      const me = await owner.get('/v1/auth/me');
      expect(me.body.permissions).toContain('*');
      expect((await onboarding(owner)).status).toBe('open');
      expect(await row(boot.tenantId)).toHaveLength(1);
    });
  });
});
