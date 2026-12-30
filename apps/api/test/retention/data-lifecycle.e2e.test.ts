import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ControlPlaneService } from '../../src/control-plane/index.js';
import { PRODUCERS, Scheduler } from '../../src/jobs/scheduler.js';
import { JobHandlerRegistry } from '../../src/jobs/registry.js';
import { JobWorker } from '../../src/jobs/worker.js';
import { runOrganisationLifecycle } from '../../src/organisation-lifecycle/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { eraseDueAccounts, eraseRequestedPeople } from '../../src/retention/index.js';
import { newObjectKey } from '../../src/storage/keys.js';
import { TenancyService } from '../../src/tenancy/index.js';
import {
  createTenant,
  createUser,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  type TenantFixture,
  testPorts,
} from '../auth/support.js';
import { newPerson } from '../lifecycle/support.js';
import { dbEnabled, env, mode, withClient } from '../support/db.js';

const DAY = 86_400_000;
const silent = pino({ level: 'silent' });

/** Storage whose delete fails for the keys of one organisation (its bucket is broken). */
class BrokenFor extends FakeStorageAdapter {
  constructor(private readonly tenantId: string) {
    super();
  }
  override async delete(key: string): Promise<void> {
    if (key.includes(this.tenantId)) throw new Error('storage is down for this organisation');
    await super.delete(key);
  }
}

/**
 * Deep audit 2026-12-30 (AUDIT B.162), against the real database: export files expire in a suspended organisation too;
 * one failing erasure or organisation does not stop the others; a cancelled organisation is kept 30 days.
 */
