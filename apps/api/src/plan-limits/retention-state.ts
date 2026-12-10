import type { Entitlements } from '../control-plane/index.js';
import { purgeMaximum, type RetentionPlanState } from '../retention/index.js';
import type { Tx } from '../tenancy/index.js';

/** The plan's audit retention state of the caller's organisation (`app.plan_usage`, ED-81); null = never evaluated. */
export async function readRetentionState(trx: Tx): Promise<RetentionPlanState | null> {
  const rows = await trx.$queryRaw<
    Array<{
      audit_max_months: number | null;
      audit_pending_months: number | null;
      audit_notice_at: Date | null;
      audit_purge_from: string | null;
    }>
  >`select audit_max_months, audit_pending_months, audit_notice_at, audit_purge_from::text as audit_purge_from
      from app.plan_usage`;
  const row = rows[0];
  if (!row) return null;
  return {
    maxMonths: row.audit_max_months,
    pendingMonths: row.audit_pending_months,
    noticeAt: row.audit_notice_at,
    purgeFrom: row.audit_purge_from,
  };
}

/** What the screens say about the plan's audit retention (`GET /v1/plan`, `GET /v1/settings/audit-log`). */
export interface AuditRetentionView {
  /** The longest the plan keeps the audit log (never above the service maximum). */
  max_months: number;
  /** The plan maximum the purge applies today (higher than `max_months` while a reduction's notice runs). */
  in_force_months: number;
  /** A smaller plan's retention, announced and applied from `purge_from`; null when none is pending. */
  pending: { months: number; purge_from: string } | null;
}

export function auditRetentionView(
  e: Pick<Entitlements, 'quotas'>,
  state: RetentionPlanState | null,
  serviceMonths: number,
): AuditRetentionView {
  const planMonths = Math.min(e.quotas.auditRetentionMonths, serviceMonths);
  const inForce = purgeMaximum(state, planMonths, serviceMonths);
  return {
    max_months: planMonths,
    in_force_months: inForce,
    // a notice is shown while the plan is still below what is kept (a later upgrade ends it at once)
    pending:
      planMonths < inForce && state?.pendingMonths != null && state.purgeFrom
        ? { months: state.pendingMonths, purge_from: state.purgeFrom }
        : null,
  };
}
