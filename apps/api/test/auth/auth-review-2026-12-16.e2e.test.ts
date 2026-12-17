import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import { mode } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  auditRows,
  contractViolations,
  createTenant,
  createUser,
  newTenancy,
  outboxRows,
  startRegistryApp,
} from '../lifecycle/support.js';
import {
  authorizeBody,
  codeGrant,
  mobileSignIn,
  newDeviceId,
  pkcePair,
  refreshGrant,
} from './mobile-support.js';
import {
  Client,
  type Resp,
  awayFromStepEnd,
  codeAt,
  dbEnabled,
  enrolMfa,
  freshIp,
  mailToken,
  mailsTo,
  newPassword,
  ownerSql,
  setMfaPolicy,
  testPorts,
} from './support.js';

/**
 * Regression tests of the independent security review of 2026-12-16 (authentication and sessions; AUDIT entry of
 * 0.8.2). Each case reproduces a reviewer's scenario and failed before its fix:
 *  - H1: a sign-in opened with the password alone (browser session, phone token family, or an authorization code
 *    redeemed later) became a FULL sign-in once the real person enrolled two-step verification;
 *  - M1: the lockouts were check-then-count, so a burst of parallel guesses was evaluated past the limit;
 *  - M2: the person's cancel link re-activated a login an Administrator had disabled, and nobody was told;
 *  - L1: invalid credentials were never throttled and each wrote a security-log row;
 *  - L2: the first enrolment on a limited session needed no password.
 * M3 (operators) is in test/operator/operator-console.e2e.test.ts and test/support-access, M4 (the one-Free rule)
 * in test/signup, the location Administrators of the MFA policy in mfa-policy.e2e.test.ts.
 */
const INVALID_PER_MINUTE = 20;

