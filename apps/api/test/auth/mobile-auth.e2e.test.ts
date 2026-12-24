import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashToken, IdentityDb } from '../../src/identity/index.js';
import { mode } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  contractViolations,
  createTenant,
  createUser,
  newTenancy,
  startRegistryApp,
} from '../lifecycle/support.js';
import {
  MOBILE_CLIENT,
  MOBILE_REDIRECT,
  authorizeBody,
  codeGrant,
  mobileSignIn,
  newDeviceId,
  pkcePair,
  refreshGrant,
} from './mobile-support.js';
import {
  Client,
  codeAt,
  dbEnabled,
  enrolMfa,
  freshIp,
  mailToken,
  ownerSql,
  testPorts,
  uniq,
} from './support.js';

/**
 * M3-AUTH-01 (ED-44): the mobile sign-in. Authorization code + PKCE (S256) against the first-party
 * sign-in, a 15-minute bearer access token and a rotating refresh token, a phone in the session
 * list, every revocation ending it at once, distinguishable problem codes, and the bearer token
 * going through the same tenant, permission and CSRF rules as the cookie.
 */
describe.skipIf(!dbEnabled)(`mobile sign-in (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp({
      MOBILE_REDIRECT_URIS: `${MOBILE_REDIRECT},assettracker://other`,
    }));
    t = await createTenant(app, tenancy, 'mobile');
    other = await createTenant(app, tenancy, 'mobile2');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  /** A fresh user of `t` with a password (and a browser client). */
  const user = (role = 'technician') => createUser(app, t, role);
  const anon = () => new Client(app, freshIp());

  /** Authorize and return the code (no MFA). */
  async function code(email: string, password: string, deviceId = newDeviceId()) {
    const pkce = pkcePair();
    const res = await anon().post(
      '/v1/auth/mobile/authorize',
      authorizeBody(email, password, pkce.challenge, deviceId),
    );
    expect(res.status, res.raw).toBe(200);
    expect(res.body.status).toBe('authorization_code');
    expect(res.headers['set-cookie']).toBeUndefined();
    return { code: res.body.code as string, ...pkce, deviceId };
  }

  it('publishes the capability document the app checks before storing a server', async () => {
    const res = await anon().get('/v1/capabilities');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      product: 'assettracker',
      api_version: 'v1',
      mobile: {
        client_id: MOBILE_CLIENT,
        pkce_methods: ['S256'],
        access_token_ttl_seconds: 900,
        min_app_version: '0.3.1',
        latest_app_version: null,
      },
    });
    expect(res.body.mobile.redirect_uris).toContain(MOBILE_REDIRECT);
  });

  it('signs in with password, issues a bearer token that works like the cookie, without CSRF', async () => {
    const u = await user('asset_manager');
    const m = await mobileSignIn(app, u.email, u.password);
    expect(m.body).toMatchObject({
      token_type: 'Bearer',
      expires_in: expect.any(Number),
      refresh_expires_in: expect.any(Number),
      tenant: { id: t.tenantId, slug: t.slug },
      user: { email: u.email },
    });
    expect(m.body.expires_in).toBeGreaterThan(890);
    expect(m.body.expires_in).toBeLessThanOrEqual(900);
    expect(m.access).toMatch(/^atm_/);
    expect(m.refresh).toMatch(/^atr_/);

    const me = await m.client.get('/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.auth.method).toBe('mobile');
    expect(me.body.csrf_token).toBeUndefined();
    expect(me.body.session).not.toBeNull();
    // a mutation with no CSRF header: the bearer token is not an ambient credential
    const created = await m.client.post('/v1/categories', { name: `Mobile ${uniq()}` });
    expect(created.status, created.raw).toBe(201);
    // the same permission rules: a technician cannot create categories, with either credential
    const tech = await user('technician');
    const mt = await mobileSignIn(app, tech.email, tech.password);
    expect((await mt.client.post('/v1/categories', { name: `X ${uniq()}` })).status).toBe(403);
    expect((await tech.client.post('/v1/categories', { name: `X ${uniq()}` })).status).toBe(403);
    // the cookie still needs its CSRF token (unchanged)
    const noCsrf = await u.client.post('/v1/categories', { name: `C ${uniq()}` }, { csrf: false });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('csrf-invalid');
  });

  it('lists the phone with the browsers; the user revokes it from the Security page and it stops at once', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    const list = await u.client.get('/v1/auth/sessions');
    const phone = list.body.data.find((s: { id: string }) => s.id === m.sessionId);
    expect(phone).toMatchObject({
      client: 'mobile',
      device_name: 'Test phone',
      device_platform: 'android',
      current: false,
    });
    const browser = list.body.data.find((s: { current: boolean }) => s.current);
    expect(browser).toMatchObject({ client: 'browser', device_name: null, device_platform: null });
    // the phone sees itself as current
    const own = await m.client.get('/v1/auth/sessions');
    expect(own.body.data.find((s: { current: boolean }) => s.current).id).toBe(m.sessionId);

    expect((await u.client.del(`/v1/auth/sessions/${m.sessionId}`)).status).toBe(204);
    const after = await m.client.get('/v1/assets');
    expect(after.status).toBe(401);
    expect(after.body.code).toBe('device-signed-out');
    const refresh = await anon().post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId));
    expect(refresh.status).toBe(401);
    expect(refresh.body.code).toBe('device-signed-out');
  });

  it('an administrator sees and revokes the phone; disabling the user ends it too', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    const list = await t.admin.get(`/v1/users/${u.id}/sessions`);
    expect(list.body.data.map((s: { client: string }) => s.client)).toContain('mobile');
    expect((await t.admin.del(`/v1/users/${u.id}/sessions/${m.sessionId}`)).status).toBe(204);
    expect((await m.client.get('/v1/auth/me')).body.code).toBe('device-signed-out');

    const m2 = await mobileSignIn(app, u.email, u.password);
    const fresh = await t.admin.get(`/v1/users/${u.id}`);
    const off = await t.admin.patch(
      `/v1/users/${u.id}`,
      { status: 'disabled' },
      { headers: { 'if-match': fresh.headers.etag as string } },
    );
    expect(off.status).toBe(200);
    const res = await m2.client.get('/v1/auth/me');
    expect(res.status).toBe(401);
    expect(['device-signed-out', 'session-expired']).toContain(res.body.code);
  });

  it('rotates the refresh token; a replayed refresh token revokes the whole family', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    const r1 = await anon().post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId));
    expect(r1.status, r1.raw).toBe(200);
    expect(r1.body.refresh_token).not.toBe(m.refresh);
    expect(r1.body.session_id).toBe(m.sessionId);
    // the previous access token ended with the refresh that replaced it
    expect((await m.client.get('/v1/auth/me')).status).toBe(401);
    const c1 = m.client.clone();
    c1.bearer = r1.body.access_token;
    expect((await c1.get('/v1/auth/me')).status).toBe(200);

    // replay of the first (spent) refresh token: 401 refresh-token-reused, the family is gone
    const replay = await anon().post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId));
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('refresh-token-reused');
    expect((await c1.get('/v1/auth/me')).body.code).toBe('device-signed-out');
    const next = await anon().post(
      '/v1/auth/mobile/token',
      refreshGrant(r1.body.refresh_token, m.deviceId),
    );
    expect(next.status).toBe(401);
    expect(next.body.code).toBe('device-signed-out');
    const events = await ownerSql(
      `select count(*)::int as n from identity.security_event where event_type = 'refresh_token_reused' and tenant_id = $1`,
      [t.tenantId],
    );
    expect(events.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('two refreshes racing with the same token: one wins, the other is a replay', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    const [a, b] = await Promise.all([
      anon().post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId)),
      anon().post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId)),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
  });

  it('a replay arriving right after the winner spent the token does not take its new tokens away', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    const send = () =>
      anon()
        .post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId))
        .then((res) => res);
    // Holds the first refresh just after the commit that spent its token, while the second one runs to its end.
    const identity = app.get(IdentityDb);
    const tx = identity.tx.bind(identity);
    let second: Awaited<ReturnType<typeof send>> | undefined;
    let held = false;
    const spy = vi.spyOn(identity, 'tx').mockImplementation(async (fn, options) => {
      const result = await tx(fn, options);
      if (held) return result;
      const spent = await ownerSql(
        'select 1 from identity.mobile_token where token_hash = $1 and rotated_at is not null',
        [hashToken(m.refresh)],
      );
      if (spent.rows.length > 0 && !held) {
        held = true;
        second = await send();
      }
      return result;
    });
    try {
      const first = await send();
      expect([first.status, second?.status]).toEqual([200, 401]);
      expect(second?.body.code).toBe('refresh-token-reused');
    } finally {
      spy.mockRestore();
    }
  });

  it('a refresh token used from another device is refused and ends the sign-in', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    const stolen = await anon().post(
      '/v1/auth/mobile/token',
      refreshGrant(m.refresh, newDeviceId()),
    );
    expect(stolen.status).toBe(400);
    expect(stolen.body.code).toBe('invalid-grant');
    expect((await m.client.get('/v1/auth/me')).body.code).toBe('device-signed-out');
  });

  it('PKCE: no challenge or the plain method is refused (no downgrade); a wrong verifier spends the code', async () => {
    const u = await user();
    const pkce = pkcePair();
    const deviceId = newDeviceId();
    const base = authorizeBody(u.email, u.password, pkce.challenge, deviceId);
    const { code_challenge: _c, ...noChallenge } = base;
    expect((await anon().post('/v1/auth/mobile/authorize', noChallenge)).status).toBe(422);
    const plain = await anon().post('/v1/auth/mobile/authorize', {
      ...base,
      code_challenge_method: 'plain',
    });
    expect(plain.status).toBe(422);
    const { code_challenge_method: _m, ...noMethod } = base;
    expect((await anon().post('/v1/auth/mobile/authorize', noMethod)).status).toBe(422);

    const c = await code(u.email, u.password, deviceId);
    const wrong = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c.code, pkcePair().verifier, deviceId),
    );
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('invalid-grant');
    // the right verifier after a failed attempt: the code is already spent
    const late = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c.code, c.verifier, deviceId),
    );
    expect(late.status).toBe(400);
    // a token request without a verifier is malformed
    const { code_verifier: _v, ...noVerifier } = codeGrant(c.code, c.verifier, deviceId);
    expect((await anon().post('/v1/auth/mobile/token', noVerifier)).status).toBe(422);
  });

  it('a code redeemed twice: the second attempt fails and revokes what the first one issued', async () => {
    const u = await user();
    const c = await code(u.email, u.password);
    const first = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c.code, c.verifier, c.deviceId),
    );
    expect(first.status).toBe(200);
    const again = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c.code, c.verifier, c.deviceId),
    );
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('invalid-grant');
    const phone = anon();
    phone.bearer = first.body.access_token;
    expect((await phone.get('/v1/auth/me')).body.code).toBe('device-signed-out');
  });

  it('wrong client, unregistered or different redirect URI, different device, expired code', async () => {
    const u = await user();
    const pkce = pkcePair();
    const badClient = await anon().post('/v1/auth/mobile/authorize', {
      ...authorizeBody(u.email, u.password, pkce.challenge, newDeviceId()),
      client_id: 'someone-else',
    });
    expect(badClient.status).toBe(400);
    expect(badClient.body.code).toBe('invalid-client');
    const badRedirect = await anon().post('/v1/auth/mobile/authorize', {
      ...authorizeBody(u.email, u.password, pkce.challenge, newDeviceId()),
      redirect_uri: 'https://evil.example/cb',
    });
    expect(badRedirect.body.code).toBe('invalid-client');

    // a registered redirect URI that differs from the one the code was issued for
    const c1 = await code(u.email, u.password);
    const other = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c1.code, c1.verifier, c1.deviceId, { redirect_uri: 'assettracker://other' }),
    );
    expect(other.body.code).toBe('invalid-grant');
    const c2 = await code(u.email, u.password);
    const tokenBadClient = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c2.code, c2.verifier, c2.deviceId, { client_id: 'someone-else' }),
    );
    expect(tokenBadClient.body.code).toBe('invalid-client');
    const c3 = await code(u.email, u.password);
    const otherDevice = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c3.code, c3.verifier, newDeviceId()),
    );
    expect(otherDevice.body.code).toBe('invalid-grant');
    const c4 = await code(u.email, u.password);
    await ownerSql(
      `update identity.mobile_auth_code set expires_at = now() - interval '1 second' where consumed_at is null and user_id = $1`,
      [u.id],
    );
    const expired = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(c4.code, c4.verifier, c4.deviceId),
    );
    expect(expired.body.code).toBe('invalid-grant');
    // garbage
    expect(
      (await anon().post('/v1/auth/mobile/token', codeGrant('atc_nope', c4.verifier, c4.deviceId)))
        .body.code,
    ).toBe('invalid-grant');
  });

  it('an expired access token gives access-token-expired; a refresh brings the device back', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    await ownerSql(
      `update identity.mobile_token set expires_at = now() - interval '1 second' where session_id = $1 and kind = 'access'`,
      [m.sessionId],
    );
    const res = await m.client.get('/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('access-token-expired');
    const r = await anon().post('/v1/auth/mobile/token', refreshGrant(m.refresh, m.deviceId));
    expect(r.status).toBe(200);
    m.client.bearer = r.body.access_token;
    expect((await m.client.get('/v1/auth/me')).status).toBe(200);
  });

  it('a refresh token or a code is never a bearer credential; an unknown token is 401', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    for (const token of [m.refresh, 'atc_x', 'atm_unknown']) {
      const c = anon();
      c.bearer = token;
      const res = await c.get('/v1/auth/me');
      expect(res.status, token.slice(0, 4)).toBe(401);
      expect(res.body.code).toBe('unauthorized');
    }
  });

  it('sign-out: logout with the bearer token, or revoke with the refresh token; a new sign-in replaces the old one on the same device', async () => {
    const u = await user();
    const m = await mobileSignIn(app, u.email, u.password);
    expect((await m.client.post('/v1/auth/logout')).status).toBe(204);
    expect((await m.client.get('/v1/auth/me')).body.code).toBe('device-signed-out');

    const m2 = await mobileSignIn(app, u.email, u.password);
    const rev = await anon().post('/v1/auth/mobile/revoke', {
      token: m2.refresh,
      client_id: MOBILE_CLIENT,
    });
    expect(rev.status).toBe(204);
    expect((await m2.client.get('/v1/auth/me')).body.code).toBe('device-signed-out');
    // unknown tokens: still 204, nothing revealed
    expect(
      (await anon().post('/v1/auth/mobile/revoke', { token: 'atr_nope', client_id: MOBILE_CLIENT }))
        .status,
    ).toBe(204);

    const deviceId = newDeviceId();
    const first = await mobileSignIn(app, u.email, u.password, { deviceId });
    const second = await mobileSignIn(app, u.email, u.password, { deviceId });
    expect((await first.client.get('/v1/auth/me')).body.code).toBe('device-signed-out');
    expect((await second.client.get('/v1/auth/me')).status).toBe(200);
  });

  it('MFA: TOTP and recovery code complete the mobile sign-in; browser and mobile challenges do not mix', async () => {
    const u = await user();
    const { secret, recoveryCodes } = await enrolMfa(u.client);
    const pkce = pkcePair();
    const deviceId = newDeviceId();
    const step = await anon().post(
      '/v1/auth/mobile/authorize',
      authorizeBody(u.email, u.password, pkce.challenge, deviceId),
    );
    expect(step.body.status).toBe('mfa_required');
    const challenge = step.body.mfa.challenge_id;
    // the browser endpoint refuses a mobile challenge (it would set a cookie, skipping PKCE)
    const browser = await anon().post('/v1/auth/mfa/verify', {
      challenge_id: challenge,
      method: 'totp',
      code: codeAt(secret, 1),
    });
    expect(browser.status).toBe(401);
    expect(browser.body.code).toBe('mfa-challenge-expired');
    expect(browser.headers['set-cookie']).toBeUndefined();
    const wrong = await anon().post('/v1/auth/mobile/authorize/mfa', {
      challenge_id: challenge,
      method: 'totp',
      code: '000000',
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('mfa-invalid-code');
    const ok = await anon().post('/v1/auth/mobile/authorize/mfa', {
      challenge_id: challenge,
      method: 'totp',
      code: codeAt(secret, 1),
    });
    expect(ok.status, ok.raw).toBe(200);
    expect(ok.body.status).toBe('authorization_code');
    const tok = await anon().post(
      '/v1/auth/mobile/token',
      codeGrant(ok.body.code, pkce.verifier, deviceId),
    );
    expect(tok.status).toBe(200);
    const phone = anon();
    phone.bearer = tok.body.access_token;
    expect((await phone.get('/v1/auth/me')).body.auth.mfa_verified).toBe(true);

    // a recovery code works too
    const step2 = await anon().post(
      '/v1/auth/mobile/authorize',
      authorizeBody(u.email, u.password, pkcePair().challenge, newDeviceId()),
    );
    const rec = await anon().post('/v1/auth/mobile/authorize/mfa', {
      challenge_id: step2.body.mfa.challenge_id,
      method: 'recovery_code',
      code: recoveryCodes[0],
    });
    expect(rec.body.status).toBe('authorization_code');

    // a browser challenge is refused by the mobile endpoint
    const web = await new Client(app).login(u.email, u.password);
    expect(web.body.status).toBe('mfa_required');
    const mixed = await anon().post('/v1/auth/mobile/authorize/mfa', {
      challenge_id: web.body.mfa.challenge_id,
      method: 'totp',
      code: codeAt(secret, 2),
    });
    expect(mixed.body.code).toBe('mfa-challenge-expired');
  });

  it('organisation choice: an email in two organisations asks which one, tenant_slug picks it', async () => {
    const email = `both-${uniq()}@shared.example`;
    const password = `Pw-${uniq()}-${uniq()}-ok`;
    for (const fixture of [t, other]) {
      const created = await fixture.admin.post('/v1/users', {
        email,
        display_name: 'Both',
        role_assignments: [{ role_id: fixture.roles.viewer }],
      });
      expect(created.status).toBe(201);
    }
    // accept both invitations with the same password through the mail links
    const mails = testPorts.mail.sent.filter(
      (m) => m.to === email && m.template === 'auth.invitation',
    );
    expect(mails).toHaveLength(2);
    for (const mail of mails) {
      const res = await anon().post('/v1/auth/invitations/accept', {
        token: mailToken(mail),
        password,
        display_name: 'Both',
        accept_terms: true,
      });
      expect(res.status, res.raw).toBe(200);
    }
    const pkce = pkcePair();
    const deviceId = newDeviceId();
    const choose = await anon().post(
      '/v1/auth/mobile/authorize',
      authorizeBody(email, password, pkce.challenge, deviceId),
    );
    expect(choose.body.status).toBe('tenant_selection_required');
    expect(choose.body.tenants.map((x: { slug: string }) => x.slug).sort()).toEqual(
      [t.slug, other.slug].sort(),
    );
    const m = await mobileSignIn(app, email, password, { tenantSlug: other.slug });
    expect(m.body.tenant.slug).toBe(other.slug);
  });

  it('throttling: failed passwords lock the account at that address for the app as for the browser; failed grants per IP', async () => {
    const u = await user();
    const ip = freshIp();
    let last = 0;
    for (let i = 0; i < 6; i++) {
      const res = await new Client(app, ip).post(
        '/v1/auth/mobile/authorize',
        authorizeBody(u.email, 'wrong-password', pkcePair().challenge, newDeviceId()),
      );
      last = res.status;
      if (i < 5) expect(res.status).toBe(401);
    }
    expect(last).toBe(429);
    // the browser login from the same address is locked by the same counter (per account and address, AT-009)...
    expect((await new Client(app, ip).login(u.email, u.password)).status).toBe(429);
    // ...and the owner at another address is not
    expect((await new Client(app).login(u.email, u.password)).status).toBe(200);

    const grantIp = freshIp();
    let status = 0;
    for (let i = 0; i < 31 && status !== 429; i++) {
      const res = await new Client(app, grantIp).post(
        '/v1/auth/mobile/token',
        refreshGrant(`atr_${uniq()}`, newDeviceId()),
      );
      status = res.status;
    }
    expect(status).toBe(429);
  });

  it("tenant isolation: tenant A's phone gets 404 for tenant B's records", async () => {
    const u = await user('asset_manager');
    const m = await mobileSignIn(app, u.email, u.password);
    const cat = await other.admin.post('/v1/categories', { name: `B ${uniq()}` });
    expect(cat.status).toBe(201);
    expect((await m.client.get(`/v1/categories/${cat.body.id}`)).status).toBe(404);
    const list = await m.client.get('/v1/categories?limit=200');
    expect(list.body.data.map((c: { id: string }) => c.id)).not.toContain(cat.body.id);
  });
});
