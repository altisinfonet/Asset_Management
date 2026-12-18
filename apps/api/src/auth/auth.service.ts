import { Inject, Injectable, Logger } from '@nestjs/common';
import { effectiveTimeZone } from '@assettracker/schemas';
import { APP_CONFIG } from '../config/config.module.js';
import { ControlPlaneService } from '../control-plane/index.js';
import { availableLanguages, regionalOf } from '../languages/index.js';
import { type AppConfig, signupEnabled } from '../config/env.js';
import {
  IdentityDb,
  IdentityLookupService,
  type InvitationTokenLookupResult,
  generateToken,
  hashToken,
} from '../identity/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { asBytes, TenancyService, type Tx } from '../tenancy/index.js';
import {
  loadGrants,
  loadMfaPolicy,
  lowerEmail,
  mfaRequired,
  tenantSlugFromHost,
} from './access-data.js';
import { type AuthContext, type ClientInfo } from './auth-context.js';
import { type LoginResponseDto, userDto } from './auth.dto.js';
import { AuthMailer } from './auth-mailer.service.js';
import type { LoginBody, MeUpdateBody, MfaVerifyBody } from './auth.schemas.js';
import { MfaService } from './mfa.service.js';
import { type MobileAuthRequest, mobileAuthRequestSchema } from './mobile-auth.schemas.js';
import { MobileTokenService } from './mobile-token.service.js';
import { NewDeviceService } from './new-device.service.js';
import { PasswordService } from './password.service.js';
import { locationScopeFor } from './policy.service.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { SessionService } from './session.service.js';
import { SignupResumeHook } from './signup-resume.js';
import { SupportSessionService } from './support-sessions.service.js';
import { type LoginAttempt, LoginThrottle } from './login-throttle.service.js';
import { bucketKey, ThrottleService } from './throttle.service.js';

const MFA_CHALLENGE_TTL_MS = 5 * 60_000;
const MFA_CHALLENGE_MAX_ATTEMPTS = 5;
/** Throttle: invitation lookups, password reset submissions, reset requests (per IP per window). */
const TOKEN_ENDPOINT_MAX_PER_IP = 60;
const FORGOT_MAX_PER_IP = 10;
const FORGOT_MAX_PER_EMAIL = 3;
/**
 * Pool wait of the background reset-link transactions. Nobody waits for them (the request has answered
 * 202), so they wait for a connection instead of giving up after the interactive 5 s: through PgBouncer
 * with every server connection busy, a link was otherwise dropped silently ("Unable to start a
 * transaction in the given time"; AUDIT B.42).
 */
const RESET_LINK_TX_MAX_WAIT_MS = 30_000;

/** ED-98: the provider identity a sign-up made with Google or Microsoft links to the login it creates or joins. */
export interface FederatedLink {
  provider: 'google' | 'microsoft';
  subject: string;
  email: string | null;
}

/** ED-98: what a sign-in's first step was: the password, or Google or Microsoft. */
export type FirstFactor = 'password' | 'google' | 'microsoft';

export interface AuthResult<T> {
  body: T;
  /** `Set-Cookie` header value to send. */
  cookie?: string;
  /** ED-93: a second `Set-Cookie`, the browser's new device cookie (its first sign-in). */
  deviceCookie?: string;
}

/**
 * The acceptance of the Terms of Service and the Privacy policy recorded on a login (lawyer brief F-6): when and
 * which version (`LEGAL_TERMS_VERSION`); `source` (0.8.6, AUDIT B.129) for a signed-in person's new login only.
 */
export interface TermsRecord {
  acceptedAt: Date;
  version: string;
  source?: 'carried' | 'accepted';
}

