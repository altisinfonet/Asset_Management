import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { problem } from '../platform/index.js';
import { IdentityDb } from '../identity/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { AppReviewPolicy } from '../app-review/policy.js';
import { loadMfaPolicy, lowerEmail, mfaRequired } from './access-data.js';
import type { AuthContext, ClientInfo } from './auth-context.js';
import { AuthMailer } from './auth-mailer.service.js';
import type { SessionInfoDto } from './auth.dto.js';
import type { MfaEnrolStartBody, ReauthBody } from './auth.schemas.js';
import { MfaService } from './mfa.service.js';
import { PasswordService } from './password.service.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { SessionService, sessionInfoDto } from './session.service.js';
import { LoginThrottle } from './login-throttle.service.js';
import { ThrottleService } from './throttle.service.js';

/**
 * The signed-in user's own security settings (M1-AUTH-03, M1-AUTH-04): TOTP enrolment and removal,
 * recovery codes, and the device list. Sensitive actions (disable MFA, regenerate recovery codes)
 * need re-authentication in the request body; a wrong value is `403 reauth-failed` (never 401) and
 * counts toward the same lockout as failed logins. Factors, codes and sessions are rows of the sign-in pool
 * (M4-DB-01, ED-61): revocations and spent codes commit first, everything that adds or removes a factor last.
 */
