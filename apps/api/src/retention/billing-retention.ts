import type { Queryable } from '../db/maintenance.js';
import type { StorageAdapter } from '../ports/index.js';
import type { RetentionActor } from './actor.js';
import { insertOperatorAudit } from './partitions.js';

/**
 * How long the billing records are kept (AUDIT B.163, ED-112; founder 2026-12-30: "keep payment records for 8 years"):
 * 8 whole Indian financial years (April to March) after the one of the record's last date. GST law keeps the accounts
 * and invoices 72 months from the due date of the year's annual return (Section 36 CGST Act, Rule 56), the Companies
 * Act the books of account for the 8 financial years before the current one (Section 128(5)); 8 whole financial years
 * after the year of the record meets both, and is always at least 8 years after the record itself.
 */
export const BILLING_RETENTION_YEARS = 8;

/** Indian Standard Time is UTC+05:30 all year. */
const IST_OFFSET_MS = 330 * 60_000;

/**
 * The first instant still kept: 1 April 00:00 (Indian time) of the financial year {@link BILLING_RETENTION_YEARS}
 * before the current one. A record whose last date is before it is deleted. On any day of the financial year
 * 2035-36 the cutoff is 1 April 2027: the records of 2026-27 and earlier go. Pure, for the unit tests.
 */
export function billingRetentionCutoff(now: Date): Date {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  const year = local.getUTCMonth() >= 3 ? local.getUTCFullYear() : local.getUTCFullYear() - 1;
  return new Date(Date.UTC(year - BILLING_RETENTION_YEARS, 3, 1) - IST_OFFSET_MS);
}

export interface BillingPurge {
  /** Rows deleted per table (`identity.billing_payment`, `identity.billing_invoice`, ...); tables with none left out. */
  deleted: Record<string, number>;
  /** Stored invoice and credit-note PDFs removed. */
  objects: number;
  /** The cutoff applied (ISO time). */
  before: string;
}

/**
 * A payment's last date: the latest of its own dates, of its refunds' and of its invoices' and credit notes' (the
 * whole group is kept until its LAST record has run its period, then deleted together). `greatest` skips nulls.
 */
const LAST_DATE = `greatest(
  p.created_at, p.paid_at, p.failed_at, p.refunded_at, p.requested_at,
  (select max(greatest(r.created_at, r.processed_at, r.failed_at)) from identity.billing_refund r
    where r.payment_id = p.id),
  (select max(greatest(i.created_at, i.issued_on::timestamptz)) from identity.billing_invoice i
    where i.payment_id = p.id))`;

/**
 * Deletes the billing records past their retention (AUDIT B.163, ED-112), as `app_retention` (the scheduler's daily
 * partition job after the record retention, and `cli retention:run`). Every organisation's, purged or not; the
 * period is fixed by law, not configurable. Idempotent; batched (`batchSize` payments, or rows, per transaction), each
 * transaction writing one operator audit row `operator.retention.records_purged` per table (the table, the number,
 * the cutoff; never a name, an amount or an address), so a deletion is on record or did not happen.
 *
 *  1. Payment groups whose last date is before the cutoff: the payment, its refunds, its webhook event ids, its
 *     invoices and credit notes. The stored PDFs are deleted first (idempotent), then the rows in one statement (the
 *     credit notes point at the invoices: the foreign key is checked at the end of the statement); the rows are
 *     selected again under a lock, so a group that changed meanwhile is left for the next run. An invoice whose
 *     payment row is missing goes by its own date.
 *  2. Subscriptions that are over (cancelled, lapsed, replaced, abandoned), with no payment left, ended before the
 *     cutoff and whose organisation no longer exists (purged) or never did (a sign-up never finished), with their
 *     mandates and price notices. A live organisation's subscriptions stay with it.
 *  3. Webhook event ids received before the cutoff, and our operator audit's billing records (`operator.billing.*`,
 *     kept by the record retention "with the invoices") older than it.
 */
