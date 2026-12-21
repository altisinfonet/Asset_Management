import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Inject, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ControlPlaneService, TenantInactiveError } from '../control-plane/index.js';
import { hashToken, IdentityDb, IdentityLookupService } from '../identity/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import { TenancyService } from '../tenancy/index.js';
import { loadGrants, loadMfaPolicy, mfaRequired, tenantSlugFromHost } from './access-data.js';
import { type AuthContext, clientInfo } from './auth-context.js';
import { InvalidCredentialLimiter } from './invalid-credentials.js';
import { authProblem } from './problems.js';
import { PolicyService } from './policy.service.js';
import { SecurityLogService } from './security-log.service.js';
import { SessionService } from './session.service.js';
import { SUPPORT_SCOPES } from './support-policy.js';
import { SupportSessionService } from './support-sessions.service.js';
import {
  ACCESS_TOKEN_PREFIX,
  AUTH_CODE_PREFIX,
  MobileTokenService,
  REFRESH_TOKEN_PREFIX,
} from './mobile-token.service.js';

const API_KEY_PATTERN = /^([A-Za-z0-9]{8,16})\.([A-Za-z0-9_-]{20,128})$/;
/** Same cost for a key prefix that does not exist as for one that does. */
const DUMMY_HASH = createHash('sha256').update('no-such-api-key').digest();
const KEY_TOUCH_INTERVAL_MS = 60_000;

/**
 * Turns the credential on a request into an {@link AuthContext} (M1-AUTH-03, M1-AUTH-06): a session
 * cookie or an `Authorization: Bearer <prefix>.<secret>` API key, and NOTHING else. The tenant comes
 * from the stored credential, never from a header, query or body (a hostname hint can only
 * contradict it, which is refused). Throws 401 / 403 problems; never returns a partial context.
 */
@Injectable()
export class AuthenticationService {
  private readonly invalidCredentials: InvalidCredentialLimiter;

  constructor(
    private readonly identity: IdentityLookupService,
    private readonly identityDb: IdentityDb,
    private readonly controlPlane: ControlPlaneService,
    private readonly tenancy: TenancyService,
    private readonly sessions: SessionService,
    private readonly policy: PolicyService,
    private readonly securityLog: SecurityLogService,
    private readonly mobileTokens: MobileTokenService,
    private readonly supportSessions: SupportSessionService,
    private readonly settings: ServiceSettings,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.invalidCredentials = new InvalidCredentialLimiter(
      config.AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE,
    );
  }

  /**
   * `null` when the request carries no credential at all. `allowInactiveTenant` (sign-out only, ED-58): a browser
   * session or phone token of a suspended organisation is still resolved, so it can be ended.
   */
  async authenticate(
    request: FastifyRequest,
    opts: { allowInactiveTenant?: boolean } = {},
  ): Promise<AuthContext | null> {
    const allowInactive = opts.allowInactiveTenant === true;
    const authorization = request.headers.authorization;
    if (authorization !== undefined) {
      const match = /^Bearer\s+(\S+)$/i.exec(authorization);
      if (!match) throw problem.unauthorized('The Authorization header must be "Bearer <token>".');
      const bearer = match[1]!;
      // M3-AUTH-01 (ED-44): the mobile app's access token. A refresh token or an authorization code is
      // never a bearer credential (it goes to POST /v1/auth/mobile/token only).
      if (bearer.startsWith(ACCESS_TOKEN_PREFIX)) {
        return this.authenticateMobile(request, bearer, allowInactive);
      }
      if (bearer.startsWith(REFRESH_TOKEN_PREFIX) || bearer.startsWith(AUTH_CODE_PREFIX)) {
        await this.invalidCredential(request, {
          eventType: 'access_token_invalid',
          detail: { reason: 'not-an-access-token' },
        });
        throw problem.unauthorized('Only an access token is accepted as a bearer token.');
      }
      return this.authenticateApiKey(request, bearer);
    }
    // M6-TOPS-04 (ED-82): a support session's cookie wins over a tenant session in the same browser: the operator
    // chose to look in, and the banner says so (ending it clears the cookie and the tenant session works again).
    const supportToken = this.supportSessions.tokenFromCookieHeader(request.headers.cookie);
    if (supportToken) return this.authenticateSupport(request, supportToken);
    const token = this.sessions.tokenFromCookieHeader(request.headers.cookie);
    if (!token) return null;
    return this.authenticateSession(request, token, allowInactive);
  }

