import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ControlPlaneMailer } from '../../src/billing/index.js';
import { auditRoles } from '../../src/db/maintenance.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import {
  type LifecycleJobDeps,
  mailLifecycleNotice,
  runOrganisationLifecycle,
} from '../../src/organisation-lifecycle/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { purgeTenant, RetentionRefusedError, tombstoneHash } from '../../src/retention/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode, sqlState } from '../support/db.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  startApp,
  type TenantFixture,
  withClient,
} from '../auth/support.js';
import { type OperatorClient, signedInOperator } from '../billing/support.js';

const DAY = 86_400_000;

/**
 * M6-TOPS-02 (ED-94): cancelling an organisation, its purge after the window, the legal hold. Against the real
 * database (direct and through PgBouncer):
 *  - Cancel organisation: refused like a suspension (sign-in and every request `403 tenant-inactive`), data kept,
 *    the Administrators mailed, audited; cancel twice and Reactivate of a cancelled organisation are `409`;
 *  - Undo cancel: back to the status before (active, or still suspended);
 *  - the daily `tenant.lifecycle` job: the last notice 7 days before, nothing purged before the window, the purge
 *    after it (rows, files, sign-in, directory) with the operator audit and a tombstone without personal data;
 *    idempotent; a late notice moves the purge day; a mail that could not be sent is tried again;
 *  - legal hold: nothing purged (neither by the job nor by `tenant:purge`) until it is lifted;
 *  - never an organisation that is not cancelled; the role grants are exactly as audited.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl || !env.retentionUrl)(
  `organisation lifecycle (M6-TOPS-02, ED-94; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let retention: TenancyService;
    let op: OperatorClient;
    const storage = new FakeStorageAdapter();
    const sent: OutgoingMail[] = [];
    let failMail = false;

    beforeAll(async () => {
      ({ app } = await startApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
      tenancy = newTenancy();
      retention = newTenancy(env.retentionUrl!, 2);
      const transport = app.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        if (failMail) throw new Error('smtp down');
        sent.push(mail);
        return { messageId: `m-${sent.length}` };
      });
      ({ op } = await signedInOperator(app, 'lifecycle'));
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      await retention?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    /** The daily job as the scheduler runs it, on a chosen day. */
    const runJob = (now: Date, notify?: LifecycleJobDeps['notify']) =>
      runOrganisationLifecycle({
        retention,
        storage,
        noticeDays: 7,
        now: () => now,
        notify:
          notify ??
          ((tenantId, at) =>
            mailLifecycleNotice(
              {
                tenancy,
                mailer: app.get(ControlPlaneMailer),
                supportEmail: 'support@example.test',
              },
              tenantId,
              'purge_soon',
              at,
            )),
      });

    const cancel = (t: TenantFixture, body: Record<string, unknown>) =>
      op.post(`/v1/operator/organisations/${t.tenantId}/cancel`, body);

    const mailsTo = (email: string) => sent.filter((m) => m.to === email);

    const directory = async (tenantId: string) =>
      (
        await withClient(env.migratorUrl!, (c) =>
          c.query<{ status: string }>(
            'select status from identity.tenant_directory where tenant_id = $1',
            [tenantId],
          ),
        )
      ).rows[0]?.status ?? null;

    const lifecycleRow = async (tenantId: string) =>
      (
        await withClient(env.migratorUrl!, (c) =>
          c.query(
            `select cancelled_at, purge_after, purge_notice_at, legal_hold
               from identity.tenant_lifecycle where tenant_id = $1`,
            [tenantId],
          ),
        )
      ).rows[0] as
        | {
            cancelled_at: Date;
            purge_after: Date;
            purge_notice_at: Date | null;
            legal_hold: boolean;
          }
        | undefined;

    const operatorAudit = async (tenantId: string) =>
      (
        await withClient(env.migratorUrl!, (c) =>
          c.query<{ action: string; outcome: string; subject: string | null }>(
            `select action, outcome, subject from identity.operator_audit
              where tenant_id = $1 order by at, id`,
            [tenantId],
          ),
        )
      ).rows;

    const categories = (t: TenantFixture) =>
      tenancy.withTenantTx({ tenantId: t.tenantId }, (trx) => trx.category.count());

    it('cancel: refused like a suspension, data kept, the Administrators mailed, audited; 409 twice and for Reactivate', async () => {
      const t = await createTenant(app, tenancy, 'lcCancel');
      const kept = await categories(t);
      expect(kept).toBeGreaterThan(0);
      // a reason is required
      expect((await cancel(t, {})).status).toBe(422);
      expect((await cancel(t, { reason: 'x', retention_days: 29 })).status).toBe(422);

      const before = Date.now();
      const res = await cancel(t, { reason: 'Customer closed the account' });
      expect(res.status, res.raw).toBe(200);
      expect(res.body.status).toBe('suspended');
      expect(res.body.legal_hold).toBeNull();
      expect(res.body.cancellation).toMatchObject({
        reason: 'Customer closed the account',
        purge_notice_sent_at: null,
      });
      const purgeAfter = Date.parse(res.body.cancellation.purge_after as string);
      expect(purgeAfter - before).toBeGreaterThanOrEqual(30 * DAY - 1000);
      expect(purgeAfter - before).toBeLessThan(30 * DAY + 60_000);

      // refused everywhere like a suspension
      const me = await t.admin.get('/v1/auth/me');
      expect(me.status).toBe(403);
      expect(me.body.code).toBe('tenant-inactive');
      const signIn = await new Client(app).login(t.adminEmail, t.adminPassword);
      expect(signIn.status).toBe(403);
      expect(signIn.body.code).toBe('tenant-inactive');
      // the data is kept
      expect(await categories(t)).toBe(kept);
      // the Administrator was mailed with the deletion day and how to get the data
      const mails = mailsTo(t.adminEmail);
      expect(mails).toHaveLength(1);
      expect(JSON.stringify(mails[0])).toContain('support@');

      expect((await cancel(t, { reason: 'again' })).status).toBe(409);
      const reactivate = await op.post(`/v1/operator/organisations/${t.tenantId}/reactivate`);
      expect(reactivate.status).toBe(409);
      expect(reactivate.body.detail).toMatch(/Undo cancel/);
      expect(
        (await operatorAudit(t.tenantId))
          .filter((a) => a.action === 'operator.organisation.cancel')
          .map((a) => a.outcome),
      ).toEqual(['succeeded', 'failed']);
    });

    it('undo cancel: back to active (or still suspended when it was suspended before); 409 when not cancelled', async () => {
      const t = await createTenant(app, tenancy, 'lcUndo');
      expect((await cancel(t, { reason: 'trial ended', retention_days: 30 })).status).toBe(200);
      const undone = await op.post(`/v1/operator/organisations/${t.tenantId}/undo-cancel`, {
        reason: 'customer came back',
      });
      expect(undone.status, undone.raw).toBe(200);
      expect(undone.body).toMatchObject({ status: 'active', cancellation: null });
      expect((await t.admin.get('/v1/auth/me')).status).toBe(200);
      expect((await op.post(`/v1/operator/organisations/${t.tenantId}/undo-cancel`)).status).toBe(
        409,
      );

      // suspended, then cancelled: Undo cancel leaves it suspended
      const s = await createTenant(app, tenancy, 'lcUndoSusp');
      expect((await op.post(`/v1/operator/organisations/${s.tenantId}/suspend`)).status).toBe(200);
      expect((await cancel(s, { reason: 'unpaid' })).status).toBe(200);
      const back = await op.post(`/v1/operator/organisations/${s.tenantId}/undo-cancel`);
      expect(back.status, back.raw).toBe(200);
      expect(back.body).toMatchObject({ status: 'suspended', cancellation: null });
      expect((await s.admin.get('/v1/auth/me')).status).toBe(403);
    });

    it('the daily job: the last notice, nothing purged before the window, the purge after it with a tombstone; idempotent; nothing of other organisations', async () => {
      const t = await createTenant(app, tenancy, 'lcPurge');
      const active = await createTenant(app, tenancy, 'lcActive');
      const suspendedOnly = await createTenant(app, tenancy, 'lcSuspOnly');
      expect(
        (await op.post(`/v1/operator/organisations/${suspendedOnly.tenantId}/suspend`)).status,
      ).toBe(200);
      const res = await cancel(t, { reason: 'closing', retention_days: 40 });
      expect(res.status, res.raw).toBe(200);
      const purgeAfter = new Date(res.body.cancellation.purge_after as string);
      const mailed = mailsTo(t.adminEmail).length;

      // more than 7 days before: nothing at all
      let run = await runJob(new Date(purgeAfter.getTime() - 8 * DAY));
      expect(run.noticed).not.toContain(t.slug);
      expect(run.purged).not.toContain(t.slug);
      expect((await lifecycleRow(t.tenantId))!.purge_notice_at).toBeNull();

      // 7 days before: the last notice, once
      const noticeDay = new Date(purgeAfter.getTime() - 7 * DAY);
      run = await runJob(noticeDay);
      expect(run.noticed).toContain(t.slug);
      expect(run.purged).not.toContain(t.slug);
      expect(mailsTo(t.adminEmail)).toHaveLength(mailed + 1);
      const row = (await lifecycleRow(t.tenantId))!;
      expect(row.purge_notice_at).not.toBeNull();
      expect(row.purge_after.getTime()).toBe(purgeAfter.getTime());
      run = await runJob(noticeDay);
      expect(run.noticed).not.toContain(t.slug);
      expect(mailsTo(t.adminEmail)).toHaveLength(mailed + 1);
      const shown = await op.get(`/v1/operator/organisations?q=${t.slug}`);
      expect(shown.body.data[0].cancellation.purge_notice_sent_at).not.toBeNull();

      // one minute before the window ends: still nothing purged
      run = await runJob(new Date(purgeAfter.getTime() - 60_000));
      expect(run.purged).not.toContain(t.slug);
      expect(await categories(t)).toBeGreaterThan(0);

      // after it: purged, audited, a tombstone without personal data
      run = await runJob(new Date(purgeAfter.getTime() + 60_000));
      expect(run.purged).toContain(t.slug);
      expect(run.failed.filter((f) => f.slug === t.slug)).toEqual([]);
      expect(await directory(t.tenantId)).toBeNull();
      expect(await lifecycleRow(t.tenantId)).toBeUndefined();
      expect(await categories(t)).toBe(0);
      expect((await new Client(app).login(t.adminEmail, t.adminPassword)).status).toBe(401);
      const audit = await operatorAudit(t.tenantId);
      expect(audit).toContainEqual({
        action: 'operator.organisation.purge_notice',
        outcome: 'succeeded',
        subject: 'scheduler',
      });
      expect(audit).toContainEqual({
        action: 'operator.organisation.purged',
        outcome: 'succeeded',
        subject: 'scheduler',
      });
      const tomb = await withClient(env.migratorUrl!, (c) =>
        c.query('select * from identity.tenant_tombstone where tenant_id = $1', [t.tenantId]),
      );
      expect(tomb.rows).toHaveLength(1);
      expect(tomb.rows[0]).toMatchObject({
        slug_sha256: tombstoneHash(t.slug),
        name_sha256: tombstoneHash(t.name),
        purged_by: 'scheduler',
      });
      expect(Number(tomb.rows[0].rows_deleted)).toBeGreaterThan(0);
      // no name, slug or email anywhere in the tombstone
      const text = JSON.stringify(tomb.rows[0]);
      for (const personal of [t.slug, t.name, t.adminEmail]) expect(text).not.toContain(personal);

      // idempotent: the next run finds nothing of it
      run = await runJob(new Date(purgeAfter.getTime() + 2 * DAY));
      expect(run.purged).not.toContain(t.slug);
      expect(run.failed.filter((f) => f.slug === t.slug)).toEqual([]);

      // never an organisation that is not cancelled, however late
      run = await runJob(new Date(Date.now() + 400 * DAY));
      expect(run.purged).not.toContain(active.slug);
      expect(run.purged).not.toContain(suspendedOnly.slug);
      expect(await directory(active.tenantId)).toBe('active');
      expect(await directory(suspendedOnly.tenantId)).toBe('suspended');
      expect(await categories(active)).toBeGreaterThan(0);
    });

    it('a late notice moves the purge day: never less notice than promised; an unsent mail is tried again', async () => {
      const t = await createTenant(app, tenancy, 'lcLate');
      const res = await cancel(t, { reason: 'closing', retention_days: 30 });
      const purgeAfter = new Date(res.body.cancellation.purge_after as string);
      // the scheduler was down: the first run is two days after the purge day, and the mail fails
      const late = new Date(purgeAfter.getTime() + 2 * DAY);
      failMail = true;
      let run: Awaited<ReturnType<typeof runJob>>;
      try {
        run = await runJob(late);
      } finally {
        failMail = false;
      }
      expect(run.noticed).not.toContain(t.slug);
      expect(run.purged).not.toContain(t.slug);
      expect(run.failed.map((f) => f.slug)).toContain(t.slug);
      expect((await lifecycleRow(t.tenantId))!.purge_notice_at).toBeNull();
      expect(await directory(t.tenantId)).toBe('suspended');

      // the next run mails it, and the purge moves to 7 days after the notice
      run = await runJob(late);
      expect(run.noticed).toContain(t.slug);
      expect(run.purged).not.toContain(t.slug);
      const moved = (await lifecycleRow(t.tenantId))!.purge_after;
      expect(moved.getTime()).toBe(late.getTime() + 7 * DAY);
      run = await runJob(new Date(moved.getTime() - 60_000));
      expect(run.purged).not.toContain(t.slug);
      run = await runJob(new Date(moved.getTime() + 60_000));
      expect(run.purged).toContain(t.slug);
    });

    it('legal hold: nothing purged, neither by the job nor by tenant:purge, until it is lifted', async () => {
      const t = await createTenant(app, tenancy, 'lcHold');
      expect(
        (
          await op.request('PUT', `/v1/operator/organisations/${t.tenantId}/legal-hold`, {
            hold: true,
          })
        ).status,
      ).toBe(422);
      const held = await op.put(`/v1/operator/organisations/${t.tenantId}/legal-hold`, {
        hold: true,
        reason: 'Litigation',
      });
      expect(held.status, held.raw).toBe(200);
      expect(held.body.legal_hold).toMatchObject({ reason: 'Litigation' });
      const res = await cancel(t, { reason: 'closing', retention_days: 30 });
      expect(res.status, res.raw).toBe(200);
      const purgeAfter = new Date(res.body.cancellation.purge_after as string);

      let run = await runJob(new Date(purgeAfter.getTime() + 30 * DAY));
      expect(run.noticed).not.toContain(t.slug);
      expect(run.purged).not.toContain(t.slug);
      await expect(
        purgeTenant(
          { retention, storage },
          { slug: t.slug, confirm: t.slug, actor: { subject: 'e2e' } },
        ),
      ).rejects.toBeInstanceOf(RetentionRefusedError);
      expect(await directory(t.tenantId)).toBe('suspended');
      expect(await categories(t)).toBeGreaterThan(0);

      const lifted = await op.put(`/v1/operator/organisations/${t.tenantId}/legal-hold`, {
        hold: false,
      });
      expect(lifted.status, lifted.raw).toBe(200);
      expect(lifted.body.legal_hold).toBeNull();
      const day = new Date(purgeAfter.getTime() + 30 * DAY);
      run = await runJob(day);
      expect(run.noticed).toContain(t.slug);
      run = await runJob(new Date(day.getTime() + 7 * DAY + 60_000));
      expect(run.purged).toContain(t.slug);
      expect(
        (await operatorAudit(t.tenantId)).filter(
          (a) => a.action === 'operator.organisation.legal_hold',
        ),
      ).toHaveLength(2);
    });

    it('the roles: the runtime role reads only the hold flag, the operator role cannot delete, the role audit is clean', async () => {
      const t = await createTenant(app, tenancy, 'lcRoles');
      expect((await cancel(t, { reason: 'roles' })).status).toBe(200);
      await withClient(env.databaseUrl!, async (c) => {
        expect(
          (
            await c.query('select legal_hold from identity.tenant_lifecycle where tenant_id = $1', [
              t.tenantId,
            ])
          ).rowCount,
        ).toBe(1);
        expect(await sqlState(c.query('select cancel_reason from identity.tenant_lifecycle'))).toBe(
          '42501',
        );
        expect(await sqlState(c.query('select count(*) from identity.tenant_tombstone'))).toBe(
          '42501',
        );
      });
      await withClient(env.operatorUrl!, async (c) => {
        expect(await sqlState(c.query('delete from identity.tenant_lifecycle'))).toBe('42501');
        expect(await sqlState(c.query('select count(*) from identity.tenant_tombstone'))).toBe(
          '42501',
        );
      });
      await withClient(env.retentionUrl!, async (c) => {
        expect(
          await sqlState(c.query('update identity.tenant_lifecycle set legal_hold = false')),
        ).toBe('42501');
        expect(await sqlState(c.query('delete from identity.tenant_tombstone'))).toBe('42501');
      });
      await withClient(env.migratorUrl!, async (c) => {
        expect(await auditRoles(c)).toEqual([]);
      });
    });
  },
);
