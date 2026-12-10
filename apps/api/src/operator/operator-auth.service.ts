import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { authProblem, type ClientInfo, matchTotp, PasswordService } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { generateToken, hashToken } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import { asBytes, type Tx } from '../tenancy/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';

/** `__Host-` prefix: only with `Secure`, `Path=/` and no `Domain`. A different name from the tenant cookie. */
export const OPERATOR_COOKIE = '__Host-at_operator';
/** Name when `SESSION_COOKIE_SECURE=false` (local development over plain HTTP, ED-30). */
export const OPERATOR_COOKIE_INSECURE = 'at_operator';

export const operatorCookieName = (secure: boolean) =>
  secure ? OPERATOR_COOKIE : OPERATOR_COOKIE_INSECURE;

/** Encryption context of an operator's TOTP secret: copied to another row it no longer decrypts. */
export const operatorTotpContext = (operatorId: string) => `operator-totp:${operatorId}`;

const TOUCH_INTERVAL_MS = 60_000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Operator sign-in and sessions (M4-TOPS-01, ED-58). Separate from the tenant authentication in every part: its
 * own accounts (identity.operator_account, created by the CLI only), its own cookie and session table, its own
 * CSRF derivation, its own database role and pool. Security properties, each with a test in
 * test/operator/operator-console.e2e.test.ts:
 *  - MFA always: email, password AND a current TOTP code in one request; any wrong value (or an unknown or
 *    disabled account) answers the same `401 invalid-credentials`, after one password verification of equal cost;
 *  - TOTP replay protection (a code's time step is accepted once);
 *  - throttled like the tenant sign-in: failed attempts per email (since its last success) and per IP inside the
 *    throttle window, counted from the operator audit log, where every attempt is recorded;
 *  - short sessions (15 minutes idle, 4 hours absolute by default), token hashed at rest, a fresh token at every
 *    sign-in, CSRF token required on every mutation.
 */
@Injectable()
export class OperatorAuthService {
  private readonly secure: boolean;
  private readonly cookieName: string;
  private readonly idleMs: number;
  private readonly absoluteMs: number;
  private readonly windowMinutes: number;

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly passwords: PasswordService,
    private readonly audit: OperatorAuditService,
  ) {
    this.secure = config.SESSION_COOKIE_SECURE;
    this.cookieName = operatorCookieName(this.secure);
    this.idleMs = config.OPERATOR_SESSION_IDLE_MINUTES * 60_000;
    this.absoluteMs = config.OPERATOR_SESSION_ABSOLUTE_HOURS * 3_600_000;
    this.windowMinutes = config.AUTH_THROTTLE_WINDOW_MINUTES;
  }

  csrfFor(token: string): string {
    return createHash('sha256').update(`operator-csrf-v1:${token}`).digest('base64url');
  }

  private csrfMatches(token: string, presented: string | undefined): boolean {
    if (!presented) return false;
    const expected = Buffer.from(this.csrfFor(token));
    const given = Buffer.from(presented);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  cookieFor(token: string, absoluteExpiresAt: Date): string {
    const maxAge = Math.max(0, Math.floor((absoluteExpiresAt.getTime() - Date.now()) / 1000));
    return `${this.cookieName}=${token}; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Strict; Max-Age=${maxAge}`;
  }

  clearCookie(): string {
    return `${this.cookieName}=; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Strict; Max-Age=0`;
  }

  /** The operator session token from a `Cookie` header: ONLY the operator cookie is ever read. */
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

  // ---------------------------------------------------------------------------------- sign-in

  private async assertNotThrottled(trx: Tx, email: string, ip: string | null): Promise<void> {
    const [counts] = await trx.$queryRaw<Array<{ account: number; address: number }>>`
      select
        (select count(*)::int from identity.operator_audit a
          where a.action = 'operator.login' and a.outcome = 'failed' and a.subject = ${email}
            and a.at > now() - make_interval(mins => ${this.windowMinutes}::int)
            and a.at > coalesce((select max(s.at) from identity.operator_audit s
                                  where s.action = 'operator.login' and s.outcome = 'succeeded'
                                    and s.subject = ${email}), '-infinity'::timestamptz)) as account,
        (select count(*)::int from identity.operator_audit a
          where a.action = 'operator.login' and a.outcome = 'failed'
            and ${ip}::inet is not null and a.ip = ${ip}::inet
            and a.at > now() - make_interval(mins => ${this.windowMinutes}::int)) as address`;
    const retry = this.windowMinutes * 60;
    if ((counts?.account ?? 0) >= this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT) {
      throw authProblem.accountLocked(retry);
    }
    if ((counts?.address ?? 0) >= this.config.LOGIN_MAX_FAILURES_PER_IP) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many failed attempts from this address. Try again later.',
        headers: { 'Retry-After': String(retry) },
      });
    }
  }

  /** Checks a TOTP code against the operator's secret and claims its time step (replay protection). */
  private async verifyTotp(
    trx: Tx,
    account: { id: string; totp_secret_encrypted: Uint8Array },
    code: string,
  ): Promise<boolean> {
    let secret: Uint8Array;
    try {
      secret = await this.secretBox.decrypt(
        new Uint8Array(account.totp_secret_encrypted),
        operatorTotpContext(account.id),
      );
    } catch {
      return false; // a secret encrypted under another master key never authenticates
    }
    const step = matchTotp(secret, code);
    if (step === null) return false;
    const claimed = await trx.operator_account.updateMany({
      where: {
        id: account.id,
        OR: [{ totp_last_used_step: null }, { totp_last_used_step: { lt: BigInt(step) } }],
      },
      data: { totp_last_used_step: BigInt(step), updated_at: new Date() },
    });
    return claimed.count === 1;
  }

  /**
   * ED-82: a signed-in operator's authenticator code again (a support session always asks for it): checked against
   * the operator's own secret with the sign-in's replay protection (the time step is claimed). False for a wrong or
   * reused code, or an account no longer active.
   */
  async verifyCodeAgain(operatorId: string, code: string): Promise<boolean> {
    return operatorTx(this.db, async (trx) => {
      const account = await trx.operator_account.findUnique({ where: { id: operatorId } });
      if (!account || account.status !== 'active') return false;
      return this.verifyTotp(trx, account, code);
    });
  }

  async login(
    body: { email: string; password: string; code: string },
    client: ClientInfo,
  ): Promise<{ context: OperatorContext; cookie: string }> {
    const email = body.email.trim().toLowerCase();
    const info = { ip: client.ip, userAgent: client.userAgent };
    await operatorTx(this.db, (trx) => this.assertNotThrottled(trx, email, client.ip));

    const account = await operatorTx(this.db, (trx) =>
      trx.operator_account.findUnique({ where: { email } }),
    );
    // One password verification either way: an unknown email costs what a wrong password costs.
    const passwordOk = account
      ? await this.passwords.verify(account.password_hash, body.password)
      : await this.passwords.verifyDummy(body.password);

    const outcome = await operatorTx(this.db, async (trx) => {
      if (!account || !passwordOk) return { ok: false as const, reason: 'credentials' };
      if (account.status !== 'active') return { ok: false as const, reason: 'disabled' };
      if (!(await this.verifyTotp(trx, account, body.code))) {
        return { ok: false as const, reason: 'code' };
      }
      const now = Date.now();
      const absoluteExpiresAt = new Date(now + this.absoluteMs);
      const idleExpiresAt = new Date(Math.min(now + this.idleMs, absoluteExpiresAt.getTime()));
      const token = generateToken();
      const sessionId = uuidv7();
      await trx.operator_session.create({
        data: {
          id: sessionId,
          token_hash: asBytes(hashToken(token)),
          operator_id: account.id,
          idle_expires_at: idleExpiresAt,
          expires_at: absoluteExpiresAt,
          ip: client.ip,
          user_agent: client.userAgent,
        },
        select: { id: true },
      });
      await trx.operator_account.updateMany({
        where: { id: account.id },
        data: { last_login_at: new Date(now), updated_at: new Date(now) },
      });
      await this.audit.record(
        {
          action: 'operator.login',
          operatorId: account.id,
          subject: email,
          client: info,
          detail: { session_id: sessionId },
        },
        trx,
      );
      return {
        ok: true as const,
        token,
        context: {
          operatorId: account.id,
          email: account.email,
          displayName: account.display_name,
          lastLoginAt: account.last_login_at,
          sessionId,
          csrfToken: this.csrfFor(token),
          session: { idleExpiresAt, absoluteExpiresAt },
        } satisfies OperatorContext,
      };
    });

    if (!outcome.ok) {
      // The operator audit log is also the sign-in throttle's counter (failed attempts per email and per IP).
      await this.audit.record({
        action: 'operator.login',
        outcome: 'failed',
        operatorId: account?.id ?? null,
        subject: email,
        client: info,
        detail: { reason: outcome.reason },
      });
      throw authProblem.invalidCredentials();
    }
    return {
      context: outcome.context,
      cookie: this.cookieFor(outcome.token, outcome.context.session.absoluteExpiresAt),
    };
  }

  // ---------------------------------------------------------------------------------- sessions

  /**
   * The operator of a request, from the operator cookie only (a tenant cookie, an API key or a phone token is
   * never looked at). 401 `session-expired` for an unknown, revoked or expired session or a disabled operator;
   * 403 `csrf-invalid` for a mutation without the session's CSRF token.
   */
  async authenticate(request: FastifyRequest): Promise<OperatorContext> {
    const token = this.tokenFromCookieHeader(request.headers.cookie);
    if (!token) throw problem.unauthorized();
    const now = Date.now();
    const row = await operatorTx(this.db, async (trx) => {
      const session = await trx.operator_session.findUnique({
        where: { token_hash: asBytes(hashToken(token)) },
        include: {
          operator_account: {
            select: {
              id: true,
              email: true,
              display_name: true,
              status: true,
              last_login_at: true,
            },
          },
        },
      });
      if (
        !session ||
        session.revoked_at ||
        session.expires_at.getTime() <= now ||
        session.idle_expires_at.getTime() <= now ||
        session.operator_account.status !== 'active'
      ) {
        return null;
      }
      let idleExpiresAt = session.idle_expires_at;
      if (now - session.last_seen_at.getTime() >= TOUCH_INTERVAL_MS) {
        idleExpiresAt = new Date(Math.min(now + this.idleMs, session.expires_at.getTime()));
        await trx.operator_session.updateMany({
          where: { id: session.id, revoked_at: null },
          data: { last_seen_at: new Date(now), idle_expires_at: idleExpiresAt },
        });
      }
      return { session, idleExpiresAt };
    });
    if (!row) throw authProblem.sessionExpired();

    if (!SAFE_METHODS.has(request.method)) {
      const header = request.headers['x-csrf-token'];
      const presented = Array.isArray(header) ? header[0] : header;
      if (!this.csrfMatches(token, presented)) throw authProblem.csrfInvalid();
    }
    const { session } = row;
    return {
      operatorId: session.operator_account.id,
      email: session.operator_account.email,
      displayName: session.operator_account.display_name,
      lastLoginAt: session.operator_account.last_login_at,
      sessionId: session.id,
      csrfToken: this.csrfFor(token),
      session: { idleExpiresAt: row.idleExpiresAt, absoluteExpiresAt: session.expires_at },
    };
  }

  async logout(operator: OperatorContext, client: ClientInfo): Promise<string> {
    await operatorTx(this.db, async (trx) => {
      await trx.operator_session.updateMany({
        where: { id: operator.sessionId, revoked_at: null },
        data: { revoked_at: new Date() },
      });
      await this.audit.record(
        {
          action: 'operator.logout',
          operatorId: operator.operatorId,
          subject: operator.email,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { session_id: operator.sessionId },
        },
        trx,
      );
    });
    return this.clearCookie();
  }
}
