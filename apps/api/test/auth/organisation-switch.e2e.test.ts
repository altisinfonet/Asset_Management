import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { mode } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  auditRows,
  contractViolations,
  createTenant,
  createUser,
  newTenancy,
  startRegistryApp,
} from '../lifecycle/support.js';
import { mobileSignIn, refreshGrant } from './mobile-support.js';
import {
  Client,
  codeAt,
  dbEnabled,
  enrolMfa,
  freshIp,
  mailToken,
  mailsTo,
  newPassword,
  ownerSql,
  testPorts,
  uniq,
} from './support.js';

/**
 * M4-TOPS-02 (ED-59): Switch organisation. A person whose email has logins in several organisations
 * moves a live sign-in (browser session or phone) to another of them: only their own organisations,
 * never one where the login is missing, disabled, never taken up or whose organisation is suspended;
 * the target login's own second factor when it has one; the old sign-in ends; audited in both
 * organisations without either naming the other. Runs directly and through PgBouncer like every e2e
 * suite (FORCE RLS: each half of a switch is its own tenant transaction).
 */
describe.skipIf(!dbEnabled)(`switch organisation (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let A: TenantFixture;
  let B: TenantFixture;
  let C: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    A = await createTenant(app, tenancy, 'swa');
    B = await createTenant(app, tenancy, 'swb');
    C = await createTenant(app, tenancy, 'swc');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  /**
   * Gives `email` a login in `tenant` the way it happens for real: the administrator invites the
   * address, the person accepts the mailed link and chooses a password (a different one each time).
   */
  async function addLogin(tenant: TenantFixture, email: string, role = 'asset_manager') {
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
    if (!mail) throw new Error('no invitation mail captured');
    const password = newPassword();
    const client = new Client(app);
    const accepted = await client.post('/v1/auth/invitations/accept', {
      token: mailToken(mail),
      password,
      display_name: `Person in ${tenant.slug}`,
      accept_terms: true,
    });
    expect(accepted.status, accepted.raw).toBe(200);
    client.csrf = accepted.body.csrf_token;
    return { id: created.body.id as string, password, client };
  }

  /** A person signed in to A (browser) whose email also has accepted logins in `others`. */
  async function person(others: TenantFixture[] = [B]) {
    const home = await createUser(app, A, 'asset_manager', 'switcher');
    const logins = new Map<string, { id: string; password: string; client: Client }>();
    for (const t of others) logins.set(t.slug, await addLogin(t, home.email));
    return { ...home, logins };
  }

  const csrfOf = async (c: Client) => {
    const me = await c.get('/v1/auth/me');
    c.csrf = me.body.csrf_token;
    return me;
  };

  it("lists only the caller's own organisations, current first; one organisation lists only itself", async () => {
    const p = await person([B, C]);
    const res = await p.client.get('/v1/auth/organisations');
    expect(res.status, res.raw).toBe(200);
    expect(res.body.data[0]).toEqual({
      slug: A.slug,
      name: A.name,
      current: true,
      mfa_required: false,
    });
    expect(
      res.body.data
        .slice(1)
        .map((o: { slug: string }) => o.slug)
        .sort(),
    ).toEqual([B.slug, C.slug].sort());
    for (const o of res.body.data.slice(1)) expect(o.current).toBe(false);

    const loner = await createUser(app, A, 'viewer', 'loner');
    const own = await loner.client.get('/v1/auth/organisations');
    expect(own.status).toBe(200);
    expect(own.body.data).toEqual([
      { slug: A.slug, name: A.name, current: true, mfa_required: false },
    ]);
  });

  it("switches a browser session: new cookie and CSRF token, the old session ends, the data is the other organisation's", async () => {
    const p = await person([B]);
    const marker = `Switch ${uniq()}`;
    expect((await p.client.post('/v1/categories', { name: marker })).status).toBe(201);
    const before = await csrfOf(p.client);
    expect(before.body.tenant.id).toBe(A.tenantId);
    const oldCookie = p.client.cookie!;
    const oldCsrf = p.client.csrf!;

    const res = await p.client.post('/v1/auth/switch', { tenant_slug: B.slug });
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({
      status: 'authenticated',
      tenant: { slug: B.slug, name: B.name },
      user: { id: p.logins.get(B.slug)!.id, email: p.email },
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(p.client.cookie).toBeDefined();
    expect(p.client.cookie).not.toBe(oldCookie);
    expect(res.body.csrf_token).not.toBe(oldCsrf);
    p.client.csrf = res.body.csrf_token;

    const me = await p.client.get('/v1/auth/me');
    expect(me.body.tenant.id).toBe(B.tenantId);
    expect(me.body.user.id).toBe(p.logins.get(B.slug)!.id);
    // the absolute end of the sign-in is carried over: switching never extends it
    expect(me.body.session.absolute_expires_at).toBe(before.body.session.absolute_expires_at);
    // nothing of A is visible from the new session
    const cats = await p.client.get(`/v1/categories?q=${encodeURIComponent(marker)}`);
    expect(cats.status).toBe(200);
    expect(cats.body.data).toEqual([]);
    // a write lands in B
    expect((await p.client.post('/v1/categories', { name: `${marker} B` })).status).toBe(201);

    // the old session is over (cookie and its CSRF token)
    const stale = await p.client.get('/v1/auth/me', { cookie: oldCookie });
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe('session-expired');

    // and back again, to A
    const back = await p.client.post('/v1/auth/switch', { tenant_slug: A.slug });
    expect(back.status, back.raw).toBe(200);
    p.client.csrf = back.body.csrf_token;
    expect((await p.client.get('/v1/auth/me')).body.tenant.id).toBe(A.tenantId);
  });

  it('is audited in both organisations, linked by the request id, neither naming the other', async () => {
    const p = await person([B]);
    const from = await csrfOf(p.client);
    const res = await p.client.post('/v1/auth/switch', { tenant_slug: B.slug });
    expect(res.status, res.raw).toBe(200);

    const out = await auditRows(
      A.tenantId,
      `action = 'auth.organisation.switched_out' and entity_id = '${p.id}'`,
    );
    const into = await auditRows(
      B.tenantId,
      `action = 'auth.organisation.switched_in' and entity_id = '${p.logins.get(B.slug)!.id}'`,
    );
    expect(out).toHaveLength(1);
    expect(into).toHaveLength(1);
    expect(out[0]!.actor_type).toBe('user');
    expect(into[0]!.actor_type).toBe('user');
    expect(out[0]!.request_id).toBeTruthy();
    expect(out[0]!.request_id).toBe(into[0]!.request_id);
    expect(out[0]!.diff?.meta).toMatchObject({ client: 'browser' });
    expect(into[0]!.diff?.meta).toMatchObject({ client: 'browser', mfa_verified: false });
    expect(JSON.stringify(out[0])).not.toContain(B.tenantId);
    expect(JSON.stringify(out[0])).not.toContain(B.slug);
    expect(JSON.stringify(into[0])).not.toContain(A.tenantId);
    expect(JSON.stringify(into[0])).not.toContain(A.slug);
    expect(from.body.tenant.id).toBe(A.tenantId);

    // the control plane (never either tenant) links the two organisations
    const events = await ownerSql(
      `select tenant_id::text as tenant_id, detail from identity.security_event
        where event_type = 'other' and subject = $1 and detail->>'event' = 'organisation_switched'`,
      [p.email],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      tenant_id: B.tenantId,
      detail: { from_tenant_id: A.tenantId, to_tenant_id: B.tenantId, client: 'browser' },
    });
  });

  it('never reaches an organisation without a login, an unknown one, or the current one', async () => {
    const p = await person([B]);
    await csrfOf(p.client);
    const noLogin = await p.client.post('/v1/auth/switch', { tenant_slug: C.slug });
    expect(noLogin.status).toBe(404);
    expect(noLogin.body.code).toBe('not-found');
    const unknown = await p.client.post('/v1/auth/switch', { tenant_slug: `nope-${uniq()}` });
    expect(unknown.status).toBe(404);
    // the same answer: an organisation without a login looks like one that does not exist
    expect(unknown.body.detail).toBe(noLogin.body.detail);
    const current = await p.client.post('/v1/auth/switch', { tenant_slug: A.slug });
    expect(current.status).toBe(409);
    // nothing happened: the session still works in A
    expect((await p.client.get('/v1/auth/me')).body.tenant.id).toBe(A.tenantId);
    const refused = await ownerSql(
      `select count(*)::int as n from identity.security_event
        where event_type = 'other' and subject = $1 and detail->>'event' = 'organisation_switch_refused'`,
      [p.email],
    );
    expect(refused.rows[0].n).toBe(2);
  });

  it('never reaches a disabled login, a login never taken up, or a suspended organisation', async () => {
    const D = await createTenant(app, tenancy, 'swd');
    const E = await createTenant(app, tenancy, 'swe');
    const p = await person([B, D]);
    // E: an administrator created a login for the address, nobody accepted the invitation
    const invited = await E.admin.post('/v1/users', {
      email: p.email,
      display_name: 'Never accepted',
      role_assignments: [{ role_id: E.roles.viewer }],
    });
    expect(invited.status).toBe(201);
    // B: the login is disabled by B's administrator
    const bId = p.logins.get(B.slug)!.id;
    const target = await B.admin.get(`/v1/users/${bId}`);
    const disabled = await B.admin.patch(
      `/v1/users/${bId}`,
      { status: 'disabled' },
      { headers: { 'if-match': target.headers.etag as string } },
    );
    expect(disabled.status, disabled.raw).toBe(200);
    // D: the organisation is suspended
    await ownerSql(
      `update identity.tenant_directory set status = 'suspended' where tenant_id = $1`,
      [D.tenantId],
    );
    try {
      await csrfOf(p.client);
      const list = await p.client.get('/v1/auth/organisations');
      expect(list.body.data.map((o: { slug: string }) => o.slug)).toEqual([A.slug]);
      for (const slug of [B.slug, D.slug, E.slug]) {
        const res = await p.client.post('/v1/auth/switch', { tenant_slug: slug });
        expect(res.status, `${slug}: ${res.raw}`).toBe(404);
      }
      expect((await p.client.get('/v1/auth/me')).body.tenant.id).toBe(A.tenantId);
    } finally {
      await ownerSql(
        `update identity.tenant_directory set status = 'active' where tenant_id = $1`,
        [D.tenantId],
      );
    }
    // reactivated: reachable again
    await csrfOf(p.client);
    const again = await p.client.post('/v1/auth/switch', { tenant_slug: D.slug });
    expect(again.status, again.raw).toBe(200);
  });

  it('an email changed by an administrator is not proven: no switch to that address elsewhere (ED-65)', async () => {
    // The victim: an administrator of B with an accepted login and no second factor.
    const victim = await createUser(app, B, 'tenant_admin', 'victim');
    // (1) The attacker, an administrator of A, repoints their own address to the victim's.
    const attacker = await createUser(app, A, 'tenant_admin', 'mallory');
    const current = await attacker.client.get(`/v1/users/${attacker.id}`);
    const renamed = await attacker.client.patch(
      `/v1/users/${attacker.id}`,
      { email: victim.email },
      { headers: { 'if-match': current.headers.etag as string } },
    );
    expect(renamed.status, renamed.raw).toBe(200);
    // B is neither listed nor reachable: the sign-in that changed the address ends with the change
    // (before the fix: B listed, and the switch answered 200 with a session of the victim in B)
    const list = await attacker.client.get('/v1/auth/organisations');
    expect(list.status, list.raw).toBe(401);
    const switched = await attacker.client.post('/v1/auth/switch', { tenant_slug: B.slug });
    expect(switched.status, switched.raw).toBe(401);
    // the old password no longer opens the login: a reset link to the new mailbox is the way back in
    const relogin = await new Client(app).login(victim.email, attacker.password);
    expect(relogin.status, relogin.raw).toBe(401);
    const cred = await ownerSql(
      `select count(*)::int as n from identity.credential where user_id = $1`,
      [attacker.id],
    );
    expect(cred.rows[0].n).toBe(0);

    // (2) An accepted user of A with an outstanding reset link (in the attacker's mailbox), and a pending
    // invitation of A: both repointed by A's administrator. Neither old link works afterwards.
    const accomplice = await createUser(app, A, 'viewer', 'accomplice');
    const forgot = await new Client(app).post('/v1/auth/password/forgot', {
      email: accomplice.email,
    });
    expect(forgot.status).toBe(202);
    await app.get(AuthService).drain();
    const resetMail = mailsTo(accomplice.email, 'auth.password-reset').at(-1);
    expect(resetMail).toBeDefined();
    const invitedEmail = `inv-${uniq()}@${A.slug}.example`;
    const invited = await A.admin.post('/v1/users', {
      email: invitedEmail,
      display_name: 'Pending',
      role_assignments: [{ role_id: A.roles.viewer }],
    });
    expect(invited.status).toBe(201);
    const invitationMail = mailsTo(invitedEmail, 'auth.invitation').at(-1);
    expect(invitationMail).toBeDefined();
    for (const id of [accomplice.id, invited.body.id as string]) {
      const target = await createUser(app, B, 'viewer', 'victim');
      const cur = await A.admin.get(`/v1/users/${id}`);
      const res = await A.admin.patch(
        `/v1/users/${id}`,
        { email: target.email },
        { headers: { 'if-match': cur.headers.etag as string } },
      );
      expect(res.status, res.raw).toBe(200);
    }
    expect((await accomplice.client.get('/v1/auth/me')).status).toBe(401);
    const reset = await new Client(app).post('/v1/auth/password/reset', {
      token: mailToken(resetMail!),
      password: newPassword(),
    });
    expect(reset.status, reset.raw).toBe(404);
    const accept = await new Client(app).post('/v1/auth/invitations/accept', {
      token: mailToken(invitationMail!),
      password: newPassword(),
      display_name: 'Pending',
      accept_terms: true,
    });
    expect(accept.status, accept.raw).toBe(404);
  });

  it("asks for the target login's own second factor; nothing changes until it is right", async () => {
    const p = await person([B]);
    const bLogin = p.logins.get(B.slug)!;
    const { secret, recoveryCodes } = await enrolMfa(bLogin.client);
    await csrfOf(p.client);

    const list = await p.client.get('/v1/auth/organisations');
    expect(list.body.data.find((o: { slug: string }) => o.slug === B.slug).mfa_required).toBe(true);

    const step = await p.client.post('/v1/auth/switch', { tenant_slug: B.slug });
    expect(step.status, step.raw).toBe(200);
    expect(step.body).toEqual({
      status: 'mfa_required',
      mfa: { methods: ['totp', 'recovery_code'] },
    });
    expect(step.headers['set-cookie']).toBeUndefined();
    expect((await p.client.get('/v1/auth/me')).body.tenant.id).toBe(A.tenantId);

    const wrong = await p.client.post('/v1/auth/switch', {
      tenant_slug: B.slug,
      method: 'totp',
      code: '000000',
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe('mfa-invalid-code');
    expect((await p.client.get('/v1/auth/me')).body.tenant.id).toBe(A.tenantId);

    // half a step is not a request: method without code
    const half = await p.client.post('/v1/auth/switch', { tenant_slug: B.slug, method: 'totp' });
    expect(half.status).toBe(422);

    const ok = await p.client.post('/v1/auth/switch', {
      tenant_slug: B.slug,
      method: 'totp',
      code: codeAt(secret, 1),
    });
    expect(ok.status, ok.raw).toBe(200);
    expect(ok.body.status).toBe('authenticated');
    p.client.csrf = ok.body.csrf_token;
    const me = await p.client.get('/v1/auth/me');
    expect(me.body.tenant.id).toBe(B.tenantId);
    expect(me.body.auth.mfa_verified).toBe(true);
    const audit = await auditRows(
      B.tenantId,
      `action = 'auth.organisation.switched_in' and entity_id = '${bLogin.id}'`,
    );
    expect(audit.at(-1)!.diff?.meta).toMatchObject({ mfa_verified: true, mfa_method: 'totp' });

    // back to A (no factor there: no code asked), then to B again with a recovery code
    const back = await p.client.post('/v1/auth/switch', { tenant_slug: A.slug });
    expect(back.status).toBe(200);
    expect(back.body.status).toBe('authenticated');
    p.client.csrf = back.body.csrf_token;
    const recovered = await p.client.post('/v1/auth/switch', {
      tenant_slug: B.slug,
      method: 'recovery_code',
      code: recoveryCodes[0],
    });
    expect(recovered.status, recovered.raw).toBe(200);
    expect(recovered.body.status).toBe('authenticated');
  });

  it("needs a person's browser session with its CSRF token; never an API key, never a phone token", async () => {
    const p = await person([B]);
    const noCsrf = await p.client.post('/v1/auth/switch', { tenant_slug: B.slug }, { csrf: false });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('csrf-invalid');

    const created = await A.admin.post('/v1/api-keys', {
      name: `k-${uniq()}`,
      scopes: ['asset:read'],
    });
    expect(created.status, created.raw).toBe(201);
    const key = new Client(app);
    const bearer = {
      headers: { authorization: `Bearer ${created.body.secret}` },
      cookie: false,
    } as const;
    expect((await key.get('/v1/auth/organisations', bearer)).status).toBe(403);
    expect((await key.post('/v1/auth/switch', { tenant_slug: B.slug }, bearer)).status).toBe(403);
    expect((await key.post('/v1/auth/mobile/switch', { tenant_slug: B.slug }, bearer)).status).toBe(
      403,
    );

    // a browser session cannot use the phone's endpoint
    await csrfOf(p.client);
    const wrongKind = await p.client.post('/v1/auth/mobile/switch', { tenant_slug: B.slug });
    expect(wrongKind.status).toBe(403);
    expect((await p.client.get('/v1/auth/me')).body.tenant.id).toBe(A.tenantId);
  });

  it('switches a phone: a new token pair for the same device, the old tokens stop working', async () => {
    const p = await person([B]);
    const phone = await mobileSignIn(app, p.email, p.password, {
      tenantSlug: A.slug,
      ip: freshIp(),
    });
    const list = await phone.client.get('/v1/auth/organisations');
    expect(list.status, list.raw).toBe(200);
    expect(list.body.data.map((o: { slug: string }) => o.slug)).toEqual([A.slug, B.slug]);

    // the browser endpoint is not for phones
    expect((await phone.client.post('/v1/auth/switch', { tenant_slug: B.slug })).status).toBe(403);

    const res = await phone.client.post('/v1/auth/mobile/switch', { tenant_slug: B.slug });
    expect(res.status, res.raw).toBe(200);
    expect(res.body.status).toBe('authenticated');
    const tokens = res.body.tokens;
    expect(tokens).toMatchObject({
      token_type: 'Bearer',
      tenant: { id: B.tenantId, slug: B.slug, name: B.name },
      user: { id: p.logins.get(B.slug)!.id, email: p.email },
    });
    expect(tokens.access_token).toMatch(/^atm_/);
    expect(tokens.refresh_token).toMatch(/^atr_/);
    expect(tokens.session_id).not.toBe(phone.sessionId);
    expect(res.headers['set-cookie']).toBeUndefined();

    // the old access token and refresh token are over
    const old = await phone.client.get('/v1/auth/me');
    expect(old.status).toBe(401);
    expect(old.body.code).toBe('device-signed-out');
    const anon = new Client(app, freshIp());
    const oldRefresh = await anon.post(
      '/v1/auth/mobile/token',
      refreshGrant(phone.refresh, phone.deviceId),
    );
    expect(oldRefresh.status).toBe(401);
    expect(oldRefresh.body.code).toBe('device-signed-out');

    // the new ones work, in B, for the same device
    const next = new Client(app, freshIp());
    next.bearer = tokens.access_token;
    const me = await next.get('/v1/auth/me');
    expect(me.body.tenant.id).toBe(B.tenantId);
    expect(me.body.auth.method).toBe('mobile');
    const sessions = await next.get('/v1/auth/sessions');
    const current = sessions.body.data.find((s: { current: boolean }) => s.current);
    expect(current).toMatchObject({
      client: 'mobile',
      device_name: 'Test phone',
      device_platform: 'android',
    });
    const rotated = await anon.post(
      '/v1/auth/mobile/token',
      refreshGrant(tokens.refresh_token, phone.deviceId),
    );
    expect(rotated.status, rotated.raw).toBe(200);
    expect(rotated.body.tenant.slug).toBe(B.slug);

    const into = await auditRows(
      B.tenantId,
      `action = 'auth.organisation.switched_in' and entity_id = '${p.logins.get(B.slug)!.id}'`,
    );
    expect(into.at(-1)!.diff?.meta).toMatchObject({ client: 'mobile' });
    const out = await auditRows(
      A.tenantId,
      `action = 'auth.organisation.switched_out' and entity_id = '${p.id}'`,
    );
    expect(out.at(-1)!.diff?.meta).toMatchObject({ client: 'mobile', session_id: phone.sessionId });
  });

  it("a phone is asked for the target login's code too, and never reaches an organisation without a login", async () => {
    const p = await person([B]);
    const { secret } = await enrolMfa(p.logins.get(B.slug)!.client);
    const phone = await mobileSignIn(app, p.email, p.password, {
      tenantSlug: A.slug,
      ip: freshIp(),
    });
    expect(
      (await phone.client.post('/v1/auth/mobile/switch', { tenant_slug: C.slug })).status,
    ).toBe(404);
    const step = await phone.client.post('/v1/auth/mobile/switch', { tenant_slug: B.slug });
    expect(step.body).toEqual({
      status: 'mfa_required',
      mfa: { methods: ['totp', 'recovery_code'] },
    });
    expect((await phone.client.get('/v1/auth/me')).status).toBe(200);
    const ok = await phone.client.post('/v1/auth/mobile/switch', {
      tenant_slug: B.slug,
      method: 'totp',
      code: codeAt(secret, 1),
    });
    expect(ok.status, ok.raw).toBe(200);
    expect(ok.body.tokens.tenant.id).toBe(B.tenantId);
  });
});
