import { createHash } from 'node:crypto';
import { DEBIT_AFTER_CANCEL } from '../billing/payment-notes.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { StorageAdapter } from '../ports/index.js';
import { Prisma, type TenancyService, type Tx } from '../tenancy/index.js';
import { type RetentionActor, RetentionRefusedError } from './actor.js';

/**
 * The sign-in and control-plane rows that carry the organisation's id (`tenant_id`); deleted with its data.
 * The operator audit is kept: it is our record that the organisation existed and was purged. `auth_throttle`
 * holds hashed buckets with no organisation id (they expire within days).
 */
export const IDENTITY_TENANT_TABLES = [
  'login_identity',
  'credential',
  'mfa_factor',
  'mfa_recovery_code',
  'mfa_challenge',
  'password_reset_token',
  'mobile_auth_code',
  'external_identity',
  'api_key_lookup',
  'invitation_token',
  // V1.1-6 (ED-109): the links in the receivers' mails
  'receipt_token',
  'security_event',
  'session',
  // M5-API-02 (ED-75): the rate limit's counters and the organisation's override (before the directory row)
  'api_request_window',
  'tenant_api_limit',
  // M6 (ED-77, ED-78): the plan, the completed sign-up and its funnel events (before the directory row)
  'tenant_plan',
  'signup_request',
  'signup_funnel',
  // M6-BILL-01 (ED-79): its Razorpay subscriptions and the webhook events of them (before the directory row)
  'billing_subscription',
  'billing_event',
  // M6-BILL-01 (ED-85): the payments engine's rows. AUDIT B.163 (ED-112): the payments, refunds, the subscriptions
  // they point at and the webhook event ids are KEPT with the invoices and credit notes (8 years, see
  // KEPT_BILLING_TABLES); the saved payment methods (they could be charged), the price notices and the billing
  // details (they point at the directory row; the invoices carry their own copy) go
  'payment_mandate',
  'price_notice',
  'billing_profile',
  // M6-MOBL-02 (ED-80): its account deletions (they point at the directory row and the organisation's logins)
  'account_deletion',
  // M6-TOPS-04 (ED-82): its support sessions and grants (they point at the directory row)
  'support_session_lookup',
  'support_grant_lookup',
  // M6-TOPS-06 follow-up (ED-83): the copies of its Contact support messages (they point at the directory row)
  'support_request_lookup',
  // M6-TOPS-03 (ED-96): its usage counters (no foreign key)
  'tenant_usage_hourly',
  'tenant_usage_daily',
  'tenant_usage_summary',
  // M6-TOPS-02 (ED-94): its cancellation and legal hold (the tombstone, written in the same transaction, stays)
  'tenant_lifecycle',
  'tenant_overview',
  'tenant_directory',
] as const;

/**
 * AUDIT B.163 (ED-112, founder 2026-12-30: "keep payment records for 8 years"): the billing rows the purge keeps,
 * without the payer's personal data, until the retention deletes them with the invoices
 * (`purgeExpiredBillingRecords`, 8 financial years). `billing_invoice` is not listed: the purge never touched it.
 */
export const KEPT_BILLING_TABLES = [
  'plan_subscription',
  'billing_payment',
  'billing_refund',
  'payment_event',
] as const;

/**
 * Makes the organisation's kept billing rows inert and impersonal (AUDIT B.163, ED-112), in the purge's transaction:
 *  - subscriptions: the payer's name, e-mail and phone cleared, the creator's address dropped from `created_by` (the
 *    Administrator's address becomes `administrator`, `in_app:<address>` becomes `in_app`, `signup` stays), the
 *    operator's free-text refund note cleared; never charged again
 *    (`next_charge_at` cleared, cancelled at the period end, no mandate: the mandates are deleted with the purge); an
 *    unfinished checkout (`incomplete`) is abandoned, so a payment reported later is refunded, never activated;
 *  - payments not settled yet: a checkout or an approval still open is cancelled; a renewal debit already under way
 *    gets the engine's "refunded when it is debited" mark (the same as a customer's Cancel during the debit).
 * Amounts, tax, currency, dates, status, the provider and its ids, the location evidence (countries only) and the
 * links to the invoices and credit notes stay as they are. Returns the numbers kept.
 */
