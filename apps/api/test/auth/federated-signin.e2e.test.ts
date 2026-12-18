import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { FakeOidc, type FakeProvider, type Tamper } from '../support/fake-oidc.js';
import {
  awayFromStepEnd,
  Client,
  codeAt,
  createTenant,
  createUser,
  dbEnabled,
  enrolMfa,
  env,
  mailToken,
  newPassword,
  newTenancy,
  ownerSql,
  type Resp,
  setMfaPolicy,
  startApp,
  type TenantFixture,
  testPorts,
  uniq,
} from './support.js';

/**
 * "Sign in with Google" and "Sign in with Microsoft" (ED-98, AUDIT B.130) against the stand-in provider
 * (`test/support/fake-oidc.ts`: real RS256 ID tokens from its own JWKS, Google-style and Microsoft-style issuers, the
 * code exchange with the client secret and the PKCE verifier). Proves, against the real database (direct and through
 * PgBouncer):
 *  - the flow: start sets the sealed flow cookie and answers the provider's URL; the callback needs that cookie and
 *    its state; the cookie is used up; bad state, bad nonce, wrong audience, expired token, wrong signature, wrong
 *    issuer, a used code are all refused and logged; the provider being down is a 502;
 *  - the account rules: a linked identity signs in; a Google-verified email links the login of that email at the first
 *    sign-in; an unverified Google email and a Microsoft email without `xms_edov` never link; Microsoft's identity is
 *    tid + oid; linking from Account > Security needs the password and the same browser session; unlinking;
 *  - the second factor is still asked (and an organisation's MFA policy still limits the session);
 *  - sign-up with a verified email: no mail, the Terms required, the second step at once, the new login linked;
 *  - the throttle per address, the audit entries, the new-device email and the device cookie;
 *  - isolation: a link of one organisation never signs in to another; several organisations need a choice.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `Sign in with Google / Microsoft (ED-98; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    const fake = new FakeOidc();
    let A: TenantFixture;
    let B: TenantFixture;

    beforeAll(async () => {
      await fake.start();
      ({ app } = await startApp({
        ...fake.env(),
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        // a small failure budget per address for the throttle test (each test client has its own address)
        LOGIN_MAX_FAILURES_PER_IP: '6',
      }));
      tenancy = newTenancy();
      A = await createTenant(app, tenancy, 'FedA');
      B = await createTenant(app, tenancy, 'FedB');
    });

    afterAll(async () => {
      await app?.close();
      await tenancy?.onModuleDestroy();
      await fake.stop();
      expect(contractViolations()).toEqual([]);
    });

    beforeEach(() => {
      fake.failNext = null;
    });

    /** The browser: start, the person at the provider, the callback page. */
    async function start(
      c: Client,
      provider: FakeProvider,
      body: Record<string, unknown> = {},
    ): Promise<string> {
      const res = await c.post(`/v1/auth/federated/${provider}/start`, body);
      expect(res.status, res.raw).toBe(200);
      expect(res.body.provider).toBe(provider);
      expect(c.flowCookie).toMatch(/^__Host-at_oidc=/);
      const setCookie = String(res.headers['set-cookie']);
      expect(setCookie).toMatch(/HttpOnly/);
      expect(setCookie).toMatch(/Secure/);
      expect(setCookie).toMatch(/SameSite=Lax/);
      return res.body.authorization_url as string;
    }

    async function signIn(
      c: Client,
      provider: FakeProvider,
      claims: Record<string, unknown>,
      opts: { start?: Record<string, unknown>; tamper?: Tamper } = {},
    ): Promise<Resp> {
      const url = await start(c, provider, opts.start);
      const back = fake.authorize(url, claims, opts.tamper ? { tamper: opts.tamper } : {});
      const res = await c.post('/v1/auth/federated/callback', {
        provider,
        code: back.code,
        state: back.state,
      });
      if (res.body?.csrf_token) c.csrf = res.body.csrf_token;
      return res;
    }

    const links = async (tenantId: string, userId?: string) =>
      (
        await ownerSql(
          `select provider, subject, user_id::text, email, linked_via from identity.external_identity
          where tenant_id = $1 and ($2::uuid is null or user_id = $2::uuid) order by created_at`,
          [tenantId, userId ?? null],
        )
      ).rows as Array<{
        provider: string;
        subject: string;
        user_id: string;
        email: string | null;
        linked_via: string;
      }>;

    /** Invites `email` into T and accepts the mailed invitation (a login with a password). */
    async function inviteAs(T: TenantFixture, email: string): Promise<{ id: string }> {
      const before = testPorts.mail.sent.length;
      const created = await T.admin.post('/v1/users', {
        email,
        display_name: 'Both Places',
        role_assignments: [{ role_id: T.roles.viewer }],
      });
      expect(created.status, created.raw).toBe(201);
      const mail = testPorts.mail.sent
        .slice(before)
        .find((m) => m.to === email && m.template === 'auth.invitation');
      const accepted = await new Client(app).post('/v1/auth/invitations/accept', {
        token: mailToken(mail!),
        password: newPassword(),
        display_name: 'Both Places',
        accept_terms: true,
      });
      expect(accepted.status, accepted.raw).toBe(200);
      return { id: created.body.id as string };
    }

    const adminId = async (T: TenantFixture) => (await T.admin.get('/v1/auth/me')).body.user.id;

    const failures = async (ip: string) =>
      (
        await ownerSql(
          `select detail from identity.security_event where event_type = 'login_failed' and ip = $1::inet`,
          [ip],
        )
      ).rows.map((r: { detail: { reason: string; method: string } }) => r.detail);

    describe('the flow', () => {
      it('lists both providers, and the start answers the provider URL with PKCE, state and nonce', async () => {
        const list = await new Client(app).get('/v1/auth/federated/providers');
        expect(list.status).toBe(200);
        expect(list.body.data).toEqual([
          { id: 'google', name: 'Google' },
          { id: 'microsoft', name: 'Microsoft' },
        ]);
        const c = new Client(app);
        const url = new URL(await start(c, 'google'));
        expect(url.origin + url.pathname).toBe(`${fake.baseUrl('google')}/authorize`);
        const q = url.searchParams;
        expect(q.get('redirect_uri')).toBe('http://web.test/auth/callback/google/');
        expect(q.get('code_challenge_method')).toBe('S256');
        expect(q.get('client_id')).toBe(fake.clients.get('google')!.id);
        expect(q.get('scope')).toBe('openid email profile');
        expect(q.get('state')!.length).toBeGreaterThanOrEqual(43);
        expect(q.get('nonce')!.length).toBeGreaterThanOrEqual(43);
        // the state, nonce and verifier are sealed: the cookie shows none of them
        expect(c.flowCookie).not.toContain(q.get('state')!);
        expect(c.flowCookie).not.toContain(q.get('nonce')!);
      });

      it('a Google-verified email signs in to its login and links it; then the link signs in whatever the email', async () => {
        const id = await adminId(A);
        const claims = FakeOidc.google({ email: A.adminEmail.toUpperCase() });
        const browser = new Client(app);
        const res = await signIn(browser, 'google', claims);
        expect(res.status, res.raw).toBe(200);
        expect(res.body.status).toBe('authenticated');
        expect(res.body.user.email).toBe(A.adminEmail);
        expect(browser.cookie).toBeDefined();
        expect(browser.deviceCookie).toMatch(/^__Host-at_device=/);
        // the flow cookie is used up
        expect(browser.flowCookie).toBeUndefined();
        expect((await browser.get('/v1/auth/me')).body.user.id).toBe(id);
        expect(await links(A.tenantId, id)).toEqual([
          {
            provider: 'google',
            subject: claims.sub,
            user_id: id,
            email: A.adminEmail,
            linked_via: 'verified_email',
          },
        ]);
        const session = await ownerSql(
          `select auth_method, mfa_verified_at from identity.session where tenant_id = $1 and user_id = $2
          order by created_at desc limit 1`,
          [A.tenantId, id],
        );
        expect(session.rows[0].auth_method).toBe('oidc');
        const audit = testPorts.audit.entries.filter(
          (e) => e.tenantId === A.tenantId && e.entityId === id,
        );
        expect(audit.map((e) => e.action)).toEqual(
          expect.arrayContaining(['auth.federated_identity.linked', 'auth.federated_signin']),
        );
        expect(audit.find((e) => e.action === 'auth.federated_signin')!.meta).toMatchObject({
          provider: 'google',
          method: 'google',
        });
        // the same Google account later, with another email: the link (sub) decides
        const again = await signIn(new Client(app), 'google', {
          ...claims,
          email: `changed-${uniq()}@gmail.example`,
          email_verified: false,
        });
        expect(again.body.status).toBe('authenticated');
        expect(again.body.user.email).toBe(A.adminEmail);
        expect(await links(A.tenantId, id)).toHaveLength(1);
      });

      it('refuses a callback without the flow cookie, with another state, another provider, or a used cookie', async () => {
        const c = new Client(app);
        const url = await start(c, 'google');
        const back = fake.authorize(url, FakeOidc.google());
        // another browser (no flow cookie)
        const other = await new Client(app, c.ip).post('/v1/auth/federated/callback', {
          provider: 'google',
          code: back.code,
          state: back.state,
        });
        expect([other.status, other.body.code]).toEqual([400, 'federated-state-invalid']);
        // the flow was for Google
        const mixed = await c.clone().post('/v1/auth/federated/callback', {
          provider: 'microsoft',
          code: back.code,
          state: back.state,
        });
        expect([mixed.status, mixed.body.code]).toEqual([400, 'federated-state-invalid']);
        // a forged flow cookie
        const forged = c.clone();
        forged.flowCookie = `__Host-at_oidc=${'A'.repeat(120)}`;
        expect(
          (
            await forged.post('/v1/auth/federated/callback', {
              provider: 'google',
              code: back.code,
              state: back.state,
            })
          ).body.code,
        ).toBe('federated-state-invalid');
        // the right browser itself, another state: refused, and the browser is told to drop the flow cookie
        const wrong = await c.post('/v1/auth/federated/callback', {
          provider: 'google',
          code: back.code,
          state: `${back.state.slice(0, -2)}xx`,
        });
        expect([wrong.status, wrong.body.code]).toEqual([400, 'federated-state-invalid']);
        // the cookie is used up, so even the right state fails now
        const used = await c.post('/v1/auth/federated/callback', {
          provider: 'google',
          code: back.code,
          state: back.state,
        });
        expect(c.flowCookie).toBeUndefined();
        expect(used.body.code).toBe('federated-state-invalid');
        const reasons = (await failures(c.ip)).map((d) => d.reason);
        expect(reasons).toEqual(expect.arrayContaining(['no-flow', 'state']));
        // nothing reached the provider's token endpoint
        expect(fake.tokenRequests.filter((r) => r.form.code === back.code)).toHaveLength(0);
      });

      it.each<[string, Record<string, unknown>, Tamper | undefined, string]>([
        ['a wrong nonce', { nonce: 'another-nonce-0000000000000000000000' }, undefined, 'nonce'],
        [
          'another audience',
          { aud: 'someone-elses-client', azp: 'someone-elses-client' },
          undefined,
          'audience',
        ],
        [
          'an expired token',
          { exp: Math.floor(Date.now() / 1000) - 3600, iat: Math.floor(Date.now() / 1000) - 7200 },
          undefined,
          'expired',
        ],
        ['a wrong signature', {}, 'foreign-key', 'signature'],
        ['an HMAC algorithm', {}, 'alg-hs256', 'algorithm'],
        ['another issuer', { iss: 'https://accounts.google.example' }, undefined, 'issuer'],
      ])(
        'refuses %s (401 federated-token-invalid, logged)',
        async (_label, over, tamper, reason) => {
          const c = new Client(app);
          const res = await signIn(
            c,
            'google',
            { ...FakeOidc.google({ email: A.adminEmail }), ...over },
            tamper ? { tamper } : {},
          );
          expect([res.status, res.body.code]).toEqual([401, 'federated-token-invalid']);
          expect(c.cookie).toBeUndefined();
          expect((await failures(c.ip)).map((d) => d.reason)).toContain(reason);
        },
      );

      it('refuses a Microsoft token whose issuer is not its own directory', async () => {
        const claims = FakeOidc.microsoft({ xms_edov: true, email: A.adminEmail });
        const res = await signIn(new Client(app), 'microsoft', {
          ...claims,
          iss: `https://login.microsoftonline.com/${crypto.randomUUID()}/v2.0`,
        });
        expect([res.status, res.body.code]).toEqual([401, 'federated-token-invalid']);
      });

      it('a code works once, and the provider being down is a 502', async () => {
        const c = new Client(app);
        const url = await start(c, 'google');
        const back = fake.authorize(url, FakeOidc.google({ email: A.adminEmail }));
        fake.failNext = { status: 503, count: 1 };
        const down = await c.post('/v1/auth/federated/callback', {
          provider: 'google',
          code: back.code,
          state: back.state,
        });
        expect([down.status, down.body.code]).toEqual([502, 'federated-provider-error']);
        // a new flow; the old code is spent at the provider
        const url2 = await start(c, 'google');
        const state2 = new URL(url2).searchParams.get('state')!;
        const reused = await c.post('/v1/auth/federated/callback', {
          provider: 'google',
          code: back.code,
          state: state2,
        });
        expect([reused.status, reused.body.code]).toEqual([401, 'federated-token-invalid']);
      });

      it('follows a key rotation of the provider', async () => {
        const id = await adminId(A);
        const sub = (await links(A.tenantId, id)).find((l) => l.provider === 'google')!.subject;
        fake.rotate();
        const res = await signIn(new Client(app), 'google', FakeOidc.google({ sub }));
        expect(res.body.status).toBe('authenticated');
      });

      it('throttles failed callbacks per address (429 after the budget)', async () => {
        const c = new Client(app);
        for (let i = 0; i < 6; i++) {
          const res = await c.post('/v1/auth/federated/callback', {
            provider: 'google',
            code: 'x',
            state: 'not-a-real-state-000000',
          });
          expect(res.status).toBe(400);
        }
        const blocked = await c.post('/v1/auth/federated/callback', {
          provider: 'google',
          code: 'x',
          state: 'not-a-real-state-000000',
        });
        expect(blocked.status).toBe(429);
        expect(blocked.headers['retry-after']).toBeDefined();
      });

      it('a provider the product does not know is refused as a bad request', async () => {
        const res = await new Client(app).post('/v1/auth/federated/github/start', {});
        expect([res.status, res.body.code]).toEqual([400, 'bad-request']);
      });
    });

    describe('the account rules', () => {
      it('an unverified Google email never links or signs in (401 federated-not-linked); nothing is linked', async () => {
        const u = await createUser(app, A, 'viewer', 'unverified');
        const res = await signIn(
          new Client(app),
          'google',
          FakeOidc.google({ email: u.email, email_verified: false }),
        );
        expect([res.status, res.body.code, res.body.provider]).toEqual([
          401,
          'federated-not-linked',
          'google',
        ]);
        expect(await links(A.tenantId, u.id)).toEqual([]);
      });

      it('Microsoft: the email alone never links; with xms_edov it does; the identity is tid:oid', async () => {
        const u = await createUser(app, A, 'viewer', 'msft');
        const claims = FakeOidc.microsoft({ email: u.email });
        const refused = await signIn(new Client(app), 'microsoft', claims);
        expect([refused.status, refused.body.code]).toEqual([401, 'federated-not-linked']);
        expect(await links(A.tenantId, u.id)).toEqual([]);
        // the sign-up page says so instead
        const signupPage = await signIn(new Client(app), 'microsoft', claims, {
          start: { intent: 'sign_up' },
        });
        expect([signupPage.status, signupPage.body.code]).toEqual([
          403,
          'federated-email-unverified',
        ]);
        // the domain's owner verified it (xms_edov): linked at the first sign-in
        const ok = await signIn(new Client(app), 'microsoft', { ...claims, xms_edov: true });
        expect(ok.body.status).toBe('authenticated');
        expect((await links(A.tenantId, u.id))[0]).toMatchObject({
          provider: 'microsoft',
          subject: `${String(claims.tid)}:${String(claims.oid)}`,
          linked_via: 'verified_email',
        });
      });

      it('links from Account > Security after the password, then signs in; unlink ends it', async () => {
        const u = await createUser(app, A, 'viewer', 'linker');
        const claims = FakeOidc.microsoft({ email: `someone-else-${uniq()}@contoso.example` });
        const c = u.client;
        expect((await c.get('/v1/auth/federated-identities')).body).toEqual({
          data: [],
          providers: [
            { id: 'google', name: 'Google' },
            { id: 'microsoft', name: 'Microsoft' },
          ],
        });
        // the password first
        const wrong = await c.post('/v1/auth/federated-identities/microsoft/start', {
          password: 'not-the-password',
        });
        expect([wrong.status, wrong.body.code]).toEqual([403, 'reauth-failed']);
        expect(c.flowCookie).toBeUndefined();
        const started = await c.post('/v1/auth/federated-identities/microsoft/start', {
          password: u.password,
        });
        expect(started.status, started.raw).toBe(200);
        const back = fake.authorize(started.body.authorization_url, claims);
        // a sign-in callback does not take a link's flow
        const asSignIn = await c.clone().post('/v1/auth/federated/callback', {
          provider: 'microsoft',
          code: back.code,
          state: back.state,
        });
        expect(asSignIn.body.code).toBe('federated-state-invalid');
        // another session of the same person cannot finish it
        const otherSession = new Client(app);
        await otherSession.login(u.email, u.password);
        otherSession.flowCookie = c.flowCookie;
        const elsewhere = await otherSession.post('/v1/auth/federated-identities/microsoft', {
          code: back.code,
          state: back.state,
        });
        expect(elsewhere.body.code).toBe('federated-state-invalid');
        // the browser session that started it (a new start: the refusals above used the cookie up)
        const again = await c.post('/v1/auth/federated-identities/microsoft/start', {
          password: u.password,
        });
        const back2 = fake.authorize(again.body.authorization_url, claims);
        const linked = await c.post('/v1/auth/federated-identities/microsoft', {
          code: back2.code,
          state: back2.state,
        });
        expect(linked.status, linked.raw).toBe(200);
        expect(linked.body.data).toEqual([
          expect.objectContaining({
            provider: 'microsoft',
            linked_via: 'account',
            email: claims.email,
          }),
        ]);
        expect(testPorts.audit.actions(A.tenantId)).toContain('auth.federated_identity.linked');
        // that Microsoft account (another email, not verified) now signs in to this login
        const signedIn = await signIn(new Client(app), 'microsoft', claims);
        expect(signedIn.body.status).toBe('authenticated');
        expect(signedIn.body.user.email).toBe(u.email);
        // unlink
        expect((await c.del('/v1/auth/federated-identities/microsoft')).status).toBe(204);
        expect(
          testPorts.audit.entries.some(
            (e) => e.action === 'auth.federated_identity.unlinked' && e.entityId === u.id,
          ),
        ).toBe(true);
        expect((await c.del('/v1/auth/federated-identities/microsoft')).status).toBe(404);
        const after = await signIn(new Client(app), 'microsoft', claims);
        expect(after.body.code).toBe('federated-not-linked');
      });

      it('refuses linking an account linked to another login of the organisation, or a second one', async () => {
        const u = await createUser(app, A, 'viewer', 'dup');
        const id = await adminId(A);
        const adminSub = (await links(A.tenantId, id)).find(
          (l) => l.provider === 'google',
        )!.subject;
        const link = async (claims: Record<string, unknown>) => {
          const s = await u.client.post('/v1/auth/federated-identities/google/start', {
            password: u.password,
          });
          const back = fake.authorize(s.body.authorization_url, claims);
          return u.client.post('/v1/auth/federated-identities/google', {
            code: back.code,
            state: back.state,
          });
        };
        const taken = await link(FakeOidc.google({ sub: adminSub }));
        expect([taken.status, taken.body.code]).toEqual([409, 'federated-already-linked']);
        const mine = FakeOidc.google();
        expect((await link(mine)).status).toBe(200);
        // the same one again: nothing changes
        expect((await link(mine)).body.data).toHaveLength(1);
        const second = await link(FakeOidc.google());
        expect([second.status, second.body.code]).toEqual([409, 'federated-already-linked']);
      });

      it('an administrator changing the email drops the links (the new address is not proven)', async () => {
        const u = await createUser(app, A, 'viewer', 'moved');
        const claims = FakeOidc.google({ email: u.email });
        expect((await signIn(new Client(app), 'google', claims)).body.status).toBe('authenticated');
        expect(await links(A.tenantId, u.id)).toHaveLength(1);
        const user = await A.admin.get(`/v1/users/${u.id}`);
        const changed = await A.admin.patch(
          `/v1/users/${u.id}`,
          { email: `moved-${uniq()}@${A.slug}.example` },
          { headers: { 'if-match': String(user.headers.etag) } },
        );
        expect(changed.status, changed.raw).toBe(200);
        expect(await links(A.tenantId, u.id)).toEqual([]);
        // the old address is no login any more: the provider's verified email only offers a new sign-up
        const after = await signIn(new Client(app), 'google', claims);
        expect(after.body.status).toBe('signup_details_required');
        expect(after.headers['set-cookie'] ?? '').not.toMatch(/__Host-at_session=/);
      });
    });

    describe('two-step verification', () => {
      it('a login with a second factor still gets the challenge; the session is the provider sign-in', async () => {
        const u = await createUser(app, A, 'viewer', 'mfa');
        const { secret } = await enrolMfa(u.client);
        const claims = FakeOidc.google({ email: u.email });
        const browser = new Client(app);
        const first = await signIn(browser, 'google', claims);
        expect(first.body.status).toBe('mfa_required');
        expect(browser.cookie).toBeUndefined();
        await awayFromStepEnd();
        // the enrolment used this step's code; the next step is still in the window and unused
        const done = await browser.post('/v1/auth/mfa/verify', {
          challenge_id: first.body.mfa.challenge_id,
          method: 'totp',
          code: codeAt(secret, 1),
        });
        expect(done.body.status).toBe('authenticated');
        const audit = testPorts.audit.entries.filter(
          (e) => e.entityId === u.id && e.action === 'auth.federated_signin',
        );
        expect(audit.at(-1)!.meta).toMatchObject({
          method: 'google+mfa',
          provider: 'google',
          mfa_method: 'totp',
        });
        const s = await ownerSql(
          `select auth_method, mfa_verified_at is not null as verified from identity.session
          where tenant_id = $1 and user_id = $2 order by created_at desc limit 1`,
          [A.tenantId, u.id],
        );
        expect(s.rows[0]).toEqual({ auth_method: 'oidc', verified: true });
      });

      it('an organisation that requires it gives a limited session until the person enrols', async () => {
        const T = await createTenant(app, tenancy, 'FedMfa');
        await setMfaPolicy(T.tenantId, 'all');
        const claims = FakeOidc.google({ email: T.adminEmail });
        const res = await signIn(new Client(app), 'google', claims);
        expect(res.body.status).toBe('authenticated');
        const c = new Client(app);
        const again = await signIn(c, 'google', claims);
        expect(again.body.status).toBe('authenticated');
        const me = await c.get('/v1/auth/me');
        expect(me.body.mfa_enrolment_required).toBe(true);
        const blocked = await c.get('/v1/assets');
        expect([blocked.status, blocked.body.code]).toEqual([403, 'mfa-enrolment-required']);
      });
    });

    describe('the device and the new sign-in email (ED-93)', () => {
      it('mails "New sign-in" for a new browser of a login that already has one', async () => {
        const u = await createUser(app, A, 'viewer', 'device');
        const home = new Client(app);
        expect((await home.login(u.email, u.password)).status).toBe(200);
        const before = testPorts.mail.sent.filter(
          (m) => m.to === u.email && m.template === 'auth.new-login',
        ).length;
        const away = new Client(app);
        const res = await signIn(away, 'google', FakeOidc.google({ email: u.email }));
        expect(res.body.status).toBe('authenticated');
        expect(away.deviceCookie).toMatch(/^__Host-at_device=/);
        expect(
          testPorts.mail.sent.filter((m) => m.to === u.email && m.template === 'auth.new-login'),
        ).toHaveLength(before + 1);
      });
    });

    describe('sign-up with Google', () => {
      it('a verified email with no account: the form with the Terms, no mail, the step at once, the login linked', async () => {
        const email = `newcomer-${uniq()}@gmail.example`;
        const claims = FakeOidc.google({ email, name: 'New Comer' });
        const browser = new Client(app);
        const res = await signIn(browser, 'google', claims, { start: { intent: 'sign_up' } });
        expect(res.status, res.raw).toBe(200);
        expect(res.body.status).toBe('signup_details_required');
        expect(res.body.federated).toMatchObject({
          provider: 'google',
          email,
          display_name: 'New Comer',
        });
        expect(browser.cookie).toBeUndefined();
        const ticket = res.body.federated.ticket as string;
        const mailsBefore = testPorts.mail.sent.length;
        const noTerms = await browser.post('/v1/signup/federated', {
          ticket,
          display_name: 'New Comer',
          password: newPassword(),
        });
        expect(noTerms.status).toBe(422);
        const forged = await browser.post('/v1/signup/federated', {
          ticket: `fx.${'B'.repeat(80)}`,
          display_name: 'New Comer',
          password: newPassword(),
          accept_terms: true,
        });
        expect([forged.status, forged.body.code]).toEqual([400, 'federated-state-invalid']);
        const password = newPassword();
        const step = await browser.post('/v1/signup/federated', {
          ticket,
          display_name: 'New Comer',
          password,
          accept_terms: true,
        });
        expect(step.status, step.raw).toBe(200);
        expect(step.body.status).toBe('signup_organisation_required');
        expect(step.body.signup).toMatchObject({ email, email_verified: true });
        expect(step.body.signup.step.password_confirmed).toBe(true);
        const req = await ownerSql(
          `select verified_at is not null as verified, terms_version is not null as terms, federated_provider
           from identity.signup_request where email = $1`,
          [email],
        );
        expect(req.rows[0]).toEqual({ verified: true, terms: true, federated_provider: 'google' });
        const created = await browser.post('/v1/signup/organisation', {
          token: step.body.signup.token,
          organisation_name: `Newcomer Org ${uniq()}`,
        });
        expect(created.status, created.raw).toBe(201);
        expect(created.body.status).toBe('authenticated');
        // nothing was mailed for the email check (the provider verified it)
        expect(testPorts.mail.sent.slice(mailsBefore).filter((m) => m.to === email)).toEqual([]);
        const me = await browser.get('/v1/auth/me');
        const tenantId = me.body.tenant.id as string;
        expect(await links(tenantId)).toEqual([
          expect.objectContaining({
            provider: 'google',
            subject: claims.sub,
            linked_via: 'signup',
          }),
        ]);
        // the secrets of the finished sign-up are gone
        const done = await ownerSql(
          `select federated_subject, password_hash from identity.signup_request where email = $1`,
          [email],
        );
        expect(done.rows[0]).toEqual({ federated_subject: null, password_hash: null });
        // Google signs in from now on, and so does the password
        expect((await signIn(new Client(app), 'google', claims)).body.status).toBe('authenticated');
        expect((await new Client(app).login(email, password)).body.status).toBe('authenticated');
      });

      it('an unverified email cannot use the sign-up form ticket path', async () => {
        const res = await signIn(
          new Client(app),
          'google',
          FakeOidc.google({ email_verified: false }),
          { start: { intent: 'sign_up' } },
        );
        expect([res.status, res.body.code]).toEqual([403, 'federated-email-unverified']);
      });
    });

    describe('organisations (isolation)', () => {
      it('a link in one organisation never signs in to another; several need a choice', async () => {
        // one person, the same email in A and B (each organisation invited it; both accepted)
        const email = `both-${uniq()}@gmail.example`;
        const inA = await inviteAs(A, email);
        const inB = await inviteAs(B, email);
        // Microsoft, linked in A only (from A's Account > Security), unverified email
        const claims = FakeOidc.microsoft({ email });
        await ownerSql(
          `insert into identity.external_identity (provider, subject, tenant_id, user_id, linked_via)
         values ('microsoft', $1, $2, $3, 'account')`,
          [`${String(claims.tid)}:${String(claims.oid)}`, A.tenantId, inA.id],
        );
        const onlyA = await signIn(new Client(app), 'microsoft', claims);
        expect(onlyA.body.status).toBe('authenticated');
        expect(onlyA.body.user.id).toBe(inA.id);
        const toB = await signIn(new Client(app), 'microsoft', claims, {
          start: { tenant_slug: B.slug },
        });
        expect([toB.status, toB.body.code]).toEqual([401, 'federated-not-linked']);
        // B's own list shows nothing of A's link
        const bAdminList = await B.admin.get('/v1/auth/federated-identities');
        expect(JSON.stringify(bAdminList.body)).not.toContain(String(claims.oid));

        // Google with the verified email: both organisations; a choice with a ticket
        const google = FakeOidc.google({ email });
        const choose = await signIn(new Client(app), 'google', google);
        expect(choose.body.status).toBe('tenant_selection_required');
        expect(choose.body.tenants.map((t: { slug: string }) => t.slug).sort()).toEqual(
          [A.slug, B.slug].sort(),
        );
        const ticket = choose.body.federated.ticket as string;
        const c = new Client(app);
        const inBnow = await c.post('/v1/auth/federated/continue', { ticket, tenant_slug: B.slug });
        expect(inBnow.body.status).toBe('authenticated');
        expect(inBnow.body.user.id).toBe(inB.id);
        // only B's login was linked by that choice
        expect((await links(B.tenantId, inB.id)).map((l) => l.provider)).toEqual(['google']);
        expect((await links(A.tenantId, inA.id)).map((l) => l.provider)).toEqual(['microsoft']);
        // an organisation the ticket has no login in
        const T3 = await createTenant(app, tenancy, 'FedC');
        const none = await new Client(app).post('/v1/auth/federated/continue', {
          ticket,
          tenant_slug: T3.slug,
        });
        expect([none.status, none.body.code]).toEqual([401, 'federated-not-linked']);
        // a tampered ticket
        const bad = await new Client(app).post('/v1/auth/federated/continue', {
          ticket: `${ticket.slice(0, -4)}AAAA`,
          tenant_slug: B.slug,
        });
        expect(bad.body.code).toBe('federated-state-invalid');
      });

      it('a suspended organisation is refused after the identity checked out', async () => {
        const T = await createTenant(app, tenancy, 'FedSusp');
        const claims = FakeOidc.google({ email: T.adminEmail });
        expect((await signIn(new Client(app), 'google', claims)).body.status).toBe('authenticated');
        await ownerSql(
          `update identity.tenant_directory set status = 'suspended' where tenant_id = $1`,
          [T.tenantId],
        );
        try {
          const res = await signIn(new Client(app), 'google', claims);
          expect([res.status, res.body.code]).toEqual([403, 'tenant-inactive']);
        } finally {
          await ownerSql(
            `update identity.tenant_directory set status = 'active' where tenant_id = $1`,
            [T.tenantId],
          );
        }
      });
    });
  },
);
