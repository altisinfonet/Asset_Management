import { MIN_CANCEL_RETENTION_DAYS } from '../config/env.js';
import type { StorageAdapter } from '../ports/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { purgeTenant } from '../retention/index.js';
import type { TenancyService } from '../tenancy/index.js';

export const ORGANISATION_LIFECYCLE_JOB = 'tenant.lifecycle';

const DAY_MS = 86_400_000;

export interface LifecycleRunResult {
  /** Organisations whose Administrators were sent the last notice before the purge. */
  noticed: string[];
  /** Organisations purged. */
  purged: string[];
  /**
   * Organisations whose notice or purge failed; the others are still handled and the next run tries again (one whose
   * purge stopped half way stays `pending_deletion`, refused everywhere).
   */
  failed: Array<{ slug: string; error: string }>;
}

export interface LifecycleJobDeps {
  /** The retention pool (`app_retention`): reads the lifecycle rows, records the notice, purges. */
  retention: TenancyService;
  storage: StorageAdapter;
  /** Mails the last notice to the Administrators: how many there are and how many mails were delivered. */
  notify: (
    tenantId: string,
    at: { cancelledAt: Date; purgeAfter: Date },
  ) => Promise<{ recipients: number; sent: number }>;
  /**
   * AUDIT B.159 (ED-111): ends what a provider could still charge (the card subscription, its mandates, a Merchant of
   * Record's subscription) before the purge; a failure leaves the organisation for the next run.
   */
  endBilling?: (tenantId: string) => Promise<void>;
  /** `ORGANISATION_PURGE_NOTICE_DAYS` (7). */
  noticeDays: number;
  now?: () => Date;
}

interface DueRow {
  tenant_id: string;
  slug: string;
  cancelled_at: Date;
  purge_after: Date;
}

/**
 * The daily job of the organisation lifecycle (M6-TOPS-02, ED-94; queue `tenant.lifecycle`, scheduler, as the
 * retention role):
 *  1. **The last notice.** A cancelled organisation (not under a legal hold, still `suspended`) whose purge is at most
 *     `noticeDays` away and whose Administrators were not told yet: they are mailed, then `purge_notice_at` is set. If
 *     the notice goes out late (the scheduler was down), `purge_after` moves back to `noticeDays` after it, so nobody
 *     ever gets less notice than promised; the mail names the new day.
 *  2. **The purge.** A cancelled organisation past `purge_after`, notified, not under a legal hold: claimed in one
 *     short transaction (its lifecycle row locked `FOR UPDATE`, every condition checked again, the directory set to
 *     `pending_deletion`: an operator's Undo cancel or legal hold waits for that lock and is then refused), then purged
 *     by `purgeTenant` after its card subscription was ended at the provider (`endBilling`, AUDIT B.159) (every row,
 *     file, sign-in, the directory and the lifecycle rows; the operator audit
 *     `operator.organisation.purged` and the tombstone in the same transaction). A purge that failed half way left the
 *     organisation `pending_deletion` and is simply run again on the next day.
 * Never purges an organisation less than {@link MIN_CANCEL_RETENTION_DAYS} days after its cancellation, whatever its
 * stored purge day says (the Privacy policy and Terms promise 30 days).
 * Never touches an organisation that is not cancelled, or one under a legal hold. Idempotent: a second run the same
 * day finds nothing to do.
 */
