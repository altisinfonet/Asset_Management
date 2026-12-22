import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { FakeOidc, type FakeProvider } from '../support/fake-oidc.js';
import {
  codeGrant,
  MOBILE_CLIENT,
  MOBILE_REDIRECT,
  newDeviceId,
  pkcePair,
} from './mobile-support.js';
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
  startApp,
  type TenantFixture,
  testPorts,
  uniq,
} from './support.js';

/**
 * "Sign in with Google / Microsoft" in the phone app (ED-105, AUDIT B.148) against the stand-in provider of ED-98.
 * The phone's start answers the provider's URL and a sealed flow (no cookie); the web callback page hands the
 * provider's `code` and `state` to the app; the app finishes with the flow. Proves: the state marker `m.`, the same
 * checks as the browser's callback (state, provider, the flow's purpose), one use of a flow, the phone's answers
 * (one-time code redeemed with the app's own PKCE verifier, `mfa_required` through the phone's MFA step, the
 * organisation choice with a phone ticket), no sign-up on the phone, an unverified email, a provider not configured.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `Sign in with Google / Microsoft on the phone (ED-105; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    const fake = new FakeOidc();
    let A: TenantFixture;
    /** One Google account of A's administrator (the provider's subject is what a link remembers). */
    let adminGoogle: Record<string, unknown>;

    beforeAll(async () => {
      await fake.start();
      // Microsoft is not configured here: the "provider not offered" case
      const only = Object.fromEntries(
        Object.entries(fake.env()).filter(([k]) => !k.startsWith('MICROSOFT_OIDC_CLIENT')),
      );
      ({ app } = await startApp({
        ...only,
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        LOGIN_MAX_FAILURES_PER_IP: '6',
      }));
      tenancy = newTenancy();
      A = await createTenant(app, tenancy, 'FedMobA');
      adminGoogle = FakeOidc.google({ email: A.adminEmail });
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

    interface Phone {
      client: Client;
      deviceId: string;
      verifier: string;
      challenge: string;
    }

    const phone = (ip?: string): Phone => ({
      client: new Client(app, ip),
      deviceId: newDeviceId(),
      ...pkcePair(),
    });

    const startBody = (p: Phone, extra: Record<string, unknown> = {}) => ({
      client_id: MOBILE_CLIENT,
      redirect_uri: MOBILE_REDIRECT,
      code_challenge: p.challenge,
      code_challenge_method: 'S256',
      device: { id: p.deviceId, name: 'Test phone', platform: 'ios' },
      ...extra,
    });

    /** The app's start: the provider's URL and the sealed flow. */
    async function start(
      p: Phone,
      provider: FakeProvider = 'google',
      extra: Record<string, unknown> = {},
    ): Promise<{ url: string; flow: string }> {
      const res = await p.client.post(
        `/v1/auth/mobile/federated/${provider}/start`,
        startBody(p, extra),
      );
      expect(res.status, res.raw).toBe(200);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.body.provider).toBe(provider);
      expect(res.body.expires_in).toBe(600);
      return { url: res.body.authorization_url as string, flow: res.body.flow as string };
    }

    /** Start, the person at the provider, the hand-off to the app, the finish. */
    async function signIn(
      p: Phone,
      claims: Record<string, unknown>,
      opts: { provider?: FakeProvider; start?: Record<string, unknown> } = {},
    ): Promise<{ res: Resp; flow: string; code: string; state: string }> {
      const { url, flow } = await start(p, opts.provider ?? 'google', opts.start);
      const back = fake.authorize(url, claims);
      const res = await p.client.post('/v1/auth/mobile/federated/callback', {
        flow,
        code: back.code,
        state: back.state,
      });
      return { res, flow, code: back.code, state: back.state };
    }

    async function redeem(p: Phone, code: string): Promise<Resp> {
      return p.client.post('/v1/auth/mobile/token', codeGrant(code, p.verifier, p.deviceId));
    }

    const links = async (tenantId: string, userId: string) =>
      (
        await ownerSql(
          `select provider, linked_via from identity.external_identity where tenant_id = $1 and user_id = $2`,
          [tenantId, userId],
        )
      ).rows as Array<{ provider: string; linked_via: string }>;

    it('starts with the phone marker in the state, the web callback page as redirect, and no cookie', async () => {
      const p = phone();
      const { url, flow } = await start(p);
      const q = new URL(url).searchParams;
      // the same registration as the website: nothing new to register at Google or Microsoft
      expect(q.get('redirect_uri')).toBe('http://web.test/auth/callback/google/');
      expect(q.get('state')!.startsWith('m.')).toBe(true);
      expect(q.get('code_challenge_method')).toBe('S256');
      // the provider's PKCE challenge is the server's own, never the app's
      expect(q.get('code_challenge')).not.toBe(p.challenge);
      // sealed: the flow shows neither the state nor the nonce
      expect(flow).not.toContain(q.get('state')!);
      expect(flow).not.toContain(q.get('nonce')!);
    });

    it("a verified email signs in: the one-time code is redeemed with the app's own verifier only", async () => {
      const id = (await A.admin.get('/v1/auth/me')).body.user.id as string;
      const p = phone();
      const { res } = await signIn(p, { ...adminGoogle });
      expect(res.status, res.raw).toBe(200);
      expect(res.body.status).toBe('authorization_code');
      expect(res.headers['set-cookie']).toBeUndefined();
      // another verifier cannot redeem it (the code is spent by that attempt)
      const thief = { ...p, ...pkcePair() };
      const stolen = await redeem(thief, res.body.code as string);
      expect([stolen.status, stolen.body.code]).toEqual([400, 'invalid-grant']);

      const q = phone();
      const again = await signIn(q, { ...adminGoogle });
      expect(again.res.body.status).toBe('authorization_code');
      const tokens = await redeem(q, again.res.body.code as string);
      expect(tokens.status, tokens.raw).toBe(200);
      expect(tokens.body.user.id).toBe(id);
      q.client.bearer = tokens.body.access_token as string;
      const me = await q.client.get('/v1/auth/me');
      expect(me.body.auth.method).toBe('mobile');
      expect((await links(A.tenantId, id)).map((l) => l.provider)).toEqual(['google']);
      const audit = testPorts.audit.entries.filter(
        (e) => e.entityId === id && e.action === 'auth.federated_signin',
      );
      expect(audit.at(-1)!.meta).toMatchObject({
        provider: 'google',
        method: 'google',
        client: 'mobile',
        device_platform: 'ios',
      });
    });

    it('a flow works once: the replay is refused before the provider is asked', async () => {
      const p = phone();
      const first = await signIn(p, { ...adminGoogle });
      expect(first.res.body.status).toBe('authorization_code');
      const replay = await p.client.post('/v1/auth/mobile/federated/callback', {
        flow: first.flow,
        code: first.code,
        state: first.state,
      });
      expect([replay.status, replay.body.code]).toEqual([400, 'federated-state-invalid']);
      // a failed first use spends the flow too (the provider down)
      const q = phone();
      const { url, flow } = await start(q);
      const back = fake.authorize(url, { ...adminGoogle });
      fake.failNext = { status: 503, count: 1 };
      const down = await q.client.post('/v1/auth/mobile/federated/callback', {
        flow,
        code: back.code,
        state: back.state,
      });
      expect([down.status, down.body.code]).toEqual([502, 'federated-provider-error']);
      const after = await q.client.post('/v1/auth/mobile/federated/callback', {
        flow,
        code: back.code,
        state: back.state,
      });
      expect([after.status, after.body.code]).toEqual([400, 'federated-state-invalid']);
      const reasons = (
        await ownerSql(
          `select detail from identity.security_event where event_type = 'login_failed' and ip = $1::inet`,
          [p.client.ip],
        )
      ).rows.map((r: { detail: { reason: string } }) => r.detail.reason);
      expect(reasons).toContain('replay');
    });

    it("refuses another state, a forged flow, and a browser flow cookie as the phone's flow", async () => {
      const p = phone();
      const { url, flow } = await start(p);
      const back = fake.authorize(url, { ...adminGoogle });
      const other = await start(p);
      const otherState = new URL(other.url).searchParams.get('state')!;
      const mismatch = await p.client.post('/v1/auth/mobile/federated/callback', {
        flow,
        code: back.code,
        state: otherState,
      });
      expect([mismatch.status, mismatch.body.code]).toEqual([400, 'federated-state-invalid']);
      const forged = await p.client.post('/v1/auth/mobile/federated/callback', {
        flow: 'A'.repeat(120),
        code: back.code,
        state: back.state,
      });
      expect([forged.status, forged.body.code]).toEqual([400, 'federated-state-invalid']);
      // the browser's sealed cookie is another purpose: never a phone's flow
      const browser = new Client(app);
      expect((await browser.post('/v1/auth/federated/google/start', {})).status).toBe(200);
      const cookieValue = browser.flowCookie!.split('=')[1]!;
      const crossed = await p.client.post('/v1/auth/mobile/federated/callback', {
        flow: cookieValue,
        code: back.code,
        state: back.state,
      });
      expect([crossed.status, crossed.body.code]).toEqual([400, 'federated-state-invalid']);
      // and the phone's answer never finishes at the browser's callback
      const atBrowser = await browser.post('/v1/auth/federated/callback', {
        provider: 'google',
        code: back.code,
        state: back.state,
      });
      expect([atBrowser.status, atBrowser.body.code]).toEqual([400, 'federated-state-invalid']);
    });

    it('checks the client like the password sign-in, and a provider that is not configured is a 404', async () => {
      const p = phone();
      const badClient = await p.client.post(
        '/v1/auth/mobile/federated/google/start',
        startBody(p, { redirect_uri: 'https://evil.example/cb' }),
      );
      expect([badClient.status, badClient.body.code]).toEqual([400, 'invalid-client']);
      const plain = await p.client.post(
        '/v1/auth/mobile/federated/google/start',
        startBody(p, { code_challenge_method: 'plain' }),
      );
      expect(plain.status).toBe(422);
      const withPassword = await p.client.post(
        '/v1/auth/mobile/federated/google/start',
        startBody(p, { email: A.adminEmail, password: 'x' }),
      );
      expect(withPassword.status).toBe(422);
      const microsoft = await p.client.post(
        '/v1/auth/mobile/federated/microsoft/start',
        startBody(p),
      );
      expect([microsoft.status, microsoft.body.code]).toEqual([404, 'not-found']);
      const providers = await new Client(app).get('/v1/auth/federated/providers');
      expect(providers.body.data).toEqual([{ id: 'google', name: 'Google' }]);
    });

    it('an unverified email never links or signs in; a verified one with no account gets no sign-up', async () => {
      const u = await createUser(app, A, 'viewer', 'mobunverified');
      const unverified = await signIn(
        phone(),
        FakeOidc.google({ email: u.email, email_verified: false }),
      );
      expect([unverified.res.status, unverified.res.body.code]).toEqual([
        401,
        'federated-not-linked',
      ]);
      expect(await links(A.tenantId, u.id)).toEqual([]);
      const stranger = await signIn(
        phone(),
        FakeOidc.google({ email: `new-${uniq()}@gmail.example` }),
      );
      expect([stranger.res.status, stranger.res.body.code]).toEqual([401, 'federated-not-linked']);
    });

    it("a login with a second factor gets the phone's MFA step, and the code after it is the phone's", async () => {
      const u = await createUser(app, A, 'viewer', 'mobmfa');
      const { secret } = await enrolMfa(u.client);
      const p = phone();
      const { res } = await signIn(p, FakeOidc.google({ email: u.email }));
      expect(res.body.status).toBe('mfa_required');
      expect(res.body.mfa.methods).toEqual(['totp', 'recovery_code']);
      await awayFromStepEnd();
      const done = await p.client.post('/v1/auth/mobile/authorize/mfa', {
        challenge_id: res.body.mfa.challenge_id,
        method: 'totp',
        code: codeAt(secret, 1),
      });
      expect(done.body.status, done.raw).toBe('authorization_code');
      const tokens = await redeem(p, done.body.code as string);
      expect(tokens.status, tokens.raw).toBe(200);
      expect(tokens.body.user.id).toBe(u.id);
      const audit = testPorts.audit.entries.filter(
        (e) => e.entityId === u.id && e.action === 'auth.federated_signin',
      );
      expect(audit.at(-1)!.meta).toMatchObject({ method: 'google+mfa', provider: 'google' });
    });

    it('several organisations: the choice with a phone ticket, finished only on the phone', async () => {
      const B = await createTenant(app, tenancy, 'FedMobB');
      const email = `mobboth-${uniq()}@gmail.example`;
      const accept = async (T: TenantFixture) => {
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
        const ok = await new Client(app).post('/v1/auth/invitations/accept', {
          token: mailToken(mail!),
          password: newPassword(),
          display_name: 'Both Places',
          accept_terms: true,
        });
        expect(ok.status, ok.raw).toBe(200);
        return created.body.id as string;
      };
      await accept(A);
      const inB = await accept(B);
      const google = FakeOidc.google({ email });
      const p = phone();
      const { res } = await signIn(p, { ...google });
      expect(res.body.status).toBe('tenant_selection_required');
      expect(res.body.tenants.map((t: { slug: string }) => t.slug).sort()).toEqual(
        [A.slug, B.slug].sort(),
      );
      const ticket = res.body.federated.ticket as string;
      // the website's continue refuses a phone's ticket (it would make a browser session)
      const atBrowser = await new Client(app).post('/v1/auth/federated/continue', {
        ticket,
        tenant_slug: B.slug,
      });
      expect([atBrowser.status, atBrowser.body.code]).toEqual([400, 'federated-state-invalid']);
      const chosen = await p.client.post('/v1/auth/mobile/federated/continue', {
        ticket,
        tenant_slug: B.slug,
      });
      expect(chosen.body.status, chosen.raw).toBe('authorization_code');
      expect(chosen.headers['set-cookie']).toBeUndefined();
      const tokens = await redeem(p, chosen.body.code as string);
      expect(tokens.status, tokens.raw).toBe(200);
      expect(tokens.body.user.id).toBe(inB);
      expect(tokens.body.tenant.slug).toBe(B.slug);
      // a website's ticket is refused on the phone
      const browser = new Client(app);
      const startRes = await browser.post('/v1/auth/federated/google/start', {});
      const back = fake.authorize(startRes.body.authorization_url, { ...google });
      const web = await browser.post('/v1/auth/federated/callback', {
        provider: 'google',
        code: back.code,
        state: back.state,
      });
      expect(web.body.status).toBe('tenant_selection_required');
      const webTicket = await p.client.post('/v1/auth/mobile/federated/continue', {
        ticket: web.body.federated.ticket,
        tenant_slug: B.slug,
      });
      expect([webTicket.status, webTicket.body.code]).toEqual([400, 'federated-state-invalid']);
      // an organisation the start named: only that one
      const q = phone();
      const named = await signIn(q, { ...google }, { start: { tenant_slug: A.slug } });
      expect(named.res.body.status).toBe('authorization_code');
    });
  },
);
