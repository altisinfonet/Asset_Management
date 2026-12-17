import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../src/config/env.js';
import { ControlPlaneService, ENTITLEMENT_SOURCE } from '../../src/control-plane/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { JobHandlerRegistry, JobWorker } from '../../src/jobs/index.js';
import { newObjectKey } from '../../src/storage/index.js';
import { STORAGE_CLEANUP_JOB, StorageCleanup } from '../../src/storage-cleanup/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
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
const DAY = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * M6-TOPS-05 (ED-94): the storage clean-up after 12 months over the plan, switched on (`STORAGE_CLEANUP_ENABLED`),
 * against the real database (direct and through PgBouncer):
 *  - the warnings 30 and 7 days before (in-app event, once each, replay-safe), a full data export started first; a
 *    missed warning moves the removal day;
 *  - on the day, only once the export finished: the oldest files first, down to the limit and never further; never a
 *    file of an open repair, of an asset in an unfinished stocktake, the signature of an open check-out, the file of
 *    an unfinished import, or one uploaded in the last 30 days; the rows stay (`removed`), the counter drops;
 *  - back under the limit resets everything; Enterprise / invoiced, a legal hold and a cancelled organisation are
 *    skipped; switched off nothing happens; a removal that crashed half way resumes without removing anything twice;
 *    another organisation is never touched.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `storage clean-up after 12 months over the plan (M6-TOPS-05, ED-94; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let config: AppConfig;
    let tenancy: TenancyService;
    let op: OperatorClient;

    beforeAll(async () => {
      ({ app, config } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ENTITLEMENTS_CACHE_SECONDS: '0',
        STORAGE_CLEANUP_ENABLED: 'true',
      }));
      tenancy = newTenancy();
      ({ op } = await signedInOperator(app, 'cleanup'));
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    /** The daily job of one organisation as the worker runs it (own short transactions), on a chosen day. */
    const runCleanup = (t: TenantFixture, now: Date, cleanup = app.get(StorageCleanup)) =>
      cleanup.run(
        {
          tenantId: t.tenantId,
          jobId: uuidv7(),
          queue: STORAGE_CLEANUP_JOB,
          retryCount: 0,
          logger: pino({ level: 'silent' }),
          withTx: (fn) => tenancy.withTenantTx({ tenantId: t.tenantId }, fn),
        },
        now,
      );

    /** A Free organisation with its own storage limit, over it since `overSince`. */
    async function overTenant(label: string, limitMiB: number, overSince: Date) {
      const t = await createTenant(app, tenancy, label, { plan: 'free' });
      await ownerSql(
        'update identity.tenant_plan set storage_limit_bytes = $2 where tenant_id = $1',
        [t.tenantId, limitMiB * MiB],
      );
      const locationId = uuidv7();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.location (id, tenant_id, name) values ($1, $2, $3)`,
        [locationId, t.tenantId, `Store ${locationId.slice(-6)}`],
      );
      const setOver = () =>
        ownerTenantSql(t.tenantId, 'update app.plan_usage set storage_over_since = $1', [
          overSince,
        ]);
      return { t, locationId, setOver };
    }

    /** A stored file (1 MiB by default) on an entity, uploaded at `uploadedAt`, with its object in storage. */
    async function file(
      t: TenantFixture,
      entity: { type: string; id: string },
      uploadedAt: Date,
      opts: { kind?: string; mib?: number } = {},
    ): Promise<{ id: string; key: string }> {
      const id = uuidv7();
      const key = newObjectKey(t.tenantId, { objectId: id });
      await ownerTenantSql(
        t.tenantId,
        `insert into app.attachment (id, tenant_id, entity_type, entity_id, kind, storage_key, filename, content_type,
                                     size_bytes, scan_status, uploaded_at, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'application/pdf', $8, 'clean', $9, $9)`,
        [
          id,
          t.tenantId,
          entity.type,
          entity.id,
          opts.kind ?? 'document',
          key,
          `f-${id.slice(-6)}.pdf`,
          (opts.mib ?? 1) * MiB,
          uploadedAt,
        ],
      );
      testPorts.storage.putObject(key, 'x', 'application/pdf');
      return { id, key };
    }

    /** An asset (with the company, default status and a category of the organisation). */
    async function asset(t: TenantFixture): Promise<string> {
      return tenancy.withTenantTx({ tenantId: t.tenantId }, async (trx) => {
        const company = await trx.company.findFirstOrThrow({ select: { id: true } });
        const status = await trx.status_label.findFirstOrThrow({
          where: { is_default: true },
          select: { id: true },
        });
        const category = await trx.category.findFirstOrThrow({ select: { id: true } });
        const id = uuidv7();
        await trx.asset.create({
          data: {
            id,
            tenant_id: t.tenantId,
            company_id: company.id,
            asset_tag: `SC-${id.slice(-8)}`,
            name: 'Clean-up laptop',
            category_id: category.id,
            status_id: status.id,
          },
        });
        return id;
      });
    }

    const removedIds = async (t: TenantFixture) =>
      (
        await ownerTenantSql(
          t.tenantId,
          `select id::text as id from app.attachment where removed_reason = 'over_storage' order by id`,
        )
      ).rows.map((r) => r.id as string);

    const usage = async (t: TenantFixture) =>
      (await ownerTenantSql(t.tenantId, 'select * from app.plan_usage')).rows[0] as Record<
        string,
        unknown
      >;

    const warnings = (t: TenantFixture) =>
      testPorts.outbox.events.filter(
        (e) => e.type === 'plan.storage_cleanup_warning' && e.aggregateId === t.tenantId,
      );

    const audits = (t: TenantFixture, action: string) =>
      testPorts.audit.entries.filter((e) => e.tenantId === t.tenantId && e.action === action);

    const cleanupExport = async (t: TenantFixture) => {
      const id = (await usage(t)).cleanup_export_id as string | null;
      expect(id).not.toBeNull();
      return id!;
    };

    const finishExport = (t: TenantFixture, id: string) =>
      ownerTenantSql(
        t.tenantId,
        `update app.data_export set status = 'succeeded', storage_key = $2, filename = 'export.zip',
                size_bytes = 3, completed_at = now(), expires_at = now() + interval '7 days' where id = $1`,
        [id, newObjectKey(t.tenantId, { objectId: id })],
      );

    it('warns 30 and 7 days before (once each), exports first, then removes the oldest files down to the limit, never an excluded file', async () => {
      const now = new Date();
      // over for 400 days already: the first warning is late, so the day moves to 30 days after it
      const { t, locationId, setOver } = await overTenant(
        'scMain',
        6,
        new Date(now.getTime() - 400 * DAY),
      );
      const other = await overTenant('scOther', 1, new Date(now.getTime() - 400 * DAY));
      const ago = (days: number) => new Date(now.getTime() - days * DAY);
      const loc = { type: 'location', id: locationId };
      const a = await file(t, loc, ago(300)); // the oldest: removed
      // an open repair
      const repairAsset = await asset(t);
      const repairId = uuidv7();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.maintenance_record (id, tenant_id, asset_id, title) values ($1, $2, $3, 'Broken screen')`,
        [repairId, t.tenantId, repairAsset],
      );
      const b = await file(t, { type: 'maintenance_record', id: repairId }, ago(290));
      // an asset counted by an unfinished stocktake
      const counted = await asset(t);
      const stocktakeId = uuidv7();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.stocktake (id, tenant_id, name, status) values ($1, $2, 'Year end', 'in_progress')`,
        [stocktakeId, t.tenantId],
      );
      await ownerTenantSql(
        t.tenantId,
        `insert into app.stocktake_item (id, tenant_id, stocktake_id, asset_id, expected) values ($1, $2, $3, $4, true)`,
        [uuidv7(), t.tenantId, stocktakeId, counted],
      );
      const c = await file(t, { type: 'asset', id: counted }, ago(280));
      // the signature of a check-out still open
      const lent = await asset(t);
      const assignmentId = uuidv7();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.assignment (id, tenant_id, asset_id, location_id) values ($1, $2, $3, $4)`,
        [assignmentId, t.tenantId, lent, locationId],
      );
      const d = await file(t, { type: 'assignment', id: assignmentId }, ago(270), {
        kind: 'signature',
      });
      // the file of an import not finished
      const adminId = (
        await ownerTenantSql(t.tenantId, 'select id from app.user_account where email = $1', [
          t.adminEmail,
        ])
      ).rows[0]!.id as string;
      const importId = uuidv7();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.import_job (id, tenant_id, requested_by, source, entity_type, state)
         values ($1, $2, $3, 'csv', 'asset', 'mapped')`,
        [importId, t.tenantId, adminId],
      );
      const e = await file(t, { type: 'import_job', id: importId }, ago(260), {
        kind: 'import_file',
      });
      const f = await file(t, loc, ago(250)); // removed
      const g = await file(t, loc, ago(240)); // removed: then 6 MiB are left, the limit
      const i = await file(t, loc, ago(230)); // kept: never further than the limit
      // uploaded 5 days before the removal day: never removed
      const h = await file(t, loc, new Date(now.getTime() + 25 * DAY));
      const otherFile = await file(other.t, { type: 'location', id: other.locationId }, ago(300));
      await setOver();
      await other.setOver();
      expect(Number((await usage(t)).storage_bytes)).toBe(9 * MiB);

      // day 0: the first warning, late: the removal day is 30 days on; the export starts
      const due = new Date(now.getTime() + 30 * DAY);
      expect(await runCleanup(t, now)).toEqual({ kind: 'warn', warning: 30, dueOn: day(due) });
      expect(warnings(t)).toHaveLength(1);
      expect(warnings(t)[0]!.payload).toMatchObject({
        plan: 'free',
        warning: 30,
        removalOn: day(due),
        files: 3,
        bytes: 3 * MiB,
        limitBytes: 6 * MiB,
      });
      const exportId = await cleanupExport(t);
      expect(
        testPorts.jobs.jobs.some(
          (j) =>
            j.name === 'data_export.run' &&
            (j.payload as { exportId?: string }).exportId === exportId,
        ),
      ).toBe(true);
      expect((await t.admin.get('/v1/plan')).body.storage_cleanup_on).toBe(day(due));
      // the same day again (a retry, a replay): nothing twice
      await runCleanup(t, now);
      expect(warnings(t)).toHaveLength(1);
      expect(audits(t, 'plan.storage_cleanup_warning')).toHaveLength(1);

      // 7 days before: the second warning, same day
      const seven = new Date(due.getTime() - 7 * DAY);
      expect(await runCleanup(t, seven)).toMatchObject({
        kind: 'warn',
        warning: 7,
        dueOn: day(due),
      });
      await runCleanup(t, seven);
      expect(warnings(t)).toHaveLength(2);

      // the day, but the export is not finished: nothing is removed
      expect(await runCleanup(t, due)).toEqual({ kind: 'none' });
      expect(await removedIds(t)).toEqual([]);

      // the export finished: the oldest eligible files go, down to the limit
      await finishExport(t, exportId);
      expect(await runCleanup(t, due)).toEqual({ kind: 'remove', dueOn: day(due) });
      expect(await removedIds(t)).toEqual([a.id, f.id, g.id].sort());
      for (const gone of [a, f, g]) expect(testPorts.storage.objects.has(gone.key)).toBe(false);
      for (const kept of [b, c, d, e, h, i])
        expect(testPorts.storage.objects.has(kept.key)).toBe(true);
      expect(Number((await usage(t)).storage_bytes)).toBe(6 * MiB);
      expect(audits(t, 'attachment.removed_over_storage')).toHaveLength(3);
      expect(audits(t, 'plan.storage_cleanup_done')).toHaveLength(1);
      // the export is kept until 30 days after the removal day
      const kept = await ownerTenantSql(
        t.tenantId,
        'select expires_at from app.data_export where id = $1',
        [exportId],
      );
      expect((kept.rows[0]!.expires_at as Date).getTime()).toBeGreaterThanOrEqual(
        due.getTime() + 30 * DAY,
      );
      // the record stays, with its name, and says why the file is gone
      const shown = await t.admin.get(`/v1/attachments/${a.id}`);
      expect(shown.status, shown.raw).toBe(200);
      expect(shown.body.removed).toMatchObject({ reason: 'over_storage' });
      expect(shown.body.download_url).toBeNull();
      expect((await t.admin.get(`/v1/attachments/${i.id}`)).body.removed).toBeNull();
      // the next day: nothing more
      await runCleanup(t, new Date(due.getTime() + DAY));
      expect(await removedIds(t)).toHaveLength(3);
      // the other organisation: untouched (its own clean-up has not even warned)
      expect(testPorts.storage.objects.has(otherFile.key)).toBe(true);
      expect(await removedIds(other.t)).toEqual([]);
    });

    it('a missed 7-day warning moves the removal day; back under the limit resets everything', async () => {
      const now = new Date();
      const { t, locationId, setOver } = await overTenant(
        'scReset',
        1,
        new Date(now.getTime() - 400 * DAY),
      );
      await file(t, { type: 'location', id: locationId }, new Date(now.getTime() - 300 * DAY), {
        mib: 3,
      });
      await setOver();
      expect(await runCleanup(t, now)).toMatchObject({ kind: 'warn', warning: 30 });
      // the scheduler did not run until the day before: the second warning moves the day to 7 days on
      const late = new Date(now.getTime() + 29 * DAY);
      expect(await runCleanup(t, late)).toEqual({
        kind: 'warn',
        warning: 7,
        dueOn: day(new Date(late.getTime() + 7 * DAY)),
      });
      // a bigger quota: at or under the limit ends it all
      await ownerSql(
        'update identity.tenant_plan set storage_limit_bytes = $2 where tenant_id = $1',
        [t.tenantId, 50 * MiB],
      );
      expect(await runCleanup(t, late)).toEqual({ kind: 'reset' });
      const u = await usage(t);
      expect(u).toMatchObject({
        cleanup_due_on: null,
        cleanup_warned_30_at: null,
        cleanup_warned_7_at: null,
        cleanup_export_id: null,
        cleanup_done_at: null,
        cleanup_blocked: false,
      });
      expect(audits(t, 'plan.storage_cleanup_cancelled')).toHaveLength(1);
      expect((await t.admin.get('/v1/plan')).body.storage_cleanup_on).toBeNull();
    });

    it('skips Enterprise and invoiced plans, a legal hold, a cancelled organisation; switched off it does nothing', async () => {
      const now = new Date();
      const over = new Date(now.getTime() - 400 * DAY);
      // invoiced (Enterprise)
      const ent = await overTenant('scEnt', 1, over);
      await ownerSql(
        `update identity.tenant_plan set plan_key = 'enterprise', payment = 'invoiced' where tenant_id = $1`,
        [ent.t.tenantId],
      );
      await file(
        ent.t,
        { type: 'location', id: ent.locationId },
        new Date(now.getTime() - 300 * DAY),
        {
          mib: 3,
        },
      );
      await ent.setOver();
      expect(await runCleanup(ent.t, now)).toEqual({ kind: 'none' });
      expect(warnings(ent.t)).toHaveLength(0);

      // a legal hold
      const held = await overTenant('scHold', 1, over);
      await file(
        held.t,
        { type: 'location', id: held.locationId },
        new Date(now.getTime() - 300 * DAY),
        {
          mib: 3,
        },
      );
      await held.setOver();
      const hold = await op.put(`/v1/operator/organisations/${held.t.tenantId}/legal-hold`, {
        hold: true,
        reason: 'Litigation',
      });
      expect(hold.status, hold.raw).toBe(200);
      expect(await runCleanup(held.t, now)).toEqual({ kind: 'none' });
      expect(warnings(held.t)).toHaveLength(0);

      // switched off: nothing at all, even for an organisation that would be warned
      const off = await overTenant('scOff', 1, over);
      await file(
        off.t,
        { type: 'location', id: off.locationId },
        new Date(now.getTime() - 300 * DAY),
        {
          mib: 3,
        },
      );
      await off.setOver();
      const switchedOff = new StorageCleanup(
        app.get(ENTITLEMENT_SOURCE),
        testPorts.audit,
        testPorts.outbox,
        testPorts.jobs,
        testPorts.storage,
        { ...config, STORAGE_CLEANUP_ENABLED: false },
      );
      expect(await runCleanup(off.t, now, switchedOff)).toEqual({ kind: 'off' });
      expect(warnings(off.t)).toHaveLength(0);
      expect((await usage(off.t)).cleanup_warned_30_at).toBeNull();

      // cancelled: the worker skips every job of the organisation (it is suspended)
      const cancelled = await overTenant('scCancel', 1, over);
      await file(
        cancelled.t,
        { type: 'location', id: cancelled.locationId },
        new Date(now.getTime() - 300 * DAY),
        {
          mib: 3,
        },
      );
      await cancelled.setOver();
      const res = await op.post(`/v1/operator/organisations/${cancelled.t.tenantId}/cancel`, {
        reason: 'closing',
      });
      expect(res.status, res.raw).toBe(200);
      const handle = vi.fn(async () => undefined);
      const registry = new JobHandlerRegistry();
      registry.registerTenantSteps(STORAGE_CLEANUP_JOB, handle);
      const worker = new JobWorker(
        {
          boss: {} as never,
          tenancy,
          controlPlane: app.get(ControlPlaneService),
          registry,
          logger: pino({ level: 'silent' }),
        },
        { runner: 'worker', pollingIntervalSeconds: 1, localConcurrency: 1, tenantConcurrency: 1 },
      );
      await worker.run(registry.forRunner('worker')[0]!, {
        id: randomUUID(),
        name: STORAGE_CLEANUP_JOB,
        data: { tenantId: cancelled.t.tenantId, bucket: 1 },
        retryCount: 0,
      } as never);
      expect(handle).not.toHaveBeenCalled();
      expect(
        (await app.get(ControlPlaneService).listActiveTenants()).map((x) => x.tenantId),
      ).not.toContain(cancelled.t.tenantId);
    });

    it('a removal that stopped half way resumes on the next run and removes nothing twice', async () => {
      const now = new Date();
      const { t, locationId, setOver } = await overTenant(
        'scCrash',
        1,
        new Date(now.getTime() - 400 * DAY),
      );
      const loc = { type: 'location', id: locationId };
      const files = [];
      for (let n = 0; n < 4; n++)
        files.push(await file(t, loc, new Date(now.getTime() - (300 - n) * DAY)));
      await setOver();
      await runCleanup(t, now);
      const due = new Date(now.getTime() + 30 * DAY);
      await runCleanup(t, new Date(due.getTime() - 7 * DAY));
      await finishExport(t, await cleanupExport(t));

      // the storage fails after it deleted the second file's object, before its row was marked
      const original = testPorts.storage.delete.bind(testPorts.storage);
      let calls = 0;
      const spy = vi.spyOn(testPorts.storage, 'delete').mockImplementation(async (key: string) => {
        await original(key);
        calls += 1;
        if (calls === 3) throw new Error('storage connection lost');
      });
      await expect(runCleanup(t, due)).rejects.toThrow(/storage connection lost/);
      spy.mockRestore();
      expect(await removedIds(t)).toEqual([files[0]!.id]);
      expect(testPorts.storage.objects.has(files[1]!.key)).toBe(false);

      // the retry: the half-removed file is marked once, then on down to the limit (1 MiB: three files go)
      await runCleanup(t, due);
      expect(await removedIds(t)).toEqual([files[0]!.id, files[1]!.id, files[2]!.id].sort());
      const perFile = audits(t, 'attachment.removed_over_storage').map((a) => a.entityId);
      expect(perFile.sort()).toEqual([files[0]!.id, files[1]!.id, files[2]!.id].sort());
      expect(Number((await usage(t)).storage_bytes)).toBe(MiB);
    });
  },
);