describe.skipIf(!dbEnabled || !env.retentionUrl || !env.adminUrl)(
  `data lifecycle (B.162; ${mode})`,
  () => {
    const tenancy = newTenancy();
    const retention = newTenancy(env.retentionUrl!, 3);
    const actor = { subject: 'e2e' };
    let app: NestFastifyApplication;

    beforeAll(async () => {
      ({ app } = await startApp());
    });
    afterAll(async () => {
      await app?.close();
      await tenancy.onModuleDestroy();
      await retention.onModuleDestroy();
    });

    const exportFile = async (t: TenantFixture, table: 'export_job' | 'data_export') => {
      const res = await t.admin.post(
        table === 'export_job' ? '/v1/exports' : '/v1/data-exports',
        table === 'export_job' ? { resource: 'locations' } : {},
      );
      expect(res.status, res.raw).toBe(202);
      const key = newObjectKey(t.tenantId);
      testPorts.storage.putObject(key, 'personal data');
      await ownerTenantSql(
        t.tenantId,
        `update app.${table}
            set status = 'succeeded', storage_key = $2, filename = 'export', size_bytes = 13,
                completed_at = now(), expires_at = now() - interval '1 minute'
          where id = $1`,
        [res.body.id, key],
      );
      return { id: res.body.id as string, key };
    };

    it('export files expire in a suspended organisation like in an active one', async () => {
      const t = await createTenant(app, tenancy, 'dlSusp');
      const files = [
        { table: 'export_job' as const, file: await exportFile(t, 'export_job') },
        { table: 'data_export' as const, file: await exportFile(t, 'data_export') },
      ];
      const controlPlane = app.get(ControlPlaneService, { strict: false });
      await controlPlane.setTenantStatus(t.tenantId, 'suspended');

      // the scheduler's fan-out, then the worker, as in production
      const queued: Array<{ queue: string; data: Record<string, unknown> }> = [];
      const scheduler = new Scheduler({
        queue: {
          enqueue: async (queue: string, data: Record<string, unknown>) => {
            if (data.tenantId === t.tenantId) queued.push({ queue, data });
            return randomUUID();
          },
        } as never,
        controlPlane,
        logger: silent,
        producers: PRODUCERS.filter((p) => ['export.sweep', 'data_export.sweep'].includes(p.queue)),
      });
      await scheduler.tick();
      expect(queued.map((q) => q.queue).sort()).toEqual(['data_export.sweep', 'export.sweep']);
      const registry = app.get(JobHandlerRegistry, { strict: false });
      const worker = new JobWorker(
        {
          boss: {} as never,
          tenancy: app.get(TenancyService, { strict: false }),
          controlPlane,
          registry,
          logger: silent,
        },
        { runner: 'worker', pollingIntervalSeconds: 1, localConcurrency: 1, tenantConcurrency: 1 },
      );
      for (const q of queued) {
        await worker.run(registry.get(q.queue)!, {
          id: randomUUID(),
          name: q.queue,
          data: q.data,
          retryCount: 0,
        } as never);
      }

      for (const { table, file } of files) {
        expect(testPorts.storage.objects.has(file.key), table).toBe(false);
        const [row] = (
          await ownerTenantSql(
            t.tenantId,
            `select status, storage_key from app.${table} where id = $1`,
            [file.id],
          )
        ).rows;
        expect(row, table).toEqual({ status: 'expired', storage_key: null });
      }
    });

    /** A full data export archive: every erasure of the organisation deletes it from storage. */
    const archive = async (t: TenantFixture) => {
      await exportFile(t, 'data_export');
    };

    it('one deleted account that cannot be erased does not stop the next one', async () => {
      const broken = await createTenant(app, tenancy, 'dlBroken');
      const fine = await createTenant(app, tenancy, 'dlFine');
      const users = [];
      for (const [t, age] of [
        [broken, '2 hours'],
        [fine, '1 hour'],
      ] as const) {
        const u = await createUser(app, t, 'viewer', 'leaving');
        const asked = await u.client.post('/v1/auth/me/deletion', { password: u.password });
        expect(asked.status, asked.raw).toBe(202);
        await ownerSql(
          `update identity.account_deletion set erase_after = now() - $3::interval
            where tenant_id = $1 and user_id = $2`,
          [t.tenantId, u.id, age],
        );
        users.push(u);
      }
      await archive(broken);

      const run = await eraseDueAccounts(
        { retention, storage: new BrokenFor(broken.tenantId) },
        actor,
      );
      expect(run.erased.map((e) => e.userId)).toContain(users[1]!.id);
      expect(run.erased.map((e) => e.userId)).not.toContain(users[0]!.id);
      expect(run.failed.map((f) => f.reason)).toContain('storage is down for this organisation');

      // tried again on the next run
      const again = await eraseDueAccounts({ retention, storage: testPorts.storage }, actor);
      expect(again.erased.map((e) => e.userId)).toContain(users[0]!.id);
    });

    it('one requested person erasure that fails does not stop the others', async () => {
      const broken = await createTenant(app, tenancy, 'dlReqBroken');
      const fine = await createTenant(app, tenancy, 'dlReqFine');
      const people: string[] = [];
      for (const t of [broken, fine]) {
        const person = await newPerson(t.admin, { display_name: 'Leaver' });
        const asked = await t.admin.post(`/v1/people/${person.id}/erase`);
        expect(asked.status, asked.raw).toBe(202);
        people.push(person.id);
      }
      await archive(broken);

      const run = await eraseRequestedPeople(
        { retention, storage: new BrokenFor(broken.tenantId) },
        actor,
      );
      expect(run.erased.map((e) => e.personId)).toContain(people[1]);
      expect(run.erased.map((e) => e.personId)).not.toContain(people[0]);
      expect(run.failed.map((f) => f.reason)).toContain('storage is down for this organisation');

      const again = await eraseRequestedPeople(
        { retention, storage: testPorts.storage },
        actor,
        broken.tenantId,
      );
      expect(again.erased.map((e) => e.personId)).toEqual([people[0]]);
    });

    /** A cancellation as it could be made before this release: a purge day earlier than 30 days. */
    const cancelledWithShortWindow = async (t: TenantFixture, cancelledAt: Date) => {
      await app
        .get(ControlPlaneService, { strict: false })
        .setTenantStatus(t.tenantId, 'suspended');
      await ownerSql(
        `insert into identity.tenant_lifecycle
           (tenant_id, cancelled_at, purge_after, cancelled_from, cancel_reason)
         values ($1, $2, $3, 'active', 'e2e')
         on conflict (tenant_id) do update
           set cancelled_at = excluded.cancelled_at, purge_after = excluded.purge_after,
               cancelled_from = 'active', cancel_reason = 'e2e'`,
        [t.tenantId, cancelledAt, new Date(cancelledAt.getTime() + 7 * DAY)],
      );
    };
    const runLifecycle = (now: Date) =>
      runOrganisationLifecycle({
        retention,
        storage: testPorts.storage,
        noticeDays: 7,
        now: () => now,
        notify: async () => ({ recipients: 1, sent: 1 }),
      });

    it('a cancelled organisation is kept 30 days even when its stored purge day is earlier', async () => {
      const t = await createTenant(app, tenancy, 'dlShort');
      const cancelledAt = new Date();
      await cancelledWithShortWindow(t, cancelledAt);
      const day = (n: number) => new Date(cancelledAt.getTime() + n * DAY);

      let run = await runLifecycle(day(8));
      expect(run.noticed).not.toContain(t.slug);
      expect(run.purged).not.toContain(t.slug);
      run = await runLifecycle(day(23.5));
      expect(run.noticed).toContain(t.slug);
      run = await runLifecycle(day(29.9));
      expect(run.purged).not.toContain(t.slug);
      run = await runLifecycle(day(31));
      expect(run.purged).toContain(t.slug);
    });

    it('one organisation that fails does not stop the notices and purges of the others', async () => {
      const broken = await createTenant(app, tenancy, 'dlLifeBroken');
      const fine = await createTenant(app, tenancy, 'dlLifeFine');
      const cancelledAt = new Date();
      // the broken one is older: it comes first in the batch
      await cancelledWithShortWindow(broken, new Date(cancelledAt.getTime() - DAY));
      await cancelledWithShortWindow(fine, cancelledAt);
      const sql = (text: string) => withClient(env.adminUrl!, (c) => c.query(text));
      await sql(`create or replace function public.e2e_b162_fail() returns trigger language plpgsql
                 as $$ begin raise exception 'this row is broken'; end $$`);
      await sql(`create trigger e2e_b162 before update on identity.tenant_lifecycle for each row
                 when (old.tenant_id = '${broken.tenantId}') execute function public.e2e_b162_fail()`);
      try {
        const run = await runLifecycle(new Date(cancelledAt.getTime() + 25 * DAY));
        expect(run.noticed).toContain(fine.slug);
        expect(run.noticed).not.toContain(broken.slug);
        expect(run.failed.map((f) => f.slug)).toContain(broken.slug);
      } finally {
        await sql('drop trigger e2e_b162 on identity.tenant_lifecycle');
        await sql('drop function public.e2e_b162_fail()');
      }
    });
  },
);