@Injectable()
export class AccountSecurityService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly mfa: MfaService,
    private readonly sessions: SessionService,
    private readonly passwords: PasswordService,
    private readonly throttle: ThrottleService,
    private readonly loginThrottle: LoginThrottle,
    private readonly securityLog: SecurityLogService,
    private readonly mailer: AuthMailer,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.userId }, fn);
  }

  // ------------------------------------------------------------------------------------------ MFA

  /**
   * Starts (or restarts) the TOTP enrolment. On a LIMITED session (the organisation requires two-step verification and
   * the login has none yet) the password is asked again first (independent security review 2026-12-16, L2): the
   * session alone (a cookie left on a shared computer, a stolen one) must not be enough to bind a second factor of
   * somebody else's choosing to the login. A wrong one is `403 reauth-failed`, counted like a failed sign-in.
   */
  async startEnrolment(auth: AuthContext, body: MfaEnrolStartBody, client: ClientInfo) {
    // M6-MOBL-01 (ED-95): the App Review demo account stays usable by the next reviewer
    await new AppReviewPolicy(this.tenancy).assertAllowed(auth, 'mfa-enrolment');
    if (auth.mfaEnrolmentRequired) {
      if (body?.password === undefined) {
        throw problem.validation(
          [
            {
              pointer: '/password',
              message: 'Enter your password to set up two-step verification.',
              code: 'required',
            },
          ],
          'Setting up two-step verification here needs the current password.',
        );
      }
      await this.reauthenticate(auth, { password: body.password }, client);
    }
    return this.identity.tx((itx) =>
      this.mfa.startEnrolment(itx, {
        id: auth.userId,
        tenantId: auth.tenantId,
        email: auth.user.email,
      }),
    );
  }

  async confirmEnrolment(auth: AuthContext, code: string, client: ClientInfo) {
    const bucket = `mfa:enrol:${auth.userId}`;
    // Reserved before the code is checked (review 2026-12-16, M1): parallel guesses are counted one by one.
    const reserved = await this.throttle.attempt([
      { bucket, max: this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT },
    ]);
    if (!reserved.ok) throw authProblem.accountLocked(reserved.wait);

    const user = { id: auth.userId, tenantId: auth.tenantId };
    const result = await this.tx(auth, async (trx) => {
      const checked = await this.identity.tx(async (itx) => {
        if (await this.mfa.hasActiveFactor(itx, user.id)) return 'enrolled' as const;
        if (!(await this.mfa.hasPendingFactor(itx, user.id))) return 'none-pending' as const;
        // The code's time step is spent here (replay protection), committed whatever follows.
        return this.mfa.verifyTotp(itx, user, code, 'pending');
      });
      if (checked === 'enrolled' || checked === 'none-pending') {
        // Not a guess: the reserved attempt is handed back.
        await reserved.refund();
        if (checked === 'enrolled') throw authProblem.mfaAlreadyEnrolled();
        throw problem.conflict(
          'No MFA enrolment is pending. Start one with POST /v1/auth/mfa/enrol.',
        );
      }
      if (!checked) return { ok: false as const };

      const mobile = auth.method === 'mobile';
      // Review 2026-12-16 (H1): every OTHER sign-in of the person (browser sessions and phone token families) ends
      // first (fail closed): one opened with the password alone must not turn into a full sign-in now that the login
      // has a second factor. They sign in again, with it.
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeAll(itx, auth.tenantId, auth.userId, auth.sessionId ?? undefined),
      );
      await this.mfa.setEnabled(trx, user.id, true);
      await this.audit.write(trx, {
        action: 'auth.mfa.enabled',
        entityType: 'user',
        entityId: user.id,
        meta: mobile
          ? { method: 'totp', session_rotated: false, client: 'mobile', sessions_revoked: revoked }
          : { method: 'totp', session_rotated: true, sessions_revoked: revoked },
      });
      await this.mfaEnabledMail(trx, auth);
      // ED-61: the factor becomes active (and the sign-in MFA-verified) last, in one sign-in transaction.
      return this.identity.tx(async (itx) => {
        const recoveryCodes = await this.mfa.activate(itx, user);
        if (mobile) {
          // A phone (ED-44) has no cookie to rotate: its sign-in is marked MFA-verified in place.
          await itx.session.updateMany({
            where: { id: auth.sessionId!, revoked_at: null },
            data: { mfa_verified_at: new Date() },
          });
          return { ok: true as const, recoveryCodes, session: null };
        }
        // Becoming MFA-verified is a privilege change: new session id, old one dead.
        const session = await this.sessions.rotate(
          itx,
          {
            id: auth.sessionId!,
            tenantId: auth.tenantId,
            userId: auth.userId,
            absoluteExpiresAt: auth.session!.absoluteExpiresAt,
          },
          { mfaVerified: true, ip: client.ip, userAgent: client.userAgent },
        );
        return { ok: true as const, recoveryCodes, session };
      });
    });

    if (!result.ok) {
      await this.securityLog.record({
        eventType: 'mfa_failed',
        tenantId: auth.tenantId,
        subject: auth.userId,
        client,
        detail: { stage: 'enrolment' },
      });
      throw authProblem.mfaInvalidCode(422);
    }
    await this.throttle.reset(bucket);
    if (!result.session) return { body: { recovery_codes: result.recoveryCodes } };
    return {
      body: { recovery_codes: result.recoveryCodes, csrf_token: result.session.csrfToken },
      cookie: this.sessions.cookieFor(result.session.token, result.session.absoluteExpiresAt),
    };
  }

  /** Inside the tenant transaction (ADR 0004): the mail exists iff MFA was actually enabled. */
  private async mfaEnabledMail(trx: Tx, auth: AuthContext): Promise<void> {
    const tenant = await trx.tenant.findUniqueOrThrow({
      where: { id: auth.tenantId },
      select: { name: true },
    });
    await this.mailer.mfaEnabled({
      to: auth.user.email,
      displayName: auth.user.displayName,
      tenantName: tenant.name,
      locale: auth.user.locale,
    });
  }

  /** Verifies the password or TOTP code of the signed-in user; throws 403 `reauth-failed` / 429 on lockout. */
  private async reauthenticate(
    auth: AuthContext,
    body: ReauthBody,
    client: ClientInfo,
  ): Promise<void> {
    const email = lowerEmail(auth.user.email);
    const attempt = await this.loginThrottle.begin(email, client);

    let ok = false;
    if (body.password !== undefined) {
      const credential = await this.identity.tx((itx) =>
        itx.credential.findUnique({
          where: { tenant_id_user_id: { tenant_id: auth.tenantId, user_id: auth.userId } },
        }),
      );
      ok = credential
        ? await this.passwords.verify(credential.password_hash, body.password)
        : await this.passwords.verifyDummy(body.password);
    } else if (body.totp_code !== undefined) {
      ok = await this.identity.tx((itx) =>
        this.mfa.verifyTotp(
          itx,
          { id: auth.userId, tenantId: auth.tenantId },
          body.totp_code!,
          'active',
        ),
      );
    }
    if (!ok) {
      await attempt.failed({ tenantId: auth.tenantId, logFailure: false });
      throw authProblem.reauthFailed();
    }
    await attempt.succeeded();
  }

  async regenerateRecoveryCodes(auth: AuthContext, body: ReauthBody, client: ClientInfo) {
    const codes = await this.tx(auth, async (trx) => {
      if (!(await this.identity.tx((itx) => this.mfa.hasActiveFactor(itx, auth.userId)))) {
        throw problem.conflict('MFA is not enabled for this user.');
      }
      await this.reauthenticate(auth, body, client);
      // The new codes are handed out only when the audit row below commits too.
      const fresh = await this.identity.tx((itx) =>
        this.mfa.replaceRecoveryCodes(itx, {
          id: auth.userId,
          tenantId: auth.tenantId,
        }),
      );
      await this.audit.write(trx, {
        action: 'auth.mfa.recovery_codes_regenerated',
        entityType: 'user',
        entityId: auth.userId,
      });
      return fresh;
    });
    return { recovery_codes: codes };
  }

  async disableMfa(auth: AuthContext, body: ReauthBody, client: ClientInfo): Promise<void> {
    await this.tx(auth, async (trx) => {
      if (!(await this.identity.tx((itx) => this.mfa.hasActiveFactor(itx, auth.userId)))) {
        throw problem.conflict('MFA is not enabled for this user.');
      }
      await this.reauthenticate(auth, body, client);
      const policy = await loadMfaPolicy(trx, auth.tenantId);
      if (mfaRequired(policy, auth.grants)) throw authProblem.mfaRequiredByPolicy();

      // The other sign-ins end first (fail closed); the factor goes last, after the flag and the audit row.
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeAll(itx, auth.tenantId, auth.userId, auth.sessionId ?? undefined),
      );
      await this.mfa.setEnabled(trx, auth.userId, false);
      await this.audit.write(trx, {
        action: 'auth.mfa.disabled',
        entityType: 'user',
        entityId: auth.userId,
        meta: { sessions_revoked: revoked },
      });
      await this.identity.tx((itx) => this.mfa.removeAll(itx, auth.userId));
    });
  }

  // ------------------------------------------------------------------------------------ sessions

  async listMySessions(auth: AuthContext): Promise<{ data: SessionInfoDto[] }> {
    const rows = await this.identity.tx((itx) =>
      this.sessions.listActive(itx, auth.tenantId, auth.userId),
    );
    return { data: rows.map((r) => sessionInfoDto(r, auth.sessionId)) };
  }

  async revokeMySession(auth: AuthContext, sessionId: string): Promise<void> {
    if (sessionId === auth.sessionId) throw authProblem.cannotRevokeCurrent();
    await this.tx(auth, async (trx) => {
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeOne(itx, auth.tenantId, auth.userId, sessionId),
      );
      if (!revoked) {
        throw problem.notFound('Session not found.');
      }
      await this.audit.write(trx, {
        action: 'session.revoked',
        entityType: 'session',
        entityId: sessionId,
        meta: { user_id: auth.userId, by: 'self' },
      });
    });
  }

  async revokeOtherSessions(auth: AuthContext): Promise<void> {
    await this.tx(auth, async (trx) => {
      const count = await this.identity.tx((itx) =>
        this.sessions.revokeAll(itx, auth.tenantId, auth.userId, auth.sessionId ?? undefined),
      );
      await this.audit.write(trx, {
        action: 'session.revoked',
        entityType: 'user',
        entityId: auth.userId,
        meta: { count, by: 'self', scope: 'others' },
      });
    });
  }
}
