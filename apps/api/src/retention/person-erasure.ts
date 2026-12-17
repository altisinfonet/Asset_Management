import { erasePushRows } from '../push/push-rows.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { StorageAdapter } from '../ports/index.js';
import type { TenancyService, Tx } from '../tenancy/index.js';
import { type RetentionActor, RetentionRefusedError } from './actor.js';

/** What an erased person and login are called from now on (the history still shows "Erased person"). */
export const ERASED_NAME = 'Erased person';
export const erasedEmail = (userId: string) => `erased-${userId}@erased.invalid`;
/**
 * What an erased person's Contact support messages say from now on (ED-83 amendment, founder 2026-12-11): the row
 * keeps its reference, category, app version and time; the text and the user agent go. 10 characters or more, so it
 * passes the column's check (10-5000).
 */
export const ERASED_SUPPORT_MESSAGE = '[Message erased]';

export interface ErasePersonResult {
  tenantId: string;
  /** Null when a login had no person record (ED-80: an account deleted by its owner or an Administrator). */
  personId: string | null;
  userId: string | null;
  /** Rows deleted per table; tables with none are left out. */
  deleted: Record<string, number>;
  /** Rows whose personal content was cleared in place, per table (the Contact support messages); none left out. */
  cleared: Record<string, number>;
  /** Stored files removed (the person's own attachments). */
  objects: number;
}

interface Target {
  personId: string | null;
  userId: string | null;
  /** lower-cased addresses the control-plane security log may name (user and person email). */
  emails: string[];
}

type Deps = { retention: TenancyService; storage: StorageAdapter };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function emailsOf(
  trx: Tx,
  personEmail: string | null,
  userId: string | null,
): Promise<string[]> {
  const emails = new Set<string>();
  if (personEmail) emails.add(personEmail.toLowerCase());
  if (userId) {
    const [user] = await trx.$queryRaw<Array<{ email: string }>>`
      select email from app.user_account where id = ${userId}::uuid`;
    if (user) emails.add(user.email.toLowerCase());
  }
  return [...emails];
}

async function findTarget(trx: Tx, who: string): Promise<Target | null> {
  const byId = UUID.test(who);
  const [person] = byId
    ? await trx.$queryRaw<Array<{ id: string; user_id: string | null; email: string | null }>>`
        select id::text as id, user_id::text as user_id, email from app.person where id = ${who}::uuid`
    : await trx.$queryRaw<Array<{ id: string; user_id: string | null; email: string | null }>>`
        select p.id::text as id, p.user_id::text as user_id, p.email
          from app.person p
          left join app.user_account u on u.id = p.user_id
         where p.email_key = lower(${who}) or lower(u.email) = lower(${who})
         order by (p.archived_at is null) desc, p.created_at desc
         limit 1`;
  if (!person) return null;
  return {
    personId: person.id,
    userId: person.user_id,
    emails: await emailsOf(trx, person.email, person.user_id),
  };
}

/** ED-80: a login, by its id, and the person linked to it (if any). */
async function findLoginTarget(trx: Tx, userId: string): Promise<Target | null> {
  const [user] = await trx.$queryRaw<Array<{ id: string }>>`
    select id::text as id from app.user_account where id = ${userId}::uuid`;
  if (!user) return null;
  const [person] = await trx.$queryRaw<Array<{ id: string; email: string | null }>>`
    select id::text as id, email from app.person where user_id = ${userId}::uuid limit 1`;
  return {
    personId: person?.id ?? null,
    userId,
    emails: await emailsOf(trx, person?.email ?? null, userId),
  };
}

/** True when `userId` is the organisation's only active administrator (an organisation-wide `*` grant). */
async function isLastAdministrator(trx: Tx, userId: string): Promise<boolean> {
  const [row] = await trx.$queryRaw<Array<{ me: boolean; others: number }>>`
    with admins as (
      select distinct u.id
        from app.user_account u
        join app.role_assignment ra on ra.user_id = u.id and ra.scope_type = 'tenant'
        join app.role r on r.id = ra.role_id
       where u.status = 'active' and u.archived_at is null and '*' = any (r.permissions))
    select exists (select 1 from admins where id = ${userId}::uuid) as me,
           (select count(*) from admins where id <> ${userId}::uuid)::int as others`;
  return Boolean(row?.me) && Number(row?.others) === 0;
}

