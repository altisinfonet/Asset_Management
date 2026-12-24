import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PasswordService } from '../../src/auth/index.js';
import { BillingEngine } from '../../src/billing/index.js';
import { generateMasterKey } from '../../src/crypto/index.js';
import { IdentityDb } from '../../src/identity/index.js';
import { JobHandlerRegistry, type TenantJobContext } from '../../src/jobs/index.js';
import { MAIL_JOB, type MailTransport, type OutgoingMail } from '../../src/mail/index.js';
import { mailLifecycleNotice } from '../../src/organisation-lifecycle/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { MAIL_SENDER, type MailSender } from '../../src/ports/index.js';
import { ensureSalesTenant } from '../../src/sales-demo/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { Client, dbEnabled, mailToken, newPassword, ownerSql, startApp } from '../auth/support.js';
import { env, mode, newTenancy as newPool } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  contractViolations,
  createTenant,
  ifMatch,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
} from '../lifecycle/support.js';

/**
 * ED-110: what the sales demo organisation refuses (payments, account deletion, another organisation, changing the
 * Owner's login: a reset could not undo them) and its mail rule: only the Owner's own address gets mail.
 */
const PAYMENTS = 'This is the demo organisation; payments are switched off.';
const NEW_ORGANISATION =
  "The demo organisation's account cannot create or join another organisation: a reset could not undo it.";
const DELETION =
  'Your account cannot be deleted in the demo organisation: a reset could not bring it back.';

