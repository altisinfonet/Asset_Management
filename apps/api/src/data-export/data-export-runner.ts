import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import type { TenantJobContext } from '../jobs/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  STORAGE_ADAPTER,
  type AuditWriter,
  type OutboxPublisher,
  type StorageAdapter,
} from '../ports/index.js';
import { newObjectKey } from '../storage/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { getVersionInfo } from '../version.js';
import { buildArchive } from './archive-builder.js';
import { ArchiveLimitError } from './zip-writer.js';

/** Queue names (src/jobs/catalogue.ts). */
export const DATA_EXPORT_JOB = 'data_export.run';
export const DATA_EXPORT_SWEEP_JOB = 'data_export.sweep';

/** Attempts after the first failure (the catalogue's `retryLimit`). */
const RETRY_LIMIT = 1;
/** Progress is recorded at most this often (one short transaction each). */
const PROGRESS_EVERY_MS = 2_000;
/**
 * A run started longer ago than this is taken as lost with its worker (the sweep ends it): the job's transaction
 * ends after 55 minutes and pg-boss expires it after 60, and a retry starts the clock again.
 */
export const STALE_RUN_MINUTES = 90;

const uuid = z.uuid();

/**
 * `data_export.run` { tenantId, exportId } (M4-SHA-02, ED-63). Builds the archive of the whole organisation
 * (`archive-builder.ts`) reading in the job's tenant transaction (RLS: this organisation's rows only), stores it
 * through the StorageAdapter under a tenant-prefixed key and records the outcome.
 *
 * The job's own transaction is open for the whole run and only READS. Everything the screen and the requester must
 * see while it runs or when it ends (`running` and the phase and progress, `succeeded` with the counts, `failed`
 * with a sentence) is written in short separate tenant transactions (`withSeparateTenantTx`), which commit at
 * once, together with the audit row and the outbox event of the outcome (`data_export.ready` / `.failed`, which
 * the notifications module turns into an in-app notification and an email). The archive is built in a temporary
 * directory of its own, removed afterwards whatever happens; the stored object is removed again when anything
 * after storing it fails.
 */
