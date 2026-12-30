import { RECEIPT_TOKEN_KEEP_DAYS } from '../config/receipt-token.js';
import type { Queryable } from '../db/maintenance.js';
import type { RetentionActor } from './actor.js';
import { insertOperatorAudit } from './partitions.js';

/**
 * How long the records that used to be kept forever are kept (0.8.5, ED-93; lawyer brief F-1, F-2). Each one is a
 * PROPOSAL to confirm with the lawyer, configurable by environment (`RETENTION_*`, src/config/env.ts).
 */
export interface RecordRetention {
  /** Sign-in sessions (browser, phone, our operators'): days after they ended. Default 90. */
  sessionDays: number;
  /** `identity.security_event`: whole months. Default 12. */
  securityEventMonths: number;
  /** `identity.operator_audit`: whole months (the purge, erasure and billing records are kept). Default 24. */
  operatorAuditMonths: number;
  /** `app.notification` (read or not) and `app.notification_delivery`: whole months. Default 12. */
  notificationMonths: number;
  /** `app.support_request` and the console's copy: whole months after their last change. Default 24. */
  supportRequestMonths: number;
  /** `identity.signup_request`: days after it ended or was left unfinished. Default 30. */
  signupDays: number;
  /** Rows one transaction deletes at most. */
  batchSize: number;
}

/**
 * Operator audit rows this retention never deletes: our proof that an organisation was purged or a person erased (ids
 * and counts only), and the billing records (the evidence of a refused or refunded payment, kept with the invoices:
 * the billing retention deletes them after 8 financial years, AUDIT B.163, ED-112).
 */
export const KEPT_OPERATOR_AUDIT_ACTIONS = [
  'operator.organisation.purged',
  'operator.person.erased',
] as const;
export const KEPT_OPERATOR_AUDIT_PREFIX = 'operator.billing.';

export interface RecordPurge {
  /** Rows deleted per table (`identity.session`, `app.notification`, ...); tables with none are left out. */
  deleted: Record<string, number>;
  /** Expired sign-ups whose password and link hashes were cleared (the row stays until its period ends). */
  signupsExpired: number;
  /** The cutoffs applied (ISO times). */
  cutoffs: Record<string, string>;
}

const DAY_MS = 86_400_000;