/**
 * Erasure of one person of one organisation (M4-DB-02, ED-62; DPDP Act / DSAR), as `app_retention`, in ONE
 * transaction under the organisation's RLS context, recorded in the control-plane operator audit
 * (`operator.person.erased`, ids and counts only) in the same transaction.
 *
 * Deleted: the person's own attachments (and their stored files, through the storage port, first), every full data
 * export archive of the organisation with its row (each one contains the person; M4-SHA-02); for a login:
 * every sign-in row (email lookup, password, MFA factors and codes, sessions and phone tokens, reset, invitation
 * and MFA challenge tokens, external identities), the control-plane security events of this organisation that
 * name the address or the user, notifications and preferences, saved views, role assignments, API keys the
 * person created, invitations, stored Idempotency-Key responses, the login's account deletion rows (ED-80).
 * Anonymised in place (the rows other records point at): the person (name "Erased person", every other
 * personal field emptied, inactive, archived) and the login (address `erased-<id>@erased.invalid`, name, disabled,
 * archived); the login's Contact support messages (ED-83: the text becomes "[Message erased]", the user agent goes; the
 * reference, category, app version and time stay).
 * Kept: custody, history, stocktake, stock and repair records and the audit log, which hold ids only and now show
 * "Erased person"; old audit diffs keep whatever text they recorded until the audit retention removes them.
 * Refused: a confirmation that does not repeat `who`, an organisation being purged, an unknown person, a full data
 * export still queued or running (it would write the person into a new archive), and the
 * organisation's last active administrator (make someone else administrator first).
 */
export async function erasePerson(
  deps: Deps,
  input: { slug: string; who: string; confirm: string; actor: RetentionActor },
): Promise<ErasePersonResult> {
  if (input.confirm !== input.who) {
    throw new RetentionRefusedError(`Repeat the person to confirm: --confirm ${input.who}`);
  }
  const directory = await deps.retention.withPreTenantTx((trx) =>
    trx.tenant_directory.findUnique({
      where: { slug: input.slug },
      select: { tenant_id: true, status: true },
    }),
  );
  if (!directory) throw new RetentionRefusedError(`No organisation with the slug ${input.slug}.`);
  if (directory.status === 'pending_deletion') {
    throw new RetentionRefusedError(`${input.slug} is being purged; nothing to erase separately.`);
  }
  return eraseTarget(deps, directory.tenant_id, (trx) => findTarget(trx, input.who), {
    actor: input.actor,
    missing: `No person ${input.who} in ${input.slug}.`,
  });
}

/**
 * ED-80: the erasure of a deleted account once its grace has passed (the scheduler's `account.deletion-erase` job):
 * exactly the erasure of {@link erasePerson}, for the login `userId` and the person linked to it (if any). The
 * login's `identity.account_deletion` rows go in the same transaction; the operator audit row adds
 * `via: account_deletion`. The login is already disabled, so it is never "the last active administrator".
 */
export async function eraseDeletedAccount(
  deps: Deps,
  input: { tenantId: string; userId: string; actor: RetentionActor },
): Promise<ErasePersonResult> {
  const directory = await deps.retention.withPreTenantTx((trx) =>
    trx.tenant_directory.findUnique({
      where: { tenant_id: input.tenantId },
      select: { status: true },
    }),
  );
  if (!directory) throw new RetentionRefusedError(`No organisation ${input.tenantId}.`);
  if (directory.status === 'pending_deletion') {
    throw new RetentionRefusedError(
      'The organisation is being purged; nothing to erase separately.',
    );
  }
  return eraseTarget(deps, input.tenantId, (trx) => findLoginTarget(trx, input.userId), {
    actor: input.actor,
    missing: `No login ${input.userId} in the organisation.`,
    viaAccountDeletion: true,
  });
}

