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
  startApp,
  uniq,
} from '../auth/support.js';
import { type OperatorClient, signedInOperator } from '../billing/support.js';

/**
 * M6-TOPS-01 and the organisation limits of M6-TOPS-03 (ED-78): public self-service sign-up. Proves, against the real
 * database (direct and through PgBouncer):
 *  - nothing exists until the email is verified; the answer never reveals an account; robots (honeypot, a form sent
 *    back too fast) get the same answer and nothing is sent;
 *  - verifying creates the organisation on the Free plan with the person as its signed-in Administrator and the set-up
 *    guide open;
 *  - one Free organisation per person (decision 30): the second needs an operator's approval or a paid plan (the fake
 *    checkout); invitations into other organisations are never limited;
 *  - the daily limits (mails per email, organisations per email), recorded in the security log;
 *  - sign-up can be switched off; the funnel counts.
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
  /** A form token shown 10 seconds ago (the timing check passes). */
  const oldForm = () => signups.formToken(Date.now() - 10_000);
  const newEmail = (label: string) => `${label}-${uniq()}@signup.example`;

  async function signUp(
    email: string,
    extra: Record<string, unknown> = {},
    client = new Client(app),
  ) {
    return client.post('/v1/signup', {
      display_name: 'Ana Silva',
      email,
      password: `Sign-up ${uniq()} passphrase`,
      organisation_name: `Oak Valley ${uniq()}`,
      form_token: await oldForm(),
      website: '',
      ...extra,
    });
  }

  /** Signs up and verifies: the person's browser, signed in to the new organisation. */
  async function signUpAndVerify(email: string, orgName = `Org ${uniq()}`) {
    const res = await signUp(email, { organisation_name: orgName });
    expect(res.status).toBe(202);
    const browser = new Client(app);
    const verified = await browser.post('/v1/signup/verify', {
      token: linkIn(mailsTo(email).at(-1)!),
    });
    if (verified.body?.csrf_token) browser.csrf = verified.body.csrf_token;
    return { verified, browser };
  }

  it('is open in tests: GET gives a form token; nothing exists before the email is verified', async () => {
    const status = await new Client(app).get('/v1/signup');
    expect(status.status).toBe(200);
    expect(status.body.enabled).toBe(true);
    expect(status.body.form_token).toMatch(/^ft\./);

    const email = newEmail('first');
    const res = await signUp(email);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: 'verification_sent', email });
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(email)[0]!.subject).toMatch(/^Confirm your email to create "Oak Valley/);
    expect(mailsTo(email)[0]!.text).toContain('http://web.test/signup/verify?token=');
    // only the request exists: hashed password, hashed link
    const rows = await ownerSql(
      `select status, password_hash like '$argon2id$%' as hashed, token_hash is not null as linked, tenant_id
         from identity.signup_request where email = $1`,
      [email],
    );
    expect(rows.rows).toEqual([{ status: 'pending', hashed: true, linked: true, tenant_id: null }]);
  });

  it('verifying creates the organisation on Free, signs the person in as its Administrator, opens the set-up guide', async () => {
    const email = newEmail('owner');
    const { verified, browser } = await signUpAndVerify(email, 'Pine Ridge Academy');
    expect(verified.status).toBe(201);
    expect(verified.body.status).toBe('authenticated');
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
      `select p.plan_key, p.signup_email, r.status, r.password_hash, r.token_hash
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
      },
    ]);
    // the person can sign in again with the password chosen at sign-up; the link works once only
    const again = await new Client(app).post('/v1/signup/verify', {
      token: linkIn(mailsTo(email).at(-1)!),
    });
    expect([again.status, again.body.code]).toEqual([404, 'token-invalid']);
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

  it('the password policy applies; a resend replaces the link; an expired link is 410', async () => {
    const weak = await signUp(newEmail('weak'), { password: 'short' });
    expect(weak.status).toBe(422);
    expect(weak.body.errors[0].pointer).toBe('/password');

    const email = newEmail('resend');
    await signUp(email);
    const first = linkIn(mailsTo(email)[0]!);
    const resent = await new Client(app).post('/v1/signup/resend', { email });
    expect([resent.status, resent.body]).toEqual([202, { status: 'verification_sent', email }]);
    expect(mailsTo(email)).toHaveLength(2);
    const second = linkIn(mailsTo(email)[1]!);
    expect(second).not.toBe(first);
    expect((await new Client(app).post('/v1/signup/verify', { token: first })).status).toBe(404);
    // nobody waiting: the same answer, no mail
    const nobody = newEmail('nobody');
    expect((await new Client(app).post('/v1/signup/resend', { email: nobody })).status).toBe(202);
    expect(mailsTo(nobody)).toHaveLength(0);
    // expired
    await ownerSql(
      `update identity.signup_request set expires_at = now() - interval '1 minute' where email = $1`,
      [email],
    );
    const expired = await new Client(app).post('/v1/signup/verify', { token: second });
    expect([expired.status, expired.body.code]).toEqual([410, 'token-expired']);
  });

  it('one Free organisation per person: the second waits for an approval, which mails a fresh link (decision 30)', async () => {
    const email = newEmail('contractor');
    const { verified } = await signUpAndVerify(email, 'School One');
    expect(verified.status).toBe(201);

    await signUp(email, { organisation_name: 'School Two' });
    const token = linkIn(mailsTo(email).at(-1)!);
    const refused = await new Client(app).post('/v1/signup/verify', { token });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      code: 'second-free-organisation',
      email,
      organisation_name: 'School Two',
      approval_requested: false,
      checkout_available: true,
    });
    const asked = await new Client(app).post('/v1/signup/approval-request', { token });
    expect([asked.status, asked.body]).toEqual([202, { status: 'approval_requested', email }]);
    expect(
      (await new Client(app).post('/v1/signup/verify', { token })).body.approval_requested,
    ).toBe(true);

    const waiting = await op.get('/v1/operator/signup-approvals');
    const mine = waiting.body.data.find((w: { email: string }) => w.email === email);
    expect(mine).toMatchObject({ organisation_name: 'School Two', status: 'approval_requested' });
    expect(mine.free_organisations).toHaveLength(1);

    const before = mailsTo(email).length;
    const approved = await op.post('/v1/operator/signup-approvals', {
      email,
      note: 'Looks after two schools.',
    });
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({
      email,
      notified: true,
      note: 'Looks after two schools.',
    });
    expect(mailsTo(email)).toHaveLength(before + 1);
    expect(mailsTo(email).at(-1)!.subject).toBe('Your organisation "School Two" was approved');
    // the old link stopped working; the new one creates the second Free organisation
    expect((await new Client(app).post('/v1/signup/verify', { token })).status).toBe(404);
    const browser = new Client(app);
    const second = await browser.post('/v1/signup/verify', {
      token: linkIn(mailsTo(email).at(-1)!),
    });
    expect(second.status).toBe(201);
    expect((await browser.get('/v1/plan')).body.plan.key).toBe('free');
    const approval = await ownerSql(
      `select used_at is not null as used, used_tenant_id is not null as tenant from identity.free_org_approval where email = $1`,
      [email],
    );
    expect(approval.rows).toEqual([{ used: true, tenant: true }]);
    const audit = await op.get('/v1/operator/audit-events?limit=50');
    expect(
      audit.body.data.some(
        (e: { action: string; detail: { email?: string } }) =>
          e.action === 'operator.signup.free_approved' && e.detail.email === email,
      ),
    ).toBe(true);

    // a third: a paid plan through the (fake) checkout needs no approval
    await signUp(email, { organisation_name: 'School Three' });
    const third = new Client(app);
    const paid = await third.post('/v1/signup/checkout', {
      token: linkIn(mailsTo(email).at(-1)!),
      plan: 'starter',
    });
    expect(paid.status).toBe(201);
    expect((await third.get('/v1/plan')).body).toMatchObject({
      plan: { key: 'starter' },
      payment: 'card',
    });

    // three organisations today: the fourth is refused (SIGNUP_ORGS_PER_EMAIL_PER_DAY = 3), in the security log
    await signUp(email, { organisation_name: 'School Four' });
    const fourth = await new Client(app).post('/v1/signup/checkout', {
      token: linkIn(mailsTo(email).at(-1)!),
      plan: 'pro',
    });
    expect([fourth.status, fourth.body.code]).toEqual([429, 'too-many-requests']);
    expect(fourth.headers['retry-after']).toBeTruthy();
    const throttled = await ownerSql(
      `select count(*)::int as n from identity.security_event
        where subject = $1 and event_type = 'throttled' and detail->>'reason' = 'organisations_per_email_daily_limit'`,
      [email],
    );
    expect(throttled.rows[0].n).toBe(1);
  });

  it('invitations into other organisations are never limited by the Free rule', async () => {
    const email = newEmail('invited');
    expect((await signUpAndVerify(email)).verified.status).toBe(201);
    const other = await createTenant(app, tenancy, 'SignupInvite');
    const invited = await other.admin.post('/v1/users', {
      email,
      display_name: 'Invited person',
      send_invite: true,
      role_assignments: [{ role_id: other.roles.viewer, scope_type: 'tenant' }],
    });
    expect(invited.status).toBe(201);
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
    expect(c.email_verified).toBeGreaterThanOrEqual(c.organisation_created);
  });

  describe('switched off', () => {
    let closed: NestFastifyApplication;
    beforeAll(async () => {
      ({ app: closed } = await startApp({ SIGNUP_ENABLED: 'false', PAYMENT_PROVIDER: 'none' }));
    });
    afterAll(async () => {
      await closed?.close();
    });

    it('answers enabled: false and refuses every step with 403 signup-disabled; no checkout without a provider', async () => {
      const c = new Client(closed);
      expect((await c.get('/v1/signup')).body).toEqual({ enabled: false, form_token: null });
      const res = await c.post('/v1/signup', {
        display_name: 'X',
        email: newEmail('closed'),
        password: 'whatever whatever',
        organisation_name: 'Closed',
        form_token: 'ft.whatever-token',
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
    });
  });
});