  /**
   * M6-TOPS-04 (ED-82): a support session. Usable while the session and its grant are within their time and neither
   * was ended or revoked, the organisation is active, and the Administrator who granted access is still an active,
   * organisation-wide Administrator (`organisation:manage`): the session acts for them (their role grants are the
   * ceiling, intersected with the support scopes), like an API key acts for its owner. Anything else is `401
   * support-session-ended`, which also clears the cookie.
   */
  private async authenticateSupport(request: FastifyRequest, token: string): Promise<AuthContext> {
    const info = clientInfo(request);
    const ended = async (reason: string, tenantId?: string) => {
      await this.securityLog.record({
        eventType: 'session_invalid',
        ...(tenantId ? { tenantId } : {}),
        client: info,
        detail: { reason, client: 'support' },
      });
      return authProblem.supportSessionEnded(this.supportSessions.clearCookie());
    };
    const found = await this.supportSessions.lookup(token);
    if (!found) throw await ended('unknown');
    const unusable = this.supportSessions.unusable(found);
    if (unusable) throw await ended(unusable, found.tenantId);
    const tenantSlug = (await this.assertTenantUsable(request, found.tenantId)).slug;
    const loaded = await this.loadPerson(found.tenantId, found.grantedBy);
    if (!loaded || !this.policy.can({ grants: loaded.grants }, 'organisation:manage')) {
      throw await ended('grantor-not-administrator', found.tenantId);
    }
    await this.supportSessions.touch(found, info);
    const { user, grants } = loaded;
    const subject = { grants, keyScopes: SUPPORT_SCOPES };
    return {
      method: 'support',
      tenantId: found.tenantId,
      tenantSlug,
      userId: user.id,
      principalId: found.id,
      sessionId: found.id,
      apiKeyId: null,
      apiKeyScopes: SUPPORT_SCOPES,
      sessionToken: token,
      user: {
        id: user.id,
        // Review 2026-12-16 (M3): an organisation sees the operator's name and the team's support address only.
        email: this.settings.supportEmail,
        displayName: `${found.operatorName} (support)`,
        status: user.status,
        locale: user.locale,
        timezone: user.timezone,
        mfaEnabled: true,
        lastLoginAt: null,
        createdAt: user.created_at,
        updatedAt: user.updated_at,
        version: user.version,
      },
      grants,
      permissions: this.policy.effectivePermissions(subject),
      mfaVerified: true,
      mfaEnrolmentRequired: false,
      session: { idleExpiresAt: found.expiresAt, absoluteExpiresAt: found.expiresAt },
      csrfToken: this.supportSessions.csrfFor(token),
      support: {
        sessionId: found.id,
        grantId: found.grantId,
        operatorId: found.operatorId,
        operatorName: found.operatorName,
        operatorEmail: found.operatorEmail,
        level: found.level,
        reason: found.reason,
        expiresAt: found.expiresAt,
      },
    };
  }

  private async assertTenantUsable(
    request: FastifyRequest,
    tenantId: string,
    allowInactive = false,
  ): Promise<{ slug: string; inactive: boolean }> {
    let slug: string;
    try {
      slug = (await this.controlPlane.assertTenantActive(tenantId)).slug;
    } catch (err) {
      if (err instanceof TenantInactiveError) {
        // Sign-out of a suspended (not an unknown) organisation's session: resolved, so it can be ended.
        const entry =
          allowInactive && err.status !== 'unknown'
            ? await this.controlPlane.resolveTenant(tenantId)
            : null;
        if (entry) {
          this.assertHostMatches(request, entry.slug);
          return { slug: entry.slug, inactive: true };
        }
        await this.securityLog.record({
          eventType: 'tenant_inactive',
          tenantId,
          client: clientInfo(request),
          detail: { status: err.status },
        });
        throw authProblem.tenantInactive();
      }
      throw err;
    }
    this.assertHostMatches(request, slug);
    return { slug, inactive: false };
  }

