import 'reflect-metadata';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import {
  BillingEngine,
  fakeProviderControl,
  UnfinishedSignupsSweep,
} from '../../src/billing/index.js';
import { loadConfig } from '../../src/config/env.js';
import { IdentityDb } from '../../src/identity/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { JobHandlerRegistry, type SystemJobHandler } from '../../src/jobs/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { createTenant, dbEnabled, env, newTenancy, ownerSql, startApp } from '../auth/support.js';
import { jobsSchema, mode } from '../support/db.js';
import { TestPortsModule } from '../support/test-ports.js';

const HOUR = 3_600_000;

/**
 * AUDIT B.139: the scheduler's billing jobs run IN THE SCHEDULER ROLE. The other billing suites run the engine in an
 * api process, which hid that `billing.renewals` and `billing.unfinished-signups` had no sign-in pool where they really
 * run (every run failed with "the identity pool is not configured on this process"). Here the process is built with
 * APP_ROLE=scheduler and the registered job handlers are called, as pg-boss calls them. Only the clock and the scope
 * (this suite's own subscription; other suites share the database) are set from outside.
 */
describe.skipIf(!dbEnabled)(`billing jobs in the scheduler role (B.139; ${mode})`, () => {
  let api: NestFastifyApplication;
  let scheduler: INestApplicationContext;
  let tenancy: TenancyService;

  beforeAll(async () => {
    ({ app: api } = await startApp({ BILLING_SUPPLIER_STATE_CODE: '19' }));
    tenancy = newTenancy();
    const config = loadConfig({
      NODE_ENV: 'test',
      APP_ROLE: 'scheduler',
      DATABASE_URL: env.databaseUrl!,
      IDENTITY_DATABASE_URL: env.identityUrl!,
      MAINTENANCE_DATABASE_URL: env.migratorUrl!,
      BILLING_SUPPLIER_STATE_CODE: '19',
      LOG_LEVEL: 'silent',
      WEB_BASE_URL: 'http://web.test',
      JOBS_SCHEMA: jobsSchema,
      USAGE_RECORDING: 'false',
      FILES_LOCAL_DIR: join(tmpdir(), 'at-api-e2e-files'),
    });
    scheduler = await NestFactory.createApplicationContext(
      AppModule.register(config, [TestPortsModule]),
      { logger: false },
    );
  });

  afterAll(async () => {
    await scheduler?.close();
    await api?.close();
    await tenancy?.onModuleDestroy();
  });

  beforeEach(() => {
    fakeProviderControl.charge = 'paid';
    fakeProviderControl.refund = 'processed';
  });
  afterEach(() => void vi.restoreAllMocks());

  /** Calls the handler registered for the queue in the scheduler process, as the job worker does. */
  async function runJob(queue: string): Promise<void> {
    const handler = scheduler
      .get(JobHandlerRegistry)
      .forRunner('scheduler')
      .find((h) => h.queue === queue);
    expect(handler, `${queue} is registered for the scheduler`).toBeDefined();
    await (handler!.handle as SystemJobHandler)(
      {},
      { jobId: uuidv7(), queue, retryCount: 0, logger: pino({ level: 'silent' }) },
    );
  }

  it('has the sign-in pool, and it answers', async () => {
    const identity = scheduler.get(IdentityDb);
    expect(identity.enabled).toBe(true);
    await identity.ping();
  });

  it('billing.renewals charges a renewal that is due and moves the period on', async () => {
    const t = await createTenant(api, tenancy, 'sched-renew', { plan: 'free' });
    const paid = await t.admin.post('/v1/plan/checkout', { plan: 'starter', interval: 'monthly' });
    expect(paid.status, paid.raw).toBe(200);
    const subscription = async () =>
      (
        await ownerSql(
          `select id::text as id, status, current_period_start, current_period_end
             from identity.plan_subscription where tenant_id = $1`,
          [t.tenantId],
        )
      ).rows[0];
    const before = await subscription();
    const end: Date = before.current_period_end;

    const engine = scheduler.get(BillingEngine);
    const real = engine.runRenewals.bind(engine);
    const run = vi
      .spyOn(engine, 'runRenewals')
      .mockImplementation(() =>
        real(new Date(end.getTime() - 47 * HOUR), { only: [before.id as string] }),
      );
    await runJob('billing.renewals');

    expect(run).toHaveBeenCalledTimes(1);
    expect(await run.mock.results[0]!.value).toMatchObject({ charged: 1 });
    const after = await subscription();
    expect(after.status).toBe('active');
    expect(after.current_period_start.getTime()).toBe(end.getTime());
    const invoices = await ownerSql(
      `select kind from identity.billing_invoice where tenant_id = $1`,
      [t.tenantId],
    );
    expect(invoices.rows).toHaveLength(2);
  });

  it('billing.unfinished-signups refunds a sign-up that was paid and never finished', async () => {
    const signupId = uuidv7();
    const email = `sched-unfinished-${signupId.slice(-8)}@example.org`;
    await ownerSql(
      `insert into identity.signup_request (id, email, display_name, organisation_name, password_hash, status,
                                           plan_key, expires_at, verified_at, created_at)
       values ($1, $2, 'Una Finished', 'Never made', 'not-a-real-hash', 'pending', 'starter',
               now() + interval '1 day', now() - interval '9 days', now() - interval '9 days')`,
      [signupId, email],
    );
    const started = await api.get(BillingEngine).startCheckout({
      owner: { kind: 'signup', signupId },
      plan: 'starter',
      interval: 'monthly',
      payer: { name: 'Una Finished', email },
      customerName: 'Never made',
      createdBy: 'signup',
    });
    if (started.status !== 'paid') throw new Error(`the fake provider answered ${started.status}`);
    const subId = started.subscription.id;
    await ownerSql(
      `update identity.plan_subscription set activated_at = now() - interval '8 days' where id = $1`,
      [subId],
    );

    const sweep = scheduler.get(UnfinishedSignupsSweep);
    const real = sweep.run.bind(sweep);
    const run = vi
      .spyOn(sweep, 'run')
      .mockImplementation(() => real(new Date(), { only: [subId] }));
    await runJob('billing.unfinished-signups');

    expect(await run.mock.results[0]!.value).toMatchObject([{ refund: 'refunded' }]);
    const documents = await ownerSql(
      `select kind from identity.billing_invoice where subscription_id = $1 order by created_at`,
      [subId],
    );
    expect(documents.rows.map((r) => r.kind)).toEqual(['invoice', 'credit_note']);
  });
});
