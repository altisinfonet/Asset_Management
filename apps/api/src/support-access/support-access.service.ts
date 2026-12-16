import { Inject, Injectable } from '@nestjs/common';
import {
  type AuthContext,
  type ClientInfo,
  endTenantSessions,
  type SupportEndReason,
  type SupportLevel,
  writeOperatorAuditFromIdentity,
  writeSupportAudit,
} from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { nextTsIdCursor, type Page, problem, readTsIdCursor } from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { type ActivityQuery, type GrantSupportAccessBody, SUPPORT_DURATIONS } from './schemas.js';

/** How many grants and sessions Settings > Support access lists. */
const GRANTS_SHOWN = 20;

/**
 * Support access is granted and revoked by an Administrator signed in to the web app (Settings > Support access), never
 * with an API key or the phone app's sign-in (security review 2026-12-16, AUDIT B.109; like the data export, SR-02,
 * ED-63): a leaked key with `organisation:manage` must not let our staff into the organisation, nor end their help.
 */
function refuseOtherCredentials(auth: AuthContext): void {
  if (auth.method !== 'session') {
    throw problem.forbidden(
      'Support access is granted and revoked by an administrator signed in to the web app, not with an API key or the phone app.',
    );
  }
}
const SESSIONS_SHOWN = 50;

interface GrantRow {
  id: string;
  level: SupportLevel;
  duration: '1h' | '24h' | '7d';
  note: string | null;
  granted_by: string;
  granted_by_name: string | null;
  granted_at: Date;
  expires_at: Date;
  ended_at: Date | null;
  end_reason: 'revoked' | 'replaced' | 'expired' | null;
  ended_by: string | null;
  ended_by_name: string | null;
}

interface SessionRow {
  id: string;
  grant_id: string;
  operator_name: string;
  level: SupportLevel;
  reason: string;
  started_at: Date;
  expires_at: Date;
  ended_at: Date | null;
  end_reason: SupportEndReason | null;
}

/** Schema `SupportGrant`. */
export function supportGrantDto(r: GrantRow, now = Date.now()) {
  const status = r.end_reason ? r.end_reason : r.expires_at.getTime() <= now ? 'expired' : 'active';
  return {
    id: r.id,
    level: r.level,
    duration: r.duration,
    note: r.note,
    granted_by: r.granted_by_name ? { id: r.granted_by, display_name: r.granted_by_name } : null,
    granted_at: r.granted_at.toISOString(),
    expires_at: r.expires_at.toISOString(),
    ended_at: r.ended_at?.toISOString() ?? null,
    end_reason: r.end_reason,
    ended_by:
      r.ended_by && r.ended_by_name ? { id: r.ended_by, display_name: r.ended_by_name } : null,
    status,
  };
}

/** Schema `SupportSessionSummary`. */
export function supportSessionDto(r: SessionRow, now = Date.now()) {
  const status =
    r.end_reason === 'expired' || (!r.ended_at && r.expires_at.getTime() <= now)
      ? 'expired'
      : r.ended_at
        ? 'ended'
        : 'active';
  return {
    id: r.id,
    grant_id: r.grant_id,
    operator_name: r.operator_name,
    level: r.level,
    reason: r.reason,
    started_at: r.started_at.toISOString(),
    expires_at: r.expires_at.toISOString(),
    ended_at: r.ended_at?.toISOString() ?? null,
    end_reason: r.end_reason,
    status,
  };
}

/** The session facts the operator console hands to the organisation's half when a session starts. */
export interface StartedSupportSession {
  id: string;
  grantId: string;
  operatorName: string;
  level: SupportLevel;
  reason: string;
  expiresAt: Date;
}

/**
 * Support access (M6-TOPS-04, ED-82), the organisation's side: an Administrator grants it (duration, level, note),
 * revokes it, and sees the support sessions and what each did; the operator console's start and end of a session
 * write the organisation's half through {@link recordSessionStarted} / {@link recordSessionsEnded} (fixed system
 * operations, ED-58); the `support.expiry` job records expiries.
 *
 * Two halves (migration 0620): `app.support_grant` / `app.support_session` (this organisation, under RLS, what its
 * Administrators see and its audit log names) and the control-plane `identity.support_grant_lookup` /
 * `identity.support_session_lookup` (what the operator console and the authentication read). ED-61's order: a grant
 * (it gives access) is written to the control plane LAST, inside the tenant transaction, after the checks and the
 * audit entry; a revocation ends the control-plane rows FIRST (fail closed), then records the tenant half.
 */