/**
 * Login, MFA challenge, logout, password reset, invitation acceptance and `me` (M1-AUTH-02..05).
 *
 * Security properties (each has a test in test/auth):
 *  - unknown email and wrong password answer identically (same body, one password verification of
 *    equal cost either way) and are throttled identically (per hashed email and per IP);
 *  - a session is created only after the password (and, when enrolled, the second factor) checked out,
 *    with a freshly generated id: nothing a client sent before login can become the session;
 *  - tokens (reset, invitation, challenge, session) are random, stored hashed, single use;
 *  - password reset requests always answer 202 and never reveal whether an account exists;
 *  - when no login matches, the email and password of a sign-up not finished yet resume it (ED-78, 2026-12-09)
 *    at the same cost as a failure (one more verification, real or dummy, on every failed sign-in).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly background = new Set<Promise<void>>();

  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityLookupService,
    private readonly identityDb: IdentityDb,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly throttle: ThrottleService,
    private readonly loginThrottle: LoginThrottle,
    private readonly securityLog: SecurityLogService,
    private readonly mfa: MfaService,
    private readonly mailer: AuthMailer,
    private readonly mobileTokens: MobileTokenService,
    private readonly controlPlane: ControlPlaneService,
    private readonly signupResume: SignupResumeHook,
    private readonly supportSessions: SupportSessionService,
    private readonly newDevice: NewDeviceService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Waits for fire-and-forget work (password reset mails). Tests and graceful shutdown call it. */
  async drain(): Promise<void> {
    await Promise.allSettled([...this.background]);
  }

  // ------------------------------------------------------------------------------------ throttling

  /**
   * A failed second factor. The password sign-in has its own counters ({@link LoginThrottle}); an MFA guess needs the
   * password first, so a stranger cannot lock anybody here and the MFA count stays per account (any address).
   */
  private async recordMfaFailure(
    hits: number,
    event: {
      subject?: string;
      tenantId?: string;
      client: ClientInfo;
    },
  ): Promise<void> {
    await this.securityLog.record({
      eventType: 'mfa_failed',
      subject: event.subject,
      tenantId: event.tenantId,
      client: event.client,
    });
    if (hits === this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT) {
      await this.securityLog.record({
        eventType: 'account_locked',
        subject: event.subject,
        tenantId: event.tenantId,
        client: event.client,
        detail: { failures: hits },
      });
    }
  }

  // ------------------------------------------------------------------------------------------ login

  /**
   * Browser sign-in (sets the session cookie) or, with `mobile`, the Expo app's sign-in (M3-AUTH-01,
   * ED-44): the same candidates, password check, throttling, tenant choice and MFA challenge, ending
   * in a single-use authorization code bound to the PKCE challenge and the device instead of a cookie.
   */
  async login(
    body: LoginBody,
    client: ClientInfo,
    mobile?: MobileAuthRequest,
  ): Promise<AuthResult<LoginResponseDto>> {
    const email = lowerEmail(body.email);
    // M1 (review 2026-12-16): the attempt is reserved before any password is checked; settled below.
    const attempt = await this.loginThrottle.begin(email, client);

    // A tenant hostname (acme.<suffix>) selects the tenant like `tenant_slug`; the two must agree.
    const hostSlug = tenantSlugFromHost(client.host ?? undefined, this.config.TENANT_HOST_SUFFIX);
    if (hostSlug && body.tenant_slug && body.tenant_slug !== hostSlug) {
      throw problem.forbidden('The hostname does not match the requested workspace.');
    }
    const slug = body.tenant_slug ?? hostSlug ?? undefined;
    let candidates = await this.identity.findLoginCandidates(email);
    if (slug) candidates = candidates.filter((c) => c.tenantSlug === slug);

    // One password verification per candidate account; one dummy verification when there is none, so
    // an unknown email costs what a wrong password costs.
    const matched: typeof candidates = [];
    for (const candidate of candidates) {
      const credential = await this.identityDb.tx((itx) =>
        itx.credential.findUnique({
          where: {
            tenant_id_user_id: { tenant_id: candidate.tenantId, user_id: candidate.userId },
          },
        }),
      );
      if (!credential) {
        await this.passwords.verifyDummy(body.password);
        continue;
      }
      if (await this.passwords.verify(credential.password_hash, body.password)) {
        matched.push(candidate);
      }
    }
    if (candidates.length === 0) await this.passwords.verifyDummy(body.password);

    if (matched.length === 0) {
      // ED-78 amendment of 2026-12-09: no login matched, so maybe a sign-up not finished yet. Not with a workspace
      // named (a tenant hostname or the organisation choice): a sign-up belongs to no organisation.
      const pending = await this.matchPendingSignup(email, body.password, !slug);
      if (pending) return this.resumeSignup(email, pending, client, mobile, attempt);
      await attempt.failed();
      throw authProblem.invalidCredentials();
    }

    const usable = matched.filter((c) => c.tenantStatus === 'active');
    if (usable.length === 0) {
      await attempt.succeeded();
      // The password was right, so telling the user why they cannot get in discloses nothing.
      await this.securityLog.record({
        eventType: 'tenant_inactive',
        tenantId: matched[0]!.tenantId,
        subject: email,
        client,
      });
      throw authProblem.tenantInactive();
    }

    if (usable.length > 1) {
      await attempt.succeeded();
      const tenants = await Promise.all(
        usable.map(async (c) => ({
          slug: c.tenantSlug,
          name:
            (
              await this.tenancy.withTenantTx({ tenantId: c.tenantId }, (trx) =>
                trx.tenant.findUnique({ where: { id: c.tenantId }, select: { name: true } }),
              )
            )?.name ?? c.tenantSlug,
        })),
      );
      return { body: { status: 'tenant_selection_required', tenants } };
    }

    const signedIn = await this.signInLogin(usable[0]!, client, 'password', mobile);
    if (signedIn === 'inactive') {
      await attempt.failed();
      throw authProblem.invalidCredentials();
    }
    await attempt.succeeded();
    return signedIn;
  }

  /**
   * The sign-in of ONE chosen login once its first factor checked out: the password (`login`), or Google or Microsoft
   * (ED-98, `FederatedService`). The same rules either way: an inactive person is refused (`'inactive'`; the caller
   * answers as for a wrong password), a login with a second factor gets the MFA challenge (the provider's own
   * multi-factor never replaces ours: independent security review 2026-12-16, H1), otherwise a browser session with
   * the device cookie and the "New sign-in" email (ED-93), or the phone's authorization code. Audited as
   * `auth.login.succeeded` (password) or `auth.federated_signin` (a provider).
   */
  async signInLogin(
    chosen: { tenantId: string; userId: string },
    client: ClientInfo,
    firstFactor: FirstFactor,
    mobile?: MobileAuthRequest,
  ): Promise<AuthResult<LoginResponseDto> | 'inactive'> {
    const federated = firstFactor !== 'password';
    const outcome = await this.tenancy.withTenantTx(
      { tenantId: chosen.tenantId, actorId: chosen.userId },
      async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id: chosen.userId } });
        if (!user || user.archived_at || user.status !== 'active')
          return { kind: 'inactive' as const };

        // ED-61: the identity rows (challenge, code, session) are written LAST, each in its own transaction on the
        // sign-in pool; their secret is only handed out when this tenant transaction committed too.
        if (
          user.mfa_enabled &&
          (await this.identityDb.tx((itx) => this.mfa.hasActiveFactor(itx, user.id)))
        ) {
          const challenge = generateToken();
          await this.identityDb.tx((itx) =>
            itx.mfa_challenge.create({
              data: {
                token_hash: asBytes(hashToken(challenge)),
                tenant_id: chosen.tenantId,
                user_id: user.id,
                expires_at: new Date(Date.now() + MFA_CHALLENGE_TTL_MS),
                ip: client.ip,
                user_agent: client.userAgent,
                // ED-98: what the second step follows (its audit entry names it)
                first_factor: firstFactor,
                // M3-AUTH-01: the authorization request rides on the challenge, so the code issued
                // after the second factor is bound to the same client, PKCE challenge and device.
                ...(mobile ? { mobile_request: { ...mobile } } : {}),
              },
            }),
          );
          return { kind: 'mfa' as const, challenge };
        }

        const updated = await trx.user_account.update({
          where: { id: user.id },
          data: { last_login_at: new Date() },
        });
        if (mobile) {
          await this.audit.write(trx, {
            action: federated ? 'auth.federated_signin' : 'auth.login.succeeded',
            entityType: 'user',
            entityId: user.id,
            meta: {
              method: firstFactor,
              ...(federated ? { provider: firstFactor } : {}),
              client: 'mobile',
              device_platform: mobile.device.platform,
            },
          });
          const issued = await this.mobileTokens.issueCode({
            tenantId: chosen.tenantId,
            userId: user.id,
            request: mobile,
            mfaVerified: false,
            client,
          });
          return { kind: 'code' as const, ...issued };
        }
        const grants = await loadGrants(trx, user.id);
        const sessionId = this.sessions.newId();
        await this.audit.write(trx, {
          action: federated ? 'auth.federated_signin' : 'auth.login.succeeded',
          entityType: 'user',
          entityId: user.id,
          meta: {
            method: firstFactor,
            ...(federated ? { provider: firstFactor } : {}),
            session_id: sessionId,
          },
        });
        // ED-93: a browser not seen for this login in 90 days mails "New sign-in"
        const device = this.newDevice.browser(client);
        const mailNew = await this.newDevice.shouldMail(chosen.tenantId, user.id, device.key);
        const session = await this.identityDb.tx((itx) =>
          this.sessions.create(itx, {
            id: sessionId,
            tenantId: chosen.tenantId,
            userId: user.id,
            mfaVerified: false,
            ip: client.ip,
            userAgent: client.userAgent,
            deviceKey: device.key,
            newLoginMailed: mailNew,
            authMethod: federated ? 'oidc' : 'password',
          }),
        );
        if (mailNew) {
          await this.newDevice.mail(trx, {
            to: user.email,
            displayName: user.display_name,
            at: new Date(),
            userAgent: client.userAgent,
          });
        }
        return { kind: 'ok' as const, session, user: updated, grants, device };
      },
    );

    if (outcome.kind === 'inactive') return 'inactive';
    if (outcome.kind === 'mfa') {
      return {
        body: {
          status: 'mfa_required',
          mfa: { challenge_id: outcome.challenge, methods: ['totp', 'recovery_code'] },
        },
      };
    }
    if (outcome.kind === 'code') {
      return {
        body: { status: 'authorization_code', code: outcome.code, expires_in: outcome.expiresIn },
      };
    }
    return {
      body: {
        status: 'authenticated',
        csrf_token: outcome.session.csrfToken,
        user: userDto(outcome.user, outcome.grants),
      },
      cookie: this.sessions.cookieFor(outcome.session.token, outcome.session.absoluteExpiresAt),
      ...(outcome.device.setCookie ? { deviceCookie: outcome.device.setCookie } : {}),
    };
  }

  /**
   * ED-78 amendment of 2026-12-09 ("sign in finishes a sign-up"): after no login matched, the newest sign-up of the
   * email that still waits (not expired, not finished; the public form's, which holds a password) whose password
   * matches. Exactly ONE more password verification on every failed sign-in, against the sign-up's hash or the
   * dummy, so a wrong password, an unknown email and a pending sign-up cost the same. `verified`: the holder of the
   * link (the mailbox) confirmed or set this very password (`password_confirmed_at`): the password alone never
   * proves the mailbox, and anybody can sign up with anybody's email.
   */
  private async matchPendingSignup(
    email: string,
    password: string,
    eligible: boolean,
  ): Promise<{ id: string; verified: boolean } | null> {
    const row =
      eligible && signupEnabled(this.config)
        ? await this.identityDb.tx((itx) =>
            itx.signup_request.findFirst({
              where: {
                email,
                source: 'public',
                status: { in: ['pending', 'needs_approval', 'approval_requested'] },
                expires_at: { gt: new Date() },
                password_hash: { not: null },
              },
              orderBy: { created_at: 'desc' },
              select: { id: true, password_hash: true, password_confirmed_at: true },
            }),
          )
        : null;
    if (!row?.password_hash) {
      await this.passwords.verifyDummy(password);
      return null;
    }
    if (!(await this.passwords.verify(row.password_hash, password))) return null;
    return { id: row.id, verified: row.password_confirmed_at !== null };
  }

  /**
   * The email and password of a sign-up not finished yet. The web gets "Confirm your email" (the link was not
   * opened: Send again) or the "Create your organisation" step with a short-lived token for it; no session exists
   * until an organisation is created or joined. The phone is told to finish in a web browser. The password was right,
   * so this address's lockout counter of the email is cleared as for a sign-in.
   */
  private async resumeSignup(
    email: string,
    pending: { id: string; verified: boolean },
    client: ClientInfo,
    mobile: MobileAuthRequest | undefined,
    attempt: LoginAttempt,
  ): Promise<AuthResult<LoginResponseDto>> {
    const resumer = this.signupResume.get();
    const resumed = pending.verified && !mobile ? await resumer?.stepForSignIn(pending.id) : null;
    if (!resumer || (pending.verified && !mobile && !resumed)) {
      // the sign-up ended between the two reads (or sign-up is not part of this api): as a wrong password
      await attempt.failed();
      throw authProblem.invalidCredentials();
    }
    await attempt.succeeded();
    if (mobile) {
      throw new ApiProblem({
        code: 'signup-unfinished',
        detail:
          'Your sign-up is not finished. Sign in on the web with this email and password to finish it, then sign in here.',
      });
    }
    if (!resumed) {
      return {
        body: { status: 'signup_verification_required', signup: { email, email_verified: false } },
      };
    }
    return {
      body: {
        status: 'signup_organisation_required',
        signup: { email, email_verified: true, ...resumed },
      },
    };
  }

  // ------------------------------------------------------------------------------ MFA challenge

  /**
   * Second step of a sign-in. `kind` is the endpoint: a browser challenge never yields an authorization
   * code and a mobile challenge never yields a cookie (the other endpoint answers `mfa-challenge-expired`).
   */
  async verifyMfa(
    body: MfaVerifyBody,
    client: ClientInfo,
    kind: 'browser' | 'mobile' = 'browser',
  ): Promise<AuthResult<LoginResponseDto>> {
    const ipBucket = `mfa:ip:${client.ip ?? 'unknown'}`;
    const hash = hashToken(body.challenge_id);
    const challenge = await this.identityDb.tx((itx) =>
      itx.mfa_challenge.findUnique({ where: { token_hash: asBytes(hash) } }),
    );
    if (
      !challenge ||
      challenge.consumed_at ||
      challenge.expires_at.getTime() <= Date.now() ||
      challenge.attempts >= MFA_CHALLENGE_MAX_ATTEMPTS
    ) {
      throw authProblem.mfaChallengeExpired();
    }
    let mobile: MobileAuthRequest | undefined;
    if (challenge.mobile_request !== null) {
      const parsed = mobileAuthRequestSchema.safeParse(challenge.mobile_request);
      if (kind !== 'mobile' || !parsed.success) throw authProblem.mfaChallengeExpired();
      mobile = parsed.data;
    } else if (kind === 'mobile') {
      throw authProblem.mfaChallengeExpired();
    }
    const acctBucket = `mfa:acct:${challenge.user_id}`;
    // M1 (review 2026-12-16): the guess is reserved in both counters before the code is checked (parallel guesses
    // over several challenges of one account are serialised, at most the limit is evaluated).
    const reserved = await this.throttle.attempt([
      { bucket: acctBucket, max: this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT },
      { bucket: ipBucket, max: this.config.LOGIN_MAX_FAILURES_PER_IP },
    ]);
    if (!reserved.ok) {
      if (reserved.index === 0) throw authProblem.accountLocked(reserved.wait);
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many failed attempts from this address. Try again later.',
        headers: { 'Retry-After': String(reserved.wait) },
      });
    }

    const user = { id: challenge.user_id, tenantId: challenge.tenant_id };
    // ED-98: the first step was the password, or a sign-in with Google or Microsoft
    const firstFactor = (challenge.first_factor ?? 'password') as FirstFactor;
    const federated = firstFactor !== 'password';
    const outcome = await this.tenancy.withTenantTx(
      { tenantId: user.tenantId, actorId: user.id },
      async (trx) => {
        // ED-61: the single-use steps (an attempt, the code's time step or recovery code, the challenge itself)
        // are spent FIRST, each committed on the sign-in pool: if anything after them fails, they stay spent
        // (fail closed). The new code or session is written last.
        // Spend an attempt first (and only proceed while one was available): parallel guesses race on this row.
        const claimed = await this.identityDb.tx((itx) =>
          itx.mfa_challenge.updateMany({
            where: {
              token_hash: asBytes(hash),
              consumed_at: null,
              attempts: { lt: MFA_CHALLENGE_MAX_ATTEMPTS },
            },
            data: { attempts: { increment: 1 } },
          }),
        );
        if (claimed.count === 0) return { kind: 'expired' as const };

        const account = await trx.user_account.findUnique({ where: { id: user.id } });
        if (!account || account.archived_at || account.status !== 'active') {
          return { kind: 'expired' as const };
        }

        const ok = await this.identityDb.tx((itx) =>
          body.method === 'totp'
            ? this.mfa.verifyTotp(itx, user, body.code, 'active')
            : this.mfa.consumeRecoveryCode(itx, user, body.code),
        );
        if (!ok) return { kind: 'invalid' as const };

        const consumed = await this.identityDb.tx((itx) =>
          itx.mfa_challenge.updateMany({
            where: { token_hash: asBytes(hash), consumed_at: null },
            data: { consumed_at: new Date() },
          }),
        );
        if (consumed.count === 0) return { kind: 'expired' as const };

        const updated = await trx.user_account.update({
          where: { id: user.id },
          data: { last_login_at: new Date() },
        });
        if (mobile) {
          await this.audit.write(trx, {
            action: federated ? 'auth.federated_signin' : 'auth.login.succeeded',
            entityType: 'user',
            entityId: user.id,
            meta: {
              method: `${firstFactor}+mfa`,
              ...(federated ? { provider: firstFactor } : {}),
              mfa_method: body.method,
              client: 'mobile',
              device_platform: mobile.device.platform,
            },
          });
          const issued = await this.mobileTokens.issueCode({
            tenantId: user.tenantId,
            userId: user.id,
            request: mobile,
            mfaVerified: true,
            client,
          });
          return { kind: 'code' as const, ...issued };
        }
        const grants = await loadGrants(trx, user.id);
        const sessionId = this.sessions.newId();
        await this.audit.write(trx, {
          action: federated ? 'auth.federated_signin' : 'auth.login.succeeded',
          entityType: 'user',
          entityId: user.id,
          meta: {
            method: `${firstFactor}+mfa`,
            ...(federated ? { provider: firstFactor } : {}),
            mfa_method: body.method,
            session_id: sessionId,
          },
        });
        // ED-93: after the second factor, a browser not seen for this login in 90 days mails "New sign-in"
        const device = this.newDevice.browser(client);
        const mailNew = await this.newDevice.shouldMail(user.tenantId, user.id, device.key);
        const session = await this.identityDb.tx((itx) =>
          this.sessions.create(itx, {
            id: sessionId,
            tenantId: user.tenantId,
            userId: user.id,
            mfaVerified: true,
            ip: client.ip,
            userAgent: client.userAgent,
            deviceKey: device.key,
            newLoginMailed: mailNew,
            authMethod: federated ? 'oidc' : 'password',
          }),
        );
        if (mailNew) {
          await this.newDevice.mail(trx, {
            to: account.email,
            displayName: account.display_name,
            at: new Date(),
            userAgent: client.userAgent,
          });
        }
        return { kind: 'ok' as const, session, user: updated, grants, device };
      },
    );

    if (outcome.kind === 'expired') {
      await reserved.refund();
      throw authProblem.mfaChallengeExpired();
    }
    if (outcome.kind === 'invalid') {
      await this.recordMfaFailure(reserved.counts[0]!, {
        subject: user.id,
        tenantId: user.tenantId,
        client,
      });
      throw authProblem.mfaInvalidCode(401);
    }
    await reserved.refund([ipBucket]);
    await this.throttle.reset(acctBucket);
    if (outcome.kind === 'code') {
      return {
        body: { status: 'authorization_code', code: outcome.code, expires_in: outcome.expiresIn },
      };
    }
    return {
      body: {
        status: 'authenticated',
        csrf_token: outcome.session.csrfToken,
        user: userDto(outcome.user, outcome.grants),
      },
      cookie: this.sessions.cookieFor(outcome.session.token, outcome.session.absoluteExpiresAt),
      ...(outcome.device.setCookie ? { deviceCookie: outcome.device.setCookie } : {}),
    };
  }

  // -------------------------------------------------------------------------------------- logout

  async logout(auth: AuthContext, client?: ClientInfo): Promise<{ cookie?: string }> {
    // M6-TOPS-04 (ED-82): "End session" of a support session ends it (both halves, both audit logs) and clears the
    // support cookie; the operator's own console session and any tenant session of the browser are untouched.
    if (auth.method === 'support' && auth.support) {
      await this.supportSessions.end(
        { ...auth.support, tenantId: auth.tenantId },
        'ended',
        client ?? null,
      );
      return { cookie: this.supportSessions.clearCookie() };
    }
    // A browser session or a signed-in phone (ED-44: the mobile session is the token family). Keys: no-op.
    if (auth.method === 'api_key' || !auth.sessionId) return {};
    await this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.userId },
      async (trx) => {
        // ED-61: a revocation commits first on the sign-in pool (fail closed), then its audit row.
        await this.identityDb.tx((itx) =>
          this.sessions.revokeOne(itx, auth.tenantId, auth.userId, auth.sessionId!),
        );
        await this.audit.write(trx, {
          action: 'auth.logout',
          entityType: 'user',
          entityId: auth.userId,
          meta: {
            session_id: auth.sessionId,
            ...(auth.method === 'mobile' ? { client: 'mobile' } : {}),
          },
        });
      },
    );
    return auth.method === 'session' ? { cookie: this.sessions.clearCookie() } : {};
  }

  // ------------------------------------------------------------------------------------------- me

  /**
   * M2-LOC-03 (ED-26): null when the principal holds an org-wide grant, otherwise the location
   * subtrees it is limited to, with their names and paths (the web shell's "Scoped to" indicator).
   */
  private async locationScopeOf(trx: Tx, auth: AuthContext) {
    const roots = locationScopeFor(auth.grants);
    if (roots === null) return null;
    const rows = await trx.location.findMany({
      where: { id: { in: roots } },
      select: { id: true, name: true, ancestor_ids: true },
    });
    const ancestorIds = [...new Set(rows.flatMap((r) => r.ancestor_ids))];
    const names = new Map(
      (
        await trx.location.findMany({
          where: { id: { in: ancestorIds } },
          select: { id: true, name: true },
        })
      ).map((l) => [l.id, l.name]),
    );
    return {
      locations: rows
        .map((r) => ({
          id: r.id,
          name: r.name,
          path: r.ancestor_ids.map((id) => names.get(id) ?? '?').join(' / '),
        }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    };
  }

  async me(auth: AuthContext) {
    const { tenant, company, mfaPolicy, personId, scope, own, available } =
      await this.tenancy.withTenantTx(
        { tenantId: auth.tenantId, actorId: auth.principalId },
        async (trx) => ({
          tenant: await trx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId } }),
          company: await trx.company.findFirst({
            where: { is_default: true },
            select: { id: true },
          }),
          mfaPolicy: await loadMfaPolicy(trx, auth.tenantId),
          // A support session acts for the Administrator who granted access but is not that person (ED-82).
          personId:
            auth.method === 'support'
              ? null
              : ((
                  await trx.person.findFirst({
                    where: { user_id: auth.userId },
                    select: { id: true },
                  })
                )?.id ?? null),
          scope: await this.locationScopeOf(trx, auth),
          // ED-84, ED-87: read again, so a PATCH /v1/auth/me in this request's transaction is seen; a support
          // session sees the organisation's settings (it is not the Administrator who granted access)
          own:
            auth.method === 'support'
              ? null
              : await trx.user_account.findUnique({
                  where: { id: auth.userId },
                  select: { timezone: true, language: true, locale: true },
                }),
          available: await availableLanguages(trx),
        }),
      );
    const ownZone = own?.timezone ?? null;
    const regional = regionalOf(own, tenant, available);
    // The plan comes from the entitlements, as in the operator console (ED-58): "Beta" until billing (M6).
    // `tenant.plan` is the stored column, not used for display while the stub decides every plan.
    const { plan } = await this.controlPlane.entitlementsFor(auth.tenantId);
    return {
      user: userDto(
        {
          id: auth.user.id,
          email: auth.user.email,
          display_name: auth.user.displayName,
          status: auth.user.status,
          locale: auth.method === 'support' ? auth.user.locale : (own?.locale ?? null),
          timezone: ownZone,
          language: own?.language ?? null,
          mfa_enabled: auth.user.mfaEnabled,
          last_login_at: auth.user.lastLoginAt,
          created_at: auth.user.createdAt,
          updated_at: auth.user.updatedAt,
          archived_at: null,
        },
        auth.grants,
        personId,
      ),
      tenant: {
        id: tenant.id,
        // M3-MOB-03: the setup QR of Settings > Organisation names the organisation by its slug.
        slug: auth.tenantSlug ?? '',
        name: tenant.name,
        plan: plan.name,
        base_currency: tenant.base_currency,
        // ED-84: the organisation's day and the hour of its daily mails
        time_zone: tenant.time_zone,
        // ED-87: the organisation's default language and regional format
        language: tenant.language,
        locale: tenant.locale,
        // [ORG-INTL] ED-86: the country, the first day of its weeks and the start of its financial year
        country: tenant.country,
        first_day_of_week: tenant.first_day_of_week,
        financial_year_start_month: tenant.financial_year_start_month,
        cell: tenant.cell,
        branding: { logo_url: null, accent_color: null },
      },
      ...(company ? { default_company_id: company.id } : {}),
      // ED-84: the zone the clients show times in: the person's own, else the organisation's (a support session:
      // the organisation's)
      effective_time_zone: effectiveTimeZone(ownZone, tenant.time_zone),
      // ED-87: the language the clients show texts in (own, else the organisation's, else English; only a language the
      // operator switched on) and the regional format of dates and numbers (own, else the organisation's)
      effective_language: regional.language,
      effective_locale: regional.locale,
      permissions: [...auth.permissions],
      role_assignments: auth.grants.map((g) => ({
        id: g.assignmentId,
        role_id: g.roleId,
        scope_type: g.scopeType,
        company_id: g.scopeCompanyId,
        location_id: g.scopeLocationId,
      })),
      location_scope: scope,
      auth: {
        method: auth.method,
        mfa_verified: auth.mfaVerified,
        api_key_id: auth.apiKeyId,
        scopes: auth.apiKeyScopes ? [...auth.apiKeyScopes] : [],
      },
      mfa_enrolment_required: auth.mfaEnrolmentRequired,
      // M2-AUTH-01: whether the organisation enforces MFA, and whether that applies to this caller (never to an API key).
      mfa_policy: {
        required:
          auth.method !== 'api_key' &&
          auth.method !== 'support' &&
          mfaRequired(mfaPolicy, auth.grants),
        scope: mfaPolicy,
      },
      session: auth.session
        ? {
            idle_expires_at: auth.session.idleExpiresAt.toISOString(),
            absolute_expires_at: auth.session.absoluteExpiresAt.toISOString(),
          }
        : null,
      ...(auth.csrfToken ? { csrf_token: auth.csrfToken } : {}),
      // M6-TOPS-04 (ED-82): the support banner's facts
      ...(auth.method === 'support' && auth.support
        ? {
            support: {
              session_id: auth.support.sessionId,
              operator_name: auth.support.operatorName,
              // Review 2026-12-16 (M3): the team's support address, never the operator's own (kept for the audit only).
              operator_email: this.config.SUPPORT_EMAIL,
              organisation_name: tenant.name,
              level: auth.support.level,
              reason: auth.support.reason,
              expires_at: auth.support.expiresAt.toISOString(),
            },
          }
        : {}),
    };
  }

  /**
   * `PATCH /v1/auth/me` (ED-84): the signed-in person's own preferences (the time zone the apps show times in; `null`
   * = the organisation's). A browser session or the phone app only; audited as `user.updated` with the change. Answers
   * the new `Me`.
   */
  async updateMe(auth: AuthContext, body: MeUpdateBody) {
    if (auth.method !== 'session' && auth.method !== 'mobile') {
      throw problem.forbidden('Only the person, signed in, can change their own preferences.');
    }
    await this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.principalId },
      async (trx) => {
        const user = await trx.user_account.findUnique({
          where: { id: auth.userId },
          select: { id: true, timezone: true, language: true, locale: true },
        });
        if (!user) throw problem.notFound('User not found.');
        // ED-87: a language is chosen only when the operator switched it on (it is not offered otherwise)
        if (body.language && !(await availableLanguages(trx)).includes(body.language)) {
          throw problem.validation([
            {
              pointer: '/language',
              code: 'language-not-available',
              message: 'This language is not available yet.',
            },
          ]);
        }
        const before: Record<string, string | null> = {};
        const after: Record<string, string | null> = {};
        for (const key of ['timezone', 'language', 'locale'] as const) {
          const next = body[key];
          if (next === undefined || next === user[key]) continue;
          before[key] = user[key];
          after[key] = next;
        }
        if (Object.keys(after).length === 0) return;
        await trx.user_account.update({
          where: { id: user.id },
          data: { ...after, updated_by: auth.userId },
        });
        await this.audit.write(trx, {
          action: 'user.updated',
          entityType: 'user',
          entityId: user.id,
          before,
          after,
          meta: { self: true },
        });
      },
    );
    return this.me(auth);
  }

  passwordPolicy() {
    return this.passwords.policy();
  }

  // ------------------------------------------------------------------------------ password reset

  /**
   * Always resolves the same way for known and unknown addresses: the lookup is the only work done
   * before answering, token creation and mail run afterwards in the background.
   */
  async requestPasswordReset(emailInput: string, client: ClientInfo): Promise<void> {
    const email = lowerEmail(emailInput);
    const ipBucket = `forgot:ip:${client.ip ?? 'unknown'}`;
    const emailBucket = `forgot:email:${bucketKey(email)}`;
    // Checked and counted in one step (review 2026-12-16, M1): parallel requests cannot send more mails.
    const reserved = await this.throttle.attempt([
      { bucket: ipBucket, max: FORGOT_MAX_PER_IP },
      { bucket: emailBucket, max: FORGOT_MAX_PER_EMAIL },
    ]);
    if (!reserved.ok) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many reset requests. Try again later.',
        headers: { 'Retry-After': String(reserved.wait) },
      });
    }

    const candidates = (await this.identity.findLoginCandidates(email)).filter(
      (c) => c.tenantStatus === 'active',
    );
    const work = this.issueResetTokens(email, candidates, client).catch((err: unknown) =>
      this.logger.error(`password reset processing failed: ${String(err)}`),
    );
    this.background.add(work);
    void work.finally(() => this.background.delete(work));
  }

  private async issueResetTokens(
    email: string,
    candidates: Array<{ tenantId: string; userId: string }>,
    client: ClientInfo,
  ): Promise<void> {
    await this.securityLog.record({
      eventType: 'password_reset_requested',
      subject: email,
      client,
      detail: { accounts: candidates.length },
    });
    for (const c of candidates) {
      const token = generateToken();
      const expiresAt = new Date(Date.now() + this.config.PASSWORD_RESET_TTL_MINUTES * 60_000);
      // One account failing must not stop the others (and the caller's response never depends on it).
      await this.tenancy
        .withTenantTx(
          { tenantId: c.tenantId, actorId: c.userId },
          async (trx) => {
            const user = await trx.user_account.findUnique({ where: { id: c.userId } });
            if (!user || user.archived_at || user.status !== 'active') return;
            // Only the newest link works. ED-61: the token row commits on the sign-in pool before the mail is
            // queued here; if this transaction then fails, nobody ever receives the token.
            await this.identityDb.tx(async (itx) => {
              await itx.password_reset_token.deleteMany({
                where: { user_id: user.id, used_at: null },
              });
              await itx.password_reset_token.create({
                data: {
                  token_hash: asBytes(hashToken(token)),
                  tenant_id: c.tenantId,
                  user_id: user.id,
                  expires_at: expiresAt,
                },
              });
            });
            await this.audit.write(trx, {
              action: 'auth.password.reset_requested',
              entityType: 'user',
              entityId: user.id,
            });
            const tenant = await trx.tenant.findUniqueOrThrow({
              where: { id: c.tenantId },
              select: { name: true },
            });
            // The tenant is resolved from the login candidate before this point; the mail is sent
            // INSIDE its tenant transaction (ADR 0004) so it exists iff the token row commits.
            await this.mailer.passwordReset({
              to: user.email,
              displayName: user.display_name,
              tenantName: tenant.name,
              token,
              expiresAt,
              locale: user.locale,
            });
          },
          { maxWaitMs: RESET_LINK_TX_MAX_WAIT_MS },
        )
        .catch((err: unknown) =>
          this.logger.error(`password reset for one account failed: ${String(err)}`),
        );
    }
  }

  async resetPassword(token: string, password: string, client: ClientInfo): Promise<void> {
    const ipBucket = `reset:ip:${client.ip ?? 'unknown'}`;
    await this.assertTokenEndpointNotThrottled(ipBucket);

    const hash = hashToken(token);
    const row = await this.identityDb.tx((itx) =>
      itx.password_reset_token.findUnique({ where: { token_hash: asBytes(hash) } }),
    );
    if (!row || row.used_at) {
      await this.failToken(ipBucket, 'password_reset_failed', client);
      throw authProblem.tokenInvalid();
    }
    if (row.expires_at.getTime() <= Date.now()) {
      await this.failToken(ipBucket, 'password_reset_failed', client, row.tenant_id);
      throw authProblem.tokenExpired();
    }
    const violation = await this.passwords.validate(password);
    if (violation) {
      // A rejected password does not consume the token.
      throw problem.validation([{ ...this.fieldError(violation) }]);
    }
    const passwordHash = await this.passwords.hash(password);

    await this.tenancy.withTenantTx(
      { tenantId: row.tenant_id, actorId: row.user_id },
      async (trx) => {
        // ED-61: the link is spent first (single use, committed whatever follows); the new password, the
        // other links and every session change in ONE sign-in transaction after the tenant checks.
        const spent = await this.identityDb.tx((itx) =>
          itx.password_reset_token.updateMany({
            where: { token_hash: asBytes(hash), used_at: null, expires_at: { gt: new Date() } },
            data: { used_at: new Date() },
          }),
        );
        if (spent.count === 0) throw authProblem.tokenInvalid();
        const user = await trx.user_account.findUnique({ where: { id: row.user_id } });
        if (!user || user.archived_at || user.status !== 'active') throw authProblem.tokenInvalid();
        const revoked = await this.identityDb.tx(async (itx) => {
          await itx.credential.upsert({
            where: { tenant_id_user_id: { tenant_id: row.tenant_id, user_id: row.user_id } },
            create: {
              tenant_id: row.tenant_id,
              user_id: row.user_id,
              password_hash: passwordHash,
            },
            update: {
              password_hash: passwordHash,
              password_changed_at: new Date(),
              failed_attempts: 0,
              locked_until: null,
              must_change: false,
            },
          });
          // Any other outstanding reset link dies with this one; every session ends (the user signs in again).
          await itx.password_reset_token.deleteMany({ where: { user_id: user.id, used_at: null } });
          return this.sessions.revokeAll(itx, row.tenant_id, user.id);
        });
        await this.audit.write(trx, {
          action: 'auth.password.reset',
          entityType: 'user',
          entityId: user.id,
          meta: { sessions_revoked: revoked },
        });
      },
    );
    await this.loginThrottle.clearAccount(await this.emailOf(row.tenant_id, row.user_id));
  }

  private async emailOf(tenantId: string, userId: string): Promise<string> {
    const user = await this.tenancy.withTenantTx({ tenantId }, (trx) =>
      trx.user_account.findUnique({ where: { id: userId }, select: { email: true } }),
    );
    return lowerEmail(user?.email ?? '');
  }

  private fieldError(violation: Parameters<typeof PasswordService.fieldError>[0]) {
    return PasswordService.fieldError(violation);
  }

  private async assertTokenEndpointNotThrottled(ipBucket: string): Promise<void> {
    const wait = await this.throttle.blockedFor(ipBucket, TOKEN_ENDPOINT_MAX_PER_IP);
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many attempts. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
  }

  private async failToken(
    ipBucket: string,
    eventType: 'password_reset_failed' | 'invitation_token_invalid',
    client: ClientInfo,
    tenantId?: string,
  ): Promise<void> {
    await this.throttle.hit(ipBucket);
    await this.securityLog.record({ eventType, tenantId, client });
  }

  // ------------------------------------------------------------------------------- invitations

  private async resolveInvitation(token: string, client: ClientInfo) {
    const ipBucket = `invite:ip:${client.ip ?? 'unknown'}`;
    await this.assertTokenEndpointNotThrottled(ipBucket);
    const found = await this.identity.findInvitationByTokenHash(hashToken(token));
    if (!found) {
      await this.failToken(ipBucket, 'invitation_token_invalid', client);
      throw authProblem.invitationNotFound();
    }
    return this.loadInvitation(found, ipBucket, client);
  }

  private async loadInvitation(
    found: InvitationTokenLookupResult,
    ipBucket: string,
    client: ClientInfo,
  ) {
    const detail = await this.tenancy.withTenantTx({ tenantId: found.tenantId }, async (trx) => {
      const invitation = await trx.invitation.findUnique({
        where: { id: found.invitationId },
        include: { role: { select: { name: true, permissions: true } } },
      });
      if (!invitation || invitation.status !== 'pending' || !invitation.user_id) return null;
      const user = await trx.user_account.findUnique({ where: { id: invitation.user_id } });
      if (!user || user.archived_at || user.status !== 'invited') return null;
      const tenant = await trx.tenant.findUniqueOrThrow({ where: { id: found.tenantId } });
      return { invitation, user, tenant, mfaPolicy: await loadMfaPolicy(trx, found.tenantId) };
    });
    if (!detail) {
      await this.failToken(ipBucket, 'invitation_token_invalid', client, found.tenantId);
      throw authProblem.invitationNotFound();
    }
    if (
      detail.invitation.expires_at.getTime() <= Date.now() ||
      found.expiresAt.getTime() <= Date.now()
    ) {
      throw authProblem.invitationExpired();
    }
    return { found, ...detail };
  }

  async getInvitation(token: string, client: ClientInfo) {
    const d = await this.resolveInvitation(token, client);
    return {
      email: d.user.email,
      display_name: d.user.display_name,
      tenant_name: d.tenant.name,
      role_name: d.invitation.role.name,
      expires_at: d.invitation.expires_at.toISOString(),
      mfa_enrolment_required: mfaRequired(d.mfaPolicy, [d.invitation.role]),
    };
  }

  async acceptInvitation(
    body: { token: string; password: string; display_name: string; accept_terms: true },
    client: ClientInfo,
  ): Promise<AuthResult<LoginResponseDto>> {
    const d = await this.resolveInvitation(body.token, client);
    const violation = await this.passwords.validate(body.password);
    if (violation) throw problem.validation([this.fieldError(violation)]);
    const passwordHash = await this.passwords.hash(body.password);
    return (await this.completeInvitation(
      d,
      passwordHash,
      body.display_name,
      client,
      'invitation',
      true,
      // 0.8.6 (lawyer brief F-6): the texts in force, accepted now (the same record as a sign-up's)
      { acceptedAt: new Date(), version: this.config.LEGAL_TERMS_VERSION },
    ))!;
  }

  /**
   * Self-service sign-up (M6-TOPS-01, ED-78): the new organisation's owner was bootstrapped as an invited
   * administrator; this accepts that invitation at once with the password chosen (and already checked and hashed)
   * when signing up, and signs the person in. The same path as an accepted invitation.
   */
  async acceptSignupInvitation(
    input: { token: string; passwordHash: string; displayName: string },
    client: ClientInfo,
  ): Promise<AuthResult<LoginResponseDto>> {
    const d = await this.resolveInvitation(input.token, client);
    return (await this.completeInvitation(
      d,
      input.passwordHash,
      input.displayName,
      client,
      'signup',
      true,
    ))!;
  }

  /**
   * ED-78 (2026-12-09): an invitation accepted for a person whose email is already proven, without its link: a
   * verified sign-up joining an organisation that invited them, a signed-in person's new organisation (its owner
   * invitation) or an invitation they join from the app. By the owner invitation's token of a bootstrap, or by
   * `tenantId` + `invitationId` (an invitation found for the proven email). The password hash is the one chosen at
   * sign-up or the one of the person's current login. `signIn` false: the login is ready but no session is opened
   * (the caller switches to it, ED-59).
   */
  async acceptProvenInvitation(
    input:
      | { invitationToken: string; passwordHash: string; displayName: string }
      | { tenantId: string; invitationId: string; passwordHash: string; displayName: string },
    client: ClientInfo,
    signIn: boolean,
    /**
     * 0.8.5 (lawyer brief F-6): the Terms of Service and Privacy policy the sign-up accepted (copied to the login).
     * 0.8.6 (AUDIT B.129): a signed-in person's new login gets theirs with `source` (`carried`: an earlier acceptance
     * of the current version copied with its own time; `accepted`: ticked now), kept in the audit entry.
     */
    terms?: TermsRecord | null,
    /** ED-98: a sign-up made with Google or Microsoft: the new login is linked to that identity. */
    federated?: FederatedLink | null,
  ): Promise<AuthResult<LoginResponseDto> | null> {
    let d: Awaited<ReturnType<AuthService['resolveInvitation']>>;
    if ('invitationToken' in input) {
      d = await this.resolveInvitation(input.invitationToken, client);
    } else {
      const row = await this.identityDb.tx((itx) =>
        itx.invitation_token.findFirst({
          where: { tenant_id: input.tenantId, invitation_id: input.invitationId },
          orderBy: { expires_at: 'desc' },
          select: { tenant_id: true, invitation_id: true, expires_at: true },
        }),
      );
      if (!row) throw authProblem.invitationNotFound();
      d = await this.loadInvitation(
        { tenantId: row.tenant_id, invitationId: row.invitation_id, expiresAt: row.expires_at },
        `invite:ip:${client.ip ?? 'unknown'}`,
        client,
      );
    }
    return this.completeInvitation(
      d,
      input.passwordHash,
      input.displayName,
      client,
      'signup',
      signIn,
      terms ?? null,
      federated ?? null,
    );
  }

  private async completeInvitation(
    d: Awaited<ReturnType<AuthService['resolveInvitation']>>,
    passwordHash: string,
    displayName: string,
    client: ClientInfo,
    method: 'invitation' | 'signup',
    signIn = true,
    terms: TermsRecord | null = null,
    federated: FederatedLink | null = null,
  ): Promise<AuthResult<LoginResponseDto> | null> {
    const body = { display_name: displayName };
    const tenantId = d.found.tenantId;

    const outcome = await this.tenancy.withTenantTx(
      { tenantId, actorId: d.user.id },
      async (trx) => {
        const claimed = await trx.invitation.updateMany({
          where: { id: d.invitation.id, status: 'pending', expires_at: { gt: new Date() } },
          data: { status: 'accepted', accepted_at: new Date() },
        });
        if (claimed.count === 0) throw authProblem.invitationNotFound();
        const user = await trx.user_account.update({
          where: { id: d.user.id },
          data: {
            status: 'active',
            display_name: body.display_name,
            last_login_at: new Date(),
            ...(terms ? { terms_accepted_at: terms.acceptedAt, terms_version: terms.version } : {}),
          },
        });
        const grants = await loadGrants(trx, user.id);
        const sessionId = this.sessions.newId();
        await this.audit.write(trx, {
          action: 'invitation.accepted',
          entityType: 'user',
          entityId: user.id,
          // 0.8.6 (lawyer brief F-6): the version of the Terms of Service and Privacy policy accepted, when one was
          meta: {
            invitation_id: d.invitation.id,
            ...(terms ? { terms_version: terms.version } : {}),
            ...(terms?.source ? { terms_source: terms.source } : {}),
          },
        });
        if (signIn) {
          await this.audit.write(trx, {
            action: 'auth.login.succeeded',
            entityType: 'user',
            entityId: user.id,
            meta: { method, session_id: sessionId },
          });
        }
        // ED-98: the sign-up's provider identity is linked unless it already belongs to another login of this
        // organisation (that link stays; the person can link it in Account > Security)
        const link =
          federated &&
          (await this.identityDb.tx((itx) =>
            itx.external_identity.count({
              where: {
                tenant_id: tenantId,
                provider: federated.provider,
                OR: [{ subject: federated.subject }, { user_id: user.id }],
              },
            }),
          )) === 0
            ? federated
            : null;
        if (link) {
          await this.audit.write(trx, {
            action: 'auth.federated_identity.linked',
            entityType: 'user',
            entityId: user.id,
            meta: { provider: link.provider, linked_via: 'signup' },
          });
        }
        // ED-61: the sign-in side last, in one transaction of the sign-in pool: the password, the email lookup,
        // the spent link and the first session commit together, after every tenant check and audit row.
        const session = await this.identityDb.tx(async (itx) => {
          await itx.credential.upsert({
            where: { tenant_id_user_id: { tenant_id: tenantId, user_id: user.id } },
            create: { tenant_id: tenantId, user_id: user.id, password_hash: passwordHash },
            update: {
              password_hash: passwordHash,
              password_changed_at: new Date(),
              failed_attempts: 0,
            },
          });
          await itx.login_identity.upsert({
            where: { tenant_id_user_id: { tenant_id: tenantId, user_id: user.id } },
            create: { tenant_id: tenantId, user_id: user.id, email_lower: lowerEmail(user.email) },
            update: { status: 'active' },
          });
          await itx.invitation_token.deleteMany({ where: { invitation_id: d.invitation.id } });
          if (link) {
            await itx.external_identity.create({
              data: {
                provider: link.provider,
                subject: link.subject,
                tenant_id: tenantId,
                user_id: user.id,
                email: link.email,
                linked_via: 'signup',
              },
            });
          }
          if (!signIn) return null;
          return this.sessions.create(itx, {
            id: sessionId,
            tenantId,
            userId: user.id,
            mfaVerified: false,
            ip: client.ip,
            userAgent: client.userAgent,
          });
        });
        return { session, user, grants };
      },
    );
    if (!outcome.session) return null;
    return {
      body: {
        status: 'authenticated',
        csrf_token: outcome.session.csrfToken,
        user: userDto(outcome.user, outcome.grants),
      },
      cookie: this.sessions.cookieFor(outcome.session.token, outcome.session.absoluteExpiresAt),
    };
  }
}