async function keepBillingRecords(trx: Tx, tenantId: string): Promise<Record<string, number>> {
  await trx.$executeRaw`
    update identity.billing_payment
       set status = case when status in ('created', 'requires_approval') then 'cancelled' else status end,
           failure_reason = case when status = 'pending' and kind = 'renewal' then ${DEBIT_AFTER_CANCEL}
                                 else failure_reason end,
           updated_at = now()
     where subscription_id in (select id from identity.plan_subscription where tenant_id = ${tenantId}::uuid)
       and status in ('created', 'pending', 'requires_approval')`;
  const subscriptions = await trx.$queryRaw<Array<{ n: number }>>`
    with cleared as (
      update identity.plan_subscription
         set customer_name = null, customer_email = null, customer_phone = null,
             created_by = case when created_by = 'signup' then created_by
                               when starts_with(created_by, 'in_app:') then 'in_app'
                               else 'administrator' end,
             refund_note = null, mandate_id = null, next_charge_at = null, cancel_at_period_end = true,
             status = case when status = 'incomplete' then 'abandoned' else status end,
             abandoned_at = case when status = 'incomplete' then coalesce(abandoned_at, now()) else abandoned_at end,
             ended_at = coalesce(ended_at, now()),
             updated_at = now()
       where tenant_id = ${tenantId}::uuid
      returning 1)
    select count(*)::int as n from cleared`;
  const counts = await trx.$queryRaw<Array<{ payments: number; refunds: number }>>`
    select (select count(*)::int from identity.billing_payment
             where subscription_id in (select id from identity.plan_subscription where tenant_id = ${tenantId}::uuid))
             as payments,
           (select count(*)::int from identity.billing_refund r
             where r.payment_id in (select p.id from identity.billing_payment p
                                     join identity.plan_subscription s on s.id = p.subscription_id
                                    where s.tenant_id = ${tenantId}::uuid)) as refunds`;
  return {
    'identity.plan_subscription': Number(subscriptions[0]?.n ?? 0),
    'identity.billing_payment': Number(counts[0]?.payments ?? 0),
    'identity.billing_refund': Number(counts[0]?.refunds ?? 0),
  };
}

export interface PurgeTenantResult {
  tenantId: string;
  slug: string;
  /** Rows deleted per table (`app.asset`, `identity.session`, ...); tables with none are left out. */
  rows: Record<string, number>;
  /** Stored files removed through the storage port (originals, thumbnails, exports, label sheets). */
  objects: number;
  /** AUDIT B.163 (ED-112): the billing rows kept for 8 years without personal data (tables with none left out). */
  kept: Record<string, number>;
}

/** SHA-256 (hex) of a lower-cased, trimmed text: the tombstone's slug and name (ED-94: no clear text kept). */
export const tombstoneHash = (text: string): string =>
  createHash('sha256').update(text.trim().toLowerCase(), 'utf8').digest('hex');

/** Tenant tables of schema `app` (partitioned parents, never partitions) and the column that holds the tenant. */
async function tenantTables(trx: Tx): Promise<Array<{ name: string; key: 'tenant_id' | 'id' }>> {
  return trx.$queryRaw<Array<{ name: string; key: 'tenant_id' | 'id' }>>`
    select c.relname as name,
           case when exists (select 1 from pg_attribute a
                              where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
                then 'tenant_id' else 'id' end as key
      from pg_class c
     where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
     order by c.relname`;
}