async function eraseTarget(
  deps: Deps,
  tenantId: string,
  find: (trx: Tx) => Promise<Target | null>,
  opts: { actor: RetentionActor; missing: string; viaAccountDeletion?: boolean },
): Promise<ErasePersonResult> {
  const { retention, storage } = deps;
  const found = await retention.withTenantTx({ tenantId }, async (trx) => {
    const target = await find(trx);
    if (!target) return null;
    if (target.userId && (await isLastAdministrator(trx, target.userId))) {
      throw new RetentionRefusedError(
        'This person is the only active administrator of the organisation. Make someone else administrator first.',
      );
    }
    const [running] = await trx.$queryRaw<Array<{ n: number }>>`
      select count(*)::int as n from app.data_export where status in ('queued', 'running')`;
    if (Number(running?.n) > 0) {
      throw new RetentionRefusedError(
        'A full data export of the organisation is running. Erase the person when it has finished.',
      );
    }
    const personId = target.personId;
    const keys = personId
      ? await trx.$queryRaw<Array<{ key: string }>>`
          select storage_key as key from app.attachment
           where entity_type = 'person' and entity_id = ${personId}::uuid and storage_key is not null
          union
          select thumb_key from app.attachment
           where entity_type = 'person' and entity_id = ${personId}::uuid and thumb_key is not null
          union
          select storage_key from app.data_export where storage_key is not null`
      : await trx.$queryRaw<Array<{ key: string }>>`
          select storage_key as key from app.data_export where storage_key is not null`;
    return { target, keys: keys.map((k) => k.key) };
  });
  if (!found) throw new RetentionRefusedError(opts.missing);
  const { target, keys } = found;
  for (const key of keys) await storage.delete(key);

  const { deleted, cleared } = await retention.withTenantTx(
    { tenantId },
    async (trx) => {
      const counts: Record<string, number> = {};
      const clearedCounts: Record<string, number> = {};
      const count = (table: string, n: number) => {
        if (n > 0) counts[table] = (counts[table] ?? 0) + n;
      };
      const personId = target.personId;
      // every existing full data export archive of the organisation contains the person: gone, with its row
      count('app.data_export', await trx.$executeRaw`delete from app.data_export`);
      if (personId) {
        count(
          'app.attachment',
          await trx.$executeRaw`
            delete from app.attachment where entity_type = 'person' and entity_id = ${personId}::uuid`,
        );
      }
      const userId = target.userId;
      if (userId) {
        // M6-MOBL-03 (ED-95): the person's phones (push tokens) and their waiting pushes, before the notifications
        for (const [table, n] of Object.entries(await erasePushRows(trx, userId))) count(table, n);
        count(
          'app.notification_delivery',
          await trx.$executeRaw`delete from app.notification_delivery where user_id = ${userId}::uuid`,
        );
        count(
          'app.notification',
          await trx.$executeRaw`delete from app.notification where user_id = ${userId}::uuid`,
        );
        count(
          'app.notification_preference',
          await trx.$executeRaw`delete from app.notification_preference where user_id = ${userId}::uuid`,
        );
        count(
          'app.saved_view',
          await trx.$executeRaw`delete from app.saved_view where user_id = ${userId}::uuid`,
        );
        count(
          'app.role_assignment',
          await trx.$executeRaw`delete from app.role_assignment where user_id = ${userId}::uuid`,
        );
        count(
          'app.idempotency_key',
          await trx.$executeRaw`delete from app.idempotency_key where principal_id = ${userId}::uuid`,
        );
        // the keys' lookup rows go with them (on delete cascade); keys of a disabled owner never worked anyway
        count(
          'app.api_key',
          await trx.$executeRaw`delete from app.api_key where created_by = ${userId}::uuid`,
        );
        // the invitation tokens go with them (on delete cascade)
        count(
          'app.invitation',
          await trx.$executeRaw`delete from app.invitation where user_id = ${userId}::uuid`,
        );
        count(
          'identity.mobile_token',
          await trx.$executeRaw`
            delete from identity.mobile_token where session_id in
              (select id from identity.session where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid)`,
        );
        for (const table of [
          'mobile_auth_code',
          'session',
          'login_identity',
          'credential',
          'mfa_factor',
          'mfa_recovery_code',
          'password_reset_token',
          'mfa_challenge',
          'external_identity',
        ] as const) {
          count(
            table === 'session' ? 'identity.session' : `identity.${table}`,
            await deleteSignIn(trx, table, tenantId, userId),
          );
        }
        count(
          'identity.security_event',
          await trx.$executeRaw`
            delete from identity.security_event
             where tenant_id = ${tenantId}::uuid
               and (subject = ${userId} or subject = any (${target.emails}::text[]))`,
        );
        // ED-83: the operator console's copies of the login's Contact support messages (they name the person; the
        // organisation's own rows stay, pointing at "Erased person")
        count(
          'identity.support_request_lookup',
          await trx.$executeRaw`
            delete from identity.support_request_lookup
             where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`,
        );
        // ED-83 amendment (founder 2026-12-11): the login's Contact support messages lose their personal content; the
        // rows stay (reference, category, app version, time) and keep pointing at the login, now "Erased person"
        const n = await trx.$executeRaw`
          update app.support_request
             set message = ${ERASED_SUPPORT_MESSAGE}, user_agent = null
           where user_id = ${userId}::uuid
             and (message <> ${ERASED_SUPPORT_MESSAGE} or user_agent is not null)`;
        if (n > 0) clearedCounts['app.support_request'] = n;
        // ED-80: the login's deletion requests (the operator audit row below keeps the record)
        count(
          'identity.account_deletion',
          await trx.$executeRaw`
            delete from identity.account_deletion
             where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`,
        );
        await trx.$executeRaw`
          update app.user_account
             set email = ${erasedEmail(userId)}, display_name = ${ERASED_NAME}, status = 'disabled',
                 archived_at = coalesce(archived_at, now()), locale = null, timezone = null,
                 mfa_enabled = false, last_login_at = null
           where id = ${userId}::uuid`;
      }
      if (personId) {
        await trx.$executeRaw`
          update app.person
             set display_name = ${ERASED_NAME}, first_name = null, last_name = null, email = null, phone = null,
                 employee_ref = null, department = null, job_title = null, notes = null, status = 'inactive',
                 archived_at = coalesce(archived_at, now())
           where id = ${personId}::uuid`;
      }
      const detail = {
        person_id: personId,
        user_id: userId,
        deleted: counts,
        ...(Object.keys(clearedCounts).length > 0 ? { cleared: clearedCounts } : {}),
        objects: keys.length,
        ...(opts.viaAccountDeletion ? { via: 'account_deletion' } : {}),
      };
      await trx.$executeRaw`
        insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, detail)
        values (${uuidv7()}::uuid, 'operator.person.erased', 'succeeded', ${opts.actor.operatorId ?? null}::uuid,
                ${opts.actor.subject.slice(0, 320)}, ${tenantId}::uuid, ${JSON.stringify(detail)}::jsonb)`;
      return { deleted: counts, cleared: clearedCounts };
    },
    { maxWaitMs: 30_000, timeoutMs: 5 * 60_000 },
  );
  return {
    tenantId,
    personId: target.personId,
    userId: target.userId,
    deleted,
    cleared,
    objects: keys.length,
  };
}