@Injectable()
export class SupportAccessService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.principalId, locationScope: null },
      fn,
    );
  }

  private grants(trx: Tx, where: 'active' | 'latest', id?: string): Promise<GrantRow[]> {
    return trx.$queryRaw<GrantRow[]>`
      select g.id::text as id, g.level, g.duration, g.note, g.granted_by::text as granted_by,
             coalesce(nullif(u.display_name, ''), u.email) as granted_by_name, g.granted_at, g.expires_at,
             g.ended_at, g.end_reason, g.ended_by::text as ended_by,
             coalesce(nullif(e.display_name, ''), e.email) as ended_by_name
        from app.support_grant g
        left join app.user_account u on u.id = g.granted_by
        left join app.user_account e on e.id = g.ended_by
       where (${id ?? null}::uuid is null or g.id = ${id ?? null}::uuid)
         and (${where} <> 'active' or (g.ended_at is null and g.expires_at > now()))
       order by g.granted_at desc, g.id desc
       limit ${GRANTS_SHOWN}`;
  }

  /** `GET /v1/settings/support-access`. */
  get(auth: AuthContext) {
    return this.tx(auth, async (trx) => {
      const now = Date.now();
      const grants = (await this.grants(trx, 'latest')).map((g) => supportGrantDto(g, now));
      const sessions = await trx.$queryRaw<SessionRow[]>`
        select id::text as id, grant_id::text as grant_id, operator_name, level, reason, started_at, expires_at,
               ended_at, end_reason
          from app.support_session
         order by started_at desc, id desc
         limit ${SESSIONS_SHOWN}`;
      return {
        active: grants.find((g) => g.status === 'active') ?? null,
        grants,
        sessions: sessions.map((s) => supportSessionDto(s, now)),
        session_minutes: this.config.SUPPORT_SESSION_MINUTES,
      };
    });
  }

  /**
   * `POST /v1/settings/support-access`: a new grant; one in force is replaced (its sessions end). Serialised per
   * organisation (a transaction-scoped advisory lock), so two Administrators never leave two grants in force.
   */
  grant(auth: AuthContext, body: GrantSupportAccessBody) {
    refuseOtherCredentials(auth);
    return this.tx(auth, async (trx) => {
      await trx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`support-grant:${auth.tenantId}`}, 0))`;
      const previous = (await this.grants(trx, 'active'))[0] ?? null;
      const id = uuidv7();
      const hours = SUPPORT_DURATIONS[body.duration];
      const [created] = await trx.$queryRaw<Array<{ granted_at: Date; expires_at: Date }>>`
        insert into app.support_grant
          (id, tenant_id, level, duration, note, granted_by, granted_at, expires_at, created_by, updated_by)
        values (${id}::uuid, ${auth.tenantId}::uuid, ${body.level}, ${body.duration}, ${body.note ?? null},
                ${auth.userId}::uuid, now(), now() + make_interval(hours => ${hours}::int),
                ${auth.userId}::uuid, ${auth.userId}::uuid)
        returning granted_at, expires_at`;
      let endedSessions: string[] = [];
      if (previous) {
        await trx.$executeRaw`
          update app.support_grant
             set ended_at = now(), end_reason = 'replaced', ended_by = ${auth.userId}::uuid, updated_at = now(),
                 updated_by = ${auth.userId}::uuid, version = version + 1
           where id = ${previous.id}::uuid and ended_at is null`;
        endedSessions = await endTenantSessions(trx, { grantId: previous.id }, 'grant_replaced');
      }
      await this.audit.write(trx, {
        action: 'support.access.granted',
        entityType: 'support_grant',
        entityId: id,
        after: {
          level: body.level,
          duration: body.duration,
          note: body.note ?? null,
          expires_at: created!.expires_at.toISOString(),
        },
        ...(previous
          ? { meta: { replaced_grant_id: previous.id, ended_sessions: endedSessions } }
          : {}),
      });
      // ED-61 rule 4: what gives access is written last, after the checks and the audit entry. The previous grant's
      // control-plane row is revoked in the same sign-in transaction, so its sessions stop at once.
      await this.identity.tx(async (itx) => {
        if (previous) {
          await itx.$executeRaw`
            update identity.support_grant_lookup set revoked_at = now()
             where id = ${previous.id}::uuid and tenant_id = ${auth.tenantId}::uuid and revoked_at is null`;
          await itx.$executeRaw`
            update identity.support_session_lookup set ended_at = now(), end_reason = 'grant_replaced'
             where grant_id = ${previous.id}::uuid and ended_at is null`;
        }
        await itx.$executeRaw`
          insert into identity.support_grant_lookup
            (id, tenant_id, level, note, granted_by, granted_at, expires_at)
          values (${id}::uuid, ${auth.tenantId}::uuid, ${body.level}, ${body.note ?? null}, ${auth.userId}::uuid,
                  ${created!.granted_at}::timestamptz, ${created!.expires_at}::timestamptz)`;
      });
      const [row] = await this.grants(trx, 'latest', id);
      return supportGrantDto(row!);
    });
  }

  /**
   * `DELETE /v1/settings/support-access`: ends the grant in force and every session of it. ED-61 rule 2: the
   * control-plane rows first (the sessions stop working at once), then the organisation's half and its audit entry.
   */
  async revoke(auth: AuthContext, client: ClientInfo): Promise<void> {
    refuseOtherCredentials(auth);
    const revoked = await this.identity.tx(async (itx) => {
      const grants = await itx.$queryRaw<Array<{ id: string }>>`
        update identity.support_grant_lookup set revoked_at = now()
         where tenant_id = ${auth.tenantId}::uuid and revoked_at is null and expires_at > now()
        returning id::text as id`;
      if (grants.length === 0) return null;
      const sessions = await itx.$queryRaw<
        Array<{ id: string; operator_id: string; operator_email: string }>
      >`
        update identity.support_session_lookup set ended_at = now(), end_reason = 'grant_revoked'
         where tenant_id = ${auth.tenantId}::uuid and grant_id = any(${grants.map((g) => g.id)}::uuid[])
           and ended_at is null
        returning id::text as id, operator_id::text as operator_id, operator_email`;
      return { grantIds: grants.map((g) => g.id), sessions };
    });
    await this.tx(auth, async (trx) => {
      const open = await trx.$queryRaw<Array<{ id: string }>>`
        update app.support_grant
           set ended_at = now(), end_reason = 'revoked', ended_by = ${auth.userId}::uuid, updated_at = now(),
               updated_by = ${auth.userId}::uuid, version = version + 1
         where ended_at is null and expires_at > now()
        returning id::text as id`;
      if (!revoked && open.length === 0) throw problem.notFound('No support access is in force.');
      const grantIds = [...new Set([...(revoked?.grantIds ?? []), ...open.map((g) => g.id)])];
      const sessions: string[] = [];
      for (const grantId of grantIds) {
        sessions.push(...(await endTenantSessions(trx, { grantId }, 'grant_revoked')));
      }
      for (const grantId of grantIds) {
        await this.audit.write(trx, {
          action: 'support.access.revoked',
          entityType: 'support_grant',
          entityId: grantId,
          meta: { ended_sessions: sessions },
        });
      }
    });
    if (revoked && revoked.sessions.length > 0) {
      await this.identity.tx(async (itx) => {
        for (const s of revoked.sessions) {
          await writeOperatorAuditFromIdentity(itx, {
            action: 'operator.support.session_ended',
            operatorId: s.operator_id,
            subject: s.operator_email,
            tenantId: auth.tenantId,
            client,
            detail: { session_id: s.id, end_reason: 'grant_revoked', by: 'organisation' },
          });
        }
      });
    }
  }

  /** `GET /v1/settings/support-access/sessions/{id}/activity`: the session's entries of the audit log. */
  activity(auth: AuthContext, sessionId: string, query: ActivityQuery) {
    return this.tx(auth, async (trx) => {
      const session = await trx.support_session.findUnique({
        where: { id: sessionId },
        select: { id: true },
      });
      if (!session) throw problem.notFound('No such support session.');
      const { binding, after } = readTsIdCursor(query.cursor, { session: sessionId });
      const rows = await trx.$queryRaw<
        Array<{
          id: string;
          k0: string;
          at: Date;
          action: string;
          entity_type: string;
          entity_id: string | null;
          meta: Record<string, unknown> | null;
        }>
      >`
        select a.id::text as id,
               to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00"') as k0,
               a.at, a.action, a.entity_type, a.entity_id::text as entity_id, a.diff -> 'meta' as meta
          from app.audit_log a
         where a.actor_type = 'support' and a.actor_ref = ${sessionId}::uuid
           and (${after?.ts ?? null}::timestamptz is null
                or (a.at, a.id) < (${after?.ts ?? null}::timestamptz, ${after?.id ?? null}::uuid))
         order by a.at desc, a.id desc
         limit ${query.limit + 1}`;
      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      const hasMore = rows.length > query.limit && last !== undefined;
      const text = (v: unknown) => (typeof v === 'string' ? v : null);
      const result: Page<unknown> = {
        data: page.map((r) => ({
          id: r.id,
          at: r.at.toISOString(),
          action: r.action,
          entity_type: r.entity_type,
          entity_id: r.entity_id,
          method: text(r.meta?.method),
          path: text(r.meta?.path),
          status: typeof r.meta?.status === 'number' ? r.meta.status : null,
          refused: text(r.meta?.refused),
        })),
        page: {
          next_cursor: hasMore ? nextTsIdCursor(binding, { k0: last.k0, k1: last.id }) : null,
          has_more: hasMore,
        },
      };
      return result;
    });
  }

  // ------------------------------------------------------------------ the operator console's fixed operations

  /**
   * The organisation's half of a support session the operator console just started (the control-plane row exists,
   * its cookie is not sent yet): the grant is checked AGAIN on this side (it must be the one in force), the session
   * is recorded, the audit entry written as the session (`support.session.started`) and the Administrators notified
   * (`support.session_started`). A failure here means no cookie is ever sent.
   */
  async recordSessionStarted(
    tenantId: string,
    session: StartedSupportSession,
    client: ClientInfo,
  ): Promise<void> {
    await this.tenancy.withTenantTx(
      { tenantId, actorId: session.id, locationScope: null },
      async (trx) => {
        const grant = await trx.$queryRaw<Array<{ id: string }>>`
          select id::text as id from app.support_grant
           where id = ${session.grantId}::uuid and ended_at is null and expires_at > now()`;
        if (grant.length === 0)
          throw new Error('the support grant is not in force in the organisation');
        await trx.$executeRaw`
          insert into app.support_session
            (id, tenant_id, grant_id, operator_name, level, reason, started_at, expires_at)
          values (${session.id}::uuid, ${tenantId}::uuid, ${session.grantId}::uuid, ${session.operatorName},
                  ${session.level}, ${session.reason}, now(), ${session.expiresAt}::timestamptz)`;
        await writeSupportAudit(trx, {
          sessionId: session.id,
          action: 'support.session.started',
          entityType: 'support_session',
          entityId: session.id,
          meta: {
            operator: session.operatorName,
            level: session.level,
            reason: session.reason,
            expires_at: session.expiresAt.toISOString(),
            grant_id: session.grantId,
          },
          client,
        });
        await this.outbox.publish(trx, {
          type: 'support.session_started',
          aggregateType: 'support_session',
          aggregateId: session.id,
          payload: { grantId: session.grantId, level: session.level },
        });
      },
    );
  }

  /** The organisation's half of sessions the operator console ended (one, or all of an operator's at sign-out). */
  async recordSessionsEnded(
    tenantId: string,
    sessionIds: readonly string[],
    reason: SupportEndReason,
    client: ClientInfo | null,
  ): Promise<void> {
    for (const id of sessionIds) {
      await this.tenancy.withTenantTx(
        { tenantId, actorId: id, locationScope: null },
        async (trx) => {
          const ended = await endTenantSessions(trx, { ids: [id] }, reason);
          if (ended.length === 0) return;
          await writeSupportAudit(trx, {
            sessionId: id,
            action: 'support.session.ended',
            entityType: 'support_session',
            entityId: id,
            meta: { end_reason: reason },
            client,
          });
        },
      );
    }
  }

  // ------------------------------------------------------------------------------- the scheduler's expiry

  /**
   * `support.expiry` (every 5 minutes per organisation, in the job's tenant transaction, as the system): records
   * the grants and sessions whose time ran out (`end_reason` `expired`, an audit entry each). Access itself already
   * ended at that exact time: the authentication checks the times on every request.
   */
  async recordExpiries(trx: Tx): Promise<{ grants: number; sessions: number }> {
    const sessions = await trx.$queryRaw<Array<{ id: string; grant_id: string }>>`
      update app.support_session
         set ended_at = expires_at, end_reason = 'expired', updated_at = now(), version = version + 1
       where ended_at is null and expires_at <= now()
      returning id::text as id, grant_id::text as grant_id`;
    for (const s of sessions) {
      await this.audit.write(trx, {
        action: 'support.session.expired',
        entityType: 'support_session',
        entityId: s.id,
        meta: { grant_id: s.grant_id },
      });
    }
    const grants = await trx.$queryRaw<Array<{ id: string }>>`
      update app.support_grant
         set ended_at = expires_at, end_reason = 'expired', updated_at = now(), version = version + 1
       where ended_at is null and expires_at <= now()
      returning id::text as id`;
    for (const g of grants) {
      await this.audit.write(trx, {
        action: 'support.access.expired',
        entityType: 'support_grant',
        entityId: g.id,
        meta: {},
      });
    }
    return { grants: grants.length, sessions: sessions.length };
  }
}
