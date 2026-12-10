import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  authProblem,
  type ClientInfo,
  type SupportEndReason,
  type SupportLevel,
  SupportSessionService,
} from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { generateToken, hashToken } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { SupportAccessService } from '../support-access/index.js';
import { asBytes, type Tx } from '../tenancy/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import { OperatorAuthService } from './operator-auth.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';

interface SessionRow {
  id: string;
  tenant_id: string;
  organisation_name: string | null;
  operator_email: string;
  operator_name: string;
  level: SupportLevel;
  reason: string;
  started_at: Date;
  expires_at: Date;
  ended_at: Date | null;
  end_reason: SupportEndReason | null;
  grant_expires_at: Date;
}

/** Schema `OperatorSupportSession`. */
function sessionDto(r: SessionRow, now = Date.now()) {
  return {
    id: r.id,
    organisation_id: r.tenant_id,
    organisation_name: r.organisation_name,
    operator_email: r.operator_email,
    operator_name: r.operator_name,
    level: r.level,
    reason: r.reason,
    started_at: r.started_at.toISOString(),
    expires_at: r.expires_at.toISOString(),
    ended_at: r.ended_at?.toISOString() ?? null,
    end_reason: r.end_reason,
    grant_expires_at: r.grant_expires_at.toISOString(),
    status:
      r.end_reason === 'expired' || (!r.ended_at && r.expires_at.getTime() <= now)
        ? 'expired'
        : r.ended_at
          ? 'ended'
          : 'active',
  };
}

/**
 * The support console, the operator's side (M6-TOPS-04, ED-82). No standing access: a support session starts only
 * while the organisation's Administrator has a grant in force, with the operator's authenticator code AGAIN and a
 * reason; it lasts `SUPPORT_SESSION_MINUTES` (60) at most and never past the grant. The order of the writes (ED-61):
 *
 *  1. the control-plane session row (operator pool: the token's hash, the lifetime) once every check passed;
 *  2. the organisation's half (runtime role, a fixed system operation, ED-58): the grant is checked again there,
 *     the session recorded, `support.session.started` written and the Administrators notified; if that fails the
 *     control-plane row is ended and no cookie is ever sent (an orphan row whose secret nobody received is useless);
 *  3. the operator audit entry; 4. the cookie, in the answer.
 *
 * The console role still reads nothing of the organisation: the grants and sessions are control-plane rows.
 */
