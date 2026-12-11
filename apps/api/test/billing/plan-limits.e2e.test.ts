import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CardBillingService, UnfinishedSignupsSweep } from '../../src/billing/index.js';
import { recountStorage } from '../../src/control-plane/index.js';
import { withOwnerClient } from '../../src/db/maintenance.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { PlanLimitsCheck } from '../../src/plan-limits/index.js';
import { purgeExpiredAuditEntries } from '../../src/retention/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { FakeRazorpay, razorpaySettings } from '../support/fake-razorpay.js';
import {
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  type TenantFixture,
  testPorts,
} from '../auth/support.js';
import { type OperatorClient, signedInOperator } from './support.js';

const MiB = 1024 * 1024;
const GB = 1024 ** 3;
const DAY = 86_400_000;

/**
 * M6-TOPS-03, M6-BILL-03 (ED-81): the per-plan limits. Stored files per plan (`403 storage-limit-reached`, the
 * counter kept by the attachment trigger and recounted, downloads and deletes never refused), the operator's
 * overrides, the audit retention of the plan (the organisation may choose less; a smaller plan only after a notice,
 * then the purge), the export quota per organisation, and the sweep of paid but unfinished sign-ups against the fake
 * Razorpay (cancel, refund, the operator's task, a mail, replay-safe).
 */