/** One sign-in table's rows of one login (fixed table names). */
async function deleteSignIn(
  trx: Tx,
  table:
    | 'mobile_auth_code'
    | 'session'
    | 'login_identity'
    | 'credential'
    | 'mfa_factor'
    | 'mfa_recovery_code'
    | 'password_reset_token'
    | 'mfa_challenge'
    | 'external_identity',
  tenantId: string,
  userId: string,
): Promise<number> {
  switch (table) {
    case 'mobile_auth_code':
      return trx.$executeRaw`delete from identity.mobile_auth_code where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'session':
      return trx.$executeRaw`delete from identity.session where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'login_identity':
      return trx.$executeRaw`delete from identity.login_identity where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'credential':
      return trx.$executeRaw`delete from identity.credential where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'mfa_factor':
      return trx.$executeRaw`delete from identity.mfa_factor where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'mfa_recovery_code':
      return trx.$executeRaw`delete from identity.mfa_recovery_code where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'password_reset_token':
      return trx.$executeRaw`delete from identity.password_reset_token where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'mfa_challenge':
      return trx.$executeRaw`delete from identity.mfa_challenge where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
    case 'external_identity':
      return trx.$executeRaw`delete from identity.external_identity where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid`;
  }
}

/**
 * ED-80: the scheduler's `account.deletion-erase` job: every login whose deletion's grace has passed is erased
 * (one organisation transaction each, {@link eraseDeletedAccount}). A refusal (a full data export running, the
 * organisation being purged) leaves the row for the next run and is reported; other errors propagate (the job
 * retries). The due rows are read from the control-plane table (no tenant context needed: it holds ids only).
 */
export async function eraseDueAccounts(
  deps: Deps,
  actor: RetentionActor,
  now: Date = new Date(),
): Promise<{ erased: ErasePersonResult[]; refused: Array<{ id: string; reason: string }> }> {
  const due = await deps.retention.withPreTenantTx(
    (trx) =>
      trx.$queryRaw<Array<{ id: string; tenant_id: string; user_id: string }>>`
      select id::text as id, tenant_id::text as tenant_id, user_id::text as user_id
        from identity.account_deletion
       where status = 'scheduled' and erase_after <= ${now}
       order by erase_after
       limit 200`,
  );
  const erased: ErasePersonResult[] = [];
  const refused: Array<{ id: string; reason: string }> = [];
  for (const row of due) {
    try {
      erased.push(
        await eraseDeletedAccount(deps, { tenantId: row.tenant_id, userId: row.user_id, actor }),
      );
    } catch (err) {
      if (!(err instanceof RetentionRefusedError)) throw err;
      refused.push({ id: row.id, reason: err.message });
    }
  }
  return { erased, refused };
}
