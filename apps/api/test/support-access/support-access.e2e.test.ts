import 'reflect-metadata';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService, SUPPORT_DENIED_PERMISSIONS } from '../../src/auth/index.js';
import { withOwnerClient } from '../../src/db/maintenance.js';
import { resetOperatorAccount } from '../../src/operator/index.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { SupportAccessService } from '../../src/support-access/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { Client, env, ownerSql, testPorts } from '../auth/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import {
  type App,
  auditRows,
  createTenant,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  seedBasics,
  startRegistryApp,
  type TenantFixture,
  unique,
} from '../registry/support.js';
import { dbEnabled } from '../auth/support.js';
import { mobileSignIn } from '../auth/mobile-support.js';
import {
  grantSupport,
  newOperatorBrowser,
  startSupportSession,
  supportBrowser,
} from './support.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * The support console (M6-TOPS-04, ED-82) against the real database, direct and through PgBouncer:
 *  - consent first: an Administrator grants support access (duration, level, note), replaces and revokes it; every
 *    grant, revocation and expiry is in the organisation's audit log;
 *  - no standing access: without a grant in force no session starts (and the console role still reads nothing of
 *    the organisation); a start asks for the authenticator code again and a reason;
 *  - the session is its own principal in its own cookie (HttpOnly, SameSite=Strict, at most an hour, never past the
 *    grant), acting for the granting Administrator, limited by the deny-list and, when read-only, refused every
 *    change; it ends with End session, the operator console, a revocation, a replacement, its time, the grantor's
 *    loss of the Administrator role, or the operator's sign-out;
 *  - everything it does is in the organisation's audit log (as the operator, marked support) and the operator
 *    audit log; the Administrators are notified when it starts.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `support console (M6-TOPS-04, ED-82; ${mode})`,
  () => {
    let app: App;
    const tenancy = newTenancy();
    let A: TenantFixture;

    const relay = (tenantId: string) =>
      new OutboxRelay({
        tenancy: app.get(TenancyService, { strict: false }),
        tenants: async () => [{ tenantId }],
        subscribers: app.get(OutboxSubscribers, { strict: false }),
        logger: pino({ level: 'silent' }),
      }).runOnce();
    const operatorAudit = async (tenantId: string, action: string) =>
      (
        await ownerSql(
          `select action, outcome, operator_id::text as operator_id, detail from identity.operator_audit
            where tenant_id = $1 and action = $2 order by at, id`,
          [tenantId, action],
        )
      ).rows as Array<{ action: string; outcome: string; operator_id: string; detail: Json }>;

    beforeAll(async () => {
      ({ app } = await startRegistryApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
      A = await createTenant(app, tenancy, 'Sup');
    });

    afterAll(async () => {
      await app?.close();
      await tenancy.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it('no session without a grant: 403 support-access-not-granted, recorded as a failed start', async () => {
      const op = await newOperatorBrowser(app);
      const res = await op.start(A.tenantId);
      expect(res.status, res.raw).toBe(403);
      expect(res.body.code).toBe('support-access-not-granted');
      expect(op.supportCookie).toBeUndefined();
      const failed = (await operatorAudit(A.tenantId, 'operator.support.session_started')).filter(
        (r) => r.outcome === 'failed',
      );
      expect(failed.map((r) => r.detail.reason)).toContain('no-grant');
    });

    it('an Administrator grants support access: read-only for 24 hours by default, audited, shown to the console', async () => {
      const res = await grantSupport(A.admin, { note: 'HD-2291' });
      expect(res.body).toMatchObject({
        level: 'read_only',
        duration: '24h',
        note: 'HD-2291',
        status: 'active',
        end_reason: null,
      });
      const hours = (Date.parse(res.body.expires_at) - Date.parse(res.body.granted_at)) / 3_600_000;
      expect(Math.round(hours)).toBe(24);
      const page = await A.admin.get('/v1/settings/support-access');
      expect(page.status).toBe(200);
      expect(page.body.active.id).toBe(res.body.id);
      expect(page.body.session_minutes).toBe(60);
      const audit = await auditRows(A.tenantId, `action = 'support.access.granted'`);
      expect(audit.at(-1)?.diff?.after).toMatchObject({ level: 'read_only', duration: '24h' });
      // the operator console sees the grant (ids, level, times, note), nothing else of the organisation
      const op = await newOperatorBrowser(app);
      const grants = await op.get('/v1/operator/support-grants');
      expect(grants.status).toBe(200);
      expect(grants.body.data).toContainEqual(
        expect.objectContaining({
          organisation_id: A.tenantId,
          grant_id: res.body.id,
          note: 'HD-2291',
        }),
      );
    });

    it('a start needs the authenticator code again and a reason', async () => {
      const op = await newOperatorBrowser(app);
      const wrong = await op.start(A.tenantId, 'reason', '000000');
      expect(wrong.status).toBe(422);
      expect(wrong.body.code).toBe('mfa-invalid-code');
      const noReason = await op.post(`/v1/operator/organisations/${A.tenantId}/support-sessions`, {
        code: '123456',
      });
      expect(noReason.status).toBe(422);
      const noCsrf = await op.post(
        `/v1/operator/organisations/${A.tenantId}/support-sessions`,
        { code: '123456', reason: 'x' },
        false,
      );
      expect(noCsrf.status).toBe(403);
      expect(op.supportCookie).toBeUndefined();
      // a tenant session is never an operator credential
      const asTenant = await A.admin.post(
        `/v1/operator/organisations/${A.tenantId}/support-sessions`,
        {
          code: '123456',
          reason: 'x',
        },
      );
      expect(asTenant.status).toBe(401);
    });

    describe('a read-only support session', () => {
      let browser: Client;
      let session: Json;
      let operatorId: string;

      beforeAll(async () => {
        const started = await startSupportSession(app, A.tenantId, 'HD-2291: labels print blank');
        browser = started.browser;
        session = started.session.body;
        const cookieLine = [started.session.headers['set-cookie']].flat().join('\n');
        expect(cookieLine).toMatch(/__Host-at_support=/);
        expect(cookieLine).toMatch(/HttpOnly/);
        expect(cookieLine).toMatch(/SameSite=Strict/);
        expect(cookieLine).toMatch(/Secure/);
        const maxAge = Number(/Max-Age=(\d+)/.exec(cookieLine)?.[1]);
        expect(maxAge).toBeGreaterThan(3500);
        expect(maxAge).toBeLessThanOrEqual(3600);
        operatorId = (
          await ownerSql(
            `select operator_id::text as id from identity.support_session_lookup where id = $1`,
            [session.id],
          )
        ).rows[0].id;
      });

      it('is described by the start and by /auth/me; never the customer login, never a denied permission', async () => {
        expect(session).toMatchObject({
          organisation_id: A.tenantId,
          level: 'read_only',
          reason: 'HD-2291: labels print blank',
          status: 'active',
        });
        expect(Date.parse(session.expires_at)).toBeLessThanOrEqual(Date.now() + 3_600_000);
        const me = await browser.get('/v1/auth/me');
        expect(me.body.auth.method).toBe('support');
        expect(me.body.support).toMatchObject({
          session_id: session.id,
          level: 'read_only',
          organisation_name: A.name,
          reason: 'HD-2291: labels print blank',
        });
        expect(me.body.user.display_name).toMatch(/\(support\)$/);
        expect(me.body.user.email).not.toBe(A.adminEmail);
        // security review 2026-12-16 (M3): the organisation sees the operator's name, never their own email (it is
        // kept for the audit only): the team's support address stands in for it
        const operatorEmail = (
          await ownerSql(
            `select operator_email from identity.support_session_lookup where id = $1`,
            [session.id],
          )
        ).rows[0].operator_email as string;
        expect(operatorEmail).toMatch(/@operators\.example$/);
        expect(me.body.support.operator_name).toBeTruthy();
        expect(me.body.support.operator_email).not.toBe(operatorEmail);
        expect(me.body.user.email).not.toBe(operatorEmail);
        expect(JSON.stringify(me.body)).not.toContain(operatorEmail);
        for (const denied of SUPPORT_DENIED_PERMISSIONS) {
          expect(me.body.permissions).not.toContain(denied);
        }
        expect(me.body.permissions).toContain('asset:read');
        expect(me.body.mfa_policy.required).toBe(false);
      });

      it('reads what the Administrator reads; every request is audited in both logs', async () => {
        await seedBasics(A.admin);
        const list = await browser.get('/v1/assets');
        expect(list.status).toBe(200);
        const rows = await auditRows(
          A.tenantId,
          `action = 'support.request' and actor_type = 'support' and diff -> 'meta' ->> 'path' = '/v1/assets'`,
        );
        expect(rows.length).toBeGreaterThanOrEqual(1);
        expect(rows.at(-1)!.diff!.meta).toMatchObject({
          method: 'GET',
          path: '/v1/assets',
          status: 200,
        });
        const op = await operatorAudit(A.tenantId, 'operator.support.request');
        expect(op.some((r) => r.detail.path === '/v1/assets' && r.operator_id === operatorId)).toBe(
          true,
        );
      });

      it('refuses every change with support-read-only, audits the refusal, changes nothing', async () => {
        const before = await ownerTenantSql(A.tenantId, 'select count(*)::int as n from app.asset');
        const { category } = await seedBasics(A.admin);
        const res = await browser.post('/v1/assets', {
          category_id: category.id,
          name: unique('no'),
        });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('support-read-only');
        const after = await ownerTenantSql(A.tenantId, 'select count(*)::int as n from app.asset');
        expect(after.rows[0].n).toBe(before.rows[0].n);
        const refused = await auditRows(
          A.tenantId,
          `action = 'support.request' and diff -> 'meta' ->> 'refused' = 'support-read-only'`,
        );
        expect(refused.length).toBeGreaterThanOrEqual(1);
      });

      it("never reaches the deny-list or a person's own settings: support-not-allowed", async () => {
        for (const url of [
          '/v1/audit-log',
          '/v1/api-keys',
          '/v1/settings/support-access',
          '/v1/settings/organisation',
          '/v1/data-exports',
          '/v1/webhooks',
          '/v1/auth/sessions',
          '/v1/notifications',
          '/v1/saved-views',
          '/v1/auth/organisations',
        ]) {
          const res = await browser.get(url);
          expect(res.status, url).toBe(403);
          expect(res.body.code, url).toBe('support-not-allowed');
        }
        // the plan stays readable (the banners need it)
        expect((await browser.get('/v1/plan')).status).toBe(200);
      });

      it('the Administrators are notified (in the app and by email) and see the session', async () => {
        const events = await outboxRows(A.tenantId, `aggregate_id = '${session.id}'`);
        expect(events.map((e) => e.event_type)).toEqual(['support.session_started']);
        const before = testPorts.mail.sent.length;
        await relay(A.tenantId);
        const bell = (await A.admin.get('/v1/notifications')).body.data as Json[];
        expect(bell).toContainEqual(expect.objectContaining({ type: 'support.session_started' }));
        const mails = testPorts.mail.sent
          .slice(before)
          .filter((m) => m.to === A.adminEmail && m.template === 'notification.message');
        expect(mails.length).toBeGreaterThanOrEqual(1);
        const page = await A.admin.get('/v1/settings/support-access');
        expect(page.body.sessions[0]).toMatchObject({
          id: session.id,
          status: 'active',
          level: 'read_only',
        });
        const started = await auditRows(A.tenantId, `action = 'support.session.started'`);
        expect(started.at(-1)).toMatchObject({ actor_type: 'support', entity_id: session.id });
      });

      it('the activity list: every request, its answer and a refusal, paged with a cursor', async () => {
        const first = await A.admin.get(
          `/v1/settings/support-access/sessions/${session.id}/activity?limit=2`,
        );
        expect(first.status).toBe(200);
        expect(first.body.data).toHaveLength(2);
        expect(first.body.page.has_more).toBe(true);
        const seen = [...first.body.data];
        let cursor = first.body.page.next_cursor as string | null;
        while (cursor) {
          const next = await A.admin.get(
            `/v1/settings/support-access/sessions/${session.id}/activity?limit=2&cursor=${encodeURIComponent(cursor)}`,
          );
          seen.push(...next.body.data);
          cursor = next.body.page.next_cursor;
        }
        expect(new Set(seen.map((e: Json) => e.id)).size).toBe(seen.length);
        expect(seen).toContainEqual(
          expect.objectContaining({
            action: 'support.request',
            method: 'POST',
            path: '/v1/assets',
            status: 403,
            refused: 'support-read-only',
          }),
        );
        expect(seen.map((e: Json) => e.action)).toContain('support.session.started');
        // the audit log screen names the operator, marked support, and filters by it
        const log = await A.admin.get('/v1/audit-log?actor_type=support&limit=5');
        expect(log.status).toBe(200);
        expect(log.body.data[0].actor_name).toMatch(/\(support\)$/);
        expect(log.body.data.every((e: Json) => e.actor_type === 'support')).toBe(true);
      });

      it('End session (sign-out) ends it in both halves and clears the cookie; the cookie is then refused', async () => {
        const end = await browser.post('/v1/auth/logout', {});
        expect(end.status).toBe(204);
        expect([end.headers['set-cookie']].flat().join('\n')).toMatch(
          /__Host-at_support=;.*Max-Age=0/,
        );
        const after = await browser.get('/v1/assets');
        expect(after.status).toBe(401);
        expect(after.body.code).toBe('support-session-ended');
        expect([after.headers['set-cookie']].flat().join('\n')).toMatch(
          /__Host-at_support=;.*Max-Age=0/,
        );
        const ended = await auditRows(
          A.tenantId,
          `action = 'support.session.ended' and entity_id = '${session.id}'`,
        );
        expect(ended[0]?.diff?.meta).toMatchObject({ end_reason: 'ended' });
        const page = await A.admin.get('/v1/settings/support-access');
        expect(page.body.sessions.find((s: Json) => s.id === session.id)).toMatchObject({
          status: 'ended',
          end_reason: 'ended',
        });
        expect(
          (await operatorAudit(A.tenantId, 'operator.support.session_ended')).length,
        ).toBeGreaterThan(0);
      });
    });

    describe('"allow changes"', () => {
      let browser: Client;
      let sessionId: string;
      let grantId: string;

      beforeAll(async () => {
        grantId = (await grantSupport(A.admin, { level: 'allow_changes', duration: '1h' })).body.id;
        const started = await startSupportSession(app, A.tenantId);
        browser = started.browser;
        sessionId = started.session.body.id;
      });

      it('replacing a grant ends the sessions of the old one at once', async () => {
        const old = await startSupportSession(app, A.tenantId);
        expect((await old.browser.get('/v1/assets')).status).toBe(200);
        const replaced = await grantSupport(A.admin, { level: 'allow_changes', duration: '1h' });
        const after = await old.browser.get('/v1/assets');
        expect(after.status).toBe(401);
        expect(after.body.code).toBe('support-session-ended');
        // ...and so did the session started under the grant before it
        expect((await browser.get('/v1/assets')).status).toBe(401);
        const audit = await auditRows(
          A.tenantId,
          `action = 'support.access.granted' and entity_id = '${replaced.body.id}'`,
        );
        expect(audit[0]?.diff?.meta).toMatchObject({ replaced_grant_id: expect.any(String) });
        grantId = replaced.body.id;
        const fresh = await startSupportSession(app, A.tenantId);
        browser = fresh.browser;
        sessionId = fresh.session.body.id;
      });

      it('changes records as the operator, marked support, in the audit log and the asset history', async () => {
        const { category } = await seedBasics(A.admin);
        const created = await browser.post('/v1/assets', {
          category_id: category.id,
          name: unique('sup'),
        });
        expect(created.status, created.raw).toBe(201);
        const audit = await auditRows(
          A.tenantId,
          `entity_id = '${created.body.id}' and action like 'asset.%'`,
        );
        expect(audit[0]).toMatchObject({ actor_type: 'support' });
        const actor = await ownerTenantSql(
          A.tenantId,
          `select actor_ref::text as ref from app.audit_log where entity_id = $1 order by at limit 1`,
          [created.body.id],
        );
        expect(actor.rows[0].ref).toBe(sessionId);
        const history = await A.admin.get(`/v1/assets/${created.body.id}/history`);
        expect(history.status).toBe(200);
        expect(history.body.data[0]).toMatchObject({ actor_type: 'support' });
        expect(history.body.data[0].actor.display_name).toMatch(/\(support\)$/);
      });

      it('still never reaches the deny-list, and needs the CSRF token', async () => {
        const key = await browser.post('/v1/api-keys', { name: 'x', scopes: ['asset:read'] });
        expect(key.body.code).toBe('support-not-allowed');
        const grant = await browser.post('/v1/settings/support-access', { level: 'allow_changes' });
        expect(grant.body.code).toBe('support-not-allowed');
        const revoke = await browser.del('/v1/settings/support-access');
        expect(revoke.body.code).toBe('support-not-allowed');
        const users = await browser.get('/v1/users');
        expect(users.status).toBe(200); // user:read stays: support sees who has which role
        const patch = await browser.patch(`/v1/users/${users.body.data[0].id}`, {
          display_name: 'x',
        });
        expect(patch.body.code).toBe('support-not-allowed');
        const mfa = await browser.post('/v1/auth/mfa/enrol', {});
        expect(mfa.body.code).toBe('support-not-allowed');
        const { category } = await seedBasics(A.admin);
        const noCsrf = await browser.post(
          '/v1/assets',
          { category_id: category.id, name: unique('csrf') },
          { csrf: false },
        );
        expect(noCsrf.status).toBe(403);
        expect(noCsrf.body.code).toBe('csrf-invalid');
      });

      it('wins over a tenant session cookie in the same browser (the banner shows it)', async () => {
        const both = new Client(app);
        both.cookie = `${A.admin.cookie}; ${browser.cookie}`;
        const me = await both.get('/v1/auth/me');
        expect(me.body.auth.method).toBe('support');
      });

      it('the operator console ends it and clears the cookie in that browser; its sign-out ends the rest', async () => {
        const op = await newOperatorBrowser(app);
        const s1 = await op.start(A.tenantId);
        expect(s1.status).toBe(201);
        const b1 = await supportBrowser(app, op.supportCookie!);
        const end = await op.post(`/v1/operator/support-sessions/${s1.body.id}/end`);
        expect(end.status).toBe(204);
        expect(op.supportCookie).toBeUndefined();
        expect((await b1.get('/v1/assets')).body.code).toBe('support-session-ended');
        const again = await op.post(`/v1/operator/support-sessions/${s1.body.id}/end`);
        expect(again.status).toBe(204); // a no-op
        const list = await op.get(`/v1/operator/support-sessions?organisation_id=${A.tenantId}`);
        expect(list.body.data.find((s: Json) => s.id === s1.body.id)).toMatchObject({
          status: 'ended',
        });
        // the operator's sign-out ends their sessions with it
        const op2 = await newOperatorBrowser(app);
        const s2 = await op2.start(A.tenantId);
        const b2 = await supportBrowser(app, op2.supportCookie!);
        expect((await op2.post('/v1/operator/auth/logout')).status).toBe(204);
        expect((await b2.get('/v1/assets')).body.code).toBe('support-session-ended');
        const page = await A.admin.get('/v1/settings/support-access');
        expect(page.body.sessions.find((s: Json) => s.id === s2.body.id)).toMatchObject({
          end_reason: 'operator_signed_out',
        });
        void grantId;
      });

      it('stops when the granting Administrator is no longer one', async () => {
        const other = await startSupportSession(app, A.tenantId);
        expect((await other.browser.get('/v1/assets')).status).toBe(200);
        const grantor = (
          await ownerTenantSql(
            A.tenantId,
            `select granted_by::text as id from app.support_grant where id = $1`,
            [grantId],
          )
        ).rows[0].id;
        await ownerTenantSql(
          A.tenantId,
          `update app.user_account set status = 'disabled' where id = $1`,
          [grantor],
        );
        try {
          const res = await other.browser.get('/v1/assets');
          expect(res.status).toBe(401);
          expect(res.body.code).toBe('support-session-ended');
        } finally {
          await ownerTenantSql(
            A.tenantId,
            `update app.user_account set status = 'active' where id = $1`,
            [grantor],
          );
        }
      });

      it('a revocation ends every session at once and is audited; with no grant in force it is 404', async () => {
        const live = await startSupportSession(app, A.tenantId);
        const revoke = await A.admin.del('/v1/settings/support-access');
        expect(revoke.status).toBe(204);
        expect((await live.browser.get('/v1/assets')).body.code).toBe('support-session-ended');
        expect((await A.admin.del('/v1/settings/support-access')).status).toBe(404);
        const audit = await auditRows(A.tenantId, `action = 'support.access.revoked'`);
        expect(audit.length).toBeGreaterThanOrEqual(1);
        const page = await A.admin.get('/v1/settings/support-access');
        expect(page.body.active).toBeNull();
        expect(page.body.grants[0]).toMatchObject({ status: 'revoked', end_reason: 'revoked' });
        expect(page.body.sessions.find((s: Json) => s.id === live.session.body.id)).toMatchObject({
          end_reason: 'grant_revoked',
        });
        const op = await newOperatorBrowser(app);
        expect((await op.start(A.tenantId)).body.code).toBe('support-access-not-granted');
      });
    });

    it('expiry: access ends at the time; the scheduler job records the expired grant and session', async () => {
      const B = await createTenant(app, tenancy, 'SupExp');
      const grant = (await grantSupport(B.admin, { duration: '1h' })).body;
      const live = await startSupportSession(app, B.tenantId);
      // both halves move into the past, as time would
      await ownerSql(
        `update identity.support_grant_lookup set granted_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where id = $1`,
        [grant.id],
      );
      await ownerSql(
        `update identity.support_session_lookup set started_at = now() - interval '2 hours', expires_at = now() - interval '2 minutes' where grant_id = $1`,
        [grant.id],
      );
      await ownerTenantSql(
        B.tenantId,
        `update app.support_grant set granted_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where id = $1`,
        [grant.id],
      );
      await ownerTenantSql(
        B.tenantId,
        `update app.support_session set started_at = now() - interval '2 hours', expires_at = now() - interval '2 minutes' where grant_id = $1`,
        [grant.id],
      );
      expect((await live.browser.get('/v1/assets')).body.code).toBe('support-session-ended');
      const before = await B.admin.get('/v1/settings/support-access');
      expect(before.body.active).toBeNull();
      expect(before.body.grants[0].status).toBe('expired');
      const recorded = await tenancy.withTenantTx({ tenantId: B.tenantId }, (trx) =>
        app.get(SupportAccessService, { strict: false }).recordExpiries(trx),
      );
      expect(recorded).toEqual({ grants: 1, sessions: 1 });
      const audit = await auditRows(
        B.tenantId,
        `action in ('support.access.expired', 'support.session.expired')`,
      );
      expect(audit.map((r) => r.action).sort()).toEqual([
        'support.access.expired',
        'support.session.expired',
      ]);
      expect(audit.every((r) => r.actor_type === 'system')).toBe(true);
      const again = await tenancy.withTenantTx({ tenantId: B.tenantId }, (trx) =>
        app.get(SupportAccessService, { strict: false }).recordExpiries(trx),
      );
      expect(again).toEqual({ grants: 0, sessions: 0 });
      const page = await B.admin.get('/v1/settings/support-access');
      expect(page.body.grants[0]).toMatchObject({ status: 'expired', end_reason: 'expired' });
      expect(page.body.sessions[0]).toMatchObject({ status: 'expired', end_reason: 'expired' });
    });

    it('only an organisation-wide Administrator manages support access', async () => {
      const { createUser } = await import('../auth/support.js');
      const manager = await createUser(app, A, 'asset_manager');
      expect((await manager.client.get('/v1/settings/support-access')).status).toBe(403);
      expect((await manager.client.post('/v1/settings/support-access', {})).status).toBe(403);
      const bad = await A.admin.post('/v1/settings/support-access', { duration: '2d' });
      expect(bad.status).toBe(422);
    });

    // security review 2026-12-16 (AUDIT B.109): `operator:reset` ended the console sessions only, and the
    // authentication of a support session never looked at the operator account
    it('operator:reset ends the operator support sessions; a session of an operator no longer active is refused', async () => {
      await grantSupport(A.admin, { note: 'reset' });
      const deps = {
        passwords: app.get(PasswordService),
        secretBox: testPorts.secretBox,
        totpIssuer: 'Asset Tracker',
      };
      const startedBy = async (label: string) => {
        const op = await newOperatorBrowser(app, label);
        const started = await op.start(A.tenantId);
        expect(started.status, started.raw).toBe(201);
        const support = await supportBrowser(app, op.supportCookie!);
        expect((await support.get('/v1/assets')).status).toBe(200);
        return { op, support };
      };

      const reset = await startedBy('reset');
      await withOwnerClient(env.migratorUrl!, (c) =>
        resetOperatorAccount(c, deps, { email: reset.op.op.email }),
      );
      const afterReset = await reset.support.get('/v1/assets');
      expect(afterReset.status, afterReset.raw).toBe(401);
      expect(afterReset.body.code).toBe('support-session-ended');

      // disabled by any other means than the CLI (the session row still open): refused all the same
      const other = await startedBy('status');
      await ownerSql(`update identity.operator_account set status = 'disabled' where email = $1`, [
        other.op.op.email,
      ]);
      const open = await ownerSql(
        `select count(*)::int as n from identity.support_session_lookup
          where operator_id = $1 and ended_at is null`,
        [other.op.op.id],
      );
      expect(open.rows[0]!.n).toBe(1);
      const afterDisable = await other.support.get('/v1/assets');
      expect(afterDisable.status, afterDisable.raw).toBe(401);
      expect((await A.admin.del('/v1/settings/support-access')).status).toBe(204);
    });

    // security review 2026-12-16 (AUDIT B.109): an API key with organisation:manage granted allow_changes for 7 days
    it('an API key or the phone app never grants nor revokes support access (403); the web app does', async () => {
      const key = await A.admin.post('/v1/api-keys', {
        name: unique('support'),
        scopes: ['organisation:manage'],
      });
      expect(key.status, key.raw).toBe(201);
      const bearer = {
        headers: { authorization: `Bearer ${key.body.secret}` },
        cookie: false,
        csrf: false,
      } as const;
      const viaKey = new Client(app);
      const granted = await viaKey.post(
        '/v1/settings/support-access',
        { duration: '7d', level: 'allow_changes' },
        bearer,
      );
      expect(granted.status, granted.raw).toBe(403);
      const phone = await mobileSignIn(app, A.adminEmail, A.adminPassword);
      const viaPhone = await phone.client.post('/v1/settings/support-access', {
        duration: '7d',
        level: 'allow_changes',
      });
      expect(viaPhone.status, viaPhone.raw).toBe(403);

      // a grant made in the web app is not revoked by either
      const web = await grantSupport(A.admin, { note: 'web' });
      expect((await viaKey.del('/v1/settings/support-access', undefined, bearer)).status).toBe(403);
      expect((await phone.client.del('/v1/settings/support-access')).status).toBe(403);
      const page = await A.admin.get('/v1/settings/support-access');
      expect(page.body.active?.id).toBe(web.body.id);
      expect(page.body.active?.level).toBe('read_only');
      expect((await A.admin.del('/v1/settings/support-access')).status).toBe(204);
    });
  },
);
