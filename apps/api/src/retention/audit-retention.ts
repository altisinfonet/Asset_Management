import type { TenantPlanRow } from '../control-plane/index.js';
import type { Queryable } from '../db/maintenance.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { RetentionActor } from './actor.js';
import { insertOperatorAudit, retentionCutoff } from './partitions.js';

/**
 * The months an organisation chose for its audit log (`app.tenant.settings.audit_log.retention_months`, M5-AUD-02,
 * ED-73), or null (keep as long as the service does); anything malformed is null.
 */
export function storedRetentionMonths(settings: unknown): number | null {
  if (!settings || typeof settings !== 'object') return null;
  const audit = (settings as Record<string, unknown>).audit_log;
  if (!audit || typeof audit !== 'object') return null;
  const months = (audit as Record<string, unknown>).retention_months;
  return typeof months === 'number' && Number.isInteger(months) && months >= 1 ? months : null;
}

/** The retention in force: the organisation's choice, never above the service's maximum. */
export function effectiveRetentionMonths(stored: number | null, maxMonths: number): number {
  return stored === null ? maxMonths : Math.min(stored, maxMonths);
}

/**
 * The plan's part of the audit retention (ED-81), as `app.plan_usage` records it: the maximum the purge applies
 * (`maxMonths`; null = never evaluated = the service maximum) and a reduction announced to the Administrators but not
 * applied yet (`pendingMonths` from `purgeFrom`).
 */
export interface RetentionPlanState {
  maxMonths: number | null;
  pendingMonths: number | null;
  noticeAt: Date | null;
  purgeFrom: string | null;
}

/**
 * The plan maximum the purge applies (ED-81): a bigger plan counts at once (an upgrade never waits for the daily
 * job), a smaller one only once the daily job applied it after the notice; never above the service maximum.
 */
export function purgeMaximum(
  state: Pick<RetentionPlanState, 'maxMonths'> | null,
  planMonths: number,
  serviceMonths: number,
): number {
  const applied = state?.maxMonths ?? serviceMonths;
  return Math.min(serviceMonths, Math.max(applied, planMonths));
}

/** What the daily `plan.limits-check` job does with the plan's audit retention (pure, for the unit tests). */
export type RetentionDecision =
  | { kind: 'none' }
  | {
      kind: 'apply';
      months: number;
      /**
       * `first`: the first evaluation; `raised`: a bigger (or the same) plan; `no_loss`: nothing would be deleted;
       * `notice_passed`: the notice of a smaller plan has run its course.
       */
      reason: 'first' | 'raised' | 'no_loss' | 'notice_passed';
    }
  | { kind: 'notice'; months: number; purgeFrom: string; fromMonths: number };

const DAY_MS = 86_400_000;

/**
 * The rule of ED-81: the plan sets the LONGEST the audit log is kept; the organisation's own setting (ED-73) may keep
 * less. A bigger plan (or the same) applies at once and ends any notice. A smaller one never shortens the log at once:
 *  - when it would delete nothing (the organisation's own setting is already as short, or no entry is older than the
 *    new cutoff), it applies at once;
 *  - otherwise the Administrators get a notice and the new maximum applies `noticeDays` later (`purgeFrom`); a further
 *    change of the plan during the notice starts a new notice (never an earlier purge than announced).
 * Every organisation that existed before 0600 starts from the service maximum (it kept everything), so one on Free
 * gets the notice first, from this release.
 */
export function decideAuditRetention(input: {
  state: RetentionPlanState | null;
  planMonths: number;
  serviceMonths: number;
  /** The organisation's own choice (ED-73), or null. */
  storedMonths: number | null;
  /** The oldest entry of the organisation's log (null: empty). */
  oldestEntryAt: Date | null;
  now: Date;
  noticeDays: number;
  /** The organisation's day at `now` (its time zone, ED-84); the UTC day when not given. */
  today?: string;
}): RetentionDecision {
  const { state, serviceMonths } = input;
  const target = Math.min(input.planMonths, serviceMonths);
  const current = state?.maxMonths ?? serviceMonths;
  if (target >= current) {
    if (state?.maxMonths === target && state.pendingMonths === null) return { kind: 'none' };
    return {
      kind: 'apply',
      months: target,
      reason:
        !state || (state.maxMonths === null && state.pendingMonths === null) ? 'first' : 'raised',
    };
  }
  const own = input.storedMonths ?? Number.POSITIVE_INFINITY;
  const keptNow = Math.min(own, current);
  const keptAfter = Math.min(own, target);
  const wouldDelete =
    input.oldestEntryAt !== null &&
    input.oldestEntryAt.getTime() <
      Date.parse(`${retentionCutoff(input.now, keptAfter)}T00:00:00Z`);
  if (keptAfter >= keptNow || !wouldDelete) {
    return { kind: 'apply', months: target, reason: 'no_loss' };
  }
  // ED-84: the days of the notice are the organisation's days
  const todayText = input.today ?? input.now.toISOString().slice(0, 10);
  if (state?.pendingMonths === target && state.purgeFrom) {
    const due = state.purgeFrom <= todayText;
    return due ? { kind: 'apply', months: target, reason: 'notice_passed' } : { kind: 'none' };
  }
  const today = Date.parse(`${todayText}T00:00:00Z`);
  const purgeFrom = new Date(today + input.noticeDays * DAY_MS).toISOString().slice(0, 10);
  return { kind: 'notice', months: target, purgeFrom, fromMonths: keptNow };
}