export async function purgeExpiredBillingRecords(
  client: Queryable,
  storage: Pick<StorageAdapter, 'delete'>,
  actor: RetentionActor,
  now: Date = new Date(),
  options: { batchSize?: number } = {},
): Promise<BillingPurge> {
  const cutoff = billingRetentionCutoff(now);
  const limit = options.batchSize ?? 1000;
  const deleted: Record<string, number> = {};
  let objects = 0;
  const add = (table: string, n: number) => {
    if (n > 0) deleted[table] = (deleted[table] ?? 0) + n;
  };

  /** One transaction: `fn` returns rows deleted per table; each table with rows gets its audit row. */
  const inTx = async (fn: () => Promise<Record<string, number>>): Promise<number> => {
    let total = 0;
    try {
      await client.query('begin');
      const counts = await fn();
      for (const [table, n] of Object.entries(counts)) {
        if (n <= 0) continue;
        await insertOperatorAudit(client, {
          action: 'operator.retention.records_purged',
          actor,
          tenantId: null,
          detail: { table, deleted: n, before: cutoff.toISOString() },
        });
        total += n;
      }
      await client.query('commit');
      for (const [table, n] of Object.entries(counts)) add(table, n);
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    }
    return total;
  };

  // ---- 1. payment groups (and invoices without their payment)
  for (;;) {
    const { rows: due } = await client.query(
      `select p.id::text as id from identity.billing_payment p where ${LAST_DATE} < $1
        order by p.created_at limit $2`,
      [cutoff, limit],
    );
    const { rows: orphans } = await client.query(
      `select i.id::text as id from identity.billing_invoice i
        where greatest(i.created_at, i.issued_on::timestamptz) < $1
          and not exists (select 1 from identity.billing_payment p where p.id = i.payment_id)
        limit $2`,
      [cutoff, limit],
    );
    if (due.length === 0 && orphans.length === 0) break;
    const paymentIds = due.map((r) => String(r.id));
    const orphanIds = orphans.map((r) => String(r.id));
    const { rows: files } = await client.query(
      `select pdf_key from identity.billing_invoice
        where pdf_key is not null and (payment_id = any($1::uuid[]) or id = any($2::uuid[]))`,
      [paymentIds, orphanIds],
    );
    for (const f of files) {
      await storage.delete(String(f.pdf_key));
      objects++;
    }
    await inTx(async () => {
      // selected again, locked: a group that got a new record meanwhile is not due any more
      const { rows: locked } = await client.query(
        `select p.id from identity.billing_payment p
          where p.id = any($1::uuid[]) and ${LAST_DATE} < $2 for update`,
        [paymentIds, cutoff],
      );
      const ids = locked.map((r) => String(r.id));
      const { rows } = await client.query(
        `with inv as (delete from identity.billing_invoice
                       where payment_id = any($1::uuid[])
                          or (id = any($2::uuid[])
                              and not exists (select 1 from identity.billing_payment p
                                               where p.id = billing_invoice.payment_id))
                       returning 1),
              ref as (delete from identity.billing_refund where payment_id = any($1::uuid[]) returning 1),
              evt as (delete from identity.payment_event where payment_id = any($1::uuid[]) returning 1),
              pay as (delete from identity.billing_payment where id = any($1::uuid[]) returning 1)
         select (select count(*) from inv)::int as inv, (select count(*) from ref)::int as ref,
                (select count(*) from evt)::int as evt, (select count(*) from pay)::int as pay`,
        [ids, orphanIds],
      );
      const r = rows[0] ?? {};
      return {
        'identity.billing_invoice': Number(r.inv ?? 0),
        'identity.billing_refund': Number(r.ref ?? 0),
        'identity.payment_event': Number(r.evt ?? 0),
        'identity.billing_payment': Number(r.pay ?? 0),
      };
    });
    if (due.length < limit && orphans.length < limit) break;
  }

  // ---- 2. subscriptions that are over, of an organisation that is gone, with no payment left
  for (;;) {
    const n = await inTx(async () => {
      const { rows } = await client.query(
        `with doomed as (
           select s.id from identity.plan_subscription s
            where s.status in ('cancelled', 'lapsed', 'replaced', 'abandoned')
              and greatest(s.created_at, s.ended_at, s.abandoned_at, s.resolved_at) < $1
              and (s.tenant_id is null
                   or not exists (select 1 from identity.tenant_directory d where d.tenant_id = s.tenant_id))
              and not exists (select 1 from identity.billing_payment p where p.subscription_id = s.id)
              and not exists (select 1 from identity.plan_subscription r where r.replaces_id = s.id)
            limit $2
            for update of s skip locked),
              man as (delete from identity.payment_mandate where subscription_id in (select id from doomed)
                      returning 1),
              note as (delete from identity.price_notice where subscription_id in (select id from doomed)
                       returning 1),
              sub as (delete from identity.plan_subscription where id in (select id from doomed) returning 1)
         select (select count(*) from man)::int as man, (select count(*) from note)::int as note,
                (select count(*) from sub)::int as sub`,
        [cutoff, limit],
      );
      const r = rows[0] ?? {};
      return {
        'identity.payment_mandate': Number(r.man ?? 0),
        'identity.price_notice': Number(r.note ?? 0),
        'identity.plan_subscription': Number(r.sub ?? 0),
      };
    });
    if (n === 0) break;
  }

  // ---- 3. webhook event ids and our operator audit's billing records
  for (;;) {
    const n = await inTx(async () => {
      const { rows } = await client.query(
        `with gone as (delete from identity.payment_event where (provider_id, event_id) in (
                         select provider_id, event_id from identity.payment_event where received_at < $1 limit $2)
                       returning 1)
         select count(*)::int as n from gone`,
        [cutoff, limit],
      );
      return { 'identity.payment_event': Number(rows[0]?.n ?? 0) };
    });
    if (n < limit) break;
  }
  for (;;) {
    const n = await inTx(async () => {
      const { rows } = await client.query(
        `with gone as (delete from identity.operator_audit where id in (
                         select id from identity.operator_audit
                          where at < $1 and action like 'operator.billing.%' limit $2)
                       returning 1)
         select count(*)::int as n from gone`,
        [cutoff, limit],
      );
      return { 'identity.operator_audit': Number(rows[0]?.n ?? 0) };
    });
    if (n < limit) break;
  }

  return { deleted, objects, before: cutoff.toISOString() };
}
