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

export interface AuditPurge {
  tenantId: string;
  months: number;
  /** First day (UTC) of the oldest month kept. */
  keepsFrom: string;
  deleted: number;
}

/**
 * Removes, organisation by organisation, the audit entries older than the organisation's own retention (M5-AUD-02,
 * ED-73). Runs as `app_retention` (the scheduler's daily partition job and `retention:run`), after the partition drop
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
      const months = effectiveRetentionMonths(stored, maxMonths);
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
        const meta = { deleted, before: keepsFrom, retention_months: months };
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