  /**
   * Hostname hint (M1-AUTH-06): with `TENANT_HOST_SUFFIX=assettracker.test`, a request to
   * `acme.assettracker.test` carrying tenant B's credential is refused instead of served.
   */
  private assertHostMatches(request: FastifyRequest, tenantSlug: string): void {
    const hinted = tenantSlugFromHost(request.headers.host, this.config.TENANT_HOST_SUFFIX);
    if (hinted && hinted !== tenantSlug) {
      throw problem.forbidden('The hostname does not belong to the authenticated workspace.');
    }
  }

  private async authenticateSession(
    request: FastifyRequest,
    token: string,
    allowInactive: boolean,
  ): Promise<AuthContext> {
    const row = await this.identity.findSessionByTokenHash(hashToken(token));
    const now = Date.now();
    if (
      !row ||
      row.revokedAt ||
      row.expiresAt.getTime() <= now ||
      row.idleExpiresAt.getTime() <= now
    ) {
      await this.invalidCredential(request, {
        eventType: 'session_invalid',
        ...(row ? { tenantId: row.tenantId } : {}),
        detail: { reason: !row ? 'unknown' : row.revokedAt ? 'revoked' : 'expired' },
      });
      throw authProblem.sessionExpired();
    }
    const tenant = await this.assertTenantUsable(request, row.tenantId, allowInactive);
    const loaded = await this.loadPerson(row.tenantId, row.userId);
    if (!loaded) throw authProblem.sessionExpired();
    if (await this.endUnverified(request, loaded, row, 'browser')) {
      throw authProblem.sessionExpired();
    }
    const idleExpiresAt = await this.sessions.touch(
      { id: row.sessionId, lastSeenAt: row.lastSeenAt, absoluteExpiresAt: row.expiresAt },
      clientInfo(request),
    );
    return this.personContext(loaded, {
      method: 'session',
      tenantId: row.tenantId,
      tenantSlug: tenant.slug,
      tenantInactive: tenant.inactive,
      sessionId: row.sessionId,
      sessionToken: token,
      mfaVerified: row.mfaVerifiedAt !== null,
      session: { idleExpiresAt, absoluteExpiresAt: row.expiresAt },
      csrfToken: this.sessions.csrfFor(token),
    });
  }

  /**
   * M3-AUTH-01 (ED-44): the Expo app's bearer access token. It resolves to its mobile session, and from
   * there exactly as a cookie does (same tenant check, user, grants, MFA policy and location scope),
   * except that there is no CSRF token: a bearer header is never sent by a browser on its own.
   */
  private async authenticateMobile(
    request: FastifyRequest,
    token: string,
    allowInactive: boolean,
  ): Promise<AuthContext> {
    const info = clientInfo(request);
    const found = await this.mobileTokens.lookup(token);
    if (!found || found.kind !== 'access') {
      await this.invalidCredential(request, {
        eventType: 'access_token_invalid',
        detail: { reason: 'unknown' },
      });
      throw problem.unauthorized('The access token is not valid.');
    }
    const now = Date.now();
    const { session } = found;
    if (
      session.revokedAt ||
      session.expiresAt.getTime() <= now ||
      session.idleExpiresAt.getTime() <= now
    ) {
      await this.invalidCredential(request, {
        eventType: 'session_invalid',
        tenantId: found.tenantId,
        detail: { reason: session.revokedAt ? 'revoked' : 'expired', client: 'mobile' },
      });
      throw authProblem.deviceSignedOut();
    }
    if (found.expiresAt.getTime() <= now) throw authProblem.accessTokenExpired();
    const tenant = await this.assertTenantUsable(request, found.tenantId, allowInactive);
    const loaded = await this.loadPerson(found.tenantId, found.userId);
    if (!loaded) throw authProblem.deviceSignedOut();
    if (
      await this.endUnverified(
        request,
        loaded,
        {
          sessionId: found.sessionId,
          tenantId: found.tenantId,
          mfaVerifiedAt: session.mfaVerifiedAt,
        },
        'mobile',
      )
    ) {
      throw authProblem.deviceSignedOut();
    }
    await this.sessions.touchMobile({ id: found.sessionId, lastSeenAt: session.lastSeenAt }, info);
    return this.personContext(loaded, {
      method: 'mobile',
      tenantId: found.tenantId,
      tenantSlug: tenant.slug,
      tenantInactive: tenant.inactive,
      sessionId: found.sessionId,
      sessionToken: null,
      mfaVerified: session.mfaVerifiedAt !== null,
      session: { idleExpiresAt: session.idleExpiresAt, absoluteExpiresAt: session.expiresAt },
      csrfToken: null,
    });
  }

