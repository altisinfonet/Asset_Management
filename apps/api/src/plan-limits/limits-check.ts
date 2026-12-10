import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
  recountStorage,
} from '../control-plane/index.js';
import type { TenantJobContext } from '../jobs/index.js';
import {
  AUDIT_WRITER,
  type AuditWriter,
  OUTBOX_PUBLISHER,
  type OutboxPublisher,
} from '../ports/index.js';
import {
  decideAuditRetention,
  type RetentionDecision,
  storedRetentionMonths,
} from '../retention/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import { readRetentionState } from './retention-state.js';

export const PLAN_LIMITS_CHECK_JOB = 'plan.limits-check';

const USAGE_ROW = Prisma.sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

/** "1 month", "12 months". */
export const monthsText = (n: number): string => `${n} month${n === 1 ? '' : 's'}`;

/**
 * The daily per-tenant job of the plan limits (`plan.limits-check`, M6-TOPS-03, ED-81), in the organisation's own
 * tenant transaction (runtime role, RLS):
 *  1. recounts the bytes of its stored files (`app.plan_usage.storage_bytes`, which the attachment trigger keeps;
 *     the recount corrects any drift and is logged when it found one);
 *  2. decides the audit retention its plan allows ({@link decideAuditRetention}): a bigger plan at once; a smaller one
 *     after a notice: the Administrators get `plan.audit_retention_reduced` (in the app and by mail) and the
 *     organisation's audit log `plan.audit_retention_notice`; when the notice has run its course the new maximum is
 *     applied (`plan.audit_retention_applied`) and the next purge of the retention role keeps only that long.
 * Replay-safe: every step reads the state it changes, so a second run the same day changes nothing.
 */
@Injectable()
export class PlanLimitsCheck {
  constructor(
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run(ctx: TenantJobContext, now: Date = new Date()): Promise<RetentionDecision> {
    const trx = ctx.tx;
    const storage = await recountStorage(trx);
    if (storage.before !== null && storage.before !== storage.after) {
      ctx.logger.info(
        { tenant_id: ctx.tenantId, before: storage.before, after: storage.after },
        'stored bytes recounted (the counter had drifted)',
      );
    }
    return this.auditRetention(trx, ctx.tenantId, now);
  }

  async auditRetention(trx: Tx, tenantId: string, now: Date): Promise<RetentionDecision> {
    const e = await this.source.entitlementsFor(tenantId, trx);
    const state = await readRetentionState(trx);
    const tenant = await trx.tenant.findFirst({ select: { settings: true } });
    const [oldest] = await trx.$queryRaw<Array<{ at: Date | null }>>`
      select min(at) as at from app.audit_log`;
    const decision = decideAuditRetention({
      state,
      planMonths: e.quotas.auditRetentionMonths,
      serviceMonths: this.config.AUDIT_LOG_RETENTION_MONTHS,
      storedMonths: storedRetentionMonths(tenant?.settings),
      oldestEntryAt: oldest?.at ?? null,
      now,
      noticeDays: this.config.AUDIT_RETENTION_NOTICE_DAYS,
    });
    if (decision.kind === 'none') return decision;
    // the usage row exists: the storage recount (or an earlier run) created it
    await trx.$executeRaw`insert into app.plan_usage (tenant_id) values (${USAGE_ROW}) on conflict (tenant_id) do nothing`;
    if (decision.kind === 'apply') {
      await trx.$executeRaw`
        update app.plan_usage
           set audit_max_months = ${decision.months}, audit_pending_months = null, audit_notice_at = null,
               audit_purge_from = null, updated_at = now()
         where tenant_id = ${USAGE_ROW}`;
      if (decision.reason === 'notice_passed' || (state?.pendingMonths ?? null) !== null) {
        await this.audit.write(trx, {
          action:
            decision.reason === 'notice_passed'
              ? 'plan.audit_retention_applied'
              : 'plan.audit_retention_notice_withdrawn',
          entityType: 'tenant',
          entityId: tenantId,
          before: { audit_max_months: state?.maxMonths ?? null },
          after: { audit_max_months: decision.months },
          meta: { plan: e.plan.key, reason: decision.reason },
        });
      }
      return decision;
    }
    await trx.$executeRaw`
      update app.plan_usage
         set audit_pending_months = ${decision.months}, audit_notice_at = ${now},
             audit_purge_from = ${decision.purgeFrom}::date, updated_at = now()
       where tenant_id = ${USAGE_ROW}`;
    await this.audit.write(trx, {
      action: 'plan.audit_retention_notice',
      entityType: 'tenant',
      entityId: tenantId,
      before: { retention_months: decision.fromMonths },
      after: { retention_months: decision.months },
      meta: { plan: e.plan.key, purge_from: decision.purgeFrom },
    });
    await this.outbox.publish(trx, {
      type: 'plan.audit_retention_reduced',
      aggregateType: 'tenant',
      aggregateId: tenantId,
      payload: { plan: e.plan.name, months: decision.months, purgeFrom: decision.purgeFrom },
    });
    return decision;
  }
}