/** `now` minus whole months (UTC, same day of the month; a shorter month ends on its last day). */
export function monthsBefore(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** The cutoff of each record kind: rows older than (or ended before) it are deleted. Pure, for the unit tests. */
export function recordCutoffs(now: Date, r: RecordRetention): Record<string, Date> {
  return {
    session: new Date(now.getTime() - r.sessionDays * DAY_MS),
    security_event: monthsBefore(now, r.securityEventMonths),
    operator_audit: monthsBefore(now, r.operatorAuditMonths),
    notification: monthsBefore(now, r.notificationMonths),
    support_request: monthsBefore(now, r.supportRequestMonths),
    signup_request: new Date(now.getTime() - r.signupDays * DAY_MS),
    // ED-109: not configurable; the same period the next stored link applies (receipt-links.ts)
    receipt_token: new Date(now.getTime() - RECEIPT_TOKEN_KEEP_DAYS * DAY_MS),
  };
}

/**
 * Deletes the records past their retention period (0.8.5, ED-93), as `app_retention` (the scheduler's daily partition
 * job after the audit retention, and `cli retention:run`). Idempotent: a second run finds nothing more and writes
 * nothing. Batched: each transaction deletes at most `batchSize` rows of one table (of one organisation for the tenant
 * tables) and writes, in the SAME transaction, one operator audit row `operator.retention.records_purged` (the table,
 * the number, the cutoff; never a name or an address), so a deletion is on record or did not happen.
 *
 *  - Sessions (`identity.session`, `identity.operator_session`): those that ENDED (signed out, revoked, or past their
 *    idle or absolute end) more than `sessionDays` ago; a phone's tokens go with its session (on delete cascade).
 *  - `identity.security_event` and `identity.operator_audit` older than their months; the operator audit keeps the
 *    purge, erasure and billing records ({@link KEPT_OPERATOR_AUDIT_ACTIONS}).
 *  - Per organisation, under its own row-level security context (FORCE RLS: a DELETE cannot reach another
 *    organisation's rows): notifications older than `notificationMonths` (read or not) with their delivery records,
 *    and the delivery records of that age; Contact support messages not changed for `supportRequestMonths`, with the
 *    operator console's copies of them.
 *  - Sign-ups (`identity.signup_request`): a request still waiting more than a day after its link or step expired loses
 *    its password and link hashes at once (status `expired`); requests that ended (expired or finished) or were left
 *    waiting more than `signupDays` ago are deleted. This replaces the api's sweep that only about 1 in 100 sign-ups ran.
 *  - The receiver's confirmation links (`identity.receipt_token`, ED-109): those expired more than
 *    `RECEIPT_TOKEN_KEEP_DAYS` days ago.
 *
 * Invoices, credit notes and the payment records are not touched here: they have their own period, 8 financial years
 * (`purgeExpiredBillingRecords`, AUDIT B.163, ED-112). There is no legal hold of single records in the product yet;
 * when one exists, it must be excluded here.
 */
export async function purgeExpiredRecords(
  client: Queryable,
  retention: RecordRetention,
  actor: RetentionActor,
  now: Date = new Date(),
): Promise<RecordPurge> {
  const cut = recordCutoffs(now, retention);
  const limit = retention.batchSize;
  const deleted: Record<string, number> = {};
  const add = (table: string, n: number) => {
    if (n > 0) deleted[table] = (deleted[table] ?? 0) + n;
  };

  /** One table, batch after batch until a batch is not full; each batch its own transaction and audit row. */
  const sweep = async (
    table: string,
    cutoff: Date,
    del: (cutoff: Date) => Promise<number>,
    opts: { tenantId?: string; before?: () => Promise<void> } = {},
  ): Promise<void> => {
    for (;;) {
      let n = 0;
      try {
        await client.query('begin');
        if (opts.tenantId) {
          await client.query(`select set_config('app.tenant_id', $1, true)`, [opts.tenantId]);
        }
        if (opts.before) await opts.before();
        n = await del(cutoff);
        if (n > 0) {
          await insertOperatorAudit(client, {
            action: 'operator.retention.records_purged',
            actor,
            tenantId: opts.tenantId ?? null,
            detail: { table, deleted: n, before: cutoff.toISOString() },
          });
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => undefined);
        throw err;
      }
      add(table, n);
      if (n < limit) return;
    }
  };
  const count = async (sql: string, params: unknown[]): Promise<number> => {
    const { rows } = await client.query(
      `with gone as (${sql} returning 1) select count(*)::int as n from gone`,
      params,
    );
    return Number(rows[0]?.n ?? 0);
  };

  // ---- sign-in sessions that ended (the phone's tokens cascade)
  await sweep('identity.session', cut.session!, (c) =>
    count(
      `delete from identity.session where id in (
         select id from identity.session
          where least(expires_at, idle_expires_at, coalesce(revoked_at, 'infinity')) < $1
          limit $2)`,
      [c, limit],
    ),
  );
  await sweep('identity.operator_session', cut.session!, (c) =>
    count(
      `delete from identity.operator_session where id in (
         select id from identity.operator_session
          where least(expires_at, idle_expires_at, coalesce(revoked_at, 'infinity')) < $1
          limit $2)`,
      [c, limit],
    ),
  );

  // ---- the security log and our operator audit
  await sweep('identity.security_event', cut.security_event!, (c) =>
    count(
      `delete from identity.security_event where id in (
         select id from identity.security_event where at < $1 limit $2)`,
      [c, limit],
    ),
  );
  await sweep('identity.operator_audit', cut.operator_audit!, (c) =>
    count(
      `delete from identity.operator_audit where id in (
         select id from identity.operator_audit
          where at < $1 and action <> all ($3::text[]) and action not like $4
          limit $2)`,
      [c, limit, [...KEPT_OPERATOR_AUDIT_ACTIONS], `${KEPT_OPERATOR_AUDIT_PREFIX}%`],
    ),
  );

  // ---- the e-mailed confirmation links (ED-109)
  await sweep('identity.receipt_token', cut.receipt_token!, (c) =>
    count(
      `delete from identity.receipt_token where token_hash in (
         select token_hash from identity.receipt_token where expires_at < $1 limit $2)`,
      [c, limit],
    ),
  );

  // ---- sign-ups: secrets of the expired ones cleared at once, then the ended ones deleted after their period
  let signupsExpired = 0;
  try {
    await client.query('begin');
    signupsExpired = await count(
      `update identity.signup_request set status = 'expired', password_hash = null, token_hash = null,
            federated_provider = null, federated_subject = null
        where status in ('pending', 'needs_approval', 'approval_requested')
          and expires_at < $1::timestamptz - interval '1 day'`,
      [now],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  }
  await sweep('identity.signup_request', cut.signup_request!, (c) =>
    count(
      `delete from identity.signup_request where id in (
         select id from identity.signup_request
          where (status in ('completed', 'expired') and coalesce(completed_at, expires_at) < $1)
             or (status in ('pending', 'needs_approval', 'approval_requested') and expires_at < $1)
          limit $2)`,
      [c, limit],
    ),
  );

  // ---- per organisation: notifications and Contact support messages (FORCE RLS: its own rows only)
  const { rows: tenants } = await client.query(
    `select tenant_id::text as id from identity.tenant_directory order by tenant_id`,
  );
  // One transaction per organisation and batch for its five tables (most organisations have nothing to delete:
  // one round trip of statements each, not one transaction per table).
  const perTenant: Array<{ table: string; cutoff: Date; sql: string; withTenant?: boolean }> = [
    // M6-MOBL-03 (ED-95): a phone push of an old notification (push.receipts deletes them after 7 days; one left
    // behind, for example while PUSH_ENABLED was switched off, would hold its notification)
    {
      table: 'app.push_message',
      cutoff: cut.notification!,
      sql: `delete from app.push_message where id in (
              select m.id from app.push_message m
               where m.created_at < $1
                  or m.notification_id in (select n.id from app.notification n where n.created_at < $1)
               limit $2)`,
    },
    {
      table: 'app.notification_delivery',
      cutoff: cut.notification!,
      sql: `delete from app.notification_delivery where id in (
              select d.id from app.notification_delivery d
               where d.created_at < $1
                  or d.notification_id in (select n.id from app.notification n where n.created_at < $1)
               limit $2)`,
    },
    {
      table: 'app.notification',
      cutoff: cut.notification!,
      sql: `delete from app.notification where id in (
              select n.id from app.notification n
               where n.created_at < $1
                 and not exists (select 1 from app.notification_delivery d where d.notification_id = n.id)
               limit $2)`,
    },
    {
      table: 'identity.support_request_lookup',
      cutoff: cut.support_request!,
      withTenant: true,
      sql: `delete from identity.support_request_lookup where id in (
              select l.id from identity.support_request_lookup l
               where l.tenant_id = $3::uuid
                 and (exists (select 1 from app.support_request s
                               where s.reference = l.reference and s.updated_at < $1)
                      or (l.created_at < $1
                          and not exists (select 1 from app.support_request s where s.reference = l.reference)))
               limit $2)`,
    },
    {
      table: 'app.support_request',
      cutoff: cut.support_request!,
      sql: `delete from app.support_request where id in (
              select id from app.support_request where updated_at < $1 limit $2)`,
    },
  ];
  for (const t of tenants) {
    const tenantId = String(t.id);
    for (;;) {
      let full = false;
      try {
        await client.query('begin');
        await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
        const batch: Array<[string, number]> = [];
        for (const step of perTenant) {
          const n = await count(
            step.sql,
            step.withTenant ? [step.cutoff, limit, tenantId] : [step.cutoff, limit],
          );
          if (n > 0) {
            await insertOperatorAudit(client, {
              action: 'operator.retention.records_purged',
              actor,
              tenantId,
              detail: { table: step.table, deleted: n, before: step.cutoff.toISOString() },
            });
            batch.push([step.table, n]);
          }
          if (n >= limit) full = true;
        }
        await client.query('commit');
        for (const [table, n] of batch) add(table, n);
      } catch (err) {
        await client.query('rollback').catch(() => undefined);
        throw err;
      }
      if (!full) break;
    }
  }

  const cutoffs = Object.fromEntries(
    Object.entries(cut).map(([k, v]) => [k, v.toISOString()]),
  ) as Record<string, string>;
  return { deleted, signupsExpired, cutoffs };
}
