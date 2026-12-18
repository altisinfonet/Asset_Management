import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { SignupService } from '../../src/signup/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  type TenantFixture,
  testPorts,
  uniq,
} from '../auth/support.js';
import { type OperatorClient, signedInOperator } from '../billing/support.js';

/**
 * M6-TOPS-01 and the organisation limits of M6-TOPS-03 (ED-78 and its amendment of 2026-12-09): self-service sign-up in
 * two steps, and Create an organisation for signed-in people. Proves, against the real database (direct and through
 * PgBouncer):
 *  - the first step takes only the person's own details; nothing exists until the email is verified; the answer never
 *    reveals an account; robots (honeypot, a form sent back too fast) get the same answer and nothing is sent;
 *  - the link opens the second step (7 days to finish; the same link opens it again; signing up again or Send again
 *    resumes the request): creating makes the organisation on Free with the person as its signed-in Administrator and
 *    the set-up guide open; an invited person sees the invitations first and joins instead;
 *  - one Free organisation per person (decision 30): the second needs a paid plan (the fake checkout); nobody approves
 *    one (2026-12-11): an operator can create it and invite the person as owner; invitations are never limited;
 *  - a signed-in person creates an organisation (the same password, the session switches there) or joins an invitation
 *    from the app, with decision 30;
 *  - the daily limits (mails per email, organisations per email), recorded in the security log;
 *  - sign-up can be switched off (both the public steps and the app's); the funnel counts.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`self-service sign-up (ED-78; ${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let op: OperatorClient;
  let signups: SignupService;
  const sent: OutgoingMail[] = [];

  beforeAll(async () => {
    ({ app } = await startApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
    tenancy = newTenancy();
    signups = app.get(SignupService);
    const transport = app.get<MailTransport>(MAIL_TRANSPORT);
    vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
      sent.push(mail);
      return { messageId: `m-${sent.length}` };
    });
    ({ op } = await signedInOperator(app, 'signup'));
  });

  afterAll(async () => {
    await app?.close();
    await tenancy?.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const mailsTo = (email: string) => sent.filter((m) => m.to === email);
  const linkIn = (mail: OutgoingMail) => {
    const m = /\/signup\/verify\?token=([A-Za-z0-9_%-]+)/.exec(mail.text);
    if (!m) throw new Error(`no link in ${mail.text}`);
    return decodeURIComponent(m[1]!);
  };
  const lastLink = (email: string) => linkIn(mailsTo(email).at(-1)!);
  /** A form token shown 10 seconds ago (the timing check passes). */
  const oldForm = () => signups.formToken(Date.now() - 10_000);
  const newEmail = (label: string) => `${label}-${uniq()}@signup.example`;
  /** The password of every sign-up of these tests unless one is given. */
  const SIGNUP_PASSWORD = 'Sign-up test passphrase 2026';

  async function signUp(
    email: string,
    extra: Record<string, unknown> = {},
    client = new Client(app),
  ) {
    return client.post('/v1/signup', {
      display_name: 'Ana Silva',
      email,
      password: SIGNUP_PASSWORD,
      form_token: await oldForm(),
      website: '',
      accept_terms: true,
      ...extra,
    });
  }

  /**
   * The holder of the link confirms the password chosen at sign-up (2026-12-09: needed once before creating or
   * joining from the link).
   */
  async function confirm(token: string, password = SIGNUP_PASSWORD) {
    const res = await new Client(app).post('/v1/signup/password', { token, password });
    expect([res.status, res.body.password_confirmed]).toEqual([200, true]);
    return res;
  }

  /** Signs up, opens the link and creates the organisation: the person's browser, signed in to it. */
  async function signUpAndCreate(email: string, orgName = `Org ${uniq()}`) {
    const res = await signUp(email);
    expect(res.status).toBe(202);
    const token = lastLink(email);
    const step = await new Client(app).post('/v1/signup/verify', { token });
    expect(step.status).toBe(200);
    await confirm(token);
    const browser = new Client(app);
    const created = await browser.post('/v1/signup/organisation', {
      token,
      organisation_name: orgName,
    });
    if (created.body?.csrf_token) browser.csrf = created.body.csrf_token;
    return { created, browser };
  }

  /** `tenant` invites `email` (a pending invitation, mailed through the tenant's own mail queue). */
  async function invite(tenant: TenantFixture, email: string) {
    const res = await tenant.admin.post('/v1/users', {
      email,
      display_name: 'Invited person',
      send_invite: true,
      role_assignments: [{ role_id: tenant.roles.viewer, scope_type: 'tenant' }],
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  it('is open in tests: GET gives a form token; the first step takes only the person and creates nothing', async () => {
    const status = await new Client(app).get('/v1/signup');
    expect(status.status).toBe(200);
    expect(status.body.enabled).toBe(true);
    expect(status.body.form_token).toMatch(/^ft\./);

    const email = newEmail('first');
    const res = await signUp(email);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: 'verification_sent', email });
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(email)[0]!.subject).toBe('Confirm your email for Asset Tracker');
    expect(mailsTo(email)[0]!.text).toContain('http://web.test/signup/verify?token=');
    // only the request exists: hashed password, hashed link, no organisation name yet
    const rows = await ownerSql(
      `select status, password_hash like '$argon2id$%' as hashed, token_hash is not null as linked, tenant_id,
              organisation_name, verified_at, source
         from identity.signup_request where email = $1`,
      [email],
    );
    expect(rows.rows).toEqual([
      {
        status: 'pending',
        hashed: true,
        linked: true,
        tenant_id: null,
        organisation_name: null,
        verified_at: null,
        source: 'public',
      },
    ]);
    // the organisation's name is no longer part of the first step
    const old = await signUp(newEmail('oldform'), { organisation_name: 'Oak Valley' });
    expect([old.status, old.body.code]).toEqual([422, 'validation']);
  });

  it('the link opens the second step (7 days to finish, the same link again); creating signs the owner in on Free with the set-up guide', async () => {
    const email = newEmail('owner');
    await signUp(email);
    const token = lastLink(email);
    const step = await new Client(app).post('/v1/signup/verify', { token });
    expect(step.status).toBe(200);
    expect(step.body).toMatchObject({
      email,
      display_name: 'Ana Silva',
      organisation_name: null,
      approval_requested: false,
      checkout_available: true,
      payment_methods: ['card', 'upi'],
      phone_required: false,
      password_confirmed: false,
      invitations: [],
    });
    const finishBy = new Date(step.body.finish_by).getTime();
    expect(finishBy).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    expect(finishBy).toBeLessThan(Date.now() + 7.1 * 86_400_000);
    // opened again (a reload): the same step, still verified once
    const again = await new Client(app).post('/v1/signup/verify', { token });
    expect([again.status, again.body.finish_by]).toEqual([200, step.body.finish_by]);
    const funnel = await ownerSql(
      `select count(*)::int as n from identity.signup_funnel f
         join identity.signup_request r on r.id = f.signup_id
        where r.email = $1 and f.event = 'email_verified'`,
      [email],
    );
    expect(funnel.rows[0].n).toBe(1);

    // the password is the link holder's only once confirmed: before that nothing is created
    const early = await new Client(app).post('/v1/signup/organisation', {
      token,
      organisation_name: 'Too Early School',
    });
    expect([early.status, early.body.code]).toEqual([403, 'signup-password-required']);
    await confirm(token);

    // no name: a field error
    const unnamed = await new Client(app).post('/v1/signup/organisation', {
      token,
      organisation_name: '  ',
    });
    expect(unnamed.status).toBe(422);

    const browser = new Client(app);
    const created = await browser.post('/v1/signup/organisation', {
      token,
      organisation_name: 'Pine Ridge Academy',
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('authenticated');
    expect(browser.cookie).toBeTruthy();
    const me = await browser.get('/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
    expect(me.body.tenant.name).toBe('Pine Ridge Academy');
    const plan = await browser.get('/v1/plan');
    expect(plan.body).toMatchObject({
      plan: { key: 'free' },
      payment: 'none',
      limits: { assets: 250 },
    });
    const guide = await browser.get('/v1/onboarding');
    expect(guide.body.status).toBe('open');
    const row = await ownerSql(
      `select p.plan_key, p.signup_email, r.status, r.password_hash, r.token_hash, r.organisation_name
         from identity.signup_request r join identity.tenant_plan p on p.tenant_id = r.tenant_id
        where r.email = $1`,
      [email],
    );
    expect(row.rows).toEqual([
      {
        plan_key: 'free',
        signup_email: email,
        status: 'completed',
        password_hash: null,
        token_hash: null,
        organisation_name: 'Pine Ridge Academy',
      },
    ]);
    // the link works once for creating
    const used = await new Client(app).post('/v1/signup/verify', { token });
    expect([used.status, used.body.code]).toEqual([404, 'token-invalid']);
  });

  it('0.8.5 (F-6): the Terms of Service and the Privacy policy must be accepted; the acceptance is recorded with its version on the login', async () => {
    for (const accept of [undefined, false]) {
      const refused = await signUp(newEmail('noterms'), { accept_terms: accept });
      expect([refused.status, refused.body.errors?.[0]?.pointer]).toEqual([422, '/accept_terms']);
    }
    const email = newEmail('terms');
    const before = new Date(Date.now() - 1000);
    const { created, browser } = await signUpAndCreate(email);
    expect(created.status, created.raw).toBe(201);
    const tenantId = (await browser.get('/v1/auth/me')).body.tenant.id as string;
    const request = await ownerSql(
      `select terms_accepted_at, terms_version from identity.signup_request where email = $1`,
      [email],
    );
    expect(request.rows[0].terms_version).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
    expect(request.rows[0].terms_accepted_at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    const login = await ownerTenantSql(
      tenantId,
      `select terms_accepted_at, terms_version from app.user_account where email = $1`,
      [email],
    );
    expect(login.rows[0]).toEqual(request.rows[0]);
  });

  it('0.8.7 (AUDIT B.131, F-6): a request without an acceptance of the Terms in force (from before 0.8.5, or the texts changed) asks again before it creates or joins', async () => {
    const current = (signups as unknown as { config: { LEGAL_TERMS_VERSION: string } }).config
      .LEGAL_TERMS_VERSION;
    /** The request as one from before 0.8.5 (no acceptance) or of older texts. */
    const setRequestTerms = (email: string, version: string | null) =>
      ownerSql(
        `update identity.signup_request
            set terms_version = $2::text,
                terms_accepted_at = case when $2::text is null then null else '2000-01-01T00:00:00Z'::timestamptz end
          where email = $1`,
        [email, version],
      );
    const requestOf = async (email: string) =>
      (
        await ownerSql(
          `select status, tenant_id, terms_accepted_at, terms_version from identity.signup_request where email = $1`,
          [email],
        )
      ).rows[0] as {
        status: string;
        tenant_id: string | null;
        terms_accepted_at: Date | null;
        terms_version: string | null;
      };
    const loginTerms = async (tenantId: string, email: string) =>
      (
        await ownerTenantSql(
          tenantId,
          `select id::text as id, terms_accepted_at, terms_version from app.user_account where lower(email) = $1`,
          [email],
        )
      ).rows[0] as { id: string; terms_accepted_at: Date | null; terms_version: string | null };
    const acceptedMeta = (tenantId: string, userId: string) =>
      testPorts.audit.entries.find(
        (e) =>
          e.tenantId === tenantId && e.action === 'invitation.accepted' && e.entityId === userId,
      )?.meta;

    // creating (Free and paid): no acceptance on the request
    const email = newEmail('preterms');
    await signUp(email);
    const token = lastLink(email);
    await setRequestTerms(email, null);
    const step = await new Client(app).post('/v1/signup/verify', { token });
    expect([step.status, step.body.terms_acceptance_required]).toEqual([200, true]);
    await confirm(token);
    for (const accept of [undefined, false]) {
      const refused = await new Client(app).post('/v1/signup/organisation', {
        token,
        organisation_name: 'No Terms School',
        ...(accept === undefined ? {} : { accept_terms: accept }),
      });
      expect([refused.status, refused.body.errors?.[0]?.pointer]).toEqual([422, '/accept_terms']);
    }
    const unpaid = await new Client(app).post('/v1/signup/checkout', {
      token,
      plan: 'starter',
      organisation_name: 'No Terms School',
    });
    expect([unpaid.status, unpaid.body.errors?.[0]?.pointer]).toEqual([422, '/accept_terms']);
    // nothing created, paid for or used up: the request still waits, without an acceptance
    expect(await requestOf(email)).toMatchObject({
      status: 'pending',
      tenant_id: null,
      terms_version: null,
    });
    const plans = await ownerSql(
      `select count(*)::int as n from identity.tenant_plan where signup_email = $1`,
      [email],
    );
    expect(plans.rows[0].n).toBe(0);
    const started = Date.now();
    const browser = new Client(app);
    const created = await browser.post('/v1/signup/organisation', {
      token,
      organisation_name: 'Terms Now School',
      accept_terms: true,
    });
    expect(created.status, created.raw).toBe(201);
    const tenantId = (await browser.get('/v1/auth/me')).body.tenant.id as string;
    const login = await loginTerms(tenantId, email);
    expect(login.terms_version).toBe(current);
    expect(login.terms_accepted_at!.getTime()).toBeGreaterThanOrEqual(started - 1000);
    expect(acceptedMeta(tenantId, login.id)).toMatchObject({
      terms_version: current,
      terms_source: 'accepted',
    });
    // the request keeps the acceptance too (the sign-up's record)
    expect((await requestOf(email)).terms_version).toBe(current);

    // a paid plan: an acceptance of older texts is asked again; ticked, the organisation is created on the plan
    const payer = newEmail('oldterms');
    await signUp(payer);
    const payerToken = lastLink(payer);
    await setRequestTerms(payer, '2000-01-01');
    expect(
      (await new Client(app).post('/v1/signup/verify', { token: payerToken })).body
        .terms_acceptance_required,
    ).toBe(true);
    await confirm(payerToken);
    const paidBrowser = new Client(app);
    const paid = await paidBrowser.post('/v1/signup/checkout', {
      token: payerToken,
      plan: 'starter',
      organisation_name: 'Old Terms School',
      accept_terms: true,
    });
    expect(paid.status, paid.raw).toBe(201);
    const paidTenant = (await paidBrowser.get('/v1/auth/me')).body.tenant.id as string;
    expect((await loginTerms(paidTenant, payer)).terms_version).toBe(current);

    // joining: refused without the tick (the invitation stays open), then joined with it
    const school = await createTenant(app, tenancy, 'PreTermsJoin');
    const joiner = newEmail('prejoin');
    await invite(school, joiner);
    await signUp(joiner);
    const joinToken = lastLink(joiner);
    await setRequestTerms(joiner, null);
    const joinStep = await new Client(app).post('/v1/signup/verify', { token: joinToken });
    expect(joinStep.body.terms_acceptance_required).toBe(true);
    const invitationId = joinStep.body.invitations[0].id as string;
    await confirm(joinToken);
    const noTick = await new Client(app).post('/v1/signup/join', {
      token: joinToken,
      invitation_id: invitationId,
    });
    expect([noTick.status, noTick.body.errors?.[0]?.pointer]).toEqual([422, '/accept_terms']);
    const pending = await ownerTenantSql(
      school.tenantId,
      `select u.status as user_status, i.status as invitation_status
         from app.user_account u join app.invitation i on i.user_id = u.id where lower(u.email) = $1`,
      [joiner],
    );
    expect(pending.rows).toEqual([{ user_status: 'invited', invitation_status: 'pending' }]);
    const joined = await new Client(app).post('/v1/signup/join', {
      token: joinToken,
      invitation_id: invitationId,
      accept_terms: true,
    });
    expect(joined.status, joined.raw).toBe(201);
    const member = await loginTerms(school.tenantId, joiner);
    expect(member.terms_version).toBe(current);
    expect(acceptedMeta(school.tenantId, member.id)).toMatchObject({
      terms_version: current,
      terms_source: 'accepted',
    });

    // a request of the texts in force is never asked (the sign-up's own acceptance, as since 0.8.5)
    const fresh = newEmail('currentterms');
    await signUp(fresh);
    expect(
      (await new Client(app).post('/v1/signup/verify', { token: lastLink(fresh) })).body
        .terms_acceptance_required,
    ).toBe(false);
  });

  it('robots: a filled honeypot or a form sent back at once is answered the same and nothing is sent', async () => {
    const honey = newEmail('honey');
    const res = await signUp(honey, { website: 'https://spam.example' });
    expect([res.status, res.body]).toEqual([202, { status: 'verification_sent', email: honey }]);
    const fast = newEmail('fast');
    const fresh = (await new Client(app).get('/v1/signup')).body.form_token;
    const quick = await signUp(fast, { form_token: fresh });
    expect(quick.status).toBe(202);
    const forged = newEmail('forged');
    expect((await signUp(forged, { form_token: 'ft.not-ours-at-all' })).status).toBe(202);
    expect(mailsTo(honey)).toHaveLength(0);
    expect(mailsTo(fast)).toHaveLength(0);
    expect(mailsTo(forged)).toHaveLength(0);
    const events = await ownerSql(
      `select subject, detail->>'reason' as reason from identity.security_event
        where subject = any($1::text[]) order by at`,
      [[honey, fast, forged]],
    );
    expect(events.rows.map((r) => r.reason).sort()).toEqual(
      ['signup_form_token_invalid', 'signup_honeypot', 'signup_too_fast'].sort(),
    );
    // a form older than a day: a field error, the person reloads
    const stale = await signUp(newEmail('stale'), {
      form_token: await signups.formToken(Date.now() - 2 * 86_400_000),
    });
    expect([stale.status, stale.body.errors?.[0]?.pointer]).toEqual([422, '/form_token']);
  });

  it('the password policy applies; Send again and signing up again resume the same request; an expired link is 410', async () => {
    const weak = await signUp(newEmail('weak'), { password: 'short' });
    expect(weak.status).toBe(422);
    expect(weak.body.errors[0].pointer).toBe('/password');

    const email = newEmail('resend');
    await signUp(email);
    const first = lastLink(email);
    const resent = await new Client(app).post('/v1/signup/resend', { email });
    expect([resent.status, resent.body]).toEqual([202, { status: 'verification_sent', email }]);
    expect(mailsTo(email)).toHaveLength(2);
    const second = lastLink(email);
    expect(second).not.toBe(first);
    expect((await new Client(app).post('/v1/signup/verify', { token: first })).status).toBe(404);
    // verified, then abandoned: "Finish creating your organisation" (Send again) gives a fresh link to the same step
    expect((await new Client(app).post('/v1/signup/verify', { token: second })).status).toBe(200);
    expect((await new Client(app).post('/v1/signup/resend', { email })).status).toBe(202);
    const third = lastLink(email);
    expect((await new Client(app).post('/v1/signup/verify', { token: second })).status).toBe(404);
    expect((await new Client(app).post('/v1/signup/verify', { token: third })).status).toBe(200);
    // signing up again with the same email only sends a new link: still one request, the details kept
    await signUp(email, { display_name: 'Ana S.' });
    const fourth = lastLink(email);
    const resumed = await new Client(app).post('/v1/signup/verify', { token: fourth });
    expect([resumed.status, resumed.body.display_name]).toEqual([200, 'Ana Silva']);
    const count = await ownerSql(
      `select count(*)::int as n from identity.signup_request where email = $1`,
      [email],
    );
    expect(count.rows[0].n).toBe(1);
    // nobody waiting: the same answer, no mail
    const nobody = newEmail('nobody');
    expect((await new Client(app).post('/v1/signup/resend', { email: nobody })).status).toBe(202);
    expect(mailsTo(nobody)).toHaveLength(0);
    // expired
    await ownerSql(
      `update identity.signup_request set expires_at = now() - interval '1 minute' where email = $1`,
      [email],
    );
    const expired = await new Client(app).post('/v1/signup/verify', { token: fourth });
    expect([expired.status, expired.body.code]).toEqual([410, 'token-expired']);
  });

  it('an invited person sees the invitations first and joins instead of creating a duplicate', async () => {
    const school = await createTenant(app, tenancy, 'SignupJoin');
    const email = newEmail('teacher');
    await invite(school, email);
    // an unrelated email sees no invitation of anybody else
    const stranger = newEmail('stranger');
    await signUp(stranger);
    expect(
      (await new Client(app).post('/v1/signup/verify', { token: lastLink(stranger) })).body
        .invitations,
    ).toEqual([]);

    await signUp(email);
    const token = lastLink(email);
    const step = await new Client(app).post('/v1/signup/verify', { token });
    expect(step.status).toBe(200);
    expect(step.body.invitations).toHaveLength(1);
    expect(step.body.invitations[0]).toMatchObject({
      organisation_name: school.name,
      role_name: expect.any(String),
    });
    const browser = new Client(app);
    const unconfirmed = await browser.post('/v1/signup/join', {
      token,
      invitation_id: step.body.invitations[0].id,
    });
    expect([unconfirmed.status, unconfirmed.body.code]).toEqual([403, 'signup-password-required']);
    await confirm(token);
    const wrong = await new Client(app).post('/v1/signup/join', {
      token,
      invitation_id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    });
    expect(wrong.status).toBe(404);
    const joined = await browser.post('/v1/signup/join', {
      token,
      invitation_id: step.body.invitations[0].id,
    });
    expect(joined.status).toBe(201);
    browser.csrf = joined.body.csrf_token;
    const me = await browser.get('/v1/auth/me');
    expect([me.body.user.email, me.body.tenant.id]).toEqual([email, school.tenantId]);
    // nothing was created; the request is finished without an organisation of its own
    const row = await ownerSql(
      `select status, plan_key, tenant_id, password_hash, token_hash from identity.signup_request where email = $1`,
      [email],
    );
    expect(row.rows).toEqual([
      {
        status: 'completed',
        plan_key: null,
        tenant_id: null,
        password_hash: null,
        token_hash: null,
      },
    ]);
    const plans = await ownerSql(
      `select count(*)::int as n from identity.tenant_plan where signup_email = $1`,
      [email],
    );
    expect(plans.rows[0].n).toBe(0);
    // the invitation is accepted: the administrator sees an active user
    const user = await ownerTenantSql(
      school.tenantId,
      `select status from app.user_account where lower(email) = $1`,
      [email],
    );
    expect(user.rows).toEqual([{ status: 'active' }]);
    expect((await new Client(app).post('/v1/signup/verify', { token })).status).toBe(404);
  });

  it('one Free organisation per person: the second needs a paid plan, nobody approves one; an operator can create it and invite the owner (decision 30, 2026-12-11)', async () => {
    const email = newEmail('contractor');
    const { created } = await signUpAndCreate(email, 'School One');
    expect(created.status).toBe(201);

    await signUp(email);
    const token = lastLink(email);
    expect((await new Client(app).post('/v1/signup/verify', { token })).status).toBe(200);
    await confirm(token);
    const refused = await new Client(app).post('/v1/signup/organisation', {
      token,
      organisation_name: 'School Two',
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      code: 'second-free-organisation',
      email,
      organisation_name: 'School Two',
      approval_requested: false,
      checkout_available: true,
    });
    // the step now names the organisation waiting
    expect((await new Client(app).post('/v1/signup/verify', { token })).body).toMatchObject({
      organisation_name: 'School Two',
      approval_requested: false,
    });
    // there is no customer request for approval any more (founder decision 2026-12-10): the route is gone
    const asked = await new Client(app).post('/v1/signup/approval-request', { token });
    expect(asked.status).toBe(404);
    expect(
      (
        await new Client(app).post('/v1/signup/organisation', {
          token,
          organisation_name: 'School Two',
        })
      ).body.approval_requested,
    ).toBe(false);

    // the operator's approval of a second Free organisation is gone too (founder 2026-12-11): no such routes
    expect((await op.get('/v1/operator/signup-approvals')).status).toBe(404);
    expect((await op.post('/v1/operator/signup-approvals', { email })).status).toBe(404);
    // an approval row left from before 0.6.7 lets nothing through any more
    await ownerSql(
      `insert into identity.free_org_approval (id, email, approved_by)
       select gen_random_uuid(), $1, id from identity.operator_account limit 1`,
      [email],
    );
    const stillRefused = await new Client(app).post('/v1/signup/organisation', {
      token,
      organisation_name: 'School Two',
    });
    expect([stillRefused.status, stillRefused.body.code]).toEqual([
      403,
      'second-free-organisation',
    ]);
    expect(stillRefused.body.approval_requested).toBe(false);

    // the special case: an operator creates the organisation (Create organisation) and invites the person as
    // its owner; the waiting step lists the invitation and the person joins it
    // (the invitation mail goes through the new organisation's outbox; the step shows the invitation itself)
    const schoolTwo = `School Two ${uniq()}`;
    const created2 = await op.post('/v1/operator/organisations', {
      name: schoolTwo,
      owner_email: email,
      owner_name: 'Contractor',
    });
    expect(created2.status).toBe(201);
    const step = await new Client(app).post('/v1/signup/verify', { token });
    const invitation = step.body.invitations.find(
      (i: { organisation_name: string }) => i.organisation_name === schoolTwo,
    );
    expect(invitation).toBeTruthy();
    const browser = new Client(app);
    const joined = await browser.post('/v1/signup/join', {
      token,
      invitation_id: invitation.id,
    });
    expect(joined.status).toBe(201);
    browser.csrf = joined.body.csrf_token;
    const me = await browser.get('/v1/auth/me');
    expect([me.body.user.email, me.body.tenant.id]).toEqual([email, created2.body.id]);

    // a paid plan through the (fake) checkout is never refused by the Free rule
    await signUp(email);
    await confirm(lastLink(email));
    const third = new Client(app);
    const paid = await third.post('/v1/signup/checkout', {
      token: lastLink(email),
      plan: 'starter',
      organisation_name: 'School Three',
    });
    expect(paid.status).toBe(201);
    expect((await third.get('/v1/plan')).body).toMatchObject({
      plan: { key: 'starter' },
      payment: 'card',
    });

    await signUp(email);
    await confirm(lastLink(email));
    const fourth = await new Client(app).post('/v1/signup/checkout', {
      token: lastLink(email),
      plan: 'pro',
      organisation_name: 'School Four',
    });
    expect(fourth.status).toBe(201);

    // three organisations created by this email today (the operator's one and the joined invitation do not
    // count): the next is refused (SIGNUP_ORGS_PER_EMAIL_PER_DAY = 3), in the security log
    await signUp(email);
    await confirm(lastLink(email));
    const fifth = await new Client(app).post('/v1/signup/checkout', {
      token: lastLink(email),
      plan: 'pro',
      organisation_name: 'School Five',
    });
    expect([fifth.status, fifth.body.code]).toEqual([429, 'too-many-requests']);
    expect(fifth.headers['retry-after']).toBeTruthy();
    const throttled = await ownerSql(
      `select count(*)::int as n from identity.security_event
        where subject = $1 and event_type = 'throttled' and detail->>'reason' = 'organisations_per_email_daily_limit'`,
      [email],
    );
    expect(throttled.rows[0].n).toBe(1);
  });

  it('invitations into other organisations are never limited by the Free rule', async () => {
    const email = newEmail('invited');
    expect((await signUpAndCreate(email)).created.status).toBe(201);
    const other = await createTenant(app, tenancy, 'SignupInvite');
    await invite(other, email);
  });

  describe('signed in: Create an organisation', () => {
    it('parallel "Create organisation" calls of one person make ONE Free organisation (security review 2026-12-16, M4)', async () => {
      const home = await createTenant(app, tenancy, 'InAppRace');
      const rs = await Promise.all(
        Array.from({ length: 4 }, (_, i) =>
          home.admin.post('/v1/auth/new-organisation', {
            organisation_name: `Race School ${i}`,
            plan: 'free',
          }),
        ),
      );
      const outcomes = rs.map((r) => `${r.status} ${r.body?.code ?? r.body?.status}`).sort();
      expect(outcomes, JSON.stringify(outcomes)).toEqual([
        '201 authenticated',
        '403 second-free-organisation',
        '403 second-free-organisation',
        '403 second-free-organisation',
      ]);
      const plans = await ownerSql(
        `select count(*)::int as n from identity.tenant_plan where signup_email = $1 and plan_key = 'free'`,
        [home.adminEmail.toLowerCase()],
      );
      expect(plans.rows[0].n).toBe(1);
    });

    it('plus-addressing is one mailbox for the one-Free rule (review 2026-12-16, INFO 4), not for signing in', async () => {
      const box = `plus-${uniq()}`;
      const first = await createTenant(app, tenancy, 'PlusOne', {
        adminEmail: `${box}+one@signup.example`,
      });
      const created = await first.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Plus One School',
      });
      expect(created.status, created.raw).toBe(201);
      const second = await createTenant(app, tenancy, 'PlusTwo', {
        adminEmail: `${box}+two@signup.example`,
      });
      const refused = await second.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Plus Two School',
      });
      expect([refused.status, refused.body.code]).toEqual([403, 'second-free-organisation']);
      // ...and the plain address of the same mailbox too
      const third = await createTenant(app, tenancy, 'PlusPlain', {
        adminEmail: `${box}@signup.example`,
      });
      const plain = await third.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Plain School',
      });
      expect([plain.status, plain.body.code]).toEqual([403, 'second-free-organisation']);
      // signing in still tells the addresses apart
      const login = await new Client(app).login(second.adminEmail, second.adminPassword);
      expect(login.body.status).toBe('authenticated');
    });

    it('creates an organisation with the same password and switches the session there; the old session ends', async () => {
      const home = await createTenant(app, tenancy, 'InAppHome');
      const step = await home.admin.get('/v1/auth/new-organisation');
      expect(step.status).toBe(200);
      expect(step.body).toMatchObject({
        email: home.adminEmail.toLowerCase(),
        organisation_name: null,
        approval_requested: false,
        finish_by: null,
        invitations: [],
      });
      const oldCookie = home.admin.cookie;
      const created = await home.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Second Site School',
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        status: 'authenticated',
        tenant: { name: 'Second Site School' },
      });
      home.admin.csrf = created.body.csrf_token;
      expect(home.admin.cookie).not.toBe(oldCookie);
      const me = await home.admin.get('/v1/auth/me');
      expect(me.body.tenant.name).toBe('Second Site School');
      expect((await home.admin.get('/v1/plan')).body.plan.key).toBe('free');
      expect((await home.admin.get('/v1/onboarding')).body.status).toBe('open');
      // the previous session ended (like a switch)
      expect((await new Client(app).get('/v1/auth/me', { cookie: oldCookie })).status).toBe(401);
      // the same password signs in to both
      const login = await new Client(app).login(home.adminEmail, home.adminPassword);
      expect(login.body.status).toBe('tenant_selection_required');
      expect(login.body.tenants).toHaveLength(2);
      // recorded like a sign-up's organisation (the daily limits and the funnel count it)
      const row = await ownerSql(
        `select r.source, r.status, r.plan_key, r.password_hash, p.signup_email
           from identity.signup_request r join identity.tenant_plan p on p.tenant_id = r.tenant_id
          where r.email = $1`,
        [home.adminEmail.toLowerCase()],
      );
      expect(row.rows).toEqual([
        {
          source: 'in_app',
          status: 'completed',
          plan_key: 'free',
          password_hash: null,
          signup_email: home.adminEmail.toLowerCase(),
        },
      ]);
      // audited on both sides like a switch; the new login's invitation is accepted without a sign-in of its own
      expect(testPorts.audit.actions(home.tenantId)).toContain('auth.organisation.switched_out');
      const newTenant = me.body.tenant.id as string;
      expect(testPorts.audit.actions(newTenant)).toEqual(
        expect.arrayContaining(['invitation.accepted', 'auth.organisation.switched_in']),
      );
      expect(testPorts.audit.actions(newTenant)).not.toContain('auth.login.succeeded');

      // a second Free one: refused, with no way to ask for an approval (2026-12-10) nor an operator's (2026-12-11)
      const refused = await home.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Third Site School',
      });
      expect([refused.status, refused.body.code]).toEqual([403, 'second-free-organisation']);
      expect(refused.body.approval_requested).toBe(false);
      // no customer request for approval (founder decision 2026-12-10): the route is gone
      const asked = await home.admin.post('/v1/auth/new-organisation/approval-request', {
        organisation_name: 'Third Site School',
      });
      expect(asked.status).toBe(404);
      // a request asked before 0.6.2 (columns and statuses stay, ED-64) only names the organisation waiting for a
      // paid plan: `approval_requested` is deprecated and always false since 0.6.7, and nothing lets it through
      await ownerSql(
        `insert into identity.signup_request
           (id, email, display_name, organisation_name, status, source, send_count, expires_at, verified_at, approval_requested_at)
         values (gen_random_uuid(), $1, 'Home admin', 'Third Site School', 'approval_requested', 'in_app', 0,
                 now() + interval '7 days', now(), now())`,
        [home.adminEmail.toLowerCase()],
      );
      expect((await home.admin.get('/v1/auth/new-organisation')).body).toMatchObject({
        organisation_name: 'Third Site School',
        approval_requested: false,
      });
      const again = await home.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Third Site School',
      });
      expect([again.status, again.body.code, again.body.approval_requested]).toEqual([
        403,
        'second-free-organisation',
        false,
      ]);
      expect((await op.get('/v1/operator/signup-approvals')).status).toBe(404);
      // a paid one is never refused by the Free rule
      const paid = await home.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Paid Site School',
        plan: 'pro',
      });
      expect(paid.status).toBe(201);
      home.admin.csrf = paid.body.csrf_token;
      expect((await home.admin.get('/v1/plan')).body).toMatchObject({
        plan: { key: 'pro' },
        payment: 'card',
      });
    });

    it('lists the invitations of the email into other organisations and joins one, switching there', async () => {
      const home = await createTenant(app, tenancy, 'InAppJoinHome');
      const other = await createTenant(app, tenancy, 'InAppJoinOther');
      await invite(other, home.adminEmail.toLowerCase());
      const step = await home.admin.get('/v1/auth/new-organisation');
      expect(step.body.invitations).toHaveLength(1);
      expect(step.body.invitations[0].organisation_name).toBe(other.name);
      const joined = await home.admin.post('/v1/auth/new-organisation/join', {
        invitation_id: step.body.invitations[0].id,
      });
      expect(joined.status).toBe(200);
      expect(joined.body).toMatchObject({ status: 'authenticated', tenant: { slug: other.slug } });
      home.admin.csrf = joined.body.csrf_token;
      expect((await home.admin.get('/v1/auth/me')).body.tenant.id).toBe(other.tenantId);
      // joining is never limited and creates no organisation
      const plans = await ownerSql(
        `select count(*)::int as n from identity.tenant_plan where signup_email = $1`,
        [home.adminEmail.toLowerCase()],
      );
      expect(plans.rows[0].n).toBe(0);
      // the invitation is gone from the step; an unknown id is 404
      expect((await home.admin.get('/v1/auth/new-organisation')).body.invitations).toEqual([]);
      const gone = await home.admin.post('/v1/auth/new-organisation/join', {
        invitation_id: step.body.invitations[0].id,
      });
      expect(gone.status).toBe(404);
    });

    it('refuses an API key and a request without the CSRF token', async () => {
      const home = await createTenant(app, tenancy, 'InAppGuard');
      const noCsrf = await home.admin.post(
        '/v1/auth/new-organisation',
        { organisation_name: 'No CSRF' },
        { csrf: false },
      );
      expect(noCsrf.status).toBe(403);
      const key = await home.admin.post('/v1/api-keys', { name: 'k', scopes: ['asset:read'] });
      expect(key.status).toBe(201);
      const keyed = new Client(app);
      keyed.bearer = key.body.secret;
      expect((await keyed.get('/v1/auth/new-organisation')).status).toBe(403);
    });

    describe('0.8.6 (AUDIT B.129, F-6): the Terms are carried to the new login, or asked again', () => {
      const OLD_VERSION = '2000-01-01';

      /** The Terms acceptance kept on a person's login (owner SQL in the organisation's context). */
      async function termsOf(tenantId: string, email: string) {
        const r = await ownerTenantSql(
          tenantId,
          `select id::text as id, terms_accepted_at, terms_version from app.user_account where lower(email) = $1`,
          [email.toLowerCase()],
        );
        expect(r.rows).toHaveLength(1);
        return r.rows[0] as {
          id: string;
          terms_accepted_at: Date | null;
          terms_version: string | null;
        };
      }

      async function setTerms(tenantId: string, email: string, version: string | null) {
        await ownerTenantSql(
          tenantId,
          `update app.user_account set terms_version = $2::text,
                  terms_accepted_at = case when $2::text is null then null else terms_accepted_at end
            where lower(email) = $1`,
          [email.toLowerCase(), version],
        );
      }

      const acceptedEntry = (tenantId: string, userId: string) =>
        testPorts.audit.entries.find(
          (e) =>
            e.tenantId === tenantId && e.action === 'invitation.accepted' && e.entityId === userId,
        );

      it('creating: an acceptance of the Terms in force is copied with its own time (no box); an older one is asked again (422, nothing created)', async () => {
        const home = await createTenant(app, tenancy, 'TermsCarry');
        const email = home.adminEmail.toLowerCase();
        const mine = await termsOf(home.tenantId, email);
        expect(mine.terms_version).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
        const current = mine.terms_version!;

        // carried: the step does not ask, creating needs no field
        expect((await home.admin.get('/v1/auth/new-organisation')).body).toMatchObject({
          terms_acceptance_required: false,
        });
        const created = await home.admin.post('/v1/auth/new-organisation', {
          organisation_name: 'Carried Terms School',
        });
        expect(created.status, created.raw).toBe(201);
        home.admin.csrf = created.body.csrf_token;
        const newTenant = (await home.admin.get('/v1/auth/me')).body.tenant.id as string;
        const copied = await termsOf(newTenant, email);
        expect(copied.terms_version).toBe(current);
        expect(copied.terms_accepted_at?.getTime()).toBe(mine.terms_accepted_at?.getTime());
        expect(acceptedEntry(newTenant, copied.id)?.meta).toMatchObject({
          terms_version: current,
          terms_source: 'carried',
        });

        // the person's acceptances (both logins) are of an older version: asked again
        await setTerms(home.tenantId, email, OLD_VERSION);
        await setTerms(newTenant, email, OLD_VERSION);
        expect((await home.admin.get('/v1/auth/new-organisation')).body).toMatchObject({
          terms_acceptance_required: true,
        });
        const countOrgs = async () =>
          (
            await ownerSql(
              `select count(*)::int as n from identity.signup_request where email = $1`,
              [email],
            )
          ).rows[0].n as number;
        const before = await countOrgs();
        // a paid plan too (the fake provider would create it at once): refused before anything starts
        for (const body of [
          { organisation_name: 'Asked Again School', plan: 'pro' },
          { organisation_name: 'Asked Again School' },
        ]) {
          const refused = await home.admin.post('/v1/auth/new-organisation', body);
          expect(refused.status, refused.raw).toBe(422);
          expect(refused.body.code).toBe('validation');
          expect(refused.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual([
            '/accept_terms',
          ]);
        }
        expect(await countOrgs()).toBe(before);
        const started = Date.now();
        const accepted = await home.admin.post('/v1/auth/new-organisation', {
          organisation_name: 'Asked Again School',
          plan: 'pro',
          accept_terms: true,
        });
        expect(accepted.status, accepted.raw).toBe(201);
        home.admin.csrf = accepted.body.csrf_token;
        const third = (await home.admin.get('/v1/auth/me')).body.tenant.id as string;
        const fresh = await termsOf(third, email);
        expect(fresh.terms_version).toBe(current);
        expect(fresh.terms_accepted_at!.getTime()).toBeGreaterThanOrEqual(started - 1000);
        expect(acceptedEntry(third, fresh.id)?.meta).toMatchObject({
          terms_version: current,
          terms_source: 'accepted',
        });
        // the earlier logins keep what they had
        expect((await termsOf(home.tenantId, email)).terms_version).toBe(OLD_VERSION);
      });

      it('joining: none is asked (422, the invitation stays open); the acceptance in force of ANOTHER login is carried', async () => {
        const home = await createTenant(app, tenancy, 'TermsJoinHome');
        const email = home.adminEmail.toLowerCase();
        const current = (await termsOf(home.tenantId, email)).terms_version!;
        const first = await createTenant(app, tenancy, 'TermsJoinFirst');
        await invite(first, email);

        // no acceptance at all on the person's only login: asked
        await setTerms(home.tenantId, email, null);
        const step = await home.admin.get('/v1/auth/new-organisation');
        expect(step.body.terms_acceptance_required).toBe(true);
        const invitationId = step.body.invitations[0].id as string;
        const refused = await home.admin.post('/v1/auth/new-organisation/join', {
          invitation_id: invitationId,
        });
        expect(refused.status, refused.raw).toBe(422);
        expect(refused.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual([
          '/accept_terms',
        ]);
        expect(
          (
            await home.admin.post('/v1/auth/new-organisation/join', {
              invitation_id: invitationId,
              accept_terms: false,
            })
          ).status,
        ).toBe(422);
        // nothing used up: the invitation is still open, the session still the home one's
        expect((await home.admin.get('/v1/auth/new-organisation')).body.invitations).toHaveLength(
          1,
        );
        expect((await home.admin.get('/v1/auth/me')).body.tenant.id).toBe(home.tenantId);
        const started = Date.now();
        const joined = await home.admin.post('/v1/auth/new-organisation/join', {
          invitation_id: invitationId,
          accept_terms: true,
        });
        expect(joined.status, joined.raw).toBe(200);
        home.admin.csrf = joined.body.csrf_token;
        const inFirst = await termsOf(first.tenantId, email);
        expect(inFirst.terms_version).toBe(current);
        expect(inFirst.terms_accepted_at!.getTime()).toBeGreaterThanOrEqual(started - 1000);
        expect(acceptedEntry(first.tenantId, inFirst.id)?.meta).toMatchObject({
          terms_version: current,
          terms_source: 'accepted',
        });

        // signed in to `first` now; this login's acceptance is made old, the one in force is kept on another
        // login (home, set back): the newest acceptance in force of ANY of the person's logins is carried
        await setTerms(first.tenantId, email, OLD_VERSION);
        await ownerTenantSql(
          home.tenantId,
          `update app.user_account set terms_version = $2, terms_accepted_at = '2026-12-17T08:00:00Z'
            where lower(email) = $1`,
          [email, current],
        );
        const second = await createTenant(app, tenancy, 'TermsJoinSecond');
        await invite(second, email);
        const again = await home.admin.get('/v1/auth/new-organisation');
        expect(again.body.terms_acceptance_required).toBe(false);
        const carried = await home.admin.post('/v1/auth/new-organisation/join', {
          invitation_id: again.body.invitations[0].id,
        });
        expect(carried.status, carried.raw).toBe(200);
        const inSecond = await termsOf(second.tenantId, email);
        expect(inSecond.terms_version).toBe(current);
        expect(inSecond.terms_accepted_at!.toISOString()).toBe('2026-12-17T08:00:00.000Z');
        expect(acceptedEntry(second.tenantId, inSecond.id)?.meta).toMatchObject({
          terms_version: current,
          terms_source: 'carried',
        });
      });
    });
  });

  it('mails per email per day are limited (SIGNUP_MAX_PER_EMAIL_PER_DAY = 5), in the security log', async () => {
    const email = newEmail('flood');
    for (let i = 0; i < 4; i++) expect((await signUp(email)).status).toBe(202);
    expect((await new Client(app).post('/v1/signup/resend', { email })).status).toBe(202);
    const over = await signUp(email);
    expect([over.status, over.body.code]).toEqual([429, 'too-many-requests']);
    expect(mailsTo(email)).toHaveLength(5);
    const logged = await ownerSql(
      `select count(*)::int as n from identity.security_event where subject = $1 and detail->>'reason' = 'signup_email_daily_limit'`,
      [email],
    );
    expect(logged.rows[0].n).toBe(1);
  });

  it('the operator console counts the funnel', async () => {
    const res = await op.get('/v1/operator/funnel?days=1');
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(1);
    const c = res.body.counts;
    expect(c.signup_started).toBeGreaterThanOrEqual(c.email_verified > 0 ? 1 : 0);
    expect(c.organisation_created).toBeGreaterThanOrEqual(4);
    expect(c.checkout_completed).toBeGreaterThanOrEqual(1);
  });

  describe('signing in finishes a sign-up (2026-12-09)', () => {
    const PASSWORD = 'Resume my sign-up passphrase';
    /**
     * Signs up with {@link PASSWORD}; `verify` also opens the link and confirms the password there (the email and the
     * password confirmed by the mailbox owner).
     */
    async function pending(label: string, verify: boolean) {
      const email = newEmail(label);
      expect((await signUp(email, { password: PASSWORD })).status).toBe(202);
      if (verify) {
        const opened = await new Client(app).post('/v1/signup/verify', { token: lastLink(email) });
        expect(opened.status).toBe(200);
        await confirm(lastLink(email), PASSWORD);
      }
      return email;
    }
    const signIn = (email: string, password = PASSWORD, client = new Client(app), extra = {}) =>
      client.post('/v1/auth/login', { email, password, ...extra });
    /** What a refused sign-in answers, without what differs per request. */
    const refusal = (res: { status: number; body: Record<string, unknown>; headers: object }) => ({
      status: res.status,
      code: res.body.code,
      title: res.body.title,
      detail: res.body.detail,
      type: res.body.type,
      keys: Object.keys(res.body).sort(),
      authenticate: (res.headers as Record<string, unknown>)['www-authenticate'],
    });

    it('an unconfirmed sign-up: "confirm your email" first, no session, and signing in never confirms it; Send again', async () => {
      const email = await pending('unconfirmed', false);
      const browser = new Client(app);
      const res = await signIn(email, PASSWORD, browser);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: 'signup_verification_required',
        signup: { email, email_verified: false },
      });
      expect(browser.cookie).toBeUndefined();
      expect((await browser.get('/v1/auth/me')).status).toBe(401);
      const row = await ownerSql(
        `select verified_at, link_opened_at from identity.signup_request where email = $1`,
        [email],
      );
      expect(row.rows).toEqual([{ verified_at: null, link_opened_at: null }]);
      // Send again: a new link, the old one stops working (as before)
      const first = lastLink(email);
      expect((await new Client(app).post('/v1/signup/resend', { email })).status).toBe(202);
      expect(lastLink(email)).not.toBe(first);
      expect((await new Client(app).post('/v1/signup/verify', { token: first })).status).toBe(404);
    });

    it('a confirmed sign-up: the "Create your organisation" step and a token; creating with it signs in, then the token is spent', async () => {
      const email = await pending('confirmed', true);
      const browser = new Client(app);
      const res = await signIn(email, PASSWORD, browser);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('signup_organisation_required');
      expect(res.body.signup).toMatchObject({
        email,
        email_verified: true,
        token: expect.stringMatching(/^rs\./),
        step: {
          email,
          display_name: 'Ana Silva',
          organisation_name: null,
          approval_requested: false,
          invitations: [],
        },
      });
      const until = new Date(res.body.signup.token_expires_at).getTime();
      expect(until).toBeGreaterThan(Date.now() + 29 * 60_000);
      expect(until).toBeLessThan(Date.now() + 31 * 60_000);
      // no session for an organisation before one is created or joined, not even with the token as a credential
      expect(browser.cookie).toBeUndefined();
      expect((await browser.get('/v1/auth/me')).status).toBe(401);
      expect(
        (
          await browser.get('/v1/auth/me', {
            headers: { authorization: `Bearer ${res.body.signup.token}` },
          })
        ).status,
      ).toBe(401);

      const token = res.body.signup.token as string;
      const again = await new Client(app).post('/v1/signup/verify', { token });
      expect([again.status, again.body.email]).toEqual([200, email]);
      const created = await browser.post('/v1/signup/organisation', {
        token,
        organisation_name: 'Resumed Primary',
      });
      expect([created.status, created.body.status]).toEqual([201, 'authenticated']);
      expect((await browser.get('/v1/auth/me')).body.user.email).toBe(email);
      // spent with the sign-up: the token, and the link
      const spent = await new Client(app).post('/v1/signup/organisation', {
        token,
        organisation_name: 'Twice',
      });
      expect([spent.status, spent.body.code]).toEqual([404, 'token-invalid']);
      // the same email and password are now a real login
      expect((await signIn(email)).body.status).toBe('authenticated');
    });

    it('an invited person joins with the token of the sign-in', async () => {
      const school = await createTenant(app, tenancy, 'ResumeJoin');
      const email = await pending('resume-teacher', false);
      await invite(school, email);
      await new Client(app).post('/v1/signup/verify', { token: lastLink(email) });
      await confirm(lastLink(email), PASSWORD);
      const res = await signIn(email);
      expect(res.body.signup.step.invitations).toHaveLength(1);
      const browser = new Client(app);
      const joined = await browser.post('/v1/signup/join', {
        token: res.body.signup.token,
        invitation_id: res.body.signup.step.invitations[0].id,
      });
      expect([joined.status, joined.body.status]).toEqual([201, 'authenticated']);
      expect((await browser.get('/v1/auth/me')).body.user.email).toBe(email);
    });

    it('no enumeration: an unknown email, a wrong password and a sign-up with a wrong password answer the same; an expired sign-up too', async () => {
      const school = await createTenant(app, tenancy, 'ResumeEnum');
      const email = await pending('enum', true);
      const unknown = await signIn(newEmail('nobody'));
      const wrongLogin = await signIn(school.adminEmail, 'Not the password at all');
      const wrongPending = await signIn(email, 'Not the password at all');
      const wrongBoth = await signIn(email, school.adminPassword);
      expect(refusal(unknown)).toMatchObject({ status: 401, code: 'invalid-credentials' });
      expect(refusal(wrongLogin)).toEqual(refusal(unknown));
      expect(refusal(wrongPending)).toEqual(refusal(unknown));
      expect(refusal(wrongBoth)).toEqual(refusal(unknown));
      // a workspace named (a tenant hostname or the organisation choice): no sign-up is resumed
      const named = await signIn(email, PASSWORD, new Client(app), { tenant_slug: school.slug });
      expect(refusal(named)).toEqual(refusal(unknown));
      // the finish window or the sign-up expired: as a wrong password
      await ownerSql(
        `update identity.signup_request set expires_at = now() - interval '1 minute' where email = $1`,
        [email],
      );
      expect(refusal(await signIn(email))).toEqual(refusal(unknown));
    });

    it('failed attempts against a sign-up count toward the same lockout as a login (per email and address)', async () => {
      const email = await pending('lockout', false);
      const client = new Client(app);
      for (let i = 0; i < 5; i++) {
        expect((await signIn(email, `Wrong password ${i} here`, client)).status).toBe(401);
      }
      const locked = await signIn(email, PASSWORD, client);
      expect([locked.status, locked.body.code]).toEqual([429, 'account-locked']);
      const failures = await ownerSql(
        `select count(*)::int as n from identity.security_event where subject = $1 and event_type = 'login_failed'`,
        [email],
      );
      expect(failures.rows[0].n).toBe(5);
      // another address is not locked out of it
      expect((await signIn(email)).body.status).toBe('signup_verification_required');
    });

    it('the token is bound to its sign-up: not another email, not tampered, not after a new password, not after its 30 minutes', async () => {
      const a = await pending('bound-a', true);
      const b = await pending('bound-b', true);
      const tokenA = (await signIn(a)).body.signup.token as string;
      const tokenB = (await signIn(b)).body.signup.token as string;
      expect(tokenA).not.toBe(tokenB);
      // each token is its own sign-up's: B's step only ever shows B
      expect((await new Client(app).post('/v1/signup/verify', { token: tokenB })).body.email).toBe(
        b,
      );
      const tampered = `${tokenA.slice(0, -4)}${tokenA.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`;
      for (const bad of [tampered, `rs.${'x'.repeat(40)}`]) {
        const res = await new Client(app).post('/v1/signup/verify', { token: bad });
        expect([res.status, res.body.code]).toEqual([404, 'token-invalid']);
      }
      // a new link (Send again) keeps the confirmed password: the token still works
      expect((await new Client(app).post('/v1/signup/resend', { email: a })).status).toBe(202);
      expect((await new Client(app).post('/v1/signup/verify', { token: tokenA })).status).toBe(200);
      expect((await signIn(a)).body.status).toBe('signup_organisation_required');
      // signing up again with another password changes nothing: the token and the first password still work
      expect((await signUp(b, { password: 'Another resume passphrase' })).status).toBe(202);
      expect((await new Client(app).post('/v1/signup/verify', { token: tokenB })).status).toBe(200);
      expect((await signIn(b, 'Another resume passphrase')).status).toBe(401);
      expect((await signIn(b)).body.status).toBe('signup_organisation_required');
      // a new password set from the link ends the token and the old password
      const set = await new Client(app).post('/v1/signup/password/new', {
        token: lastLink(b),
        password: 'A brand new resume passphrase',
      });
      expect([set.status, set.body.password_confirmed]).toEqual([200, true]);
      expect((await new Client(app).post('/v1/signup/verify', { token: tokenB })).status).toBe(404);
      expect((await signIn(b)).status).toBe(401);
      expect((await signIn(b, 'A brand new resume passphrase')).body.status).toBe(
        'signup_organisation_required',
      );
      // after its 30 minutes
      const row = await ownerSql(
        `select id, password_hash from identity.signup_request where email = $1`,
        [b],
      );
      const old = await (
        signups as unknown as {
          resumeToken(id: string, hash: string, until: Date): Promise<string>;
        }
      ).resumeToken(row.rows[0].id, row.rows[0].password_hash, new Date(Date.now() - 1000));
      const late = await new Client(app).post('/v1/signup/verify', { token: old });
      expect([late.status, late.body.code]).toEqual([410, 'token-expired']);
    });

    it('the phone is told to finish on the web', async () => {
      const { pkcePair, authorizeBody, newDeviceId } = await import('../auth/mobile-support.js');
      for (const verify of [false, true]) {
        const email = await pending(verify ? 'phone-confirmed' : 'phone', verify);
        const res = await new Client(app).post(
          '/v1/auth/mobile/authorize',
          authorizeBody(email, PASSWORD, pkcePair().challenge, newDeviceId()),
        );
        expect([res.status, res.body.code]).toEqual([403, 'signup-unfinished']);
        const wrong = await new Client(app).post(
          '/v1/auth/mobile/authorize',
          authorizeBody(email, 'Not the password at all', pkcePair().challenge, newDeviceId()),
        );
        expect([wrong.status, wrong.body.code]).toEqual([401, 'invalid-credentials']);
      }
    });
  });

  describe("the password of a waiting sign-up is the mailbox owner's (2026-12-09)", () => {
    const OWNER = 'The owner chose this passphrase';
    const ATTACKER = 'The attacker typed this passphrase';
    const login = (email: string, password: string) =>
      new Client(app).post('/v1/auth/login', { email, password });

    it("signing up again with someone else's email never replaces the password: the takeover fails", async () => {
      const email = newEmail('victim');
      const owner = await signUp(email, { password: OWNER });
      // the attacker, from another address, with another name and password: the very same answer
      const attacker = await signUp(email, { password: ATTACKER, display_name: 'Mallory' });
      expect([attacker.status, attacker.body]).toEqual([owner.status, owner.body]);
      expect(mailsTo(email)).toHaveLength(2);
      const rows = await ownerSql(
        `select display_name, password_confirmed_at from identity.signup_request where email = $1`,
        [email],
      );
      expect(rows.rows).toEqual([{ display_name: 'Ana Silva', password_confirmed_at: null }]);
      // the owner opens the newest link (the mailbox): the attacker's password is not the request's
      const token = lastLink(email);
      expect(
        (await new Client(app).post('/v1/signup/verify', { token })).body.password_confirmed,
      ).toBe(false);
      const wrong = await new Client(app).post('/v1/signup/password', {
        token,
        password: ATTACKER,
      });
      expect([wrong.status, wrong.body.errors?.[0]?.code]).toEqual([422, 'incorrect']);
      await confirm(token, OWNER);
      const browser = new Client(app);
      const created = await browser.post('/v1/signup/organisation', {
        token,
        organisation_name: 'Owner School',
      });
      expect(created.status).toBe(201);
      // the organisation's login has the owner's password, never the attacker's
      expect((await login(email, ATTACKER)).status).toBe(401);
      expect((await login(email, OWNER)).body.status).toBe('authenticated');
    });

    it("the attacker signed up first: the owner sets a new password from the link; the attacker's never works", async () => {
      const email = newEmail('first');
      expect((await signUp(email, { password: ATTACKER })).status).toBe(202);
      // the owner signs up too (their password is not taken) and opens the link
      expect((await signUp(email, { password: OWNER })).status).toBe(202);
      const token = lastLink(email);
      expect((await new Client(app).post('/v1/signup/verify', { token })).status).toBe(200);
      // the link was opened, but nobody confirmed the password: the attacker's sign-in gets no step
      const early = await login(email, ATTACKER);
      expect(early.body).toEqual({
        status: 'signup_verification_required',
        signup: { email, email_verified: false },
      });
      const early2 = await new Client(app).post('/v1/signup/organisation', {
        token,
        organisation_name: 'Too Early',
      });
      expect([early2.status, early2.body.code]).toEqual([403, 'signup-password-required']);
      // the owner does not know "their" password: "Forgot the password you chose? Set a new one"
      const ownersOwn = await new Client(app).post('/v1/signup/password', {
        token,
        password: OWNER,
      });
      expect(ownersOwn.status).toBe(422);
      const weak = await new Client(app).post('/v1/signup/password/new', {
        token,
        password: 'short',
      });
      expect([weak.status, weak.body.errors?.[0]?.pointer]).toEqual([422, '/password']);
      const set = await new Client(app).post('/v1/signup/password/new', { token, password: OWNER });
      expect([set.status, set.body.password_confirmed]).toEqual([200, true]);
      expect((await login(email, ATTACKER)).status).toBe(401);
      // a sign-in's token cannot set a password (only the link proves the mailbox)
      const resumed = await login(email, OWNER);
      expect(resumed.body.status).toBe('signup_organisation_required');
      const viaToken = await new Client(app).post('/v1/signup/password/new', {
        token: resumed.body.signup.token,
        password: 'Not through the sign-in token',
      });
      expect(viaToken.status).toBe(403);
      const created = await new Client(app).post('/v1/signup/organisation', {
        token,
        organisation_name: 'Owner First School',
      });
      expect(created.status).toBe(201);
      expect((await login(email, ATTACKER)).status).toBe(401);
      expect((await login(email, OWNER)).body.status).toBe('authenticated');
    });

    it('wrong passwords at the link are limited (5, then 429) and logged', async () => {
      const email = newEmail('guess');
      await signUp(email, { password: OWNER });
      const token = lastLink(email);
      for (let i = 0; i < 5; i++) {
        const res = await new Client(app).post('/v1/signup/password', {
          token,
          password: `Guess number ${i} here`,
        });
        expect(res.status).toBe(422);
      }
      const blocked = await new Client(app).post('/v1/signup/password', { token, password: OWNER });
      expect([blocked.status, blocked.body.code]).toEqual([429, 'too-many-requests']);
      const logged = await ownerSql(
        `select count(*)::int as n from identity.security_event
          where subject = $1 and event_type = 'login_failed' and detail->>'kind' = 'signup_password'`,
        [email],
      );
      expect(logged.rows[0].n).toBe(5);
      // setting a new password from the link still works (and clears the count)
      const set = await new Client(app).post('/v1/signup/password/new', { token, password: OWNER });
      expect(set.status).toBe(200);
    });
  });

  describe('switched off', () => {
    let closed: NestFastifyApplication;
    beforeAll(async () => {
      ({ app: closed } = await startApp({ SIGNUP_ENABLED: 'false', PAYMENT_PROVIDER: 'none' }));
    });
    afterAll(async () => {
      await closed?.close();
    });

    it('answers enabled: false and refuses every step with 403 signup-disabled, in the app too; no checkout without a provider', async () => {
      const c = new Client(closed);
      expect((await c.get('/v1/signup')).body).toEqual({ enabled: false, form_token: null });
      const res = await c.post('/v1/signup', {
        display_name: 'X',
        email: newEmail('closed'),
        password: 'whatever whatever',
        form_token: 'ft.whatever-token',
        accept_terms: true,
      });
      expect([res.status, res.body.code]).toEqual([403, 'signup-disabled']);
      expect((await c.post('/v1/signup/verify', { token: 'x'.repeat(32) })).body.code).toBe(
        'signup-disabled',
      );
      // the plan page: no checkout here
      const t = await createTenant(closed, tenancy, 'SignupClosedPlan');
      const plan = await t.admin.get('/v1/plan');
      expect([plan.body.checkout_available, plan.body.checkout_placeholder]).toEqual([
        false,
        false,
      ]);
      const checkout = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
      expect([checkout.status, checkout.body.code]).toEqual([403, 'checkout-unavailable']);
      // Create an organisation in the app is governed by the same switch
      const step = await t.admin.get('/v1/auth/new-organisation');
      expect([step.status, step.body.code]).toEqual([403, 'signup-disabled']);
      const create = await t.admin.post('/v1/auth/new-organisation', {
        organisation_name: 'Closed',
      });
      expect([create.status, create.body.code]).toEqual([403, 'signup-disabled']);
      // signing in does not resume a sign-up either: a wrong password's answer
      const email = newEmail('closed-resume');
      const password = 'Closed resume passphrase';
      expect((await signUp(email, { password })).status).toBe(202);
      await new Client(app).post('/v1/signup/verify', { token: lastLink(email) });
      await confirm(lastLink(email), password);
      expect((await new Client(app).post('/v1/auth/login', { email, password })).body.status).toBe(
        'signup_organisation_required',
      );
      const login = await c.post('/v1/auth/login', { email, password });
      expect([login.status, login.body.code]).toEqual([401, 'invalid-credentials']);
    });
  });

  // [ORG-INTL] ED-86
  describe("a new organisation's country and its defaults", () => {
    const tenantOf = async (browser: Client) => (await browser.get('/v1/auth/me')).body.tenant;

    it("takes the browser's country (or its Accept-Language), and the currency, week and financial year follow", async () => {
      // the web app sends the region of navigator.languages
      const de = newEmail('country-de');
      expect((await signUp(de)).status).toBe(202);
      const token = lastLink(de);
      await new Client(app).post('/v1/signup/verify', { token });
      await confirm(token);
      const browser = new Client(app);
      const created = await browser.post('/v1/signup/organisation', {
        token,
        organisation_name: `Schule ${uniq()}`,
        time_zone: 'Europe/Berlin',
        country: 'DE',
      });
      expect(created.status, created.raw).toBe(201);
      browser.csrf = created.body.csrf_token;
      expect(await tenantOf(browser)).toMatchObject({
        country: 'DE',
        base_currency: 'EUR',
        first_day_of_week: 1,
        financial_year_start_month: 1,
        time_zone: 'Europe/Berlin',
      });

      // no hint in the body: Accept-Language (en-AU: Australia, July, AUD)
      const au = newEmail('country-au');
      expect((await signUp(au)).status).toBe(202);
      const auToken = lastLink(au);
      await new Client(app).post('/v1/signup/verify', { token: auToken });
      await confirm(auToken);
      const auBrowser = new Client(app);
      const auCreated = await auBrowser.post(
        '/v1/signup/organisation',
        { token: auToken, organisation_name: `School ${uniq()}` },
        { headers: { 'accept-language': 'en-AU,en;q=0.9' } },
      );
      expect(auCreated.status, auCreated.raw).toBe(201);
      auBrowser.csrf = auCreated.body.csrf_token;
      expect(await tenantOf(auBrowser)).toMatchObject({
        country: 'AU',
        base_currency: 'AUD',
        first_day_of_week: 1,
        financial_year_start_month: 7,
      });
    });

    it('Create an organisation in the app: a bad hint is ignored (never refused), nothing gives India', async () => {
      const home = await createTenant(app, tenancy, 'CountryHome');
      const created = await home.admin.post('/v1/auth/new-organisation', {
        organisation_name: `Branch ${uniq()}`,
        country: 'XX',
      });
      expect(created.status, created.raw).toBe(201);
      home.admin.csrf = created.body.csrf_token;
      const tenant = await tenantOf(home.admin);
      expect(tenant).toMatchObject({
        country: 'IN',
        base_currency: 'INR',
        first_day_of_week: 7,
        financial_year_start_month: 4,
      });
      const audit = await ownerTenantSql(
        tenant.id,
        `select diff from app.audit_log where action = 'tenant.bootstrap'`,
      );
      expect(audit.rows[0]!.diff.after).toMatchObject({ country: 'IN', base_currency: 'INR' });

      // (one Free organisation per person: another person)
      const other = await createTenant(app, tenancy, 'CountryHomeUs');
      const us = await other.admin.post('/v1/auth/new-organisation', {
        organisation_name: `US branch ${uniq()}`,
        country: 'US',
      });
      expect(us.status, us.raw).toBe(201);
      other.admin.csrf = us.body.csrf_token;
      expect(await tenantOf(other.admin)).toMatchObject({
        country: 'US',
        base_currency: 'USD',
        first_day_of_week: 7,
        financial_year_start_month: 1,
      });
    });
  });
});