/** The plan's audit retention of the organisation whose RLS context is set (no row = never evaluated). */
export async function readRetentionPlanState(
  client: Queryable,
): Promise<RetentionPlanState | null> {
  const { rows } = await client.query(
    `select audit_max_months, audit_pending_months, audit_notice_at, audit_purge_from::text as audit_purge_from
       from app.plan_usage`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    maxMonths: row.audit_max_months === null ? null : Number(row.audit_max_months),
    pendingMonths: row.audit_pending_months === null ? null : Number(row.audit_pending_months),
    noticeAt: (row.audit_notice_at as Date | null) ?? null,
    purgeFrom: (row.audit_purge_from as string | null) ?? null,
  };
}

export interface AuditPurge {
  tenantId: string;
  months: number;
  /** First day (UTC) of the oldest month kept. */
  keepsFrom: string;
  deleted: number;
}

/**
 * Removes, organisation by organisation, the audit entries older than the organisation's own retention (M5-AUD-02,
 * ED-73), never kept longer than its plan allows (ED-81: {@link purgeMaximum}). Runs as `app_retention` (the scheduler's daily partition job and `retention:run`), after the partition drop
 * that enforces the service-wide maximum.
 *
 * Why rows and not partitions: the monthly partitions are SHARED by every organisation, so dropping one would remove
 * every organisation's month; a per-organisation retention can only delete that organisation's rows. Each
 * organisation is one transaction under its OWN row-level security context (`app.tenant_id`, transaction-local): the
 * DELETE cannot reach another organisation's rows whatever its WHERE clause says (`app_retention` is NOBYPASSRLS and
 * FORCE RLS binds it). In the same transaction it writes the organisation's own audit entry `audit_log.purged`
 * (actor `system`, the number of entries and the cutoff; the retention role holds INSERT on the parent for this,
 * migration 0400) and the control-plane row `operator.retention.audit_purged`, so the removal is on record in both
 * places or did not happen. Nothing to remove writes nothing. An organisation that keeps the maximum (or chose more)
 * is left to the partition drop.
 *
 * Cutoffs are whole months, like the partitions: with 12 months, on any day of December 2026 the entries before
 * 1 December 2025 are removed.
 */
export async function purgeExpiredAuditEntries(
  client: Queryable,
  maxMonths: number,
  actor: RetentionActor,
  now: Date = new Date(),
  options: { planGraceDays?: number } = {},
): Promise<AuditPurge[]> {
  const { rows: tenants } = await client.query(
    `select tenant_id::text as id from identity.tenant_directory order by tenant_id`,
  );
  const purged: AuditPurge[] = [];
  for (const t of tenants) {
    const tenantId = String(t.id);
    try {
      await client.query('begin');
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      const { rows } = await client.query(`select settings from app.tenant`);
      const stored = storedRetentionMonths(rows[0]?.settings);
      // ED-81: the plan's maximum (a smaller plan only once its notice passed, see purgeMaximum)
      const { rows: plans } = await client.query(
        `select plan_key, payment, asset_limit, user_limit, addons, contract_start, contract_end, grace_days,
                storage_limit_bytes, audit_retention_months
           from identity.tenant_plan where tenant_id = $1::uuid`,
        [tenantId],
      );
      // loaded when the purge runs, not at import: the control plane's modules import the jobs, which import this
      // file (an import cycle at start-up)
      const { resolveEntitlements } = await import('../control-plane/index.js');
      const planMonths = resolveEntitlements(
        tenantId,
        (plans[0] as TenantPlanRow | undefined) ?? null,
        now,
        options.planGraceDays ?? 14,
      ).quotas.auditRetentionMonths;
      const state = await readRetentionPlanState(client);
      const planMax = purgeMaximum(state, planMonths, maxMonths);
      const months = effectiveRetentionMonths(stored, planMax);
      if (rows.length === 0 || months >= maxMonths) {
        await client.query('commit');
        continue;
      }
      const keepsFrom = retentionCutoff(now, months);
      const { rows: counted } = await client.query(
        `with gone as (delete from app.audit_log where at < $1::date returning 1)
         select count(*)::int as n from gone`,
        [keepsFrom],
      );
      const deleted = Number(counted[0]?.n ?? 0);
      if (deleted > 0) {
        const meta = {
          deleted,
          before: keepsFrom,
          retention_months: months,
          // ED-81: whose limit it was: the organisation's own setting, or its plan's maximum
          set_by: stored !== null && stored <= planMax ? 'organisation' : 'plan',
        };
        await client.query(
          `insert into app.audit_log (id, tenant_id, actor_type, action, entity_type, diff)
           values ($1, nullif(current_setting('app.tenant_id', true), '')::uuid, 'system',
                   'audit_log.purged', 'audit_log', $2::jsonb)`,
          [uuidv7(), JSON.stringify({ meta })],
        );
        await insertOperatorAudit(client, {
          action: 'operator.retention.audit_purged',
          actor,
          tenantId,
          detail: meta,
        });
        purged.push({ tenantId, months, keepsFrom, deleted });
      }
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    }
  }
  return purged;
}
