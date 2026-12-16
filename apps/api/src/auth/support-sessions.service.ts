import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { redactSensitive } from '../audit/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { currentRequestId } from '../context/request-context.js';
import { hashToken, IdentityDb, type IdentityTx } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { asBytes, Prisma, TenancyService, type Tx } from '../tenancy/index.js';
import type { ClientInfo, SupportPrincipal } from './auth-context.js';
import type { SupportLevel } from './support-policy.js';

/** `__Host-` prefix: only with `Secure`, `Path=/` and no `Domain`. Neither the tenant nor the operator cookie. */
export const SUPPORT_COOKIE = '__Host-at_support';
/** Name when `SESSION_COOKIE_SECURE=false` (local development over plain HTTP, ED-30). */
export const SUPPORT_COOKIE_INSECURE = 'at_support';
export const supportCookieName = (secure: boolean) =>
  secure ? SUPPORT_COOKIE : SUPPORT_COOKIE_INSECURE;

/** Why a support session ended (`end_reason` of both halves). */
export type SupportEndReason =
  'ended' | 'grant_revoked' | 'grant_replaced' | 'expired' | 'operator_signed_out';

/** A support session as the authentication reads it (control-plane half, joined with its grant). */
export interface SupportSessionLookup {
  id: string;
  tenantId: string;
  grantId: string;
  operatorId: string;
  operatorName: string;
  operatorEmail: string;
  level: SupportLevel;
  reason: string;
  expiresAt: Date;
  endedAt: Date | null;
  lastSeenAt: Date;
  grantExpiresAt: Date;
  grantRevokedAt: Date | null;
  grantedBy: string;
}

/** One entry of the organisation's audit log written as a support session (`actor_type` `support`). */
export interface SupportAuditEntry {
  sessionId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  meta?: Record<string, unknown>;
  client?: { ip: string | null; userAgent: string | null } | null;
}

/**
 * Appends to `app.audit_log` inside `trx` (a tenant transaction of the session's organisation) as the support
 * session: `actor_type` `support`, `actor_ref` the session id, so the audit log screen and the activity list name
 * the operator ("<operator> (support)", from `app.support_session`). Written explicitly rather than through the
 * ambient request context, because a refused request (the guard threw) has no principal on its context.
 */
export async function writeSupportAudit(trx: Tx, entry: SupportAuditEntry): Promise<void> {
  const ip = entry.client?.ip && isIP(entry.client.ip) ? entry.client.ip : null;
  const userAgent = entry.client?.userAgent ? entry.client.userAgent.slice(0, 512) : null;
  const diff =
    entry.meta && Object.keys(entry.meta).length > 0
      ? JSON.stringify({ meta: redactSensitive(entry.meta) })
      : null;
  await trx.$executeRaw`
    insert into app.audit_log
      (id, tenant_id, actor_type, actor_user_id, actor_ref, action, entity_type, entity_id, diff, ip, user_agent,
       request_id)
    select ${uuidv7()}::uuid, nullif(current_setting('app.tenant_id', true), '')::uuid, 'support', null,
           ${entry.sessionId}::uuid, ${entry.action}::text, ${entry.entityType}::text, ${entry.entityId}::uuid,
           ${diff}::jsonb, ${ip}::inet, ${userAgent}::text, ${currentRequestId() ?? null}::text`;
}

/** An entry of the control-plane operator audit log written from the sign-in pool (it may INSERT there, ED-79). */
export async function writeOperatorAuditFromIdentity(
  itx: IdentityTx,
  entry: {
    action: string;
    outcome?: 'succeeded' | 'failed';
    operatorId: string | null;
    subject: string | null;
    tenantId: string | null;
    client?: { ip: string | null; userAgent: string | null } | null;
    detail: Record<string, unknown>;
  },
): Promise<void> {
  const ip = entry.client?.ip && isIP(entry.client.ip) ? entry.client.ip : null;
  await itx.$executeRaw`
    insert into identity.operator_audit
      (id, action, outcome, operator_id, subject, tenant_id, ip, user_agent, request_id, detail)
    values (${uuidv7()}::uuid, ${entry.action}, ${entry.outcome ?? 'succeeded'}, ${entry.operatorId}::uuid,
            ${entry.subject?.slice(0, 320) ?? null}, ${entry.tenantId}::uuid, ${ip}::inet,
            ${entry.client?.userAgent?.slice(0, 512) ?? null}, ${currentRequestId() ?? null},
            ${JSON.stringify(entry.detail)}::jsonb)`;
}

const TOUCH_INTERVAL_MS = 60_000;

