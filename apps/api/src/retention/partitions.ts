import {
  isPartitionLockConflict,
  PARTITION_ATTEMPTS,
  partitionRetryPause,
  type Queryable,
} from '../db/maintenance.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { RetentionActor } from './actor.js';

/** How long each partitioned table keeps its rows (whole months; ED-62). */
export interface PartitionRetention {
  /** `app.audit_log`: AUDIT_LOG_RETENTION_MONTHS (default 36). */
  auditLogMonths: number;
  /** `app.asset_history`: ASSET_HISTORY_RETENTION_MONTHS (default 84). */
  assetHistoryMonths: number;
  /** `app.webhook_delivery`: WEBHOOK_DELIVERY_RETENTION_MONTHS (default 3; ED-74). */
  webhookDeliveryMonths: number;
}

export interface DroppedPartitions {
  dropped: string[];
  /** First day (UTC) of the oldest month each table keeps. */
  keepsFrom: { audit_log: string; asset_history: string; webhook_delivery: string };
}

/** The first day of the month `months` months before `now`'s month (UTC): every month before it has expired. */
export function retentionCutoff(now: Date, months: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  return d.toISOString().slice(0, 10);
}

const LOCK_TIMEOUT_MS = 200;

/**
 * Drops the monthly partitions of `app.audit_log`, `app.asset_history` and `app.webhook_delivery` (ED-74) whose whole month lies before the
 * table's retention cutoff (M4-DB-02, ED-62). Runs as `app_retention`, which OWNS those partitions (migration
 * 0241): PostgreSQL lets only the owner drop a table and SECURITY DEFINER is banned, so no other role (not
 * `app_user`) can. The default partitions are never dropped.
 *
 * Like `ensurePartitions` (ED-28 "Partition DDL yields"), it takes every lock it needs up front with NOWAIT
 * (the tables the partitions reference, then the parents) inside one transaction with a short `lock_timeout`, so
 * it never waits holding a lock and a busy writer only delays it; 55P03 / 40P01 roll back and retry with a
 * growing pause. The drop and its control-plane audit row (`operator.retention.partitions_dropped`, the names and
 * cutoffs) commit together; nothing to drop writes nothing.
 */
export async function dropExpiredPartitions(
  client: Queryable,
  retention: PartitionRetention,
  actor: RetentionActor,
  now: Date = new Date(),
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<DroppedPartitions> {
  const keepsFrom = {
    audit_log: retentionCutoff(now, retention.auditLogMonths),
    asset_history: retentionCutoff(now, retention.assetHistoryMonths),
    webhook_delivery: retentionCutoff(now, retention.webhookDeliveryMonths),
  };
  for (let attempt = 1; ; attempt++) {
    try {
      await client.query('begin');
      await client.query(`set local lock_timeout = '${LOCK_TIMEOUT_MS}ms'`);
      const { rows } = await client.query(
        `select c.relname as name
           from pg_class c
           join pg_inherits i on i.inhrelid = c.oid
           join pg_class p on p.oid = i.inhparent
          where c.relnamespace = 'app'::regnamespace and p.relnamespace = 'app'::regnamespace
            and p.relname in ('audit_log', 'asset_history', 'webhook_delivery')
            and c.relname ~ ('^' || p.relname || '_[0-9]{4}_[0-9]{2}$')
            and (to_date(right(c.relname, 7), 'YYYY_MM') + interval '1 month')::date
                <= case p.relname when 'audit_log' then $1::date when 'asset_history' then $2::date else $3::date end
          order by c.relname`,
        [keepsFrom.audit_log, keepsFrom.asset_history, keepsFrom.webhook_delivery],
      );
      const names = rows.map((r) => String(r.name));
      if (names.length === 0) {
        await client.query('commit');
        return { dropped: [], keepsFrom };
      }
      const { rows: refs } = await client.query(
        `select distinct format('%I.%I', n.nspname, r.relname) as rel
           from pg_constraint con
           join pg_class p on p.oid = con.conrelid
           join pg_class r on r.oid = con.confrelid
           join pg_namespace n on n.oid = r.relnamespace
          where con.contype = 'f' and p.relnamespace = 'app'::regnamespace
            and p.relname in ('audit_log', 'asset_history', 'webhook_delivery') and con.confrelid <> con.conrelid
          order by 1`,
      );
      if (refs.length > 0) {
        await client.query(
          `lock table ${refs.map((r) => String(r.rel)).join(', ')} in share row exclusive mode nowait`,
        );
      }
      await client.query(
        'lock table app.asset_history, app.audit_log, app.webhook_delivery in access exclusive mode nowait',
      );
      for (const name of names) {
        // names come from the catalogue and match ^[a-z_]+_[0-9]{4}_[0-9]{2}$
        await client.query(`drop table app."${name}"`);
      }
      await insertOperatorAudit(client, {
        action: 'operator.retention.partitions_dropped',
        actor,
        tenantId: null,
        detail: { dropped: names, keeps_from: keepsFrom },
      });
      await client.query('commit');
      return { dropped: names, keepsFrom };
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      if (!isPartitionLockConflict(err) || attempt >= PARTITION_ATTEMPTS) throw err;
      await pause(partitionRetryPause(attempt));
    }
  }
}

/** A control-plane audit row of a retention action (identity.operator_audit; ED-62), on the caller's connection. */
export async function insertOperatorAudit(
  client: Queryable,
  row: {
    action: string;
    actor: RetentionActor;
    tenantId: string | null;
    outcome?: 'succeeded' | 'failed';
    detail: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, detail)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      uuidv7(),
      row.action,
      row.outcome ?? 'succeeded',
      row.actor.operatorId ?? null,
      row.actor.subject.slice(0, 320),
      row.tenantId,
      JSON.stringify(row.detail),
    ],
  );
}
