import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureReviewTenant } from '../../src/app-review/index.js';
import { PasswordService } from '../../src/auth/index.js';
import { auditRoles } from '../../src/db/maintenance.js';
import { IdentityDb } from '../../src/identity/index.js';
import { JobHandlerRegistry, type SystemJobHandler } from '../../src/jobs/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import {
  ensureSalesTenant,
  runSalesDemoReset,
  SALES_DEMO_RESET_JOB,
  type SalesDemoDeps,
} from '../../src/sales-demo/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  startApp,
  type TenantFixture,
  withClient,
} from '../auth/support.js';
import { type OperatorClient, signedInOperator } from '../billing/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { jobsSchema, mode } from '../support/db.js';
import { testPorts } from '../support/test-ports.js';
import { ownerTenantSql } from '../lifecycle/support.js';

const RUNNING = 'A reset of this organisation is already running.';

/**
 * ED-110: the operator console queues the reset of the sales demo organisation and the scheduler runs it. Only the
 * organisation marked as the sales demo is ever reset; one reset at a time; both sides are in the operator audit log.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl || !env.retentionUrl)(
  `sales demo reset from the operator console (ED-110; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let retention: TenancyService;
    let op: OperatorClient;
    let operatorId: string;
    let ordinary: TenantFixture;
    let salesId: string;
    let reviewId: string;
    let freshAssets: number;
    let deps: SalesDemoDeps;
    const slug = `sdo-${randomBytes(4).toString('hex')}`;
    const reviewSlug = `rvo-${randomBytes(4).toString('hex')}`;

    const url = (id: string) => `/v1/operator/organisations/${id}/demo-reset`;
    const jobsFor = (id: string) =>
      testPorts.jobs.jobs.filter(
        (j) => j.name === SALES_DEMO_RESET_JOB && j.payload.organisationId === id,
      );
    const runLastJob = (id: string) =>
      runSalesDemoReset(
        deps,
        jobsFor(id).at(-1)!.payload as unknown as Parameters<typeof runSalesDemoReset>[1],
      );
    const auditRows = async (id: string) =>
      (
        await ownerSql(
          `select action, outcome, operator_id::text as operator_id, tenant_id::text as tenant_id, detail
             from identity.operator_audit
            where tenant_id = $1 and action like 'operator.organisation.demo_reset%' order by at, id`,
          [id],
        )
      ).rows as Array<{
        action: string;
        outcome: string;
        operator_id: string | null;
        tenant_id: string;
        detail: Record<string, unknown>;
      }>;
    const counts = async (id: string) =>
      (
        await ownerTenantSql(
          id,
          `select (select count(*) from app.asset)::int as assets,
                  (select count(*) from app.user_account)::int as users,
                  (select count(*) from app.status_label)::int as status_labels,
                  (select count(*) from app.location)::int as locations`,
        )
      ).rows[0];

    beforeAll(async () => {
      ({ app } = await startApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
      tenancy = newTenancy();
      retention = newTenancy(env.retentionUrl!, 2);
      const passwords = app.get(PasswordService, { strict: false });
      const identity = app.get(IdentityDb, { strict: false });
      deps = {
        tenancy,
        retention,
        identity,
        storage: new FakeStorageAdapter(),
        secretBox: testPorts.secretBox,
      };
      const hashPassword = (p: string) => passwords.hash(p);
      const sales = await ensureSalesTenant(
        { ...deps, hashPassword },
        { slug, email: `owner@${slug}.example` },
      );
      salesId = sales.tenantId;
      freshAssets = sales.written.assets;
      const review = await ensureReviewTenant(
        { ...deps, identity, hashPassword },
        { slug: reviewSlug, email: `reviewer@${reviewSlug}.example` },
      );
      reviewId = review.tenantId;
      ordinary = await createTenant(app, tenancy, 'sdplain');
      const signed = await signedInOperator(app, 'demoreset');
      op = signed.op;
      operatorId = (
        await ownerSql(`select id::text as id from identity.operator_account where email = $1`, [
          signed.creds.email,
        ])
      ).rows[0].id;
    }, 300_000);

    afterAll(async () => {
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      await retention?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it('queues one ids-only job, says running, and succeeded with what was written once it ran', async () => {
      expect((await op.get(url(salesId))).body).toEqual({
        state: 'none',
        requested_at: null,
        finished_at: null,
        written: null,
        reason: null,
      });
      const enqueue = vi.spyOn(testPorts.jobs, 'enqueue');
      const res = await op.post(url(salesId));
      expect(res.status, res.raw).toBe(202);
      expect(res.body).toMatchObject({ state: 'running', finished_at: null, written: null });
      expect(res.body.requested_at).toEqual(expect.any(String));
      expect(jobsFor(salesId)).toHaveLength(1);
      expect(jobsFor(salesId)[0]!.payload).toEqual({
        organisationId: salesId,
        requestId: expect.any(String),
        operatorId,
      });
      expect(enqueue.mock.calls.at(-1)![2]).toEqual({ singletonKey: salesId });
      enqueue.mockRestore();
      const running = await op.get(url(salesId));
      expect(running.headers['cache-control']).toBe('no-store');
      expect(running.body.state).toBe('running');

      const run = await runLastJob(salesId);
      expect(run.outcome).toBe('succeeded');
      const done = await op.get(url(salesId));
      expect(done.body).toMatchObject({ state: 'succeeded', reason: null });
      expect(done.body.written.assets).toBe(freshAssets);
      expect(done.body.written.assets).toBe(210);
      expect(done.body.finished_at).toEqual(expect.any(String));

      const rows = await auditRows(salesId);
      expect(rows.map((r) => [r.action, r.outcome, r.operator_id, r.tenant_id])).toEqual([
        ['operator.organisation.demo_reset_requested', 'succeeded', operatorId, salesId],
        ['operator.organisation.demo_reset', 'succeeded', operatorId, salesId],
      ]);
      expect(rows[1]!.detail).toMatchObject({
        request_id: rows[0]!.detail.request_id,
        written: done.body.written,
        attempts: 1,
        deleted_total: expect.any(Number),
      });
    }, 180_000);

    it('one reset at a time; a request without a result stops counting after 15 minutes', async () => {
      const before = jobsFor(salesId).length;
      const both = await Promise.all([op.post(url(salesId)), op.post(url(salesId))]);
      expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
      expect(both.find((r) => r.status === 409)!.body.detail).toBe(RUNNING);
      expect(jobsFor(salesId)).toHaveLength(before + 1);
      await runLastJob(salesId);

      expect((await op.post(url(salesId))).status).toBe(202);
      await ownerSql(
        `update identity.operator_audit set at = now() - interval '16 minutes'
          where tenant_id = $1 and action = 'operator.organisation.demo_reset_requested'
            and detail ->> 'request_id' = $2`,
        [salesId, jobsFor(salesId).at(-1)!.payload.requestId],
      );
      // the older, finished requests must not be newer than the backdated one
      await ownerSql(
        `update identity.operator_audit set at = at - interval '1 hour'
          where tenant_id = $1 and action like 'operator.organisation.demo_reset%'
            and detail ->> 'request_id' is distinct from $2`,
        [salesId, jobsFor(salesId).at(-1)!.payload.requestId],
      );
      const stale = await op.get(url(salesId));
      expect(stale.body).toMatchObject({
        state: 'failed',
        finished_at: null,
        written: null,
        reason:
          'The reset did not finish (is the scheduler running?). Press Reset demo data again.',
      });
      const again = await op.post(url(salesId));
      expect(again.status, again.raw).toBe(202);
      await runLastJob(salesId);
      expect((await op.get(url(salesId))).body.state).toBe('succeeded');
    }, 300_000);

    it('keeps no request when the job cannot be queued', async () => {
      const rows = async () =>
        (await auditRows(salesId)).filter((r) => r.outcome === 'succeeded').length;
      const before = await rows();
      const enqueue = vi.spyOn(testPorts.jobs, 'enqueue').mockResolvedValueOnce(null);
      const taken = await op.post(url(salesId));
      expect(taken.status).toBe(409);
      expect(taken.body.detail).toBe(RUNNING);
      enqueue.mockRejectedValueOnce(new Error('queue down'));
      const down = await op.post(url(salesId));
      expect(down.status, down.raw).toBe(503);
      expect(down.body).toMatchObject({
        code: 'unavailable',
        detail: 'The reset could not be queued. Try again in a moment.',
      });
      enqueue.mockRestore();
      expect(await rows()).toBe(before);
      expect((await op.get(url(salesId))).body.state).toBe('succeeded');
    });

    it('says a stale request still waits when its job was never taken', async () => {
      expect((await op.post(url(salesId))).status).toBe(202);
      const requestId = jobsFor(salesId).at(-1)!.payload.requestId;
      // older than the stale window, and still newer than every finished request
      await ownerSql(
        `update identity.operator_audit set at = at - interval '2 hours'
          where tenant_id = $1 and action like 'operator.organisation.demo_reset%'
            and detail ->> 'request_id' is distinct from $2`,
        [salesId, requestId],
      );
      await ownerSql(
        `update identity.operator_audit set at = now() - interval '16 minutes'
          where tenant_id = $1 and detail ->> 'request_id' = $2`,
        [salesId, requestId],
      );
      const enqueue = vi.spyOn(testPorts.jobs, 'enqueue').mockResolvedValueOnce(null);
      const res = await op.post(url(salesId));
      enqueue.mockRestore();
      expect(res.status, res.raw).toBe(409);
      expect(res.body.detail).toBe('A reset is still waiting for the scheduler.');
      expect((await op.get(url(salesId))).body.state).toBe('failed');
      await runLastJob(salesId);
    }, 180_000);

    it('records why a reset could not run on a scheduler without the retention connection', async () => {
      expect((await op.post(url(salesId))).status).toBe(202);
      const handler = app.get(JobHandlerRegistry, { strict: false }).get(SALES_DEMO_RESET_JOB)!
        .handle as SystemJobHandler;
      await handler(jobsFor(salesId).at(-1)!.payload as never, {
        jobId: randomUUID(),
        queue: SALES_DEMO_RESET_JOB,
        retryCount: 0,
        logger: pino({ level: 'silent' }),
      });
      expect((await op.get(url(salesId))).body).toMatchObject({
        state: 'failed',
        written: null,
        reason: 'The scheduler has no RETENTION_DATABASE_URL: nothing was reset.',
      });
    });

    it('refuses every other organisation, and the job itself refuses one too', async () => {
      const plain = await counts(ordinary.tenantId);
      for (const [id, orgSlug] of [
        [ordinary.tenantId, ordinary.slug],
        [reviewId, reviewSlug],
      ] as const) {
        const res = await op.post(url(id));
        expect(res.status, res.raw).toBe(409);
        expect(res.body.detail).toBe(
          `${orgSlug} is not the sales demo organisation: nothing was reset.`,
        );
        expect(jobsFor(id)).toHaveLength(0);
        expect((await auditRows(id)).map((r) => [r.action, r.outcome, r.operator_id])).toEqual([
          ['operator.organisation.demo_reset_requested', 'failed', operatorId],
        ]);
        expect((await op.get(url(id))).body.state).toBe('none');
      }
      const unknown = randomUUID();
      expect((await op.post(url(unknown))).status).toBe(404);
      expect((await op.get(url(unknown))).status).toBe(404);
      expect(jobsFor(unknown)).toHaveLength(0);
      expect((await auditRows(unknown)).map((r) => r.outcome)).toEqual(['failed']);

      const run = await runSalesDemoReset(deps, {
        organisationId: ordinary.tenantId,
        requestId: randomUUID(),
        operatorId,
      });
      expect(run.outcome).toBe('failed');
      expect(run.reason).toContain('is not the sales demo organisation');
      expect((await auditRows(ordinary.tenantId)).at(-1)).toMatchObject({
        action: 'operator.organisation.demo_reset',
        outcome: 'failed',
        detail: { reason: run.reason },
      });
      expect(await counts(ordinary.tenantId)).toEqual(plain);
    });

    it('names only the error class when a reset breaks', async () => {
      const warned: string[] = [];
      const run = await runSalesDemoReset(
        {
          ...deps,
          warn: (m) => warned.push(m),
          beforeRefill: async () => {
            throw new TypeError(`not-for-the-console ${randomUUID()}`);
          },
        },
        { organisationId: salesId, requestId: randomUUID(), operatorId },
      );
      expect(run).toEqual({
        outcome: 'failed',
        reason: 'The reset failed: TypeError. Press Reset demo data again.',
      });
      expect(warned.at(-1)).toBe('sales demo reset failed: TypeError');
      expect(
        (
          await runSalesDemoReset(deps, {
            organisationId: salesId,
            requestId: randomUUID(),
            operatorId,
          })
        ).outcome,
      ).toBe('succeeded');
    }, 180_000);

    it('is for operators only, with the CSRF token', async () => {
      const web = new Client(app);
      expect((await web.login(ordinary.adminEmail, ordinary.adminPassword)).status).toBe(200);
      expect((await web.get(url(salesId))).status).toBe(401);
      expect((await web.post(url(salesId))).status).toBe(401);
      const before = jobsFor(salesId).length;
      const csrf = op.csrf;
      op.csrf = undefined;
      try {
        expect((await op.post(url(salesId))).status).toBe(403);
      } finally {
        op.csrf = csrf;
      }
      expect(jobsFor(salesId)).toHaveLength(before);
    });

    it('shows which organisation is a demo in the organisation list', async () => {
      for (const [orgSlug, demo] of [
        [slug, 'sales_demo'],
        [reviewSlug, 'app_review'],
        [ordinary.slug, null],
      ] as const) {
        const res = await op.get(`/v1/operator/organisations?q=${orgSlug}`);
        expect(res.status, res.raw).toBe(200);
        expect(res.body.data.map((o: { demo: unknown }) => o.demo)).toEqual([demo]);
      }
    });

    it('the queue keeps one waiting and one running job per organisation, and the role grants are as audited', async () => {
      const queue = await ownerSql(`select policy from ${jobsSchema}.queue where name = $1`, [
        SALES_DEMO_RESET_JOB,
      ]);
      expect(queue.rows[0].policy).toBe('stately');
      await withClient(env.migratorUrl!, async (c) => {
        expect(await auditRoles(c)).toEqual([]);
      });
    });
  },
);