/**
 * Support sessions on the tenant side of the api (M6-TOPS-04, ED-82): the support cookie, its CSRF token, the lookup
 * the authentication makes on every support request, ending a session (`POST /v1/auth/logout` of a support session,
 * a revocation) and the audit entry of every request.
 *
 * The session is created by the operator console (src/operator, its own pool); here the control-plane half
 * (`identity.support_session_lookup`, `identity.support_grant_lookup`) is read and updated on the sign-in pool, and
 * the organisation's half (`app.support_session`, the audit log) is written in a tenant transaction as the runtime
 * role, ED-61's ordering: a session's end commits on the sign-in pool first (fail closed), then its audit entry.
 */
@Injectable()
export class SupportSessionService {
  private readonly logger = new Logger(SupportSessionService.name);
  private readonly secure: boolean;
  private readonly cookieName: string;

  constructor(
    private readonly identity: IdentityDb,
    private readonly tenancy: TenancyService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.secure = config.SESSION_COOKIE_SECURE;
    this.cookieName = supportCookieName(this.secure);
  }

  /** CSRF token of a support session: one-way derived from its cookie token (its own derivation). */
  csrfFor(token: string): string {
    return createHash('sha256').update(`support-csrf-v1:${token}`).digest('base64url');
  }

  csrfMatches(token: string, presented: string | undefined): boolean {
    if (!presented) return false;
    const expected = Buffer.from(this.csrfFor(token));
    const given = Buffer.from(presented);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** `SameSite=Strict`, `HttpOnly`, lives exactly as long as the session. */
  cookieFor(token: string, expiresAt: Date): string {
    const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    return `${this.cookieName}=${token}; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Strict; Max-Age=${maxAge}`;
  }

  clearCookie(): string {
    return `${this.cookieName}=; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Strict; Max-Age=0`;
  }

  /** The support token from a `Cookie` header: ONLY the support cookie. */
  tokenFromCookieHeader(header: string | undefined): string | undefined {
    if (!header) return undefined;
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() === this.cookieName) {
        const value = part.slice(eq + 1).trim();
        return value.length >= 16 && value.length <= 256 ? value : undefined;
      }
    }
    return undefined;
  }

  /**
   * The session behind a cookie token, with its grant (null: unknown token, or the operator who started it is no
   * longer active: disabled or being reset, security review 2026-12-16, AUDIT B.109; the sign-in role reads the id and
   * the status of an operator account, nothing else of it, migration 0850).
   */
  async lookup(token: string): Promise<SupportSessionLookup | null> {
    const rows = await this.identity.tx(
      (itx) => itx.$queryRaw<
        Array<{
          id: string;
          tenant_id: string;
          grant_id: string;
          operator_id: string;
          operator_name: string;
          operator_email: string;
          level: SupportLevel;
          reason: string;
          expires_at: Date;
          ended_at: Date | null;
          last_seen_at: Date;
          grant_expires_at: Date;
          grant_revoked_at: Date | null;
          granted_by: string;
        }>
      >`
        select s.id::text as id, s.tenant_id::text as tenant_id, s.grant_id::text as grant_id,
               s.operator_id::text as operator_id, s.operator_name, s.operator_email, s.level, s.reason,
               s.expires_at, s.ended_at, s.last_seen_at, g.expires_at as grant_expires_at,
               g.revoked_at as grant_revoked_at, g.granted_by::text as granted_by
          from identity.support_session_lookup s
          join identity.support_grant_lookup g on g.id = s.grant_id and g.tenant_id = s.tenant_id
          join identity.operator_account o on o.id = s.operator_id and o.status = 'active'
         where s.token_hash = ${asBytes(hashToken(token))}`,
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      tenantId: r.tenant_id,
      grantId: r.grant_id,
      operatorId: r.operator_id,
      operatorName: r.operator_name,
      operatorEmail: r.operator_email,
      level: r.level,
      reason: r.reason,
      expiresAt: r.expires_at,
      endedAt: r.ended_at,
      lastSeenAt: r.last_seen_at,
      grantExpiresAt: r.grant_expires_at,
      grantRevokedAt: r.grant_revoked_at,
      grantedBy: r.granted_by,
    };
  }

  /** Why a looked-up session cannot be used now (null: it can). */
  unusable(s: SupportSessionLookup, now = Date.now()): string | null {
    if (s.endedAt) return 'ended';
    if (s.grantRevokedAt) return 'grant-revoked';
    if (s.expiresAt.getTime() <= now) return 'expired';
    if (s.grantExpiresAt.getTime() <= now) return 'grant-expired';
    return null;
  }

  /** Last seen, at most once a minute. */
  async touch(s: SupportSessionLookup, client: ClientInfo): Promise<void> {
    if (Date.now() - s.lastSeenAt.getTime() < TOUCH_INTERVAL_MS) return;
    const ip = client.ip && isIP(client.ip) ? client.ip : null;
    await this.identity.tx(
      (itx) => itx.$executeRaw`
        update identity.support_session_lookup
           set last_seen_at = now(), ip = coalesce(${ip}::inet, ip),
               user_agent = coalesce(${client.userAgent?.slice(0, 300) ?? null}, user_agent)
         where id = ${s.id}::uuid and ended_at is null`,
    );
  }

  /**
   * Ends one support session (`POST /v1/auth/logout` of the session itself). The control-plane row first (the
   * session stops working), then the organisation's half and its audit entry, then the operator audit entry.
   * Ending a session that already ended changes nothing.
   */
  async end(
    support: SupportPrincipal & { tenantId: string },
    reason: SupportEndReason,
    client: ClientInfo | null,
  ): Promise<void> {
    const ended = await this.identity.tx(
      (itx) => itx.$executeRaw`
        update identity.support_session_lookup set ended_at = now(), end_reason = ${reason}
         where id = ${support.sessionId}::uuid and ended_at is null`,
    );
    if (ended === 0) return;
    await this.tenancy.withTenantTx(
      { tenantId: support.tenantId, actorId: support.sessionId, locationScope: null },
      async (trx) => {
        await endTenantSessions(trx, { ids: [support.sessionId] }, reason);
        await writeSupportAudit(trx, {
          sessionId: support.sessionId,
          action: 'support.session.ended',
          entityType: 'support_session',
          entityId: support.sessionId,
          meta: { end_reason: reason, operator: support.operatorName },
          client: client ? { ip: client.ip, userAgent: client.userAgent } : null,
        });
      },
    );
    await this.identity.tx((itx) =>
      writeOperatorAuditFromIdentity(itx, {
        action: 'operator.support.session_ended',
        operatorId: support.operatorId,
        subject: support.operatorEmail,
        tenantId: support.tenantId,
        client: client ? { ip: client.ip, userAgent: client.userAgent } : null,
        detail: { session_id: support.sessionId, end_reason: reason },
      }),
    );
  }

  /**
   * The audit of ONE request of a support session (ED-82: "everything the support session does"): the
   * organisation's audit log (`support.request`, as the operator, marked support) and the operator audit log
   * (`operator.support.request`). The path keeps its ids and drops the query. Best effort after the answer is
   * decided: a failure is logged, never turned into another answer.
   */
  async recordRequest(
    support: SupportPrincipal & { tenantId: string },
    request: { method: string; path: string; status: number; refused: string | null },
    client: ClientInfo,
  ): Promise<void> {
    const meta = {
      method: request.method,
      path: request.path.slice(0, 500),
      status: request.status,
      ...(request.refused ? { refused: request.refused } : {}),
    };
    try {
      await this.tenancy.withTenantTx(
        { tenantId: support.tenantId, actorId: support.sessionId, locationScope: null },
        (trx) =>
          writeSupportAudit(trx, {
            sessionId: support.sessionId,
            action: 'support.request',
            entityType: 'support_session',
            entityId: support.sessionId,
            meta,
            client,
          }),
      );
      await this.identity.tx((itx) =>
        writeOperatorAuditFromIdentity(itx, {
          action: 'operator.support.request',
          outcome: request.refused ? 'failed' : 'succeeded',
          operatorId: support.operatorId,
          subject: support.operatorEmail,
          tenantId: support.tenantId,
          client,
          detail: { session_id: support.sessionId, ...meta },
        }),
      );
    } catch (err) {
      this.logger.error(
        `could not audit support request ${request.method} ${request.path}: ${String(err)}`,
      );
    }
  }
}

/**
 * Marks the organisation's half of support sessions ended (`app.support_session`), inside a tenant transaction:
 * the given sessions, or every open session of a grant.
 */
export async function endTenantSessions(
  trx: Tx,
  which: { ids: readonly string[] } | { grantId: string },
  reason: SupportEndReason,
): Promise<string[]> {
  const where =
    'ids' in which
      ? Prisma.sql`id = any(${[...which.ids]}::uuid[])`
      : Prisma.sql`grant_id = ${which.grantId}::uuid`;
  const rows = await trx.$queryRaw<Array<{ id: string }>>`
    update app.support_session
       set ended_at = least(now(), expires_at), end_reason = ${reason}, updated_at = now(), version = version + 1
     where ${where} and ended_at is null
     returning id::text as id`;
  return rows.map((r) => r.id);
}
