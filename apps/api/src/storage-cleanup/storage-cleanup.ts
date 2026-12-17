import { dayInZone } from '@assettracker/schemas';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ENTITLEMENT_SOURCE, type EntitlementSource } from '../control-plane/index.js';
import { DATA_EXPORT_JOB } from '../data-export/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { TenantStepsJobContext } from '../jobs/index.js';
import { usersWithPermission } from '../notifications/index.js';
import { observeStorageCleanup } from '../observability/index.js';
import {
  AUDIT_WRITER,
  type AuditWriter,
  JOB_QUEUE,
  type JobQueue,
  OUTBOX_PUBLISHER,
  type OutboxPublisher,
  STORAGE_ADAPTER,
  type StorageAdapter,
} from '../ports/index.js';
import { keyBelongsToTenant, variantKey } from '../storage/index.js';
import { Prisma, tenantTimeZone, type Tx } from '../tenancy/index.js';
import {
  addDays,
  type CleanupDecision,
  type CleanupState,
  decideCleanup,
  EXPORT_KEPT_DAYS_AFTER,
} from './decide.js';

export const STORAGE_CLEANUP_JOB = 'plan.storage-cleanup';

/** Files removed in one run at most; a bigger clean-up goes on in the next run (resumed, never repeated). */
const MAX_REMOVALS_PER_RUN = 2000;
/** Files never removed: uploaded in the last 30 days. */
const RECENT_DAYS = 30;
const DAY_MS = 86_400_000;
const USAGE_ROW = Prisma.sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

interface UsageRow {
  storage_bytes: bigint | number;
  storage_over_since: Date | null;
  cleanup_due_on: Date | null;
  cleanup_warned_30_at: Date | null;
  cleanup_warned_7_at: Date | null;
  cleanup_export_id: string | null;
  cleanup_started_at: Date | null;
  cleanup_done_at: Date | null;
  cleanup_blocked: boolean;
}

interface Candidate {
  id: string;
  storage_key: string;
  thumb_key: string | null;
  size_bytes: bigint | number;
  filename: string;
  entity_type: string;
  entity_id: string;
}

/**
 * The files the clean-up may remove, oldest first by upload date. Never (the M6-TOPS-05 exclusions): a file of an
 * open repair; a file of an asset counted by an unfinished stocktake; the signature of a check-out that is still
 * open; the file of an import that has not finished; a file uploaded in the last 30 days; a deleted, already purged,
 * infected or never uploaded file. (An organisation under an operator's legal hold is skipped as a whole.)
 */
function eligible(recentBefore: Date): Prisma.Sql {
  return Prisma.sql`
    a.archived_at is null and a.purged_at is null and a.removed_at is null and a.scan_status <> 'infected'
    and a.uploaded_at is not null and a.uploaded_at < ${recentBefore}
    and not (a.entity_type = 'maintenance_record' and exists (
      select 1 from app.maintenance_record m where m.id = a.entity_id and m.status in ('open', 'in_progress')))
    and not (a.entity_type = 'asset' and exists (
      select 1 from app.stocktake_item si join app.stocktake st on st.id = si.stocktake_id
       where si.asset_id = a.entity_id and st.status in ('open', 'in_progress')))
    and not (a.kind = 'signature' and a.entity_type = 'assignment' and exists (
      select 1 from app.assignment s where s.id = a.entity_id and s.checked_in_at is null))
    and not (a.entity_type = 'import_job' and exists (
      select 1 from app.import_job i where i.id = a.entity_id and i.state not in ('completed', 'failed', 'cancelled')))
    and not exists (
      select 1 from app.import_job i where i.file_attachment_id = a.id
         and i.state not in ('completed', 'failed', 'cancelled'))`;
}

const asDay = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

/**
 * The storage clean-up after 12 months over the plan (M6-TOPS-05, ED-94), queue `plan.storage-cleanup`, once a day
 * per organisation in the worker, as the runtime role in the organisation's own short transactions (RLS: it can only
 * ever see and remove that organisation's files). Switched off by `STORAGE_CLEANUP_ENABLED` (the default): then
 * the run returns at once, nothing is warned about and nothing is removed. The rules are {@link decideCleanup}.
 *
 *  - **Warnings** (30 and 7 days before): `plan.storage_cleanup_warning` (in the app, by mail; Settings > Plan and
 *    billing and the banner show the day) with the day, how many files and bytes would go from the oldest, and the
 *    ways out. The state and the event commit together: a replay sends nothing twice.
 *  - **The export first**: the first warning starts a full data export (Settings > Data export, never counted against
 *    storage) and keeps its archive until 30 days after the removal day; the removal refuses to run until it
 *    succeeded (a failed one is started again).
 *  - **Removal**: the oldest file first, one at a time: its stored object (and thumbnail) is deleted, then its row is
 *    marked `removed_at`/`purged_at` (the record stays with its name and size; the storage counter drops) with the
 *    audit entry `attachment.removed_over_storage`, until the stored bytes are at or under the limit, never further.
 *    A run that stops half way is resumed by the next one: a file whose object went but whose row was not marked yet
 *    is the oldest again, its delete is a no-op and it is marked once.
 *  - **Blocked**: when only files that are never removed are left and it is still over, nothing more is removed;
 *    `plan.storage_cleanup_blocked` is audited and counted (`storage_cleanup_total{result="blocked"}`, an alert to the operators).
 */