  /**
   * Independent security review 2026-12-16 (H1): a sign-in (browser session or phone token family) whose second factor
   * was never verified is not usable once the login HAS a second factor. Such a sign-in was opened with the password
   * alone (before the person enrolled, or while an Administrator's reset had removed the factor); enrolling ends the
   * other sign-ins, and this check closes any that slipped past (a sign-in finished during the enrolment, an
   * authorization code redeemed after it). It is revoked here and the person signs in again, with the factor. A
   * sign-in of a login WITHOUT a factor where the organisation requires one stays limited to the enrolment
   * (`mfaEnrolmentRequired`). True when the sign-in was ended.
   */
  private async endUnverified(
    request: FastifyRequest,
    loaded: NonNullable<Awaited<ReturnType<AuthenticationService['loadPerson']>>>,
    s: { sessionId: string; tenantId: string; mfaVerifiedAt: Date | null },
    client: 'browser' | 'mobile',
  ): Promise<boolean> {
    if (!loaded.user.mfa_enabled || s.mfaVerifiedAt !== null) return false;
    await this.identityDb.tx(async (itx) => {
      await itx.session.updateMany({
        where: { id: s.sessionId, revoked_at: null },
        data: { revoked_at: new Date() },
      });
      // M6-MOBL-03 (ED-95): the push token of the ended sign-in goes with it
      this.sessions.forgetPush(itx, s.tenantId, { sessionIds: [s.sessionId] });
    });
    await this.securityLog.record({
      eventType: 'session_invalid',
      tenantId: s.tenantId,
      subject: loaded.user.id,
      client: clientInfo(request),
      detail: { reason: 'mfa-not-verified', client },
    });
    return true;
  }