describe.skipIf(!dbEnabled)(`Sales demo organisation: safety (${mode})`, () => {
  const tenancy = newTenancy();
  const retention = newPool(env.retentionUrl!, 2);
  const slug = `sds-${randomBytes(4).toString('hex')}`;
  // one address per run: "all my logins" reaches every login of an address
  const OWNER_EMAIL = `founder-${slug}@example.com`;
  let secondAdmin: Client;
  let ownerId: string;
  let app: App;
  let other: TenantFixture;
  let owner: Client;
  let password: string;
  let tenantId: string;

  const signIn = async (on: App) => {
    const web = new Client(on);
    const res = await web.login(OWNER_EMAIL, password, { tenant_slug: slug });
    expect(res.status, res.raw).toBe(200);
    return web;
  };

  beforeAll(async () => {
    ({ app } = await startRegistryApp({ SIGNUP_ENABLED: 'true' }));
    other = await createTenant(app, tenancy, 'sdsafe');
    const passwords = app.get(PasswordService, { strict: false });
    const created = await ensureSalesTenant(
      {
        tenancy: tenancy as TenancyService,
        retention,
        identity: app.get(IdentityDb, { strict: false }),
        storage: new FakeStorageAdapter(),
        secretBox: testPorts.secretBox,
        hashPassword: (p) => passwords.hash(p),
      },
      { slug, email: OWNER_EMAIL },
    );
    password = created.password!;
    tenantId = created.tenantId;
    owner = await signIn(app);
    ownerId = (await ownerTenantSql(tenantId, `select id from app.user_account`)).rows[0].id;
  }, 240_000);
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await retention.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const paymentCalls = (web: Client) => [
    () => web.post('/v1/plan/checkout', { plan: 'starter' }),
    () => web.post('/v1/plan/checkout/confirm', { checkout_id: randomUUID() }),
    () => web.post('/v1/plan/subscription/cancel', {}),
    () => web.post('/v1/plan/subscription/approve-renewal', {}),
  ];

  const newOrganisationCalls = (web: Client) => [
    () => web.get('/v1/auth/new-organisation'),
    () => web.post('/v1/auth/new-organisation', { organisation_name: `Escape ${slug}` }),
    () =>
      web.post('/v1/auth/new-organisation/join', {
        invitation_id: randomUUID(),
      }),
  ];

  const expectRefused = async (calls: ReturnType<typeof paymentCalls>, sentence: string) => {
    for (const call of calls) {
      const res = await call();
      expect([res.status, res.body.code, res.body.detail], res.raw).toEqual([
        403,
        'forbidden',
        sentence,
      ]);
    }
  };

  it('refuses every payment before the billing engine is asked; the plan page still shows', async () => {
    const engine = app.get(BillingEngine, { strict: false });
    const spies = [
      vi.spyOn(engine, 'available'),
      vi.spyOn(engine, 'startCheckout'),
      vi.spyOn(engine, 'confirm'),
      vi.spyOn(engine, 'cancel'),
      vi.spyOn(engine, 'approveRenewal'),
      vi.spyOn(engine, 'payerPhone'),
    ];
    try {
      await expectRefused(paymentCalls(owner), PAYMENTS);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const plan = await owner.get('/v1/plan');
    expect(plan.status, plan.raw).toBe(200);
  });

  it('refuses account deletion before the password is looked at', async () => {
    // a second Administrator: not the last one, so only the demo rule stands between it and the password check
    const roles = await owner.get('/v1/roles?limit=200');
    const admin = (roles.body.data as Array<{ id: string; key: string }>).find(
      (r) => r.key === 'tenant_admin',
    )!;
    const email = `second-${slug}@sales-demo.example`;
    const created = await owner.post('/v1/users', {
      email,
      display_name: 'Second admin',
      role_assignments: [{ role_id: admin.id }],
    });
    expect(created.status, created.raw).toBe(201);
    const mail = testPorts.mail.sent.find(
      (m) => m.to === email && m.template === 'auth.invitation',
    )!;
    const second = new Client(app);
    const accepted = await second.post('/v1/auth/invitations/accept', {
      token: mailToken(mail),
      password: newPassword(),
      display_name: 'Second admin',
      accept_terms: true,
    });
    expect(accepted.status, accepted.raw).toBe(200);
    second.csrf = accepted.body.csrf_token;
    secondAdmin = second;

    for (const web of [owner, second]) {
      const res = await web.post('/v1/auth/me/deletion', { password: newPassword() });
      expect([res.status, res.body.code, res.body.detail], res.raw).toEqual([
        403,
        'forbidden',
        DELETION,
      ]);
    }
    const counted = await ownerSql(
      `select coalesce(sum(failed_attempts), 0)::int as n from identity.credential where tenant_id = $1`,
      [tenantId],
    );
    expect(counted.rows[0].n).toBe(0);
    const scheduled = await ownerSql(
      `select count(*)::int as n from identity.account_deletion where tenant_id = $1`,
      [tenantId],
    );
    expect(scheduled.rows[0].n).toBe(0);
  });

  const OWNER_LOGIN =
    "The demo organisation's own login cannot be changed or deleted by someone else: a reset could not undo it.";

  const ownerRow = async () => ({
    user: (
      await ownerTenantSql(
        tenantId,
        `select email, status, archived_at, display_name, mfa_enabled, version,
                (select array_agg(r.key || ':' || ra.scope_type) from app.role_assignment ra
                   join app.role r on r.id = ra.role_id where ra.user_id = u.id) as roles
           from app.user_account u where id = $1`,
        [ownerId],
      )
    ).rows[0],
    signIn: (
      await ownerSql(
        `select (select email_lower from identity.login_identity where user_id = $1) as email,
                (select count(*) from identity.credential where user_id = $1)::int as credentials,
                (select count(*) from identity.account_deletion where user_id = $1)::int as deletions`,
        [ownerId],
      )
    ).rows[0],
  });

  it('lets no one but the Owner change or delete the Owner’s login', async () => {
    const before = await ownerRow();
    const roles = await owner.get('/v1/roles?limit=200');
    const roleId = (key: string) =>
      (roles.body.data as Array<{ id: string; key: string }>).find((r) => r.key === key)!.id;
    const url = `/v1/users/${ownerId}`;
    const current = await secondAdmin.get(url);
    expect(current.status, current.raw).toBe(200);
    const match = ifMatch(current.headers.etag);
    const assignment = (current.body.role_assignments as Array<{ id: string }>)[0]!.id;
    const calls = [
      () => secondAdmin.patch(url, { email: `taker-${slug}@example.com` }, match),
      // the same login, its id written in capitals
      () =>
        secondAdmin.patch(
          `/v1/users/${ownerId.toUpperCase()}`,
          { email: `taker-${slug}@example.com` },
          match,
        ),
      () => secondAdmin.patch(url, { status: 'disabled' }, match),
      () => secondAdmin.patch(url, { role_assignments: [{ role_id: roleId('viewer') }] }, match),
      () => secondAdmin.del(url, undefined, match),
      () => secondAdmin.post(`${url}/role-assignments`, { role_id: roleId('viewer') }, match),
      () => secondAdmin.del(`${url}/role-assignments/${assignment}`, undefined, match),
      () => secondAdmin.post(`${url}/deletion`, {}),
      () => secondAdmin.del(`${url}/mfa`),
    ];
    await expectRefused(calls, OWNER_LOGIN);
    expect(await ownerRow()).toEqual(before);
  });

  it('lets the Owner rename the own login, and nothing else changes', async () => {
    const url = `/v1/users/${ownerId}`;
    const current = await owner.get(url);
    const renamed = await owner.patch(
      url,
      { display_name: 'Founder in a meeting' },
      ifMatch(current.headers.etag),
    );
    expect(renamed.status, renamed.raw).toBe(200);
    expect(renamed.body.display_name).toBe('Founder in a meeting');
  });

  it('leaves the demo Owner out of "delete all my logins" asked from another organisation', async () => {
    // the same person's login in an ordinary organisation; the demo has a second Administrator by now
    const roles = await other.admin.get('/v1/roles?limit=200');
    const viewer = (roles.body.data as Array<{ id: string; key: string }>).find(
      (r) => r.key === 'viewer',
    )!;
    const created = await other.admin.post('/v1/users', {
      email: OWNER_EMAIL,
      display_name: 'Founder elsewhere',
      role_assignments: [{ role_id: viewer.id }],
    });
    expect(created.status, created.raw).toBe(201);
    const mail = testPorts.mail.sent.find(
      (m) => m.to === OWNER_EMAIL && m.template === 'auth.invitation',
    )!;
    const elsewhere = new Client(app);
    const elsewherePassword = newPassword();
    const accepted = await elsewhere.post('/v1/auth/invitations/accept', {
      token: mailToken(mail),
      password: elsewherePassword,
      display_name: 'Founder elsewhere',
      accept_terms: true,
    });
    expect(accepted.status, accepted.raw).toBe(200);
    elsewhere.csrf = accepted.body.csrf_token;

    const preview = await elsewhere.get('/v1/auth/me/deletion');
    const sent = testPorts.mail.sent.length;
    const res = await elsewhere.post('/v1/auth/me/deletion', {
      password: elsewherePassword,
      all_organisations: true,
    });
    expect(res.status, res.raw).toBe(202);
    // the demo was one of the logins it could reach, and nothing was sent or recorded for it
    expect(preview.body.other_organisations.map((o: { slug: string }) => o.slug)).toContain(slug);
    expect(res.body.other_organisations).toEqual([]);
    expect(testPorts.mail.sent.slice(sent).filter((m) => m.template.includes('confirm'))).toEqual(
      [],
    );
    expect((await ownerRow()).signIn.deletions).toBe(0);
  });

  it('keeps the old answers for an ordinary organisation’s Administrator about another login', async () => {
    const roles = await other.admin.get('/v1/roles?limit=200');
    const role = (key: string) =>
      (roles.body.data as Array<{ id: string; key: string }>).find((r) => r.key === key)!.id;
    const created = await other.admin.post('/v1/users', {
      email: `colleague-${slug}@example.com`,
      display_name: 'Colleague',
      role_assignments: [{ role_id: role('viewer') }],
    });
    expect(created.status, created.raw).toBe(201);
    const url = `/v1/users/${created.body.id}`;
    const patched = await other.admin.patch(
      url,
      { email: `renamed-${slug}@example.com` },
      ifMatch((await other.admin.get(url)).headers.etag),
    );
    expect(patched.status, patched.raw).toBe(200);
    const added = await other.admin.post(
      `${url}/role-assignments`,
      { role_id: role('asset_manager') },
      ifMatch(patched.headers.etag),
    );
    expect(added.status, added.raw).toBe(201);
    const mfa = await other.admin.del(`${url}/mfa`);
    expect(mfa.status, mfa.raw).toBe(204);
    const archived = await other.admin.del(
      url,
      undefined,
      ifMatch((await other.admin.get(url)).headers.etag),
    );
    expect(archived.status, archived.raw).toBe(204);
  });

  it('mails a lifecycle notice of the demo to the Owner’s address only', async () => {
    const at = { cancelledAt: new Date(), purgeAfter: new Date(Date.now() + 30 * 86_400_000) };
    const notify = async (id: string) => {
      const to: string[] = [];
      const result = await mailLifecycleNotice(
        {
          tenancy: tenancy as TenancyService,
          mailer: {
            send: async (address: string) => {
              to.push(address);
              return true;
            },
          },
          supportEmail: 'support@example.com',
        },
        id,
        'cancelled',
        at,
      );
      return { to, result };
    };
    const demo = await notify(tenantId);
    expect(demo).toEqual({ to: [OWNER_EMAIL], result: { recipients: 1, sent: 1 } });
    const ordinary = await notify(other.tenantId);
    expect(ordinary.to).toEqual([other.adminEmail.toLowerCase()]);
  });

  it('refuses to create or join another organisation', async () => {
    await expectRefused(newOrganisationCalls(owner), NEW_ORGANISATION);
  });

  it('leaves an ordinary organisation’s Administrator with the answers of before', async () => {
    const web = other.admin;
    const answers: Array<[number, string | undefined]> = [];
    for (const call of [
      ...paymentCalls(web).slice(1),
      () => web.post('/v1/auth/me/deletion', { password: newPassword() }),
      newOrganisationCalls(web)[0]!,
      newOrganisationCalls(web)[2]!,
      paymentCalls(web)[0]!,
    ]) {
      const res = await call();
      expect(String(res.body?.detail ?? ''), res.raw).not.toContain('demo organisation');
      answers.push([res.status, res.body?.code]);
    }
    expect(answers).toEqual([
      [400, 'payment-verification-failed'], // confirm: nothing was paid
      [409, 'conflict'], // cancel: no subscription
      [409, 'conflict'], // approve renewal: no renewal waiting
      [409, 'last-administrator'],
      [200, undefined], // the step of "Create an organisation"
      [404, 'not-found'], // join: no such invitation
      [403, 'checkout-unavailable'], // checkout: the test organisation's plan is invoiced
    ]);
  });

  it('keeps the demo mark when the Administrator saves the organisation settings', async () => {
    const current = await owner.get('/v1/settings/organisation');
    const organisation = await owner.put(
      '/v1/settings/organisation',
      { name: 'Renamed in a demo', base_currency: 'USD' },
      ifMatch(current.headers.etag),
    );
    expect(organisation.status, organisation.raw).toBe(200);
    const terms = await owner.get('/v1/settings/custody');
    const custody = await owner.put(
      '/v1/settings/custody',
      { default_expected_return_days: 30, loan_reminder_days: 7 },
      ifMatch(terms.headers.etag),
    );
    expect(custody.status, custody.raw).toBe(200);
    const row = await ownerTenantSql(tenantId, `select settings from app.tenant`);
    expect(row.rows[0].settings.sales_demo).toBe(true);
    expect(row.rows[0].settings.sales_demo_owner).toEqual(expect.any(String));
  });

  describe('mail', () => {
    let real: App;
    let lines: string[];
    let delivered: OutgoingMail[];

    beforeAll(async () => {
      // the platform's own mail sender, mail job and secret box, as in production
      ({ app: real } = await startApp({ MASTER_KEY: generateMasterKey() }, { realPorts: true }));
      const transport = real.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        delivered.push(mail);
        return { messageId: `m-${delivered.length}` };
      });
    });
    afterAll(async () => {
      await real?.close();
    });

    const outbox = async (id: string) =>
      (
        await ownerTenantSql(
          id,
          `select id, status, message_enc is null as cleared from app.mail_outbox order by id`,
        )
      ).rows as Array<{ id: string; status: string; cleared: boolean }>;

    /** Queues one mail through `MailSender.send`; returns its row id. */
    async function queue(id: string, to: string): Promise<string> {
      const before = new Set((await outbox(id)).map((r) => r.id));
      await tenancy.withTenantTx({ tenantId: id }, () =>
        real.get<MailSender>(MAIL_SENDER).send({
          to,
          template: 'notification.message',
          data: { title: `A subject about ${to}` },
        }),
      );
      return (await outbox(id)).find((r) => !before.has(r.id))!.id;
    }

    /** Runs the registered `mail.send` handler as the worker does: in the organisation's transaction. */
    async function run(id: string, mailId: string): Promise<void> {
      const handler = real.get(JobHandlerRegistry, { strict: false }).get(MAIL_JOB)!;
      const logger = pino({ level: 'trace' }, { write: (line: string) => void lines.push(line) });
      await tenancy.withTenantTx({ tenantId: id }, (tx) =>
        (handler.handle as (p: unknown, c: TenantJobContext) => Promise<void>)(
          { tenantId: id, mailId },
          { jobId: randomUUID(), queue: MAIL_JOB, retryCount: 0, logger, tenantId: id, tx },
        ),
      );
    }

    beforeAll(() => {
      lines = [];
      delivered = [];
    });

    it('in the demo, delivers only the mail to the Owner’s address and drops the rest unnamed', async () => {
      const own = await queue(tenantId, OWNER_EMAIL.toUpperCase());
      const ceo = await queue(tenantId, 'ceo@prospect.com');
      const fake = await queue(tenantId, 'asha.rao@sales-demo.example');
      lines = [];
      delivered = [];
      for (const id of [own, ceo, fake]) await run(tenantId, id);
      // a redelivery of a dropped mail is a no-op
      await run(tenantId, ceo);
      const again = JSON.parse(lines.at(-1)!) as Record<string, unknown>;
      expect([again.msg, again.mail_id, again.status]).toEqual([
        'mail already handled, skipping',
        ceo,
        'dropped',
      ]);

      const rows = new Map((await outbox(tenantId)).map((r) => [r.id, r]));
      expect(rows.get(own)).toMatchObject({ status: 'sent', cleared: true });
      expect(rows.get(ceo)).toMatchObject({ status: 'dropped', cleared: true });
      expect(rows.get(fake)).toMatchObject({ status: 'dropped', cleared: true });
      expect(delivered.map((m) => m.to.toLowerCase())).toEqual([OWNER_EMAIL]);

      const all = lines.join('');
      expect(all).not.toContain('prospect.com');
      expect(all).not.toContain('asha.rao');
      const dropped = lines
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.msg === 'mail dropped (sales demo organisation)');
      expect(dropped.map((l) => [l.mail_id, l.template])).toEqual([
        [ceo, 'notification.message'],
        [fake, 'notification.message'],
      ]);
    });

    it('drops the invitation of a new user made through the users API in the demo', async () => {
      const web = await signIn(real);
      const roles = await web.get('/v1/roles?limit=200');
      const viewer = (roles.body.data as Array<{ id: string; key: string }>).find(
        (r) => r.key === 'viewer',
      )!;
      const before = new Set((await outbox(tenantId)).map((r) => r.id));
      const created = await web.post('/v1/users', {
        email: 'invited@prospect.com',
        display_name: 'Invited in a demo',
        role_assignments: [{ role_id: viewer.id }],
      });
      expect(created.status, created.raw).toBe(201);
      const queued = (await outbox(tenantId)).filter((r) => !before.has(r.id));
      expect(queued).toHaveLength(1);
      lines = [];
      delivered = [];
      await run(tenantId, queued[0]!.id);
      expect((await outbox(tenantId)).find((r) => r.id === queued[0]!.id)).toMatchObject({
        status: 'dropped',
        cleared: true,
      });
      expect(delivered).toEqual([]);
      expect(lines.join('')).not.toContain('prospect.com');
    });

    it('sends an ordinary organisation’s mail as before', async () => {
      const id = await queue(other.tenantId, 'ceo@prospect.com');
      delivered = [];
      await run(other.tenantId, id);
      expect(delivered.map((m) => m.to)).toEqual(['ceo@prospect.com']);
      expect((await outbox(other.tenantId)).find((r) => r.id === id)).toMatchObject({
        status: 'sent',
        cleared: true,
      });
    });
  });
});