describe.skipIf(!dbEnabled || !env.operatorUrl || !env.retentionUrl)(
  `plan limits (ED-81; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let op: OperatorClient;
    let fake: FakeRazorpay;
    const plans = { starterMonthly: '', proMonthly: '' };
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      fake = await new FakeRazorpay().start();
      plans.starterMonthly = fake.addPlan('monthly', 100);
      plans.proMonthly = fake.addPlan('monthly', 200);
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ...razorpaySettings(fake, plans),
        ENTITLEMENTS_CACHE_SECONDS: '0',
      }));
      tenancy = newTenancy();
      const transport = app.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        sent.push(mail);
        return { messageId: `m-${sent.length}` };
      });
      ({ op } = await signedInOperator(app, 'limits'));
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      await fake?.stop();
      expect(contractViolations()).toEqual([]);
    });

    const setPlan = (t: TenantFixture, body: Record<string, unknown>) =>
      op.put(`/v1/operator/organisations/${t.tenantId}/plan`, body);

    async function locationOf(t: TenantFixture): Promise<string> {
      const res = await t.admin.post('/v1/locations', { name: `Store ${uuidv7().slice(-6)}` });
      expect(res.status, res.raw).toBe(201);
      return res.body.id as string;
    }

    const upload = (t: TenantFixture, locationId: string, bytes: number) =>
      t.admin.post('/v1/attachments', {
        entity_type: 'location',
        entity_id: locationId,
        kind: 'document',
        filename: `file-${bytes}.pdf`,
        content_type: 'application/pdf',
        size_bytes: bytes,
      });

    /** The daily `plan.limits-check` of one organisation, as the worker runs it (optionally on another day). */
    const limitsCheck = (t: TenantFixture, now = new Date()) =>
      tenancy.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        app.get(PlanLimitsCheck).run(
          {
            tenantId: t.tenantId,
            tx,
            jobId: uuidv7(),
            queue: 'plan.limits-check',
            retryCount: 0,
            logger: pino({ level: 'silent' }),
          },
          now,
        ),
      );

    const purge = () =>
      withOwnerClient(env.retentionUrl!, (c) =>
        purgeExpiredAuditEntries(c, 36, { subject: 'e2e-limits' }, new Date(), {
          planGraceDays: 14,
        }),
      );

    async function oldEntry(t: TenantFixture, daysAgo: number): Promise<string> {
      const id = uuidv7();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.audit_log (id, tenant_id, at, actor_type, action, entity_type)
         values ($1, $2, now() - make_interval(days => $3::int), 'system', 'e2e.old_entry', 'asset')`,
        [id, t.tenantId, daysAgo],
      );
      return id;
    }

    const entryLeft = async (t: TenantFixture, id: string) =>
      (await ownerTenantSql(t.tenantId, 'select 1 from app.audit_log where id = $1', [id]))
        .rowCount === 1;

    // ---------------------------------------------------------------------------------- storage

    it('the plan shows its quotas, the storage used and the audit retention it allows', async () => {
      const t = await createTenant(app, tenancy, 'limview', { plan: 'free' });
      const plan = await t.admin.get('/v1/plan');
      expect(plan.status, plan.raw).toBe(200);
      expect(plan.body.limits.storage_bytes).toBe(GB);
      expect(plan.body.quotas).toEqual({
        storage_bytes: GB,
        audit_retention_months: 1,
        concurrent_imports: 1,
        concurrent_exports: 3,
        import_rows: 5000,
      });
      expect(plan.body.usage.storage_bytes).toBe(0);
      expect(plan.body.audit_retention).toEqual({
        max_months: 1,
        in_force_months: 36,
        pending: null,
      });
      const pro = plan.body.offers.find((o: { key: string }) => o.key === 'pro');
      expect(pro.quotas.storage_bytes).toBe(50 * GB);
      expect(pro.limits.storage_bytes).toBe(50 * GB);
    });

    it('refuses an upload past the storage quota with a clear problem; deleting and downloading still work', async () => {
      const t = await createTenant(app, tenancy, 'limstore', { plan: 'free' });
      // the operator agrees 5 MiB for this organisation (an override, audited)
      const set = await setPlan(t, {
        plan_key: 'free',
        payment: 'none',
        storage_limit_bytes: 5 * MiB,
      });
      expect(set.status, set.raw).toBe(200);
      expect(set.body.storage_limit_bytes).toBe(5 * MiB);
      expect(set.body.effective.storage_bytes).toBe(5 * MiB);
      expect(set.body.effective.limits.storage_bytes).toBe(5 * MiB);
      const loc = await locationOf(t);

      const first = await upload(t, loc, 3 * MiB);
      expect(first.status, first.raw).toBe(201);
      const refused = await upload(t, loc, 3 * MiB);
      expect(refused.status).toBe(403);
      expect(refused.headers['content-type']).toContain('application/problem+json');
      expect(refused.body).toMatchObject({
        code: 'storage-limit-reached',
        limit_type: 'storage',
        limit: 5 * MiB,
        current: 3 * MiB,
        plan: 'free',
        upgrade_url: '/settings/plan',
      });
      expect(refused.body.detail).toMatch(
        /^Your plan includes 5 MB of files\. Delete files or upgrade\./,
      );
      // nothing was created
      const rows = await ownerTenantSql(
        t.tenantId,
        'select count(*)::int as n from app.attachment',
      );
      expect(rows.rows[0].n).toBe(1);

      // a second file that fits brings it to 90 %: the warning
      const second = await upload(t, loc, 1.5 * MiB);
      expect(second.status, second.raw).toBe(201);
      let plan = await t.admin.get('/v1/plan');
      expect(plan.body.usage.storage_bytes).toBe(4.5 * MiB);
      expect(plan.body.warnings).toContain('storage_near_limit');

      // deleting is never refused; the file stops counting once its object is purged
      const del = await t.admin.del(`/v1/attachments/${first.body.attachment.id}`);
      expect(del.status, del.raw).toBe(204);
      await ownerTenantSql(
        t.tenantId,
        'update app.attachment set purged_at = now() where id = $1',
        [first.body.attachment.id],
      );
      plan = await t.admin.get('/v1/plan');
      expect(plan.body.usage.storage_bytes).toBe(1.5 * MiB);
      expect((await upload(t, loc, 3 * MiB)).status).toBe(201);

      // the daily recount agrees with the counter the trigger keeps
      const recount = await tenancy.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        recountStorage(tx),
      );
      expect(recount).toEqual({ before: 4.5 * MiB, after: 4.5 * MiB });

      // the operator console shows the usage and the limit
      const detail = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
      expect(detail.body.usage.storage_bytes).toBe(4.5 * MiB);
      const audit = await ownerSql(
        `select detail from identity.operator_audit
          where tenant_id = $1 and action = 'operator.organisation.plan_set' order by at desc limit 1`,
        [t.tenantId],
      );
      expect(audit.rows[0].detail.after.storage_limit_bytes).toBe(5 * MiB);
    });

    it('recounts an organisation whose counter was never counted (every one from before 0600)', async () => {
      const t = await createTenant(app, tenancy, 'limlegacy', { plan: 'free' });
      await setPlan(t, { plan_key: 'free', payment: 'none', storage_limit_bytes: 4 * MiB });
      const loc = await locationOf(t);
      expect((await upload(t, loc, 2 * MiB)).status).toBe(201);
      // as if the files were stored before the counter existed: no counter row
      await ownerTenantSql(t.tenantId, 'delete from app.plan_usage');
      expect((await t.admin.get('/v1/plan')).body.usage.storage_bytes).toBe(2 * MiB);
      const refused = await upload(t, loc, 3 * MiB);
      expect(refused.status).toBe(403);
      expect(refused.body.current).toBe(2 * MiB);
    });

    // ------------------------------------------------- storage over the plan (founder 2026-12-10)

    it('over the plan: the day is recorded, one reminder, none again in the same month, then monthly; back under clears it', async () => {
      const t = await createTenant(app, tenancy, 'limover', { plan: 'free' });
      const loc = await locationOf(t);
      const reminders = () =>
        testPorts.outbox.events.filter(
          (e) => e.type === 'plan.storage_over_limit' && e.aggregateId === t.tenantId,
        );
      const usageRow = async () =>
        (
          await ownerTenantSql(
            t.tenantId,
            'select storage_over_since, storage_reminded_at from app.plan_usage',
          )
        ).rows[0];
      // 9 MiB stored under an agreed 20 MiB; then the plan's storage is cut to 5 MiB (a smaller plan, a lowered quota)
      expect(
        (await setPlan(t, { plan_key: 'free', payment: 'none', storage_limit_bytes: 20 * MiB }))
          .status,
      ).toBe(200);
      const files: string[] = [];
      for (let i = 0; i < 3; i++) {
        const up = await upload(t, loc, 3 * MiB);
        expect(up.status, up.raw).toBe(201);
        files.push(up.body.attachment.id as string);
      }
      // not over: the daily check records nothing and the plan says nothing
      await limitsCheck(t);
      expect((await usageRow()).storage_over_since).toBeNull();
      expect(reminders()).toHaveLength(0);
      expect((await t.admin.get('/v1/plan')).body.storage_over_since).toBeNull();
      expect(
        (await setPlan(t, { plan_key: 'free', payment: 'none', storage_limit_bytes: 5 * MiB }))
          .status,
      ).toBe(200);
      // over now, but the daily job has not looked yet: "at the limit", no date
      let plan = await t.admin.get('/v1/plan');
      expect(plan.body.warnings).toContain('storage_at_limit');
      expect(plan.body.storage_over_since).toBeNull();

      // the first daily check after it went over: the day is recorded, the Administrators are told once
      const day1 = new Date();
      await limitsCheck(t, day1);
      const row = await usageRow();
      expect(new Date(row.storage_over_since as Date).getTime()).toBe(day1.getTime());
      expect(reminders()).toHaveLength(1);
      expect(reminders()[0]!.payload).toEqual({
        plan: 'free',
        usedBytes: 9 * MiB,
        limitBytes: 5 * MiB,
        since: day1.toISOString().slice(0, 10),
      });
      const started = testPorts.audit.entries.filter(
        (e) => e.tenantId === t.tenantId && e.action === 'plan.storage_over_limit',
      );
      expect(started).toHaveLength(1);
      plan = await t.admin.get('/v1/plan');
      expect(plan.body.warnings).toContain('storage_over_limit');
      expect(plan.body.warnings).not.toContain('storage_at_limit');
      expect(new Date(plan.body.storage_over_since as string).getTime()).toBe(day1.getTime());
      // a new upload is still refused, nothing was deleted
      expect((await upload(t, loc, MiB)).status).toBe(403);

      // the same day, and two weeks on: no second reminder
      await limitsCheck(t, day1);
      await limitsCheck(t, new Date(day1.getTime() + 14 * DAY));
      expect(reminders()).toHaveLength(1);
      // five weeks on: the monthly reminder, the day it went over stays
      await limitsCheck(t, new Date(day1.getTime() + 35 * DAY));
      expect(reminders()).toHaveLength(2);
      expect(reminders()[1]!.payload).toMatchObject({ since: day1.toISOString().slice(0, 10) });
      expect(
        testPorts.audit.entries.filter(
          (e) => e.tenantId === t.tenantId && e.action === 'plan.storage_over_limit',
        ),
      ).toHaveLength(1);
      expect(new Date((await usageRow()).storage_over_since as Date).getTime()).toBe(
        day1.getTime(),
      );

      // back under: two files purged (9 - 6 = 3 MiB of 5)
      for (const id of files.slice(0, 2)) {
        expect((await t.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
        await ownerTenantSql(
          t.tenantId,
          'update app.attachment set purged_at = now() where id = $1',
          [id],
        );
      }
      await limitsCheck(t, new Date(day1.getTime() + 36 * DAY));
      expect(await usageRow()).toMatchObject({
        storage_over_since: null,
        storage_reminded_at: null,
      });
      plan = await t.admin.get('/v1/plan');
      expect(plan.body.storage_over_since).toBeNull();
      expect(plan.body.warnings).not.toContain('storage_over_limit');
      expect(
        testPorts.audit.entries.some(
          (e) => e.tenantId === t.tenantId && e.action === 'plan.storage_back_under_limit',
        ),
      ).toBe(true);
      expect(reminders()).toHaveLength(2);
      // a second check changes nothing
      await limitsCheck(t, new Date(day1.getTime() + 37 * DAY));
      expect(reminders()).toHaveLength(2);

      // going over again starts a new period with a new day and a new reminder
      expect(
        (await setPlan(t, { plan_key: 'free', payment: 'none', storage_limit_bytes: 2 * MiB }))
          .status,
      ).toBe(200);
      const day2 = new Date(day1.getTime() + 40 * DAY);
      await limitsCheck(t, day2);
      expect(new Date((await usageRow()).storage_over_since as Date).getTime()).toBe(
        day2.getTime(),
      );
      expect(reminders()).toHaveLength(3);
    });

    it('an organisation within its plan is never reminded', async () => {
      const t = await createTenant(app, tenancy, 'limwithin', { plan: 'free' });
      const loc = await locationOf(t);
      expect((await upload(t, loc, 2 * MiB)).status).toBe(201);
      await limitsCheck(t);
      expect(
        testPorts.outbox.events.filter(
          (e) => e.type === 'plan.storage_over_limit' && e.aggregateId === t.tenantId,
        ),
      ).toHaveLength(0);
    });

    // -------------------------------------------------------------------------- audit retention

    it('the organisation may choose less than its plan keeps, never more ("Available on ...")', async () => {
      const t = await createTenant(app, tenancy, 'limaudit', { plan: 'free' });
      const got = await t.admin.get('/v1/settings/audit-log');
      expect(got.status, got.raw).toBe(200);
      expect(got.body).toMatchObject({
        max_months: 1,
        service_max_months: 36,
        plan: { key: 'free', name: 'Free' },
        pending: null,
      });
      const options = Object.fromEntries(
        got.body.options.map((o: { months: number }) => [o.months, o]),
      );
      expect(options[1]).toEqual({ months: 1, available: true, available_on: null });
      expect(options[12]).toEqual({ months: 12, available: false, available_on: 'Starter' });
      expect(options[36]).toEqual({ months: 36, available: false, available_on: 'Pro' });

      const tooLong = await t.admin.put(
        '/v1/settings/audit-log',
        { retention_months: 12 },
        { headers: { 'if-match': got.headers.etag as string } },
      );
      expect(tooLong.status).toBe(422);
      expect(tooLong.body.errors[0]).toMatchObject({
        pointer: '/retention_months',
        code: 'plan-maximum',
      });
      expect(tooLong.body.errors[0].message).toContain('available on Starter');
      const ok = await t.admin.put(
        '/v1/settings/audit-log',
        { retention_months: 1 },
        { headers: { 'if-match': got.headers.etag as string } },
      );
      expect(ok.status, ok.raw).toBe(200);
    });

    it('a smaller plan shortens the audit log only after a notice to the Administrators, then purges', async () => {
      const t = await createTenant(app, tenancy, 'limnotice', { plan: 'free' });
      const old = await oldEntry(t, 95);

      // the first daily check: an organisation that kept everything gets the notice, nothing is deleted
      const first = await limitsCheck(t);
      expect(first).toMatchObject({ kind: 'notice', months: 1, fromMonths: 36 });
      const plan = await t.admin.get('/v1/plan');
      expect(plan.body.warnings).toContain('audit_retention_reducing');
      expect(plan.body.audit_retention.pending.months).toBe(1);
      const purgeFrom = plan.body.audit_retention.pending.purge_from as string;
      expect(Date.parse(purgeFrom) - Date.now()).toBeGreaterThan(28 * DAY);
      const settings = await t.admin.get('/v1/settings/audit-log');
      expect(settings.body.pending).toEqual({ months: 1, purge_from: purgeFrom });
      expect(settings.body.in_force_months).toBe(36);
      // in the organisation's audit log, and the Administrators' notification (in the app and by mail)
      const notice = testPorts.audit.entries.find(
        (e) => e.tenantId === t.tenantId && e.action === 'plan.audit_retention_notice',
      );
      expect(notice?.meta).toMatchObject({ plan: 'free', purge_from: purgeFrom });
      const event = testPorts.outbox.events.find(
        (e) => e.type === 'plan.audit_retention_reduced' && e.aggregateId === t.tenantId,
      );
      expect(event?.payload).toMatchObject({ plan: 'Free', months: 1, purgeFrom });

      // during the notice the purge keeps the entry; a second check the same day changes nothing
      await purge();
      expect(await entryLeft(t, old)).toBe(true);
      expect(await limitsCheck(t)).toEqual({ kind: 'none' });

      // after the notice: applied, and the next purge removes the old entry
      const later = new Date(Date.parse(`${purgeFrom}T06:00:00Z`));
      expect(await limitsCheck(t, later)).toEqual({
        kind: 'apply',
        months: 1,
        reason: 'notice_passed',
      });
      await purge();
      expect(await entryLeft(t, old)).toBe(false);
      const purged = await ownerTenantSql(
        t.tenantId,
        `select diff from app.audit_log where action = 'audit_log.purged'`,
      );
      expect(purged.rows[0].diff.meta).toMatchObject({ retention_months: 1, set_by: 'plan' });
    });

    it('a bigger plan keeps the log longer at once and ends a notice', async () => {
      const t = await createTenant(app, tenancy, 'limraise', { plan: 'free' });
      const old = await oldEntry(t, 95);
      expect((await limitsCheck(t)).kind).toBe('notice');
      const set = await setPlan(t, { plan_key: 'pro', payment: 'invoiced' });
      expect(set.status, set.raw).toBe(200);
      const plan = await t.admin.get('/v1/plan');
      expect(plan.body.audit_retention).toEqual({
        max_months: 36,
        in_force_months: 36,
        pending: null,
      });
      expect(plan.body.warnings).not.toContain('audit_retention_reducing');
      expect(await limitsCheck(t)).toMatchObject({ kind: 'apply', months: 36, reason: 'raised' });
      await purge();
      expect(await entryLeft(t, old)).toBe(true);
      // a new organisation with nothing old: the Free maximum at once, no notice
      const fresh = await createTenant(app, tenancy, 'limfresh', { plan: 'free' });
      expect(await limitsCheck(fresh)).toMatchObject({
        kind: 'apply',
        months: 1,
        reason: 'no_loss',
      });
    });

    // ---------------------------------------------------------------------------------- exports

    it('the whole organisation may have only a few exports waiting (Free: 3)', async () => {
      const t = await createTenant(app, tenancy, 'limexport', { plan: 'free' });
      for (let i = 0; i < 3; i++) {
        const res = await t.admin.post('/v1/exports', { resource: 'locations', filters: {} });
        expect(res.status, res.raw).toBe(202);
      }
      const fourth = await t.admin.post('/v1/exports', { resource: 'locations', filters: {} });
      expect(fourth.status).toBe(429);
      expect(fourth.body).toMatchObject({ code: 'export-quota-exceeded', limit: 3, plan: 'free' });
      expect(fourth.headers['retry-after']).toBeTruthy();
      // a full data export is not limited by it
    });

    // --------------------------------------------------------------- paid but unfinished sign-ups

    /** A Razorpay subscription paid `daysAgo` for a sign-up that never created its organisation. */
    async function paidUnfinished(daysAgo: number, opts: { paymentId?: 'real' | 'none' } = {}) {
      const cards = app.get(CardBillingService);
      const sub = await cards.razorpay!.api.createSubscription({
        planId: plans.starterMonthly,
        totalCount: 120,
        notes: {},
      });
      const paid = fake.pay(sub.id);
      const signupId = uuidv7();
      const email = `unfinished-${signupId.slice(-8)}@example.org`;
      await ownerSql(
        `insert into identity.signup_request (id, email, display_name, organisation_name, password_hash, status,
                                             plan_key, expires_at, verified_at, created_at)
         values ($1, $2, 'Una Finished', 'Never made', 'not-a-real-hash', 'pending', 'starter',
                 now() - interval '1 day', now() - make_interval(days => $3::int),
                 now() - make_interval(days => $3::int))`,
        [signupId, email, daysAgo],
      );
      const id = uuidv7();
      await ownerSql(
        `insert into identity.billing_subscription
           (id, provider, subscription_id, tenant_id, signup_id, plan_key, billing_interval, provider_plan_id, status,
            verified_at, payment_id, created_by, created_at)
         values ($1, 'razorpay', $2, null, $3, 'starter', 'monthly', $4, 'active',
                 now() - make_interval(days => $5::int), $6, 'signup', now() - make_interval(days => $5::int))`,
        [
          id,
          sub.id,
          signupId,
          plans.starterMonthly,
          daysAgo,
          opts.paymentId === 'none' ? null : paid.razorpay_payment_id,
        ],
      );
      return { id, subscriptionId: sub.id, paymentId: paid.razorpay_payment_id, email };
    }

    it('cancels and refunds a paid sign-up whose organisation never came after 7 days; replay-safe', async () => {
      const due = await paidUnfinished(8);
      const fresh = await paidUnfinished(2);
      const noPayment = await paidUnfinished(9, { paymentId: 'none' });
      sent.length = 0;

      const sweep = app.get(UnfinishedSignupsSweep);
      const out = await sweep.run();
      const mine = out.filter((o) =>
        [due.subscriptionId, fresh.subscriptionId, noPayment.subscriptionId].includes(
          o.subscriptionId,
        ),
      );
      expect(mine.map((o) => [o.subscriptionId, o.refund]).sort()).toEqual(
        [
          [due.subscriptionId, 'refunded'],
          [noPayment.subscriptionId, 'manual'],
        ].sort(),
      );
      // at Razorpay: cancelled at once, refunded in full; the recent one untouched
      expect(fake.subscriptions.get(due.subscriptionId)!.status).toBe('cancelled');
      expect(fake.refunds.get(due.paymentId)).toMatchObject({ status: 'processed' });
      expect(fake.subscriptions.get(fresh.subscriptionId)!.status).toBe('active');
      // the payer was told
      const mail = sent.find((m) => m.to === due.email);
      expect(mail?.subject).toContain('We cancelled your Asset Tracker subscription');
      expect(mail?.text).toContain('refunded the payment in full');
      // audited in the operator audit log
      const audit = await ownerSql(
        `select detail from identity.operator_audit
          where action = 'operator.billing.unfinished_signup_swept' and detail->>'subscription_id' = $1`,
        [due.subscriptionId],
      );
      expect(audit.rows[0].detail).toMatchObject({
        refund_status: 'refunded',
        plan_key: 'starter',
      });

      // a second run changes nothing (no second cancel or refund)
      const calls = fake.requests.length;
      const again = await sweep.run();
      expect(again.map((o) => o.subscriptionId)).not.toContain(due.subscriptionId);
      expect(
        fake.requests
          .slice(calls)
          .filter((r) => r.path.includes(due.subscriptionId) || r.path.includes(due.paymentId)),
      ).toEqual([]);

      // the console lists them; the manual refund is a task until an operator resolves it
      const list = await op.get('/v1/operator/unfinished-signups');
      expect(list.status, list.raw).toBe(200);
      const byId = (id: string) =>
        list.body.data.find((r: { subscription_id: string }) => r.subscription_id === id);
      expect(byId(due.subscriptionId)).toMatchObject({ state: 'done', refund_status: 'refunded' });
      expect(byId(fresh.subscriptionId)).toMatchObject({ state: 'waiting' });
      expect(byId(noPayment.subscriptionId)).toMatchObject({ state: 'refund_to_do' });
      expect(list.body.data[0].state).toBe('refund_to_do');
      const resolved = await op.post(`/v1/operator/unfinished-signups/${noPayment.id}/resolve`, {
        note: 'Refunded on the dashboard',
      });
      expect(resolved.status, resolved.raw).toBe(200);
      expect(
        resolved.body.data.find(
          (r: { subscription_id: string }) => r.subscription_id === noPayment.subscriptionId,
        ),
      ).toMatchObject({ state: 'done' });
      expect(
        (await op.post(`/v1/operator/unfinished-signups/${noPayment.id}/resolve`, {})).status,
      ).toBe(409);
      expect(
        (await op.post(`/v1/operator/unfinished-signups/${uuidv7()}/resolve`, {})).status,
      ).toBe(404);
    });

    it('a failed cancel gives the claim back for the next day', async () => {
      const due = await paidUnfinished(10);
      fake.failNext = { status: 503, count: 1 };
      const out = await app.get(UnfinishedSignupsSweep).run();
      fake.failNext = null;
      expect(out.map((o) => o.subscriptionId)).not.toContain(due.subscriptionId);
      const row = await ownerSql(
        'select abandoned_at, refund_status from identity.billing_subscription where id = $1',
        [due.id],
      );
      expect(row.rows[0]).toEqual({ abandoned_at: null, refund_status: null });
      const next = await app.get(UnfinishedSignupsSweep).run();
      expect(next.map((o) => o.subscriptionId)).toContain(due.subscriptionId);
    });
  },
);