@Injectable()
export class OperatorSupportService {
  private readonly logger = new Logger(OperatorSupportService.name);

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly auth: OperatorAuthService,
    private readonly audit: OperatorAuditService,
    private readonly supportAccess: SupportAccessService,
    private readonly supportSessions: SupportSessionService,
  ) {}

  /** `GET /v1/operator/support-grants`: the grants in force (ids, level, times, the Administrator's note). */
  async grants() {
    const rows = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<
          Array<{
            id: string;
            tenant_id: string;
            level: SupportLevel;
            granted_at: Date;
            expires_at: Date;
            note: string | null;
          }>
        >`
        select g.id::text as id, g.tenant_id::text as tenant_id, g.level, g.granted_at, g.expires_at, g.note
          from identity.support_grant_lookup g
         where g.revoked_at is null and g.expires_at > now()
         order by g.expires_at desc`,
    );
    return {
      data: rows.map((r) => ({
        organisation_id: r.tenant_id,
        grant_id: r.id,
        level: r.level,
        granted_at: r.granted_at.toISOString(),
        expires_at: r.expires_at.toISOString(),
        note: r.note,
      })),
    };
  }

  private sessionRows(trx: Tx, where: { id?: string; organisationId?: string }) {
    return trx.$queryRaw<SessionRow[]>`
      select s.id::text as id, s.tenant_id::text as tenant_id, v.name as organisation_name, s.operator_email,
             s.operator_name, s.level, s.reason, s.started_at, s.expires_at, s.ended_at, s.end_reason,
             g.expires_at as grant_expires_at
        from identity.support_session_lookup s
        join identity.support_grant_lookup g on g.id = s.grant_id
        left join identity.tenant_overview v on v.tenant_id = s.tenant_id
       where (${where.id ?? null}::uuid is null or s.id = ${where.id ?? null}::uuid)
         and (${where.organisationId ?? null}::uuid is null or s.tenant_id = ${where.organisationId ?? null}::uuid)
       order by s.started_at desc, s.id desc
       limit 50`;
  }

  /** `GET /v1/operator/support-sessions`: the latest sessions of every operator. */
  async sessions(organisationId?: string) {
    const rows = await operatorTx(this.db, (trx) =>
      this.sessionRows(trx, organisationId ? { organisationId } : {}),
    );
    const now = Date.now();
    return { data: rows.map((r) => sessionDto(r, now)) };
  }

  private async refuse(
    operator: OperatorContext,
    tenantId: string,
    client: ClientInfo,
    reason: string,
  ): Promise<void> {
    await this.audit.record({
      action: 'operator.support.session_started',
      outcome: 'failed',
      operatorId: operator.operatorId,
      subject: operator.email,
      tenantId,
      client: { ip: client.ip, userAgent: client.userAgent },
      detail: { reason },
    });
  }

  /** Wrong codes at a session start count like failed sign-ins (per operator, in the throttle window). */
  private async assertNotThrottled(operator: OperatorContext): Promise<void> {
    const windowMinutes = this.config.AUTH_THROTTLE_WINDOW_MINUTES;
    const [row] = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n from identity.operator_audit
         where action = 'operator.support.session_started' and outcome = 'failed'
           and operator_id = ${operator.operatorId}::uuid and detail ->> 'reason' = 'code'
           and at > now() - make_interval(mins => ${windowMinutes}::int)`,
    );
    if ((row?.n ?? 0) >= this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT) {
      throw authProblem.accountLocked(windowMinutes * 60);
    }
  }

  /** `POST /v1/operator/organisations/{id}/support-sessions`. */
  async start(
    tenantId: string,
    body: { code: string; reason: string },
    operator: OperatorContext,
    client: ClientInfo,
  ): Promise<{ body: ReturnType<typeof sessionDto>; cookie: string }> {
    await this.assertNotThrottled(operator);
    if (!(await this.auth.verifyCodeAgain(operator.operatorId, body.code))) {
      await this.refuse(operator, tenantId, client, 'code');
      throw authProblem.mfaInvalidCode(422);
    }
    const token = generateToken();
    const sessionId = uuidv7();
    const reason = body.reason.trim();
    const minutes = this.config.SUPPORT_SESSION_MINUTES;
    const created = await operatorTx(this.db, async (trx) => {
      const [directory] = await trx.$queryRaw<Array<{ status: string }>>`
        select status from identity.tenant_directory where tenant_id = ${tenantId}::uuid`;
      if (!directory) return { ok: false as const, refused: 'unknown' as const };
      if (directory.status !== 'active')
        return { ok: false as const, refused: 'inactive' as const };
      const [grant] = await trx.$queryRaw<
        Array<{ id: string; level: SupportLevel; expires_at: Date }>
      >`
        select id::text as id, level, expires_at from identity.support_grant_lookup
         where tenant_id = ${tenantId}::uuid and revoked_at is null and expires_at > now()
         order by granted_at desc limit 1`;
      if (!grant) return { ok: false as const, refused: 'no-grant' as const };
      const [row] = await trx.$queryRaw<Array<{ expires_at: Date }>>`
        insert into identity.support_session_lookup
          (id, tenant_id, grant_id, operator_id, operator_name, operator_email, level, reason, token_hash,
           started_at, expires_at, last_seen_at, ip, user_agent)
        values (${sessionId}::uuid, ${tenantId}::uuid, ${grant.id}::uuid, ${operator.operatorId}::uuid,
                ${operator.displayName}, ${operator.email}, ${grant.level}, ${reason},
                ${asBytes(hashToken(token))}, now(),
                least(now() + make_interval(mins => ${minutes}::int), ${grant.expires_at}::timestamptz), now(),
                ${client.ip}::inet, ${client.userAgent})
        returning expires_at`;
      return { ok: true as const, grant, expiresAt: row!.expires_at };
    });
    if (!created.ok) {
      await this.refuse(operator, tenantId, client, created.refused);
      if (created.refused === 'unknown') throw problem.notFound('No such organisation.');
      if (created.refused === 'inactive') throw problem.conflict('The organisation is not active.');
      throw new ApiProblem({
        code: 'support-access-not-granted',
        detail: 'The organisation has not granted support access (or it ended).',
      });
    }

    try {
      await this.supportAccess.recordSessionStarted(
        tenantId,
        {
          id: sessionId,
          grantId: created.grant.id,
          operatorName: operator.displayName,
          level: created.grant.level,
          reason,
          expiresAt: created.expiresAt,
        },
        client,
      );
    } catch (err) {
      // Fail closed: the control-plane row ends, no cookie is sent.
      await operatorTx(
        this.db,
        (trx) => trx.$executeRaw`
          update identity.support_session_lookup set ended_at = now(), end_reason = 'ended'
           where id = ${sessionId}::uuid and ended_at is null`,
      );
      await this.refuse(operator, tenantId, client, 'organisation-side');
      this.logger.warn(`support session ${sessionId} not started: ${String(err)}`);
      throw new ApiProblem({
        code: 'support-access-not-granted',
        detail: 'The organisation has not granted support access (or it ended).',
      });
    }

    await this.audit.record({
      action: 'operator.support.session_started',
      operatorId: operator.operatorId,
      subject: operator.email,
      tenantId,
      client: { ip: client.ip, userAgent: client.userAgent },
      detail: {
        session_id: sessionId,
        grant_id: created.grant.id,
        level: created.grant.level,
        reason,
        expires_at: created.expiresAt.toISOString(),
      },
    });
    const [row] = await operatorTx(this.db, (trx) => this.sessionRows(trx, { id: sessionId }));
    return {
      body: sessionDto(row!),
      cookie: this.supportSessions.cookieFor(token, created.expiresAt),
    };
  }

  /** `POST /v1/operator/support-sessions/{id}/end`: ends one session (a no-op when it already ended). */
  async end(sessionId: string, operator: OperatorContext, client: ClientInfo): Promise<string> {
    const ended = await operatorTx(this.db, async (trx) => {
      const [found] = await trx.$queryRaw<Array<{ tenant_id: string }>>`
        select tenant_id::text as tenant_id from identity.support_session_lookup where id = ${sessionId}::uuid`;
      if (!found) return null;
      const rows = await trx.$queryRaw<Array<{ id: string }>>`
        update identity.support_session_lookup set ended_at = now(), end_reason = 'ended'
         where id = ${sessionId}::uuid and ended_at is null
        returning id::text as id`;
      return { tenantId: found.tenant_id, changed: rows.length > 0 };
    });
    if (!ended) throw problem.notFound('No such support session.');
    if (ended.changed) {
      await this.supportAccess.recordSessionsEnded(ended.tenantId, [sessionId], 'ended', client);
      await this.audit.record({
        action: 'operator.support.session_ended',
        operatorId: operator.operatorId,
        subject: operator.email,
        tenantId: ended.tenantId,
        client: { ip: client.ip, userAgent: client.userAgent },
        detail: { session_id: sessionId, end_reason: 'ended' },
      });
    }
    return this.supportSessions.clearCookie();
  }

  /** The operator signs out of the console: their support sessions end with it. */
  async endForOperator(operator: OperatorContext, client: ClientInfo): Promise<void> {
    const rows = await operatorTx(
      this.db,
      (trx) => trx.$queryRaw<Array<{ id: string; tenant_id: string }>>`
        update identity.support_session_lookup set ended_at = now(), end_reason = 'operator_signed_out'
         where operator_id = ${operator.operatorId}::uuid and ended_at is null
        returning id::text as id, tenant_id::text as tenant_id`,
    );
    for (const r of rows) {
      try {
        await this.supportAccess.recordSessionsEnded(
          r.tenant_id,
          [r.id],
          'operator_signed_out',
          client,
        );
      } catch (err) {
        this.logger.warn(`support session ${r.id}: organisation half not ended: ${String(err)}`);
      }
      await this.audit.record({
        action: 'operator.support.session_ended',
        operatorId: operator.operatorId,
        subject: operator.email,
        tenantId: r.tenant_id,
        client: { ip: client.ip, userAgent: client.userAgent },
        detail: { session_id: r.id, end_reason: 'operator_signed_out' },
      });
    }
  }
}
