import type { Logger } from 'pino';
import { captureError } from '../observability/index.js';
import { ensurePartitions, withOwnerClient } from '../db/maintenance.js';
import {
  dropExpiredPartitions,
  purgeExpiredAuditEntries,
  purgeExpiredBillingRecords,
  purgeExpiredRecords,
  type ErasureRunResult,
  type PartitionRetention,
  type RecordRetention,
} from '../retention/index.js';
import type { StorageAdapter } from '../ports/index.js';
import type { JobHandlerRegistry } from './registry.js';

/** Rows an erasure run could not erase: logged and sent to error tracking; the next run tries them again. */
function reportFailed(what: string, failed: ErasureRunResult['failed'], logger: Logger): void {
  if (failed.length === 0) return;
  logger.error({ failed: failed.length, rows: failed }, `${what}: some rows failed`);
  captureError(new Error(`${what}: ${failed.length} failed: ${failed[0]!.reason}`), {
    tags: { queue: 'account.deletion-erase' },
  });
}

/**
 * The first real jobs (M1-PLAT-07):
 *  - `tenant.heartbeat`: a no-op per-tenant tick. It proves the whole path scheduler -> pg-boss ->
 *    worker -> tenant transaction on every deployment, and is what the tests observe.
 *  - `maintenance.partition-rotate`: rolls the monthly partition window of every partitioned table
 *    forward (`app.ensure_partitions`). That function is executable by the OWNER role only, so the
 *    handler is bound to the scheduler role, which holds the direct owner connection. Since M4-DB-02
 *    (ED-62) it then drops, as the retention role `app_retention` (which owns those partitions), the
 *    months of `audit_log` and `asset_history` past their retention; without `RETENTION_DATABASE_URL` that
 *    step is skipped and logged.
 */