@Injectable()
export class StorageCleanup {
  constructor(
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run(ctx: TenantStepsJobContext, now: Date = new Date()): Promise<CleanupDecision> {
    if (!this.config.STORAGE_CLEANUP_ENABLED) return { kind: 'off' };
    const decision = await ctx.withTx((trx) => this.step(trx, ctx.tenantId, now));
    if (decision.kind === 'remove') await this.remove(ctx, now);
    return decision;
  }

  /** Reads the state, decides, and does everything but the removal itself, in one transaction. */
  private async step(trx: Tx, tenantId: string, now: Date): Promise<CleanupDecision> {
    const e = await this.source.entitlementsFor(tenantId, trx);
    const zone = await tenantTimeZone(trx);
    const today = dayInZone(zone, now);
    const [hold] = await trx.$queryRaw<Array<{ legal_hold: boolean }>>`
      select legal_hold from identity.tenant_lifecycle where tenant_id = ${USAGE_ROW}`;
    const [u] = await trx.$queryRaw<UsageRow[]>`
      select storage_bytes, storage_over_since, cleanup_due_on, cleanup_warned_30_at, cleanup_warned_7_at,
             cleanup_export_id::text as cleanup_export_id, cleanup_started_at, cleanup_done_at, cleanup_blocked
        from app.plan_usage`;
    const exportStatus = await this.exportStatus(trx, u?.cleanup_export_id ?? null);
    const state: CleanupState = {
      enabled: true,
      invoiced: e.payment === 'invoiced' || e.plan.key === 'enterprise',
      legalHold: hold?.legal_hold ?? false,
      limitBytes: e.quotas.storageBytes,
      usedBytes: Number(u?.storage_bytes ?? 0),
      overSinceDay: u?.storage_over_since ? dayInZone(zone, u.storage_over_since) : null,
      today,
      dueOn: asDay(u?.cleanup_due_on ?? null),
      warned30: (u?.cleanup_warned_30_at ?? null) !== null,
      warned7: (u?.cleanup_warned_7_at ?? null) !== null,
      exportStatus,
      done: (u?.cleanup_done_at ?? null) !== null,
      blocked: u?.cleanup_blocked ?? false,
      hasState:
        (u?.cleanup_due_on ?? u?.cleanup_warned_30_at ?? u?.cleanup_done_at ?? null) !== null ||
        (u?.cleanup_blocked ?? false),
    };
    const decision = decideCleanup(state);
    switch (decision.kind) {
      case 'reset':
        await trx.$executeRaw`
          update app.plan_usage
             set cleanup_due_on = null, cleanup_warned_30_at = null, cleanup_warned_7_at = null,
                 cleanup_export_id = null, cleanup_started_at = null, cleanup_done_at = null,
                 cleanup_blocked = false, updated_at = now()
           where tenant_id = ${USAGE_ROW}`;
        await this.audit.write(trx, {
          action: 'plan.storage_cleanup_cancelled',
          entityType: 'tenant',
          entityId: tenantId,
          meta: { due_on: state.dueOn, used_bytes: state.usedBytes, limit_bytes: state.limitBytes },
        });
        break;
      case 'warn':
        await this.warn(trx, tenantId, e.plan.key, state, decision.warning, decision.dueOn, now, u);
        break;
      case 'export': {
        const id = await this.startExport(trx, tenantId);
        await trx.$executeRaw`
          update app.plan_usage set cleanup_export_id = ${id}::uuid, updated_at = now()
           where tenant_id = ${USAGE_ROW}`;
        break;
      }
      default:
        break;
    }
    // the export started with the first warning stays downloadable until 30 days after the removal day
    const dueOn =
      decision.kind === 'warn' || decision.kind === 'remove' || decision.kind === 'export'
        ? decision.dueOn
        : state.dueOn;
    if (dueOn && u?.cleanup_export_id && exportStatus === 'succeeded') {
      const keep = new Date(Date.parse(`${addDays(dueOn, EXPORT_KEPT_DAYS_AFTER + 1)}T00:00:00Z`));
      await trx.$executeRaw`
        update app.data_export set expires_at = ${keep}, updated_at = now()
         where id = ${u.cleanup_export_id}::uuid and status = 'succeeded'
           and (expires_at is null or expires_at < ${keep})`;
    }
    return decision;
  }

  private async exportStatus(trx: Tx, id: string | null): Promise<CleanupState['exportStatus']> {
    if (!id) return null;
    const [row] = await trx.$queryRaw<Array<{ status: string }>>`
      select status from app.data_export where id = ${id}::uuid`;
    if (!row) return 'missing';
    if (row.status === 'expired') return 'missing';
    return row.status as CleanupState['exportStatus'];
  }

  /** The files that would go now, from the oldest, until the organisation is at its limit: how many and how much. */
  private async preview(
    trx: Tx,
    usedBytes: number,
    limitBytes: number,
    now: Date,
  ): Promise<{ files: number; bytes: number; enough: boolean }> {
    const rows = await trx.$queryRaw<Array<{ size_bytes: bigint | number }>>`
      select a.size_bytes from app.attachment a
       where ${eligible(new Date(now.getTime() - RECENT_DAYS * DAY_MS))}
       order by coalesce(a.uploaded_at, a.created_at), a.id
       limit 100000`;
    let files = 0;
    let bytes = 0;
    for (const r of rows) {
      if (usedBytes - bytes <= limitBytes) break;
      files += 1;
      bytes += Number(r.size_bytes);
    }
    return { files, bytes, enough: usedBytes - bytes <= limitBytes };
  }

  private async warn(
    trx: Tx,
    tenantId: string,
    plan: string,
    state: CleanupState,
    warning: 30 | 7,
    dueOn: string,
    now: Date,
    usage: UsageRow | undefined,
  ): Promise<void> {
    const limit = state.limitBytes ?? 0;
    const preview = await this.preview(trx, state.usedBytes, limit, now);
    let exportId = usage?.cleanup_export_id ?? null;
    if (warning === 30 || state.exportStatus === 'failed' || state.exportStatus === 'missing') {
      exportId = await this.startExport(trx, tenantId);
    }
    if (warning === 30) {
      await trx.$executeRaw`
        update app.plan_usage
           set cleanup_due_on = ${dueOn}::date, cleanup_warned_30_at = ${now},
               cleanup_export_id = ${exportId}::uuid, updated_at = now()
         where tenant_id = ${USAGE_ROW}`;
    } else {
      await trx.$executeRaw`
        update app.plan_usage
           set cleanup_due_on = ${dueOn}::date, cleanup_warned_7_at = ${now},
               cleanup_export_id = ${exportId}::uuid, updated_at = now()
         where tenant_id = ${USAGE_ROW}`;
    }
    await this.audit.write(trx, {
      action: 'plan.storage_cleanup_warning',
      entityType: 'tenant',
      entityId: tenantId,
      meta: {
        warning_days: warning,
        removal_on: dueOn,
        files: preview.files,
        bytes: preview.bytes,
        used_bytes: state.usedBytes,
        limit_bytes: limit,
        export_id: exportId,
      },
    });
    await this.outbox.publish(trx, {
      type: 'plan.storage_cleanup_warning',
      aggregateType: 'tenant',
      aggregateId: tenantId,
      payload: {
        plan,
        warning,
        removalOn: dueOn,
        since: state.overSinceDay,
        files: preview.files,
        bytes: preview.bytes,
        limitBytes: limit,
      },
    });
  }

  /**
   * Starts the full data export of the clean-up (requested in the name of the organisation's first Administrator;
   * an export already queued or running is used instead). Null when the organisation has no Administrator.
   */
  private async startExport(trx: Tx, tenantId: string): Promise<string | null> {
    const active = await trx.data_export.findFirst({
      where: { status: { in: ['queued', 'running'] } },
      select: { id: true },
    });
    if (active) return active.id;
    const ids = await usersWithPermission(trx, 'organisation:manage');
    const admin =
      ids.length === 0
        ? null
        : await trx.user_account.findFirst({
            where: { id: { in: ids } },
            orderBy: { created_at: 'asc' },
            select: { id: true },
          });
    if (!admin) return null;
    const id = uuidv7();
    await trx.data_export.create({
      data: { id, tenant_id: tenantId, requested_by: admin.id, created_by: admin.id },
    });
    await this.jobs.enqueue(DATA_EXPORT_JOB, { tenantId, exportId: id }, { tx: trx });
    await this.audit.write(trx, {
      action: 'export.requested',
      entityType: 'data_export',
      entityId: id,
      meta: {
        sensitive_read: true,
        scope: 'organisation',
        kind: 'full',
        reason: 'storage_cleanup',
      },
    });
    return id;
  }

  /** The removal, one file at a time, each in its own short transactions (see the class comment). */
  private async remove(ctx: TenantStepsJobContext, now: Date): Promise<void> {
    await ctx.withTx(
      (trx) => trx.$executeRaw`
        update app.plan_usage set cleanup_started_at = coalesce(cleanup_started_at, ${now}), updated_at = now()
         where tenant_id = ${USAGE_ROW}`,
    );
    const recentBefore = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
    for (let n = 0; n < MAX_REMOVALS_PER_RUN; n++) {
      const next = await ctx.withTx(async (trx) => {
        const e = await this.source.entitlementsFor(ctx.tenantId, trx);
        const [u] = await trx.$queryRaw<Array<{ storage_bytes: bigint | number }>>`
          select storage_bytes from app.plan_usage`;
        const used = Number(u?.storage_bytes ?? 0);
        const limit = e.quotas.storageBytes;
        if (limit === null || used <= limit) return { stop: 'done' as const, used, limit };
        const [file] = await trx.$queryRaw<Candidate[]>`
          select a.id::text as id, a.storage_key, a.thumb_key, a.size_bytes, a.filename, a.entity_type,
                 a.entity_id::text as entity_id
            from app.attachment a
           where ${eligible(recentBefore)}
           order by coalesce(a.uploaded_at, a.created_at), a.id
           limit 1`;
        if (!file) return { stop: 'blocked' as const, used, limit };
        return { file };
      });
      if (!('file' in next) || !next.file) {
        const stop = 'stop' in next && next.stop ? next.stop : 'blocked';
        await this.finish(ctx, stop, next.used ?? 0, next.limit ?? null);
        return;
      }
      const file = next.file;
      const keys = [
        ...new Set(
          [file.storage_key, file.thumb_key, variantKey(file.storage_key, 'thumb')].filter(
            (k): k is string => Boolean(k),
          ),
        ),
      ];
      if (keys.some((k) => !keyBelongsToTenant(k, ctx.tenantId))) {
        throw new Error(
          `attachment ${file.id}: a storage key outside the tenant's prefix; nothing removed`,
        );
      }
      for (const key of keys) await this.storage.delete(key);
      await ctx.withTx(async (trx) => {
        const marked = await trx.$executeRaw`
          update app.attachment
             set removed_at = ${now}, removed_reason = 'over_storage', purged_at = ${now},
                 version = version + 1, updated_at = now()
           where id = ${file.id}::uuid and removed_at is null and purged_at is null`;
        if (marked === 0) return;
        await this.audit.write(trx, {
          action: 'attachment.removed_over_storage',
          entityType: 'attachment',
          entityId: file.id,
          meta: {
            filename: file.filename,
            size_bytes: Number(file.size_bytes),
            entity_type: file.entity_type,
            entity_id: file.entity_id,
          },
        });
      });
      observeStorageCleanup('removed');
    }
  }

  private async finish(
    ctx: TenantStepsJobContext,
    outcome: 'done' | 'blocked',
    usedBytes: number,
    limitBytes: number | null,
  ): Promise<void> {
    const told = await ctx.withTx(async (trx) => {
      const [before] = await trx.$queryRaw<Array<{ blocked: boolean }>>`
        select cleanup_blocked as blocked from app.plan_usage`;
      // blocked again on a later day with nothing removed: told once already
      const alreadyBlocked = outcome === 'blocked' && (before?.blocked ?? false);
      const [removed] = await trx.$queryRaw<
        Array<{ files: number; bytes: bigint | number | null }>
      >`
        select count(*)::int as files, sum(a.size_bytes)::bigint as bytes
          from app.attachment a, app.plan_usage u
         where a.removed_reason = 'over_storage' and u.cleanup_started_at is not null
           and a.removed_at >= u.cleanup_started_at`;
      await trx.$executeRaw`
        update app.plan_usage set cleanup_done_at = now(), cleanup_blocked = ${outcome === 'blocked'},
               updated_at = now()
         where tenant_id = ${USAGE_ROW}`;
      if (alreadyBlocked) return false;
      await this.audit.write(trx, {
        action: outcome === 'done' ? 'plan.storage_cleanup_done' : 'plan.storage_cleanup_blocked',
        entityType: 'tenant',
        entityId: ctx.tenantId,
        meta: {
          files: removed?.files ?? 0,
          bytes: Number(removed?.bytes ?? 0),
          used_bytes: usedBytes,
          limit_bytes: limitBytes,
        },
      });
      return true;
    });
    if (outcome === 'blocked' && told) {
      observeStorageCleanup('blocked');
      ctx.logger.warn(
        { tenant_id: ctx.tenantId, used_bytes: usedBytes, limit_bytes: limitBytes },
        'storage clean-up blocked: only files that are never removed are left and the organisation is still over its limit',
      );
    }
  }
}
