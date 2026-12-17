import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import {
  ERASED_NAME,
  ERASED_SUPPORT_MESSAGE,
  eraseDueAccounts,
  erasedEmail,
} from '../../src/retention/index.js';
import { env, mode, sqlState, withClient } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  createUser,
  keyed,
  newAsset,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  startRegistryApp,
} from '../lifecycle/support.js';
import { mobileSignIn, refreshGrant } from './mobile-support.js';
import {
  Client,
  codeAt,
  dbEnabled,
  enrolMfa,
  mailToken,
  mailsTo,
  newPassword,
  ownerSql,
  testPorts,
} from './support.js';

/**
 * M6-MOBL-02 (ED-80): "Delete my account" and an Administrator's deletion of an account. The login is switched off
 * and signed out everywhere at once (browser sessions, phone tokens, API keys), its erasure scheduled after the grace
 * and done by the scheduler's job as the retention role (the person erasure of ED-62); the person can cancel with the
 * mailed link; the organisation's only Administrator is refused; "all my logins" mails a confirmation link to each
 * other login of the same email and changes nothing there until it is used, and no organisation's audit log names
 * another. Runs directly and through PgBouncer like every e2e suite.
 */
describe.skipIf(!dbEnabled)(`account deletion (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let A: TenantFixture;
  let B: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    A = await createTenant(app, tenancy, 'dla');
    B = await createTenant(app, tenancy, 'dlb');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  /** The mailed link's token (cancel or confirm). */
  const linkToken = (mail: { data: Record<string, unknown> }, field: 'cancelUrl' | 'confirmUrl') =>
    new URL(String(mail.data[field])).searchParams.get('token')!;

  const lastMail = (email: string, template: string) => {
    const all = mailsTo(email, template);
    return all[all.length - 1];
  };

  async function deletionRows(tenantId: string, userId: string) {
    const res = await ownerSql(
      `select status, requested_by, previous_status, erase_after, items_checked_out, token_hash is not null as has_token
         from identity.account_deletion where tenant_id = $1 and user_id = $2 order by created_at`,
      [tenantId, userId],
    );
    return res.rows as Array<{
      status: string;
      requested_by: string;
      previous_status: string | null;
      erase_after: Date | null;
      items_checked_out: number;
      has_token: boolean;
    }>;
  }

  /** Gives `email` an accepted login in `tenant` (invitation + mailed link, its own password). */
  async function addLogin(tenant: TenantFixture, email: string, role = 'viewer') {
    const before = testPorts.mail.sent.length;
    const created = await tenant.admin.post('/v1/users', {
      email,
      display_name: `Person in ${tenant.slug}`,
      role_assignments: [{ role_id: tenant.roles[role] }],
    });
    expect(created.status, created.raw).toBe(201);
    const mail = testPorts.mail.sent
      .slice(before)
      .find((m) => m.to === email && m.template === 'auth.invitation');
    const password = newPassword();
    const client = new Client(app);
    const accepted = await client.post('/v1/auth/invitations/accept', {
      token: mailToken(mail!),
      password,
      display_name: `Person in ${tenant.slug}`,
      accept_terms: true,
    });
    expect(accepted.status, accepted.raw).toBe(200);
    client.csrf = accepted.body.csrf_token;
    return { id: created.body.id as string, password, client };
  }

  it('previews: not the last Administrator, no MFA, the items checked out, the other organisations', async () => {
    const u = await createUser(app, A, 'viewer', 'preview');
    await addLogin(B, u.email);
    const { categoryId } = await basics(A);
    const asset = await newAsset(A.admin, categoryId);
    const [person] = (
      await ownerTenantSql(A.tenantId, 'select id from app.person where user_id = $1', [u.id])
    ).rows as Array<{ id: string }>;
    const out = await A.admin.post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: person!.id },
      keyed(),
    );
    expect(out.status, out.raw).toBe(201);

    const res = await u.client.get('/v1/auth/me/deletion');
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toEqual({
      last_administrator: false,
      mfa_required: false,
      items_checked_out: 1,
      grace_days: 7,
      other_organisations: [{ slug: B.slug, name: B.name, last_administrator: false }],
    });
    const admin = await A.admin.get('/v1/auth/me/deletion');
    expect(admin.body.last_administrator).toBe(true);
  });

  it('refuses the only active Administrator (409 last-administrator) and changes nothing', async () => {
    const res = await A.admin.post('/v1/auth/me/deletion', { password: A.adminPassword });
    expect(res.status, res.raw).toBe(409);
    expect(res.body.code).toBe('last-administrator');
    expect((await A.admin.get('/v1/auth/me')).status).toBe(200);
  });

  it('deletes my account: re-authenticated, switched off and signed out everywhere, mailed, audited, notified', async () => {
    const u = await createUser(app, A, 'asset_manager', 'deleteme');
    const phone = await mobileSignIn(app, u.email, u.password);
    const key = await u.client.post('/v1/api-keys', { name: 'script', scopes: ['asset:read'] });
    // an Asset manager may not hold apikey:manage; when it can, the key must stop working too
    const apiKey = key.status === 201 ? (key.body.secret as string) : null;

    const wrong = await u.client.post('/v1/auth/me/deletion', { password: 'not-the-password' });
    expect(wrong.status, wrong.raw).toBe(403);
    expect(wrong.body.code).toBe('reauth-failed');

    const res = await u.client.post('/v1/auth/me/deletion', { password: u.password });
    expect(res.status, res.raw).toBe(202);
    expect(res.body).toMatchObject({ status: 'scheduled', other_organisations: [] });
    const eraseAfter = new Date(res.body.erase_after).getTime();
    expect(eraseAfter - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(String(res.headers['set-cookie'])).toMatch(/Max-Age=0/i);

    // signed out everywhere, and no sign-in any more
    expect((await u.client.get('/v1/auth/me', { cookie: true })).status).toBe(401);
    expect((await phone.client.get('/v1/auth/me')).status).toBe(401);
    const refreshed = await new Client(app).post(
      '/v1/auth/mobile/token',
      refreshGrant(phone.refresh, phone.deviceId),
    );
    expect(refreshed.status).toBeGreaterThanOrEqual(400);
    expect((await new Client(app).login(u.email, u.password)).status).toBe(401);
    if (apiKey) {
      const viaKey = await new Client(app).get('/v1/assets', {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      expect(viaKey.status).toBe(401);
    }

    // the row, the mail with its cancel link, the audit (ids only), the Administrators' notification
    const [row] = await deletionRows(A.tenantId, u.id);
    expect(row).toMatchObject({
      status: 'scheduled',
      requested_by: 'self',
      previous_status: 'active',
      has_token: true,
    });
    const mail = lastMail(u.email, 'auth.account-deletion-scheduled');
    expect(mail?.data).toMatchObject({ tenantName: A.name, byAdministrator: false });
    expect(String(mail?.data.cancelUrl)).toContain('/account-deletion/cancel?token=');
    const audit = await auditRows(A.tenantId, `entity_id = '${u.id}'`);
    const requested = audit.find((r) => r.action === 'user.deletion_requested');
    expect(requested?.diff?.meta).toMatchObject({ requested_by: 'self', all_organisations: false });
    expect(JSON.stringify(requested)).not.toContain(u.email);
    const events = await outboxRows(A.tenantId, `aggregate_id = '${u.id}'`);
    expect(events.map((e) => e.event_type)).toContain('user.account_deleted');
    const security = await ownerSql(
      `select detail from identity.security_event where tenant_id = $1 and subject = $2`,
      [A.tenantId, u.id],
    );
    expect(security.rows.map((r: { detail: { event?: string } }) => r.detail.event)).toContain(
      'account_deletion_requested',
    );

    // the user is disabled, not archived: an Administrator sees the scheduled deletion
    const status = await A.admin.get(`/v1/users/${u.id}/deletion`);
    expect(status.status, status.raw).toBe(200);
    expect(status.body).toMatchObject({ status: 'scheduled', requested_by: 'self' });
    // ...cannot switch it back on behind the person's back, nor cancel it
    const user = await A.admin.get(`/v1/users/${u.id}`);
    const patched = await A.admin.patch(
      `/v1/users/${u.id}`,
      { status: 'active' },
      { headers: { 'if-match': String(user.headers.etag) } },
    );
    expect(patched.status, patched.raw).toBe(409);
    expect((await A.admin.del(`/v1/users/${u.id}/deletion`)).status).toBe(409);

    // the cancel link switches the login on again; it works once
    const token = linkToken(mail!, 'cancelUrl');
    const cancelled = await new Client(app).post('/v1/auth/account-deletion/cancel', { token });
    expect(cancelled.status, cancelled.raw).toBe(200);
    expect(cancelled.body).toEqual({ status: 'cancelled', organisation: { name: A.name } });
    expect((await new Client(app).login(u.email, u.password)).body.status).toBe('authenticated');
    const again = await new Client(app).post('/v1/auth/account-deletion/cancel', { token });
    expect(again.status).toBe(404);
    expect(again.body.code).toBe('token-invalid');
    expect((await deletionRows(A.tenantId, u.id)).map((r) => r.status)).toEqual(['cancelled']);
    expect((await auditRows(A.tenantId, `entity_id = '${u.id}'`)).map((r) => r.action)).toContain(
      'user.deletion_cancelled',
    );
  });

  it('asks for the TOTP code of a login with MFA (422 without it, 403 with a wrong one)', async () => {
    const u = await createUser(app, A, 'viewer', 'mfadel');
    const { secret } = await enrolMfa(u.client);
    const without = await u.client.post('/v1/auth/me/deletion', { password: u.password });
    expect(without.status, without.raw).toBe(422);
    expect(without.body.errors[0].pointer).toBe('/totp_code');
    expect((await u.client.get('/v1/auth/me/deletion')).body.mfa_required).toBe(true);
    const wrong = await u.client.post('/v1/auth/me/deletion', {
      password: u.password,
      totp_code: '000000',
    });
    expect(wrong.status).toBe(403);
    const ok = await u.client.post('/v1/auth/me/deletion', {
      password: u.password,
      totp_code: codeAt(secret, 1),
    });
    expect(ok.status, ok.raw).toBe(202);
  });

  it('deletes from the phone: the access token signs nothing any more, no cookie is set', async () => {
    const u = await createUser(app, A, 'viewer', 'phonedel');
    const phone = await mobileSignIn(app, u.email, u.password);
    const res = await phone.client.post('/v1/auth/me/deletion', { password: u.password });
    expect(res.status, res.raw).toBe(202);
    expect(res.headers['set-cookie']).toBeUndefined();
    const after = await phone.client.get('/v1/auth/me');
    expect(after.status).toBe(401);
    expect((await deletionRows(A.tenantId, u.id))[0]?.status).toBe('scheduled');
  });

  it('refuses an API key (self-service only)', async () => {
    const created = await A.admin.post('/v1/api-keys', { name: 'k', scopes: ['asset:read'] });
    expect(created.status, created.raw).toBe(201);
    const viaKey = await new Client(app).post(
      '/v1/auth/me/deletion',
      { password: 'x' },
      { headers: { authorization: `Bearer ${created.body.secret}` } },
    );
    expect(viaKey.status).toBe(403);
  });

  it('all my logins: a confirmation link per other organisation, nothing changes there until it is used', async () => {
    const u = await createUser(app, A, 'viewer', 'everywhere');
    const inB = await addLogin(B, u.email);
    const { secret } = await enrolMfa(inB.client);

    const res = await u.client.post('/v1/auth/me/deletion', {
      password: u.password,
      all_organisations: true,
    });
    expect(res.status, res.raw).toBe(202);
    expect(res.body.other_organisations).toEqual([
      { slug: B.slug, name: B.name, outcome: 'confirmation_sent' },
    ]);
    // B: nothing changed yet
    expect((await inB.client.get('/v1/auth/me')).status).toBe(200);
    expect((await deletionRows(B.tenantId, inB.id))[0]).toMatchObject({
      status: 'awaiting_confirmation',
    });
    // A's audit log never names B
    const auditA = JSON.stringify(await auditRows(A.tenantId, `entity_id = '${u.id}'`));
    expect(auditA).not.toContain(B.slug);
    expect(auditA).not.toContain(B.tenantId);
    expect(auditA).not.toContain(B.name);

    const mail = lastMail(u.email, 'auth.account-deletion-confirm');
    expect(mail?.data.tenantName).toBe(B.name);
    const token = linkToken(mail!, 'confirmUrl');
    const anon = new Client(app);
    const step = await anon.post('/v1/auth/account-deletion/confirm', { token });
    expect(step.status, step.raw).toBe(200);
    expect(step.body).toEqual({
      status: 'mfa_required',
      mfa: { methods: ['totp', 'recovery_code'] },
    });
    const bad = await anon.post('/v1/auth/account-deletion/confirm', {
      token,
      method: 'totp',
      code: '000000',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('mfa-invalid-code');
    const done = await anon.post('/v1/auth/account-deletion/confirm', {
      token,
      method: 'totp',
      code: codeAt(secret, 1),
    });
    expect(done.status, done.raw).toBe(200);
    expect(done.body).toMatchObject({ status: 'scheduled', organisation: { name: B.name } });
    expect((await inB.client.get('/v1/auth/me')).status).toBe(401);
    expect((await deletionRows(B.tenantId, inB.id))[0]).toMatchObject({
      status: 'scheduled',
      has_token: true,
    });
    const auditB = JSON.stringify(
      await auditRows(B.tenantId, `entity_id = '${inB.id}' and action like 'user.deletion%'`),
    );
    expect(auditB).toContain('user.deletion_requested');
    expect(auditB).not.toContain(A.slug);
    expect(auditB).not.toContain(A.tenantId);
    // the link worked once
    expect((await anon.post('/v1/auth/account-deletion/confirm', { token })).status).toBe(404);
  });

  it('a confirmation link of the only Administrator of the other organisation is refused', async () => {
    const lonely = await createTenant(app, tenancy, 'dlc');
    const u = await createUser(app, A, 'viewer', 'adminelsewhere');
    // u's email becomes the only Administrator of `lonely`: its first admin is archived
    const inC = await addLogin(lonely, u.email, 'tenant_admin');
    const preview = await u.client.get('/v1/auth/me/deletion');
    expect(preview.body.other_organisations).toEqual([
      { slug: lonely.slug, name: lonely.name, last_administrator: false },
    ]);
    const firstAdmin = (await lonely.admin.get('/v1/auth/me')).body.user.id as string;
    const user = await inC.client.get(`/v1/users/${firstAdmin}`);
    const archived = await inC.client.del(`/v1/users/${firstAdmin}`, undefined, {
      headers: { 'if-match': String(user.headers.etag) },
    });
    expect(archived.status, archived.raw).toBe(204);
    const res = await u.client.post('/v1/auth/me/deletion', {
      password: u.password,
      all_organisations: true,
    });
    expect(res.status, res.raw).toBe(202);
    expect(res.body.other_organisations).toEqual([
      { slug: lonely.slug, name: lonely.name, outcome: 'last_administrator' },
    ]);
    expect(await deletionRows(lonely.tenantId, inC.id)).toEqual([]);
  });

  it("an Administrator deletes another person's account, sees it, and can cancel it", async () => {
    const u = await createUser(app, A, 'viewer', 'byadmin');
    const viewer = await createUser(app, A, 'viewer', 'notallowed');
    expect((await viewer.client.post(`/v1/users/${u.id}/deletion`)).status).toBe(403);
    const self = await A.admin.post(
      `/v1/users/${(await A.admin.get('/v1/auth/me')).body.user.id}/deletion`,
    );
    expect(self.status).toBe(409);

    const res = await A.admin.post(`/v1/users/${u.id}/deletion`);
    expect(res.status, res.raw).toBe(202);
    expect(res.body).toMatchObject({ status: 'scheduled', requested_by: 'administrator' });
    expect((await u.client.get('/v1/auth/me')).status).toBe(401);
    const mail = lastMail(u.email, 'auth.account-deletion-scheduled');
    expect(mail?.data.byAdministrator).toBe(true);
    expect(mail?.data.cancelUrl).toBeUndefined();
    expect((await A.admin.post(`/v1/users/${u.id}/deletion`)).status).toBe(409);
    // no Administrator notification for an Administrator's own action
    const events = await outboxRows(A.tenantId, `aggregate_id = '${u.id}'`);
    expect(events.map((e) => e.event_type)).not.toContain('user.account_deleted');

    const cancel = await A.admin.del(`/v1/users/${u.id}/deletion`);
    expect(cancel.status, cancel.raw).toBe(204);
    expect((await new Client(app).login(u.email, u.password)).body.status).toBe('authenticated');
    expect((await A.admin.get(`/v1/users/${u.id}/deletion`)).status).toBe(404);
  });

  describe.skipIf(!env.retentionUrl)(
    'the erasure after the grace (scheduler job, retention role)',
    () => {
      it('erases the due accounts only: personal data gone, custody and audit kept, the row deleted', async () => {
        const retention = newTenancy(env.retentionUrl!, 2);
        try {
          const due = await createUser(app, A, 'viewer', 'dueerase');
          const notDue = await createUser(app, A, 'viewer', 'notdue');
          const { categoryId } = await basics(A);
          const asset = await newAsset(A.admin, categoryId);
          const [person] = (
            await ownerTenantSql(A.tenantId, 'select id from app.person where user_id = $1', [
              due.id,
            ])
          ).rows as Array<{ id: string }>;
          const out = await A.admin.post(
            `/v1/assets/${asset.id}/checkout`,
            { person_id: person!.id },
            keyed(),
          );
          expect(out.status, out.raw).toBe(201);
          // ED-83 amendment (founder 2026-12-11): a Contact support message sent before the deletion
          const sr = await due.client.post(
            '/v1/support/requests',
            { category: 'other', message: 'Please delete my account and my data.' },
            { headers: { 'user-agent': 'Mozilla/5.0 (e2e) Firefox/140.0' } },
          );
          expect(sr.status, sr.raw).toBe(201);
          expect(
            (await due.client.post('/v1/auth/me/deletion', { password: due.password })).status,
          ).toBe(202);
          expect(
            (await notDue.client.post('/v1/auth/me/deletion', { password: notDue.password }))
              .status,
          ).toBe(202);
          await ownerSql(
            `update identity.account_deletion set erase_after = now() - interval '1 minute'
            where tenant_id = $1 and user_id = $2`,
            [A.tenantId, due.id],
          );

          const result = await eraseDueAccounts(
            { retention, storage: new FakeStorageAdapter() },
            { subject: 'e2e' },
          );
          expect(result.erased.map((e) => e.userId)).toContain(due.id);
          expect(result.erased.map((e) => e.userId)).not.toContain(notDue.id);

          const [user] = (
            await ownerTenantSql(
              A.tenantId,
              'select email, display_name, status, archived_at from app.user_account where id = $1',
              [due.id],
            )
          ).rows as Array<{
            email: string;
            display_name: string;
            status: string;
            archived_at: Date;
          }>;
          expect(user).toMatchObject({
            email: erasedEmail(due.id),
            display_name: ERASED_NAME,
            status: 'disabled',
          });
          const [p] = (
            await ownerTenantSql(
              A.tenantId,
              'select display_name, email from app.person where id = $1',
              [person!.id],
            )
          ).rows as Array<{ display_name: string; email: string | null }>;
          expect(p).toEqual({ display_name: ERASED_NAME, email: null });
          // the custody stays, under the pseudonym
          const custody = await ownerTenantSql(
            A.tenantId,
            'select count(*)::int as n from app.assignment where person_id = $1 and checked_in_at is null',
            [person!.id],
          );
          expect(custody.rows[0].n).toBe(1);
          expect(await deletionRows(A.tenantId, due.id)).toEqual([]);
          expect((await deletionRows(A.tenantId, notDue.id))[0]?.status).toBe('scheduled');
          const op = await ownerSql(
            `select detail from identity.operator_audit
            where action = 'operator.person.erased' and tenant_id = $1 and detail->>'user_id' = $2`,
            [A.tenantId, due.id],
          );
          expect(op.rows[0]?.detail.via).toBe('account_deletion');
          // the Contact support message keeps its row and reference, without its text or user agent
          const [message] = (
            await ownerTenantSql(
              A.tenantId,
              'select reference, user_id, message, user_agent from app.support_request where id = $1',
              [sr.body.id],
            )
          ).rows as Array<Record<string, unknown>>;
          expect(message).toEqual({
            reference: sr.body.reference,
            user_id: due.id,
            message: ERASED_SUPPORT_MESSAGE,
            user_agent: null,
          });
          expect(op.rows[0]?.detail.cleared).toEqual({ 'app.support_request': 1 });
          // the audit log keeps the request, naming the login by its id only
          expect(
            (await auditRows(A.tenantId, `entity_id = '${due.id}'`)).map((r) => r.action),
          ).toContain('user.deletion_requested');
        } finally {
          await retention.onModuleDestroy();
        }
      });
    },
  );

  it('isolation: no tenant role and not the operator console reads the deletions', async () => {
    await withClient(env.databaseUrl!, async (c) => {
      expect(await sqlState(c.query('select 1 from identity.account_deletion limit 1'))).toBe(
        '42501',
      );
    });
    if (env.operatorUrl) {
      await withClient(env.operatorUrl, async (c) => {
        expect(await sqlState(c.query('select 1 from identity.account_deletion limit 1'))).toBe(
          '42501',
        );
      });
    }
    // a made-up link is just unknown
    const res = await new Client(app).post('/v1/auth/account-deletion/cancel', {
      token: randomUUID().replace(/-/g, ''),
    });
    expect(res.status).toBe(404);
  });
});
