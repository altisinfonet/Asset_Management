import { ensurePartitions, withOwnerClient } from '../db/maintenance.js';
import {
  dropExpiredPartitions,
  purgeExpiredAuditEntries,
  type PartitionRetention,
} from '../retention/index.js';
import type { JobHandlerRegistry } from './registry.js';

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
    /** ED-81: the plan's grace after a contract end (which plan's audit maximum applies), `PLAN_GRACE_DAYS`. */
    planGraceDays?: number;
    /** ED-80: erases the deleted accounts whose grace has passed (bound to the retention pool), if configured. */
    eraseDueAccounts?: () => Promise<{ erased: unknown[]; refused: Array<{ reason: string }> }>;
  },
): void {
  registry.registerTenant('tenant.heartbeat', async (payload, ctx) => {
    ctx.logger.debug({ tenant_id: ctx.tenantId, bucket: payload.bucket }, 'tenant heartbeat');
  });

  // M6-MOBL-02 (ED-80): the erasure of deleted accounts after their grace, as the retention role
  registry.registerSystem('account.deletion-erase', async (_payload, ctx) => {
    if (!options.eraseDueAccounts) {
      ctx.logger.info('account erasure skipped: no RETENTION_DATABASE_URL');
      return;
    }
    const { erased, refused } = await options.eraseDueAccounts();
    if (erased.length > 0 || refused.length > 0) {
      ctx.logger.info(
        { erased: erased.length, refused: refused.map((r) => r.reason) },
        'account erasure done',
      );
    }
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
  });
}