const ident = (name: string): Prisma.Sql => {
  // catalogue names only (and the fixed list above); quoted all the same
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected relation name ${name}`);
  return Prisma.raw(`"${name}"`);
};

/**
 * Every object key the organisation's rows point at: attachment originals and thumbnails, export files, label
 * sheets, full data export archives (M4-SHA-02). Read under its own RLS context.
 */
export async function tenantObjectKeys(trx: Tx): Promise<string[]> {
  const rows = await trx.$queryRaw<Array<{ key: string }>>`
    select storage_key as key from app.attachment where storage_key is not null
    union select thumb_key from app.attachment where thumb_key is not null
    union select storage_key from app.export_job where storage_key is not null
    union select storage_key from app.label_batch where storage_key is not null
    union select storage_key from app.data_export where storage_key is not null`;
  return rows.map((r) => r.key);
}

/**
 * Offboarding purge of ONE organisation (M4-DB-02, ED-62), as `app_retention` over its own pool:
 *  1. refused unless `confirm` repeats the slug and the organisation is suspended (never an active one; a purge
 *     that failed half-way left it `pending_deletion`, which may be purged again);
 *  2. the directory says `pending_deletion` from here on: no sign-in, request or job of it is served;
 *  3. its stored files are deleted through the storage port (idempotent; first, so a failure leaves the rows that
 *     name them and the purge can simply run again);
 *  4. ONE transaction under the organisation's RLS context: one statement deletes every row of every tenant table
 *     and its sign-in, overview and directory rows (writable CTEs: the foreign keys are checked at the end of the
 *     statement, so neither the order of the tables nor a cycle between them matters), then the control-plane
 *     operator audit row `operator.organisation.purged` with the counts, committed together, and (M6-TOPS-02, ED-94)
 *     the organisation's tombstone (`identity.tenant_tombstone`: its id, hashes of its slug and name, plan, dates and
 *     counts; no personal data). Before that statement, in the same transaction (AUDIT B.163, ED-112), the payment
 *     records are kept: the subscriptions, payments, refunds and webhook event ids stay, inert and without the payer's
 *     personal data ({@link keepBillingRecords}), with the invoices and credit notes the purge never touched; the
 *     retention deletes them all together after 8 financial years (`purgeExpiredBillingRecords`).
 * Refused while an operator's legal hold is on (`identity.tenant_lifecycle.legal_hold`, ED-94), and (AUDIT B.159, ED-111)
 * while a card subscription of it is live or a Merchant of Record's mandate is not cancelled (the scheduler's purge ends
 * them at the provider first: `LifecycleJobDeps.endBilling`).
 * A tenant table added later is covered automatically (read from the catalogue); the role audit makes sure
 * `app_retention` can delete from it.
 */
export async function purgeTenant(
  deps: { retention: TenancyService; storage: StorageAdapter },
  input: { slug: string; confirm: string; actor: RetentionActor },
): Promise<PurgeTenantResult> {
  const { retention, storage } = deps;
  if (input.confirm !== input.slug) {
    throw new RetentionRefusedError(
      `Type the organisation's slug to confirm: --confirm ${input.slug}`,
    );
  }
  const directory = await retention.withPreTenantTx((trx) =>
    trx.tenant_directory.findUnique({
      where: { slug: input.slug },
      select: { tenant_id: true, status: true },
    }),
  );
  if (!directory) throw new RetentionRefusedError(`No organisation with the slug ${input.slug}.`);
  const hold = await retention.withPreTenantTx(
    (trx) =>
      trx.$queryRaw<Array<{ legal_hold: boolean }>>`
      select legal_hold from identity.tenant_lifecycle where tenant_id = ${directory.tenant_id}::uuid`,
  );
  if (hold[0]?.legal_hold) {
    throw new RetentionRefusedError(
      `${input.slug} is under a legal hold. Lift the hold in the operator console first; it is never purged while the hold is on.`,
    );
  }
  if (directory.status === 'active') {
    throw new RetentionRefusedError(
      `${input.slug} is active. Suspend it in the operator console first; an active organisation is never purged.`,
    );
  }
  // AUDIT B.159 (ED-111): never while a provider can still charge it: deleting the rows would leave a subscription
  // running at the provider that we no longer know of
  const billing = await retention.withPreTenantTx(
    (trx) =>
      trx.$queryRaw<Array<{ reference: string; provider_kind: string }>>`
      select s.reference, s.provider_kind from identity.plan_subscription s
       where s.tenant_id = ${directory.tenant_id}::uuid
         and (s.status in ('active', 'pending_approval', 'past_due', 'grace')
              or (s.billed_externally and exists (select 1 from identity.payment_mandate m
                                                   where m.subscription_id = s.id and m.status <> 'cancelled')))
       limit 1`,
  );
  if (billing[0]) {
    throw new RetentionRefusedError(
      `${input.slug} still has a card subscription (${billing[0].reference}, ${billing[0].provider_kind}) that can be charged. Cancel the organisation in the operator console and let the scheduler purge it (it ends the subscription at the provider first), or wait until the subscription has ended.`,
    );
  }
  const tenantId = directory.tenant_id;
  if (directory.status === 'suspended') {
    await retention.withPreTenantTx((trx) =>
      trx.tenant_directory.updateMany({
        where: { tenant_id: tenantId, status: 'suspended' },
        data: { status: 'pending_deletion' },
      }),
    );
  }

  const keys = await retention.withTenantTx({ tenantId }, (trx) => tenantObjectKeys(trx));
  for (const key of keys) await storage.delete(key);

  const rows = await retention.withTenantTx(
    { tenantId },
    async (trx) => {
      // the tombstone's facts, read before the rows go (ED-94)
      const [org] = await trx.$queryRaw<Array<{ name: string; created_at: Date }>>`
        select name, created_at from app.tenant where id = ${tenantId}::uuid`;
      const [plan] = await trx.$queryRaw<Array<{ plan_key: string }>>`
        select plan_key from identity.tenant_plan where tenant_id = ${tenantId}::uuid`;
      const [life] = await trx.$queryRaw<
        Array<{ cancelled_at: Date | null; purge_after: Date | null }>
      >`select cancelled_at, purge_after from identity.tenant_lifecycle where tenant_id = ${tenantId}::uuid`;
      // AUDIT B.163 (ED-112): the payment records stay, inert and without the payer's personal data
      const keptRows = await keepBillingRecords(trx, tenantId);
      const tables = await tenantTables(trx);
      const parts: Prisma.Sql[] = [];
      const labels: string[] = [];
      for (const t of tables) {
        labels.push(`app.${t.name}`);
        parts.push(
          Prisma.sql`delete from app.${ident(t.name)} where ${ident(t.key)} = ${tenantId}::uuid returning 1`,
        );
      }
      // mobile tokens carry no tenant id: they go with the organisation's sessions
      labels.push('identity.mobile_token');
      parts.push(
        Prisma.sql`delete from identity.mobile_token where session_id in
          (select id from identity.session where tenant_id = ${tenantId}::uuid) returning 1`,
      );
      for (const name of IDENTITY_TENANT_TABLES) {
        labels.push(`identity.${name}`);
        parts.push(
          Prisma.sql`delete from identity.${ident(name)} where tenant_id = ${tenantId}::uuid returning 1`,
        );
      }
      const ctes = Prisma.join(
        parts.map((p, i) => Prisma.sql`${Prisma.raw(`d${i}`)} as (${p})`),
        ', ',
      );
      const counts = Prisma.join(
        parts.map((_, i) => Prisma.raw(`(select count(*) from d${i})::int as c${i}`)),
        ', ',
      );
      const [result] = await trx.$queryRaw<Array<Record<string, number>>>(
        Prisma.sql`with ${ctes} select ${counts}`,
      );
      const deleted: Record<string, number> = {};
      const kept = Object.fromEntries(Object.entries(keptRows).filter(([, n]) => n > 0));
      labels.forEach((label, i) => {
        const n = Number(result?.[`c${i}`] ?? 0);
        if (n > 0) deleted[label] = n;
      });
      await trx.$executeRaw`
        insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, detail)
        values (${uuidv7()}::uuid, 'operator.organisation.purged', 'succeeded', ${input.actor.operatorId ?? null}::uuid,
                ${input.actor.subject.slice(0, 320)}, ${tenantId}::uuid,
                ${JSON.stringify({ slug: input.slug, rows: deleted, objects: keys.length, kept })}::jsonb)`;
      const total = Object.values(deleted).reduce((a, b) => a + b, 0);
      await trx.$executeRaw`
        insert into identity.tenant_tombstone
          (tenant_id, slug_sha256, name_sha256, plan_key, created_at, cancelled_at, purge_after, purged_at, purged_by,
           rows_deleted, objects_deleted)
        values (${tenantId}::uuid, ${tombstoneHash(input.slug)}, ${org ? tombstoneHash(org.name) : null},
                ${plan?.plan_key ?? null}, ${org?.created_at ?? null}, ${life?.cancelled_at ?? null},
                ${life?.purge_after ?? null}, now(), ${input.actor.subject === 'scheduler' ? 'scheduler' : 'cli'},
                ${total}, ${keys.length})
        on conflict (tenant_id) do nothing`;
      return { deleted, kept };
    },
    { maxWaitMs: 30_000, timeoutMs: 15 * 60_000 },
  );
  return { tenantId, slug: input.slug, rows: rows.deleted, objects: keys.length, kept: rows.kept };
}