export async function runOrganisationLifecycle(
  deps: LifecycleJobDeps,
): Promise<LifecycleRunResult> {
  const now = (deps.now ?? (() => new Date()))();
  const result: LifecycleRunResult = { noticed: [], purged: [], failed: [] };
  const fail = (slug: string, err: unknown) =>
    result.failed.push({ slug, error: err instanceof Error ? err.message : String(err) });
  /** The latest cancellation that may be purged now. */
  const cancelledBefore = new Date(now.getTime() - MIN_CANCEL_RETENTION_DAYS * DAY_MS);
  const floorHours = MIN_CANCEL_RETENTION_DAYS * 24;
  const horizon = new Date(now.getTime() + deps.noticeDays * DAY_MS);

  // 1. the last notice
  const toNotify = await deps.retention.withPreTenantTx(
    (trx) => trx.$queryRaw<DueRow[]>`
      select l.tenant_id::text as tenant_id, d.slug, l.cancelled_at,
             greatest(l.purge_after, l.cancelled_at + make_interval(hours => ${floorHours}::int)) as purge_after
        from identity.tenant_lifecycle l
        join identity.tenant_directory d on d.tenant_id = l.tenant_id
       where l.cancelled_at is not null and not l.legal_hold and l.purge_notice_at is null
         and d.status = 'suspended'
         and greatest(l.purge_after, l.cancelled_at + make_interval(hours => ${floorHours}::int)) <= ${horizon}
       order by l.purge_after`,
  );
  for (const row of toNotify) {
    try {
      // the full notice period from now on, never less
      const purgeAfter = new Date(Math.max(row.purge_after.getTime(), horizon.getTime()));
      const claimed = await deps.retention.withPreTenantTx(
        (trx) => trx.$executeRaw`
          update identity.tenant_lifecycle
             set purge_notice_at = ${now}, purge_after = ${purgeAfter}, updated_at = now()
           where tenant_id = ${row.tenant_id}::uuid and cancelled_at = ${row.cancelled_at}
             and purge_notice_at is null and not legal_hold`,
      );
      if (claimed === 0) continue;
      let mails: { recipients: number; sent: number };
      try {
        mails = await deps.notify(row.tenant_id, { cancelledAt: row.cancelled_at, purgeAfter });
      } catch {
        mails = { recipients: 1, sent: 0 };
      }
      if (mails.recipients > 0 && mails.sent === 0) {
        // nobody was told: not a notice; tried again on the next run (the purge waits for it)
        await deps.retention.withPreTenantTx(
          (trx) => trx.$executeRaw`
            update identity.tenant_lifecycle set purge_notice_at = null, updated_at = now()
             where tenant_id = ${row.tenant_id}::uuid and purge_notice_at = ${now}`,
        );
        result.failed.push({ slug: row.slug, error: 'the last notice could not be mailed' });
        continue;
      }
      const detail = {
        slug: row.slug,
        purge_after: purgeAfter.toISOString(),
        recipients: mails.recipients,
        mails: mails.sent,
      };
      await deps.retention.withPreTenantTx(
        (trx) => trx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, detail)
          values (${uuidv7()}::uuid, 'operator.organisation.purge_notice', 'succeeded', null, 'scheduler',
                  ${row.tenant_id}::uuid, ${JSON.stringify(detail)}::jsonb)`,
      );
      result.noticed.push(row.slug);
    } catch (err) {
      fail(row.slug, err);
    }
  }

  // 2. the purge
  const due = await deps.retention.withPreTenantTx(
    (trx) => trx.$queryRaw<DueRow[]>`
      select l.tenant_id::text as tenant_id, d.slug, l.cancelled_at, l.purge_after
        from identity.tenant_lifecycle l
        join identity.tenant_directory d on d.tenant_id = l.tenant_id
       where l.cancelled_at is not null and not l.legal_hold and l.purge_notice_at is not null
         and d.status in ('suspended', 'pending_deletion') and l.purge_after <= ${now}
         and l.cancelled_at <= ${cancelledBefore}
       order by l.purge_after`,
  );
  for (const row of due) {
    try {
      const claimed = await deps.retention.withPreTenantTx(async (trx) => {
        const locked = await trx.$queryRaw<Array<{ ok: boolean }>>`
          select true as ok from identity.tenant_lifecycle
           where tenant_id = ${row.tenant_id}::uuid and cancelled_at is not null and not legal_hold
             and purge_notice_at is not null and purge_after <= ${now}
             and cancelled_at <= ${cancelledBefore}
             for update`;
        if (locked.length === 0) return false;
        await trx.$executeRaw`
          update identity.tenant_directory set status = 'pending_deletion'
           where tenant_id = ${row.tenant_id}::uuid and status = 'suspended'`;
        return true;
      });
      if (!claimed) continue;
      await deps.endBilling?.(row.tenant_id);
      await purgeTenant(
        { retention: deps.retention, storage: deps.storage },
        { slug: row.slug, confirm: row.slug, actor: { subject: 'scheduler' } },
      );
      result.purged.push(row.slug);
    } catch (err) {
      fail(row.slug, err);
    }
  }
  return result;
}