export function registerBuiltinJobs(
  registry: JobHandlerRegistry,
  options: {
    ownerDatabaseUrl?: string;
    retentionDatabaseUrl?: string;
    retention?: PartitionRetention;
    /** 0.8.5 (ED-93): the retention periods of sessions, security log, operator audit, notifications, support, sign-ups. */
    records?: RecordRetention;
    /**
     * AUDIT B.163 (ED-112): the file storage, for the invoice PDFs the billing retention deletes after 8 financial
     * years (without it that step is skipped and logged).
     */
    storage?: Pick<StorageAdapter, 'delete'>;
    /** ED-81: the plan's grace after a contract end (which plan's audit maximum applies), `PLAN_GRACE_DAYS`. */
    planGraceDays?: number;
    /** ED-80: erases the deleted accounts whose grace has passed (bound to the retention pool), if configured. */
    eraseDueAccounts?: () => Promise<ErasureRunResult>;
    /**
     * 0.8.5 (lawyer brief F-8): erases the people an Administrator asked to erase (bound to the retention pool), all
     * organisations or the one named by the api's wake-up job.
     */
    eraseRequestedPeople?: (tenantId?: string) => Promise<ErasureRunResult>;
  },
): void {
  registry.registerTenant('tenant.heartbeat', async (payload, ctx) => {
    ctx.logger.debug({ tenant_id: ctx.tenantId, bucket: payload.bucket }, 'tenant heartbeat');
  });

  // M6-MOBL-02 (ED-80): the erasure of deleted accounts after their grace, as the retention role
  // (0.8.5, F-8: the hourly run also erases the people whose erasure an Administrator asked for and that are left over)
  registry.registerSystem('account.deletion-erase', async (_payload, ctx) => {
    if (!options.eraseDueAccounts) {
      ctx.logger.info('account erasure skipped: no RETENTION_DATABASE_URL');
      return;
    }
    const { erased, refused, failed } = await options.eraseDueAccounts();
    reportFailed('account erasure', failed, ctx.logger);
    if (erased.length > 0 || refused.length > 0) {
      ctx.logger.info(
        { erased: erased.length, refused: refused.map((r) => r.reason) },
        'account erasure done',
      );
    }
    if (options.eraseRequestedPeople) {
      const people = await options.eraseRequestedPeople();
      reportFailed('requested person erasure', people.failed, ctx.logger);
      if (people.erased.length > 0 || people.refused.length > 0) {
        ctx.logger.info(
          { erased: people.erased.length, refused: people.refused.map((r) => r.reason) },
          'requested person erasure done',
        );
      }
    }
  });

  // 0.8.5 (lawyer brief F-8): the api wakes the scheduler as soon as an Administrator asked to erase a person
  registry.registerSystem('person.erasure-requested', async (payload, ctx) => {
    if (!options.eraseRequestedPeople) {
      ctx.logger.info('person erasure skipped: no RETENTION_DATABASE_URL (the request waits)');
      return;
    }
    const organisation = (payload as { organisation?: unknown }).organisation;
    const { erased, refused, failed } = await options.eraseRequestedPeople(
      typeof organisation === 'string' ? organisation : undefined,
    );
    reportFailed('requested person erasure', failed, ctx.logger);
    ctx.logger.info(
      { erased: erased.length, refused: refused.map((r) => r.reason) },
      'requested person erasure done',
    );
  });

  registry.registerSystem('maintenance.partition-rotate', async (_payload, ctx) => {
    const url = options.ownerDatabaseUrl;
    if (!url)
      throw new Error('partition rotation needs the owner connection (MAINTENANCE_DATABASE_URL)');
    const created = await withOwnerClient(
      url,
      (client) => ensurePartitions(client),
      'partition-rotate',
    );
    ctx.logger.info({ created }, 'partition rotation done');

    const retentionUrl = options.retentionDatabaseUrl;
    if (!retentionUrl || !options.retention) {
      ctx.logger.info('partition retention skipped: no RETENTION_DATABASE_URL');
      return;
    }
    const retention = options.retention;
    const { dropped, keepsFrom } = await withOwnerClient(
      retentionUrl,
      (client) => dropExpiredPartitions(client, retention, { subject: 'scheduler' }),
      'partition-retention',
    );
    ctx.logger.info({ dropped, keeps_from: keepsFrom }, 'partition retention done');

    // M5-AUD-02 (ED-73): then each organisation's own, shorter audit retention (rows, under its RLS context)
    const purged = await withOwnerClient(
      retentionUrl,
      (client) =>
        purgeExpiredAuditEntries(
          client,
          retention.auditLogMonths,
          { subject: 'scheduler' },
          new Date(),
          { planGraceDays: options.planGraceDays },
        ),
      'audit-retention',
    );
    ctx.logger.info(
      { organisations: purged.length, deleted: purged.reduce((n, p) => n + p.deleted, 0) },
      'audit retention done',
    );

    // 0.8.5 (ED-93, lawyer brief F-1, F-2): then the records that had no end (sessions, security log, operator audit,
    // notifications, Contact support messages, sign-ups)
    if (options.records) {
      const records = options.records;
      const done = await withOwnerClient(
        retentionUrl,
        (client) => purgeExpiredRecords(client, records, { subject: 'scheduler' }),
        'record-retention',
      );
      ctx.logger.info(
        { deleted: done.deleted, signups_expired: done.signupsExpired },
        'record retention done',
      );
    }

    // AUDIT B.163 (ED-112): then the billing records past their 8 financial years (payments, refunds, invoices and
    // credit notes with their PDFs, the subscriptions of purged organisations)
    if (options.storage) {
      const storage = options.storage;
      const billing = await withOwnerClient(
        retentionUrl,
        (client) =>
          purgeExpiredBillingRecords(client, storage, { subject: 'scheduler' }, new Date(), {
            batchSize: options.records?.batchSize,
          }),
        'billing-retention',
      );
      ctx.logger.info(
        { deleted: billing.deleted, objects: billing.objects, before: billing.before },
        'billing retention done',
      );
    } else {
      ctx.logger.info('billing retention skipped: no file storage');
    }
  });
}