  /**
   * An invalid credential (unknown, revoked or expired API key, session cookie or phone token): logged at most once of
   * a kind per address and minute, the rest summed into one row when the minute is over, and `429` once the address
   * is over its limit (independent security review 2026-12-16, L1; {@link InvalidCredentialLimiter}). The caller then
   * answers its `401`.
   */
  private async invalidCredential(
    request: FastifyRequest,
    event: Omit<Parameters<SecurityLogService['record']>[0], 'client'>,
  ): Promise<void> {
    const info = clientInfo(request);
    const verdict = this.invalidCredentials.observe(info.ip, event.eventType);
    for (const s of verdict.summaries) {
      await this.securityLog.record({
        eventType: s.kind as typeof event.eventType,
        client: { ip: s.ip === 'unknown' ? null : s.ip, userAgent: null, host: null },
        detail: { reason: 'aggregated', count: s.count, minute: s.minute.toISOString() },
      });
    }
    if (verdict.log) await this.securityLog.record({ ...event, client: info });
    if (verdict.throttled) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many invalid credentials from this address. Try again later.',
        headers: { 'Retry-After': String(verdict.retryAfter) },
      });
    }
  }

  private loadPerson(tenantId: string, userId: string) {
    return this.tenancy.withTenantTx({ tenantId, actorId: userId }, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id: userId } });
      if (!user || user.archived_at || user.status !== 'active') return null;
      return {
        user,
        grants: await loadGrants(trx, user.id),
        mfaPolicy: await loadMfaPolicy(trx, tenantId),
      };
    });
  }

  /** The context of a signed-in person, for a browser session or a phone: one code path for both. */
  private personContext(
    loaded: NonNullable<Awaited<ReturnType<AuthenticationService['loadPerson']>>>,
    s: {
      method: 'session' | 'mobile';
      tenantSlug: string;
      tenantInactive: boolean;
      tenantId: string;
      sessionId: string;
      sessionToken: string | null;
      mfaVerified: boolean;
      session: { idleExpiresAt: Date; absoluteExpiresAt: Date };
      csrfToken: string | null;
    },
  ): AuthContext {
    const { user, grants, mfaPolicy } = loaded;
    const permissions = this.policy.effectivePermissions({ grants });
    return {
      method: s.method,
      tenantId: s.tenantId,
      tenantSlug: s.tenantSlug,
      ...(s.tenantInactive ? { tenantInactive: true } : {}),
      userId: user.id,
      principalId: user.id,
      sessionId: s.sessionId,
      apiKeyId: null,
      apiKeyScopes: null,
      sessionToken: s.sessionToken,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        status: user.status,
        locale: user.locale,
        timezone: user.timezone,
        mfaEnabled: user.mfa_enabled,
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
        updatedAt: user.updated_at,
        version: user.version,
      },
      grants,
      permissions,
      mfaVerified: s.mfaVerified,
      mfaEnrolmentRequired: mfaRequired(mfaPolicy, grants) && !user.mfa_enabled,
      session: s.session,
      csrfToken: s.csrfToken,
    };
  }

  private async authenticateApiKey(request: FastifyRequest, bearer: string): Promise<AuthContext> {
    const info = clientInfo(request);
    const parsed = API_KEY_PATTERN.exec(bearer);
    const lookup = parsed ? await this.identity.findApiKeyByPrefix(parsed[1]!) : null;
    // Compare against a dummy when the prefix is unknown: same work either way.
    const presented = createHash('sha256')
      .update(parsed?.[2] ?? '')
      .digest();
    const expected = lookup?.keyHash ?? DUMMY_HASH;
    const equal =
      expected.length === presented.length && timingSafeEqual(expected, presented) && !!lookup;
    if (!lookup || !equal) {
      await this.invalidCredential(request, {
        eventType: 'api_key_invalid',
        subject: parsed?.[1],
      });
      throw problem.unauthorized('The API key is not valid.');
    }
    const tenantSlug = (await this.assertTenantUsable(request, lookup.tenantId)).slug;

    const loaded = await this.tenancy.withTenantTx(
      { tenantId: lookup.tenantId, actorId: lookup.apiKeyId },
      async (trx) => {
        const key = await trx.api_key.findUnique({ where: { id: lookup.apiKeyId } });
        if (!key || key.revoked_at || (key.expires_at && key.expires_at.getTime() <= Date.now())) {
          return null;
        }
        if (!key.created_by) return null;
        const user = await trx.user_account.findUnique({ where: { id: key.created_by } });
        if (!user || user.archived_at || user.status !== 'active') return null;
        // Last use (time and address) at most once a minute per key (ED-75): a busy key does not write on every
        // request, and of several requests at the same moment only the first updates (the condition is re-checked
        // under the row lock).
        if (!key.last_used_at || Date.now() - key.last_used_at.getTime() > KEY_TOUCH_INTERVAL_MS) {
          const ip = info.ip && isIP(info.ip) ? info.ip : null;
          await trx.$executeRaw`
            update app.api_key set last_used_at = now(), last_used_ip = ${ip}::inet
             where id = ${key.id}::uuid
               and (last_used_at is null
                    or last_used_at < now() - make_interval(secs => ${KEY_TOUCH_INTERVAL_MS / 1000}))`;
        }
        return { key, user, grants: await loadGrants(trx, user.id) };
      },
    );
    if (!loaded) {
      await this.invalidCredential(request, {
        eventType: 'api_key_invalid',
        tenantId: lookup.tenantId,
        subject: lookup.keyPrefix,
        detail: { reason: 'revoked-expired-or-owner-inactive' },
      });
      throw problem.unauthorized('The API key is not valid.');
    }
    const { key, user, grants } = loaded;
    const subject = { grants, keyScopes: key.scopes };
    return {
      method: 'api_key',
      tenantId: lookup.tenantId,
      tenantSlug,
      userId: user.id,
      principalId: key.id,
      sessionId: null,
      apiKeyId: key.id,
      apiKeyScopes: key.scopes,
      sessionToken: null,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        status: user.status,
        locale: user.locale,
        timezone: user.timezone,
        mfaEnabled: user.mfa_enabled,
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
        updatedAt: user.updated_at,
        version: user.version,
      },
      grants,
      permissions: this.policy.effectivePermissions(subject),
      mfaVerified: false,
      mfaEnrolmentRequired: false,
      session: null,
      csrfToken: null,
    };
  }
}