@Injectable()
export class DataExportRunner {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run(
    payload: { tenantId: string; exportId?: unknown },
    ctx: TenantJobContext,
  ): Promise<void> {
    const id = String(payload.exportId ?? '');
    if (!uuid.safeParse(id).success) {
      ctx.logger.warn('data_export.run payload has no valid exportId');
      return;
    }
    const job = await ctx.tx.data_export.findUnique({ where: { id } });
    if (!job || (job.status !== 'queued' && job.status !== 'running')) {
      ctx.logger.info({ export_id: id }, 'data export skipped: not a queued export');
      return;
    }
    const separate = <T>(fn: (trx: Tx) => Promise<T>) =>
      this.tenancy.withSeparateTenantTx(
        {
          tenantId: ctx.tenantId,
          ...(uuid.safeParse(ctx.jobId).success ? { actorId: ctx.jobId } : {}),
        },
        fn,
      );

    const startedAt = new Date();
    await separate((trx) =>
      trx.data_export.update({
        where: { id },
        data: {
          status: 'running',
          started_at: startedAt,
          phase: 'starting',
          progress: 0,
          error: null,
        },
      }),
    );
    let lastProgress = 0;
    const onProgress = async (phase: string, progress: number) => {
      const now = Date.now();
      if (now - lastProgress < PROGRESS_EVERY_MS) return;
      lastProgress = now;
      await separate((trx) =>
        trx.data_export.updateMany({
          where: { id, status: 'running' },
          data: { phase: phase.slice(0, 80), progress },
        }),
      );
    };

    const workDir = await mkdtemp(join(tmpdir(), 'data-export-'));
    let key: string | null = null;
    try {
      const requester = await ctx.tx.user_account.findUnique({
        where: { id: job.requested_by },
        select: { id: true, email: true },
      });
      const built = await buildArchive({
        tx: ctx.tx,
        storage: this.storage,
        workDir,
        createdAt: startedAt,
        appVersion: getVersionInfo(this.config).version,
        exportId: id,
        requestedBy: { id: job.requested_by, email: requester?.email ?? null },
        onProgress,
      });
      await onProgress('storing', 99);
      key = newObjectKey(ctx.tenantId, { variant: 'zip' });
      await this.storage.writeFile(key, built.path, { contentType: 'application/zip' });
      const completedAt = new Date();
      const filename = `data-export-${startedAt.toISOString().slice(0, 10)}.zip`;
      const storedKey = key;
      await separate(async (trx) => {
        await trx.data_export.update({
          where: { id },
          data: {
            status: 'succeeded',
            phase: 'done',
            progress: 100,
            counts: built.counts,
            file_count: built.fileCount,
            size_bytes: BigInt(built.sizeBytes),
            filename,
            storage_key: storedKey,
            completed_at: completedAt,
            expires_at: new Date(
              completedAt.getTime() + this.config.DATA_EXPORT_RETENTION_DAYS * 86_400_000,
            ),
            error: null,
          },
        });
        await this.audit.write(trx, {
          action: 'data_export.completed',
          entityType: 'data_export',
          entityId: id,
          meta: {
            requested_by: job.requested_by,
            bytes: built.sizeBytes,
            files: built.fileCount,
            missing_files: built.missingFiles.length,
            changed_files: built.changedFiles.length,
            rows: Object.values(built.counts).reduce((a, b) => a + b, 0) - built.fileCount,
            seconds: Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
          },
        });
        await this.outbox.publish(trx, {
          type: 'data_export.ready',
          aggregateType: 'data_export',
          aggregateId: id,
          payload: { requestedBy: job.requested_by },
        });
      });
      ctx.logger.info(
        { export_id: id, bytes: built.sizeBytes, files: built.fileCount },
        'data export stored',
      );
    } catch (err) {
      if (key) await this.storage.delete(key).catch(() => undefined);
      const message = failureMessage(err);
      if (message === null && ctx.retryCount < RETRY_LIMIT) {
        ctx.logger.warn({ export_id: id, err: String(err) }, 'data export failed; retrying');
        throw err;
      }
      await separate(async (trx) => {
        await trx.data_export.update({
          where: { id },
          data: {
            status: 'failed',
            phase: null,
            error: message ?? 'The export could not be made. Try again later.',
            completed_at: new Date(),
          },
        });
        await this.audit.write(trx, {
          action: 'data_export.failed',
          entityType: 'data_export',
          entityId: id,
          meta: { requested_by: job.requested_by },
        });
        await this.outbox.publish(trx, {
          type: 'data_export.failed',
          aggregateType: 'data_export',
          aggregateId: id,
          payload: { requestedBy: job.requested_by },
        });
      });
      ctx.logger.warn({ export_id: id, err: String(err) }, 'data export failed');
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  /**
   * `data_export.sweep` { tenantId }: deletes the archives past their retention (the row stays as history,
   * `expired`), and ends a run whose worker was lost (`running` for more than {@link STALE_RUN_MINUTES} minutes,
   * or `queued` for a day), so the organisation can ask again.
   */
  async sweep(_payload: { tenantId: string }, ctx: TenantJobContext): Promise<void> {
    const { tx } = ctx;
    const now = new Date();
    const due = await tx.data_export.findMany({
      where: { status: 'succeeded', expires_at: { lte: now } },
      select: { id: true, storage_key: true },
      take: 100,
    });
    for (const job of due) {
      if (job.storage_key) await this.storage.delete(job.storage_key);
      await tx.data_export.update({
        where: { id: job.id },
        data: { status: 'expired', storage_key: null },
      });
      await this.audit.write(tx, {
        action: 'data_export.expired',
        entityType: 'data_export',
        entityId: job.id,
        meta: {},
      });
    }
    const stale = await tx.data_export.updateMany({
      where: {
        OR: [
          {
            status: 'running',
            started_at: { lt: new Date(now.getTime() - STALE_RUN_MINUTES * 60_000) },
          },
          { status: 'queued', created_at: { lt: new Date(now.getTime() - 86_400_000) } },
        ],
      },
      data: {
        status: 'failed',
        phase: null,
        error: 'The export stopped before it was finished. Try again.',
        completed_at: now,
      },
    });
    if (due.length > 0 || stale.count > 0) {
      ctx.logger.info({ expired: due.length, stale: stale.count }, 'data exports swept');
    }
  }
}

/** A sentence for a failure the requester can act on; null for anything unexpected (retried once). */
function failureMessage(err: unknown): string | null {
  if (err instanceof ArchiveLimitError) {
    return `${err.message} Ask support for an export in parts.`;
  }
  return null;
}