describe.skipIf(!dbEnabled)(`security review 2026-12-16: authentication (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp({
      AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE: String(INVALID_PER_MINUTE),
    }));
    t = await createTenant(app, tenancy, 'review1216');
  });
  afterEach(() => setMfaPolicy(t.tenantId, 'off'));
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  /** Enrols TOTP on a (possibly limited) session; the password is sent, as a limited session needs it (L2). */
  async function enrolWithPassword(client: Client, password: string) {
    await awayFromStepEnd();
    const start = await client.post('/v1/auth/mfa/enrol', { password });
    expect(start.status, start.raw).toBe(200);
    const secret = base32Decode(start.body.secret);
    const confirm = await client.post('/v1/auth/mfa/enrol/confirm', {
      code: hotp(secret, totpStep(Date.now())),
    });
    expect(confirm.status, confirm.raw).toBe(200);
    client.csrf = confirm.body.csrf_token;
    return secret;
  }

  const signIn = async (email: string, password: string) => {
    const c = new Client(app);
    const res = await c.login(email, password);
    expect(res.status, res.raw).toBe(200);
    return c;
  };

  // ------------------------------------------------------------------------------------------ H1

  describe('H1: no full sign-in without the second factor once the login has one', () => {
    it('the sign-ins an attacker opened with the password (browser and phone) end when the person enrols', async () => {
      const u = await createUser(app, t, 'technician', 'h1victim');
      await setMfaPolicy(t.tenantId, 'all');
      // the attacker knows the password: a browser and a phone, both limited while there is no factor
      const browser = await signIn(u.email, u.password);
      const phone = await mobileSignIn(app, u.email, u.password);
      expect((await browser.get('/v1/assets?limit=1')).body.code).toBe('mfa-enrolment-required');
      expect((await phone.client.get('/v1/assets?limit=1')).body.code).toBe(
        'mfa-enrolment-required',
      );
      // ...and a phone sign-in that has its authorization code but has not redeemed it yet
      const { verifier, challenge } = pkcePair();
      const deviceId = newDeviceId();
      const pending = await new Client(app).post(
        '/v1/auth/mobile/authorize',
        authorizeBody(u.email, u.password, challenge, deviceId),
      );
      expect(pending.body.status).toBe('authorization_code');

      // the real person enrols in their own browser
      const own = await signIn(u.email, u.password);
      await enrolWithPassword(own, u.password);
      expect((await own.get('/v1/assets?limit=1')).status).toBe(200);

      // the attacker's sign-ins are over (before: 200 with the data, the phone refreshing for 90 days)
      expect((await browser.get('/v1/assets?limit=1')).status).toBe(401);
      expect((await browser.get('/v1/auth/me')).status).toBe(401);
      expect((await phone.client.get('/v1/assets?limit=1')).status).toBe(401);
      const refreshed = await new Client(app).post(
        '/v1/auth/mobile/token',
        refreshGrant(phone.refresh, phone.deviceId),
      );
      expect(refreshed.status).toBeGreaterThanOrEqual(400);
      // the code redeemed after the enrolment gives tokens of a sign-in without the factor: refused at once
      const late = new Client(app);
      const token = await late.post(
        '/v1/auth/mobile/token',
        codeGrant(pending.body.code, verifier, deviceId),
      );
      if (token.status === 200) {
        late.bearer = token.body.access_token;
        expect((await late.get('/v1/assets?limit=1')).status).toBe(401);
        const again = await new Client(app).post(
          '/v1/auth/mobile/token',
          refreshGrant(token.body.refresh_token, deviceId),
        );
        expect(again.status).toBeGreaterThanOrEqual(400);
      }
      // the audit says how many sign-ins ended (the invitation's, the attacker's browser and phone)
      const enabled = await auditRows(
        t.tenantId,
        `action = 'auth.mfa.enabled' and entity_id = '${u.id}'`,
      );
      expect(enabled.at(-1)?.diff?.meta).toMatchObject({ sessions_revoked: 3 });
    });

    it('after an Administrator resets the factor, a password-only sign-in ends when the person enrols again', async () => {
      const u = await createUser(app, t, 'technician', 'h1reset');
      await enrolMfa(u.client);
      const reset = await t.admin.del(`/v1/users/${u.id}/mfa`);
      expect(reset.status, reset.raw).toBe(204);
      // no policy: the password alone signs in while there is no factor
      const attacker = await signIn(u.email, u.password);
      expect((await attacker.get('/v1/assets?limit=1')).status).toBe(200);
      const own = await signIn(u.email, u.password);
      await enrolWithPassword(own, u.password);
      expect((await attacker.get('/v1/assets?limit=1')).status).toBe(401);
      // and the next sign-in asks for the factor
      expect((await new Client(app).login(u.email, u.password)).body.status).toBe('mfa_required');
    });
  });

  // ------------------------------------------------------------------------------------------ M1

  describe('M1: parallel guesses never get more than the limit evaluated', () => {
    const tally = (rs: Resp[]) =>
      rs.reduce<Record<string, number>>((m, r) => {
        const k = `${r.status} ${r.body?.code ?? r.body?.status ?? ''}`;
        m[k] = (m[k] ?? 0) + 1;
        return m;
      }, {});

    it('100 parallel wrong passwords from one address: at most 5 checked, then even the right one is refused', async () => {
      const u = await createUser(app, t, 'viewer', 'm1login');
      const ip = freshIp();
      const rs = await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          new Client(app, ip).login(u.email, `wrong-guess-${i}-${randomBytes(4).toString('hex')}`),
        ),
      );
      const counted = tally(rs);
      expect(counted['401 invalid-credentials'] ?? 0, JSON.stringify(counted)).toBeLessThanOrEqual(
        5,
      );
      expect(counted['429 account-locked'] ?? 0).toBeGreaterThanOrEqual(95);
      const right = await new Client(app, ip).login(u.email, u.password);
      expect([right.status, right.body.code]).toEqual([429, 'account-locked']);
      const failures = await ownerSql(
        `select count(*)::int as n from identity.security_event
          where event_type = 'login_failed' and subject = $1`,
        [u.email.toLowerCase()],
      );
      expect(failures.rows[0].n).toBeLessThanOrEqual(5);
      // the owner, from another address, is not locked out
      expect((await new Client(app).login(u.email, u.password)).status).toBe(200);
    });

    it('parallel second-factor guesses at a switch of organisation: at most 5 checked, then the right code is refused', async () => {
      const B = await createTenant(app, tenancy, 'review1216b');
      const home = await createUser(app, t, 'asset_manager', 'm1switch');
      // the same email has an MFA login in B
      const before = testPorts.mail.sent.length;
      const invited = await B.admin.post('/v1/users', {
        email: home.email,
        display_name: 'Switcher in B',
        role_assignments: [{ role_id: B.roles.asset_manager }],
      });
      expect(invited.status, invited.raw).toBe(201);
      const mail = testPorts.mail.sent
        .slice(before)
        .find((m) => m.to === home.email && m.template === 'auth.invitation');
      const inB = new Client(app);
      const accepted = await inB.post('/v1/auth/invitations/accept', {
        token: mailToken(mail!),
        password: newPassword(),
        display_name: 'Switcher in B',
        accept_terms: true,
      });
      expect(accepted.status, accepted.raw).toBe(200);
      inB.csrf = accepted.body.csrf_token;
      const { secret } = await enrolMfa(inB);

      await awayFromStepEnd();
      const right = codeAt(secret, 0);
      const wrong = (i: number) => String((Number(right) + 1000 + i * 7919) % 1e6).padStart(6, '0');
      const rs = await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          home.client.post('/v1/auth/switch', {
            tenant_slug: B.slug,
            method: 'totp',
            code: wrong(i),
          }),
        ),
      );
      const counted = tally(rs);
      expect(counted['422 mfa-invalid-code'] ?? 0, JSON.stringify(counted)).toBeLessThanOrEqual(5);
      const late = await home.client.post('/v1/auth/switch', {
        tenant_slug: B.slug,
        method: 'totp',
        code: right,
      });
      expect([late.status, late.body.code]).toEqual([429, 'account-locked']);
    });
  });

  // ------------------------------------------------------------------------------------------ M2

  it("M2: the person's cancel link brings back a login an Administrator disabled meanwhile as DISABLED, and the Administrators are told", async () => {
    const u = await createUser(app, t, 'viewer', 'm2cancel');
    const requested = await u.client.post('/v1/auth/me/deletion', { password: u.password });
    expect(requested.status, requested.raw).toBe(202);
    // the Administrator disables the login while its deletion is scheduled
    const user = await t.admin.get(`/v1/users/${u.id}`);
    const disabled = await t.admin.patch(
      `/v1/users/${u.id}`,
      { status: 'disabled' },
      { headers: { 'if-match': String(user.headers.etag) } },
    );
    expect(disabled.status, disabled.raw).toBe(200);
    const mails = mailsTo(u.email, 'auth.account-deletion-scheduled');
    const token = new URL(String(mails.at(-1)!.data.cancelUrl)).searchParams.get('token')!;
    const cancelled = await new Client(app).post('/v1/auth/account-deletion/cancel', { token });
    expect(cancelled.status, cancelled.raw).toBe(200);
    // still disabled (before: active again, roles and all)
    expect((await new Client(app).login(u.email, u.password)).status).toBe(401);
    expect((await t.admin.get(`/v1/users/${u.id}`)).body.status).toBe('disabled');
    const events = await outboxRows(t.tenantId, `aggregate_id = '${u.id}'`);
    expect(events.map((e) => e.event_type)).toContain('user.account_deletion_cancelled');
    expect(events.find((e) => e.event_type === 'user.account_deletion_cancelled')?.payload).toEqual(
      { status: 'disabled' },
    );
  });

  // ------------------------------------------------------------------------------------------ L1

  it('L1: invalid credentials are throttled per address and logged once a minute, not once each', async () => {
    const ip = freshIp();
    const rs = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        new Client(app, ip).get('/v1/assets', {
          headers: { authorization: `Bearer abcdefgh${i % 10}.${'x'.repeat(40)}` },
        }),
      ),
    );
    const statuses = rs.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(INVALID_PER_MINUTE);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(
      60 - INVALID_PER_MINUTE,
    );
    const throttled = rs.find((r) => r.status === 429)!;
    expect(throttled.body.code).toBe('too-many-requests');
    expect(Number(throttled.headers['retry-after'])).toBeGreaterThan(0);
    const rows = await ownerSql(
      `select count(*)::int as n from identity.security_event where event_type = 'api_key_invalid' and ip = $1::inet`,
      [ip],
    );
    expect(rows.rows[0].n).toBe(1);
    // a good credential from the same address still works
    const key = await t.admin.post('/v1/api-keys', { name: 'l1', scopes: ['asset:read'] });
    const good = await new Client(app, ip).get('/v1/assets?limit=1', {
      headers: { authorization: `Bearer ${key.body.secret}` },
    });
    expect(good.status, good.raw).toBe(200);
  });

  // ------------------------------------------------------------------------------------------ L2

  it('L2: setting up the factor on a limited session asks for the password again', async () => {
    const u = await createUser(app, t, 'viewer', 'l2enrol');
    await setMfaPolicy(t.tenantId, 'all');
    // the invitation's session predates the policy: a fresh sign-in, limited
    const limited = new Client(app);
    expect((await limited.login(u.email, u.password)).status).toBe(200);
    u.client = limited;
    const missing = await u.client.post('/v1/auth/mfa/enrol', {});
    expect([missing.status, missing.body.code]).toEqual([422, 'validation']);
    expect(missing.body.errors?.[0]?.pointer).toBe('/password');
    const none = await u.client.post('/v1/auth/mfa/enrol');
    expect(none.status).toBe(422);
    const wrong = await u.client.post('/v1/auth/mfa/enrol', { password: 'not-the-password-1' });
    expect([wrong.status, wrong.body.code]).toEqual([403, 'reauth-failed']);
    const right = await u.client.post('/v1/auth/mfa/enrol', { password: u.password });
    expect(right.status, right.raw).toBe(200);
    expect(right.body.secret).toBeTruthy();
    // a full session (no policy) enrols as before, without a body
    await setMfaPolicy(t.tenantId, 'off');
    const free = await createUser(app, t, 'viewer', 'l2free');
    expect((await free.client.post('/v1/auth/mfa/enrol')).status).toBe(200);
  });
});
