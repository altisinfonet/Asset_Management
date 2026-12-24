import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ControlPlaneService, TenantInactiveError } from '../control-plane/index.js';
import { generateToken, hashToken, IdentityDb, type IdentityTx } from '../identity/index.js';
import { ApiProblem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { asBytes, TenancyService, type Tx } from '../tenancy/index.js';
import { loadGrants } from './access-data.js';
import type { ClientInfo } from './auth-context.js';
import { type UserDto, userDto } from './auth.dto.js';
import type { MobileAuthRequest, MobileTokenBody } from './mobile-auth.schemas.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { NewDeviceService } from './new-device.service.js';
import { SessionService } from './session.service.js';
import { ThrottleService } from './throttle.service.js';

/** Token prefixes: an access token is the only one accepted as `Authorization: Bearer`. */
export const ACCESS_TOKEN_PREFIX = 'atm_';
export const REFRESH_TOKEN_PREFIX = 'atr_';
export const AUTH_CODE_PREFIX = 'atc_';

const CODE_TTL_MS = 60_000;

/** BASE64URL(SHA-256(verifier)): the S256 transform of RFC 7636. */
export function pkceChallengeOf(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface MobileTokenResponse {
  token_type: 'Bearer';
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
  session_id: string;
  user: UserDto;
  tenant: { id: string; slug: string; name: string };
}

export interface MobileTokenLookup {
  sessionId: string;
  tenantId: string;
  userId: string;
  kind: 'access' | 'refresh';
  expiresAt: Date;
  rotatedAt: Date | null;
  session: {
    revokedAt: Date | null;
    idleExpiresAt: Date;
    expiresAt: Date;
    lastSeenAt: Date;
    mfaVerifiedAt: Date | null;
    clientId: string | null;
    deviceId: string | null;
  };
}

/**
 * Authorization codes and bearer tokens of the Expo app (M3-AUTH-01, ED-44).
 *
 *  - A code is issued only after the password and, when enrolled, the second factor; it is bound to
 *    the client, the redirect URI, the PKCE challenge and the device, lives 60 s and is redeemed once.
 *    A second redemption (code replay) revokes the sign-in the first one created.
 *  - A redeemed code becomes a mobile `identity.session` row (the token family) with a short-lived
 *    access token and a refresh token. Only SHA-256 hashes are stored.
 *  - A refresh rotates: the presented refresh token is spent, a new pair is issued. A spent refresh
 *    token presented again (replay: a copy was stolen, or the app lost a response) revokes the
 *    session, so every token of the family stops working. A refresh token used from another device
 *    or client does the same.
 *  - Revoking the session (sign out, the Security page, an admin, password change, MFA reset, a
 *    disabled user) is checked on every request, so it takes effect at once, not after 15 minutes.
 *  - Codes, tokens and sessions are rows of the sign-in pool (role `app_identity`, M4-DB-01, ED-61), never in a
 *    tenant transaction: a spent code commits first; a refresh spends the old token and issues the new pair in one
 *    identity transaction; what is issued commits before the audit row, and its secret leaves the server only when
 *    that tenant transaction committed too.
 */
@Injectable()
export class MobileTokenService {
  private readonly accessMs: number;
  private readonly refreshIdleMs: number;
  private readonly absoluteMs: number;
  private readonly redirectUris: ReadonlySet<string>;

  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly sessions: SessionService,
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    private readonly controlPlane: ControlPlaneService,
    private readonly newDevice: NewDeviceService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.accessMs = config.MOBILE_ACCESS_TOKEN_MINUTES * 60_000;
    this.refreshIdleMs = config.MOBILE_REFRESH_IDLE_DAYS * 86_400_000;
    this.absoluteMs = config.MOBILE_SESSION_ABSOLUTE_DAYS * 86_400_000;
    this.redirectUris = new Set(
      config.MOBILE_REDIRECT_URIS.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  get clientId(): string {
    return this.config.MOBILE_CLIENT_ID;
  }

  get accessTokenSeconds(): number {
    return Math.floor(this.accessMs / 1000);
  }

  /** Unknown client or a redirect URI the client did not register: refused before any credential is checked. */
  assertClient(clientId: string, redirectUri?: string): void {
    if (clientId !== this.config.MOBILE_CLIENT_ID) {
      throw authProblem.invalidClient('Unknown client_id.');
    }
    if (redirectUri !== undefined && !this.redirectUris.has(redirectUri)) {
      throw authProblem.invalidClient('The redirect_uri is not registered for this client.');
    }
  }

  // ------------------------------------------------------------------------------- throttling

  private ipBucket(client: ClientInfo): string {
    return `mobile-token:ip:${client.ip ?? 'unknown'}`;
  }

  private async assertTokenEndpointOpen(client: ClientInfo): Promise<void> {
    const wait = await this.throttle.blockedFor(
      this.ipBucket(client),
      this.config.LOGIN_MAX_FAILURES_PER_IP,
    );
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many failed attempts from this address. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
  }

  private async grantFailed(
    client: ClientInfo,
    reason: string,
    tenantId?: string,
    eventType: 'mobile_grant_invalid' | 'refresh_token_reused' = 'mobile_grant_invalid',
  ): Promise<void> {
    await this.throttle.hit(this.ipBucket(client));
    await this.securityLog.record({
      eventType,
      ...(tenantId ? { tenantId } : {}),
      client,
      detail: { reason },
    });
  }

  // ------------------------------------------------------------------------------------- codes

  /** At the end of the sign-in's tenant transaction, after every factor checked out (its own identity transaction). */
  async issueCode(input: {
    tenantId: string;
    userId: string;
    request: MobileAuthRequest;
    mfaVerified: boolean;
    client: ClientInfo;
  }): Promise<{ code: string; expiresIn: number }> {
    const code = AUTH_CODE_PREFIX + generateToken();
    await this.identity.tx((trx) => this.insertCode(trx, code, input));
    return { code, expiresIn: CODE_TTL_MS / 1000 };
  }

  private async insertCode(
    trx: IdentityTx,
    code: string,
    input: {
      tenantId: string;
      userId: string;
      request: MobileAuthRequest;
      mfaVerified: boolean;
      client: ClientInfo;
    },
  ): Promise<void> {
    await trx.mobile_auth_code.create({
      data: {
        code_hash: asBytes(hashToken(code)),
        tenant_id: input.tenantId,
        user_id: input.userId,
        client_id: input.request.client_id,
        redirect_uri: input.request.redirect_uri,
        code_challenge: input.request.code_challenge,
        device_id: input.request.device.id,
        device_name: input.request.device.name,
        device_platform: input.request.device.platform,
        mfa_verified: input.mfaVerified,
        expires_at: new Date(Date.now() + CODE_TTL_MS),
        ip: input.client.ip,
        user_agent: input.client.userAgent,
      },
    });
    // Opportunistic cleanup of long-dead codes (about 1 in 50 sign-ins).
    if (Math.random() < 0.02) {
      await trx.mobile_auth_code.deleteMany({
        where: { expires_at: { lt: new Date(Date.now() - 86_400_000) } },
      });
    }
  }

  // ------------------------------------------------------------------------- organisation switch

  /**
   * M4-TOPS-02 (ED-59): a phone's sign-in in another organisation of the same email, made from its live
   * sign-in (`POST /v1/auth/mobile/switch`) instead of a code: inside the target tenant's transaction,
   * after the target login's checks. Same device and client as the sign-in it replaces, and never
   * lasting longer than it would have.
   */
  async signInBySwitch(
    trx: Tx,
    input: {
      tenantId: string;
      userId: string;
      mfaVerified: boolean;
      clientId: string;
      device: { id: string; name: string | null; platform: 'ios' | 'android' | 'other' };
      client: ClientInfo;
      notAfter: Date;
    },
  ): Promise<{
    sessionId: string;
    idleExpiresAt: Date;
    pair: { access: string; refresh: string; accessExpiresAt: Date };
  }> {
    const { session, pair } = await this.identity.tx(async (itx) => {
      const created = await this.sessions.createMobile(itx, {
        tenantId: input.tenantId,
        userId: input.userId,
        mfaVerified: input.mfaVerified,
        clientId: input.clientId,
        device: input.device,
        ip: input.client.ip,
        userAgent: input.client.userAgent,
        idleMs: this.refreshIdleMs,
        absoluteMs: this.absoluteMs,
        notAfter: input.notAfter,
      });
      return {
        session: created,
        pair: await this.issuePair(itx, created.id, created.idleExpiresAt),
      };
    });
    await this.audit.write(trx, {
      action: 'session.mobile.created',
      entityType: 'session',
      entityId: session.id,
      meta: {
        user_id: input.userId,
        device_name: input.device.name,
        device_platform: input.device.platform,
        replaced_sessions: session.replaced,
        via: 'organisation-switch',
      },
    });
    return { sessionId: session.id, idleExpiresAt: session.idleExpiresAt, pair };
  }

  /** The token response of a switch (the same shape as `POST /v1/auth/mobile/token`). */
  tokenResponse(
    pair: { access: string; refresh: string; accessExpiresAt: Date },
    sessionId: string,
    refreshExpiresAt: Date,
    who: { user: UserDto; tenant: { id: string; slug: string; name: string } },
  ): MobileTokenResponse {
    return this.response(pair, sessionId, refreshExpiresAt, { ...who, tenantId: who.tenant.id });
  }

  // ------------------------------------------------------------------------------ token grant

  async token(body: MobileTokenBody, client: ClientInfo): Promise<MobileTokenResponse> {
    await this.assertTokenEndpointOpen(client);
    this.assertClient(
      body.client_id,
      body.grant_type === 'authorization_code' ? body.redirect_uri : undefined,
    );
    return body.grant_type === 'authorization_code'
      ? this.redeemCode(body, client)
      : this.refresh(body, client);
  }

  private async redeemCode(
    body: Extract<MobileTokenBody, { grant_type: 'authorization_code' }>,
    client: ClientInfo,
  ): Promise<MobileTokenResponse> {
    if (!body.code.startsWith(AUTH_CODE_PREFIX)) {
      await this.grantFailed(client, 'code-malformed');
      throw authProblem.invalidGrant();
    }
    const hash = asBytes(hashToken(body.code));
    // Spend the code first, whatever follows: one redemption attempt per code (a wrong verifier cannot be retried).
    const claim = await this.identity.tx(async (trx) => {
      const row = await trx.mobile_auth_code.findUnique({ where: { code_hash: hash } });
      if (!row) return { kind: 'unknown' as const };
      const spent = await trx.mobile_auth_code.updateMany({
        where: { code_hash: hash, consumed_at: null },
        data: { consumed_at: new Date() },
      });
      if (spent.count === 0) return { kind: 'replayed' as const, row };
      return { kind: 'claimed' as const, row };
    });
    if (claim.kind === 'unknown') {
      await this.grantFailed(client, 'code-unknown');
      throw authProblem.invalidGrant();
    }
    const row = claim.row;
    if (claim.kind === 'replayed') {
      // RFC 6749 4.1.2: a code used twice revokes what the first use issued.
      if (row.session_id) {
        await this.revokeFamily(row.tenant_id, row.user_id, row.session_id, 'code-replayed');
      }
      await this.grantFailed(client, 'code-replayed', row.tenant_id);
      throw authProblem.invalidGrant('The authorization code was already used. Sign in again.');
    }
    const mismatch =
      row.expires_at.getTime() <= Date.now()
        ? 'code-expired'
        : !sameString(row.client_id, body.client_id)
          ? 'client-mismatch'
          : !sameString(row.redirect_uri, body.redirect_uri)
            ? 'redirect-mismatch'
            : !sameString(row.device_id, body.device_id)
              ? 'device-mismatch'
              : !sameString(row.code_challenge, pkceChallengeOf(body.code_verifier))
                ? 'pkce-mismatch'
                : null;
    if (mismatch) {
      await this.grantFailed(client, mismatch, row.tenant_id);
      throw authProblem.invalidGrant();
    }
    const tenant = await this.usableTenant(row.tenant_id);
    if (!tenant) {
      await this.grantFailed(client, 'tenant-inactive', row.tenant_id);
      throw authProblem.tenantInactive();
    }

    const issued = await this.tenancy.withTenantTx(
      { tenantId: row.tenant_id, actorId: row.user_id },
      async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id: row.user_id } });
        if (!user || user.archived_at || user.status !== 'active') return null;
        // ED-93: a phone not seen for this login in 90 days mails "New sign-in" (the code exists only after every
        // factor checked out)
        const deviceKey = this.newDevice.mobile(row.device_id);
        const mailNew = await this.newDevice.shouldMail(row.tenant_id, row.user_id, deviceKey);
        const { session, pair } = await this.identity.tx(async (itx) => {
          const created = await this.sessions.createMobile(itx, {
            deviceKey,
            newLoginMailed: mailNew,
            tenantId: row.tenant_id,
            userId: row.user_id,
            mfaVerified: row.mfa_verified,
            clientId: row.client_id,
            device: {
              id: row.device_id,
              name: row.device_name,
              platform: row.device_platform as 'ios' | 'android' | 'other',
            },
            ip: client.ip,
            userAgent: client.userAgent,
            idleMs: this.refreshIdleMs,
            absoluteMs: this.absoluteMs,
          });
          await itx.mobile_auth_code.update({
            where: { code_hash: hash },
            data: { session_id: created.id },
          });
          return {
            session: created,
            pair: await this.issuePair(itx, created.id, created.idleExpiresAt),
          };
        });
        await this.audit.write(trx, {
          action: 'session.mobile.created',
          entityType: 'session',
          entityId: session.id,
          meta: {
            user_id: row.user_id,
            device_name: row.device_name,
            device_platform: row.device_platform,
            replaced_sessions: session.replaced,
          },
        });
        if (mailNew) {
          await this.newDevice.mail(trx, {
            to: user.email,
            displayName: user.display_name,
            at: new Date(),
            userAgent: null,
            deviceName:
              row.device_name ??
              (row.device_platform === 'ios'
                ? 'iPhone or iPad'
                : row.device_platform === 'android'
                  ? 'Android'
                  : null),
          });
        }
        return { user, grants: await loadGrants(trx, user.id), session, pair };
      },
    );
    if (!issued) {
      await this.grantFailed(client, 'user-inactive', row.tenant_id);
      throw authProblem.invalidGrant();
    }
    await this.throttle.reset(this.ipBucket(client));
    return this.response(issued.pair, issued.session.id, issued.session.idleExpiresAt, {
      user: userDto(issued.user, issued.grants),
      tenant,
      tenantId: row.tenant_id,
    });
  }

  private async refresh(
    body: Extract<MobileTokenBody, { grant_type: 'refresh_token' }>,
    client: ClientInfo,
  ): Promise<MobileTokenResponse> {
    const found = body.refresh_token.startsWith(REFRESH_TOKEN_PREFIX)
      ? await this.lookup(body.refresh_token)
      : null;
    if (!found || found.kind !== 'refresh') {
      await this.grantFailed(client, 'refresh-unknown');
      throw authProblem.invalidGrant();
    }
    const { session } = found;
    const now = Date.now();
    if (
      session.revokedAt ||
      session.expiresAt.getTime() <= now ||
      session.idleExpiresAt.getTime() <= now ||
      found.expiresAt.getTime() <= now
    ) {
      await this.securityLog.record({
        eventType: 'session_invalid',
        tenantId: found.tenantId,
        client,
        detail: { reason: session.revokedAt ? 'revoked' : 'expired', client: 'mobile' },
      });
      throw authProblem.deviceSignedOut();
    }
    if (
      !sameString(session.clientId ?? '', body.client_id) ||
      !sameString(session.deviceId ?? '', body.device_id)
    ) {
      // A refresh token presented by another device or client was copied: end the family.
      await this.revokeFamily(
        found.tenantId,
        found.userId,
        found.sessionId,
        'refresh-wrong-device',
      );
      await this.grantFailed(client, 'refresh-wrong-device', found.tenantId);
      throw authProblem.invalidGrant();
    }
    if (found.rotatedAt) return this.replayed(found, client);

    const tenant = await this.usableTenant(found.tenantId);
    // ED-58: a suspended organisation keeps the phone's tokens (unspent), like a browser session, and says so.
    if (!tenant) {
      await this.securityLog.record({
        eventType: 'tenant_inactive',
        tenantId: found.tenantId,
        client,
        detail: { client: 'mobile' },
      });
      throw authProblem.tenantInactive();
    }

    const outcome = await this.tenancy.withTenantTx(
      { tenantId: found.tenantId, actorId: found.userId },
      async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id: found.userId } });
        // Review 2026-12-16 (H1): a family opened with the password alone ends once the login has a second factor.
        const usable =
          user &&
          !user.archived_at &&
          user.status === 'active' &&
          !(user.mfa_enabled && session.mfaVerifiedAt === null)
            ? { user, grants: await loadGrants(trx, user.id) }
            : null;
        const idleExpiresAt = new Date(
          Math.min(Date.now() + this.refreshIdleMs, session.expiresAt.getTime()),
        );
        // One identity transaction, spend first: of two parallel refreshes the second waits on the token's row
        // lock until the first has committed its new pair, and only then is a replay. A spend committed on its own
        // would let that replay revoke the family before the first one revived it, and both would be refused.
        return this.identity.tx(async (itx) => {
          const spent = await itx.mobile_token.updateMany({
            where: { token_hash: asBytes(hashToken(body.refresh_token)), rotated_at: null },
            data: { rotated_at: new Date() },
          });
          if (spent.count === 0) return { kind: 'replayed' as const };
          if (!usable) {
            await this.sessions.revokeOne(itx, found.tenantId, found.userId, found.sessionId);
            return { kind: 'inactive' as const };
          }
          const revived = await itx.session.updateMany({
            where: { id: found.sessionId, revoked_at: null },
            data: {
              idle_expires_at: idleExpiresAt,
              last_seen_at: new Date(),
              ip: client.ip,
              user_agent: client.userAgent,
            },
          });
          if (revived.count === 0) return { kind: 'revoked' as const };
          // Earlier access tokens of this device end with the refresh that replaces them.
          await itx.mobile_token.deleteMany({
            where: { session_id: found.sessionId, kind: 'access' },
          });
          const pair = await this.issuePair(itx, found.sessionId, idleExpiresAt);
          return { kind: 'ok' as const, pair, idleExpiresAt, ...usable };
        });
      },
    );
    if (outcome.kind === 'replayed') return this.replayed(found, client);
    if (outcome.kind !== 'ok') throw authProblem.deviceSignedOut();
    if (Math.random() < 0.02) await this.cleanupExpired();
    return this.response(outcome.pair, found.sessionId, outcome.idleExpiresAt, {
      user: userDto(outcome.user, outcome.grants),
      tenant,
      tenantId: found.tenantId,
    });
  }

  /** A spent refresh token came back: the family is revoked and the caller must sign in again. */
  private async replayed(found: MobileTokenLookup, client: ClientInfo): Promise<never> {
    await this.revokeFamily(found.tenantId, found.userId, found.sessionId, 'refresh-token-reused');
    await this.grantFailed(client, 'refresh-token-reused', found.tenantId, 'refresh_token_reused');
    throw authProblem.refreshTokenReused();
  }

  private async revokeFamily(
    tenantId: string,
    userId: string,
    sessionId: string,
    reason: string,
  ): Promise<void> {
    await this.tenancy.withTenantTx({ tenantId, actorId: userId }, async (trx) => {
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeOne(itx, tenantId, userId, sessionId),
      );
      if (revoked) {
        await this.audit.write(trx, {
          action: 'session.revoked',
          entityType: 'session',
          entityId: sessionId,
          meta: { user_id: userId, by: 'system', reason },
        });
      }
    });
  }

  // ---------------------------------------------------------------------------------- revoke

  /**
   * RFC 7009-style revocation by the app itself (sign out while the access token may be expired):
   * any token of the family ends the whole sign-in. Always succeeds, so it reveals nothing.
   */
  async revoke(token: string, clientId: string, client: ClientInfo): Promise<void> {
    await this.assertTokenEndpointOpen(client);
    this.assertClient(clientId);
    const found =
      token.startsWith(ACCESS_TOKEN_PREFIX) || token.startsWith(REFRESH_TOKEN_PREFIX)
        ? await this.lookup(token)
        : null;
    if (!found || found.session.revokedAt) return;
    await this.tenancy.withTenantTx(
      { tenantId: found.tenantId, actorId: found.userId },
      async (trx) => {
        const revoked = await this.identity.tx((itx) =>
          this.sessions.revokeOne(itx, found.tenantId, found.userId, found.sessionId),
        );
        if (revoked) {
          await this.audit.write(trx, {
            action: 'auth.logout',
            entityType: 'user',
            entityId: found.userId,
            meta: { session_id: found.sessionId, client: 'mobile', via: 'revoke' },
          });
        }
      },
    );
  }

  // --------------------------------------------------------------------------------- lookups

  /** A token (access or refresh) with its session; expiry and revocation are the caller's decision. */
  async lookup(token: string): Promise<MobileTokenLookup | null> {
    const row = await this.identity.tx((trx) =>
      trx.mobile_token.findUnique({
        where: { token_hash: asBytes(hashToken(token)) },
        include: { session: true },
      }),
    );
    if (!row || row.session.client_kind !== 'mobile') return null;
    return {
      sessionId: row.session_id,
      tenantId: row.session.tenant_id,
      userId: row.session.user_id,
      kind: row.kind as 'access' | 'refresh',
      expiresAt: row.expires_at,
      rotatedAt: row.rotated_at,
      session: {
        revokedAt: row.session.revoked_at,
        idleExpiresAt: row.session.idle_expires_at,
        expiresAt: row.session.expires_at,
        lastSeenAt: row.session.last_seen_at,
        mfaVerifiedAt: row.session.mfa_verified_at,
        clientId: row.session.client_id,
        deviceId: row.session.device_id,
      },
    };
  }

  // -------------------------------------------------------------------------------- internals

  private async usableTenant(
    tenantId: string,
  ): Promise<{ id: string; slug: string; name: string } | null> {
    try {
      const { slug } = await this.controlPlane.assertTenantActive(tenantId);
      const tenant = await this.tenancy.withTenantTx({ tenantId }, (trx) =>
        trx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      );
      return { id: tenantId, slug, name: tenant?.name ?? slug };
    } catch (err) {
      if (err instanceof TenantInactiveError) return null;
      throw err;
    }
  }

  private async issuePair(
    trx: IdentityTx,
    sessionId: string,
    refreshExpiresAt: Date,
  ): Promise<{ access: string; refresh: string; accessExpiresAt: Date }> {
    const access = ACCESS_TOKEN_PREFIX + generateToken();
    const refresh = REFRESH_TOKEN_PREFIX + generateToken();
    const accessExpiresAt = new Date(
      Math.min(Date.now() + this.accessMs, refreshExpiresAt.getTime()),
    );
    await trx.mobile_token.createMany({
      data: [
        {
          token_hash: asBytes(hashToken(access)),
          session_id: sessionId,
          kind: 'access',
          expires_at: accessExpiresAt,
        },
        {
          token_hash: asBytes(hashToken(refresh)),
          session_id: sessionId,
          kind: 'refresh',
          expires_at: refreshExpiresAt,
        },
      ],
    });
    return { access, refresh, accessExpiresAt };
  }

  private response(
    pair: { access: string; refresh: string; accessExpiresAt: Date },
    sessionId: string,
    refreshExpiresAt: Date,
    who: { user: UserDto; tenant: { id: string; slug: string; name: string }; tenantId: string },
  ): MobileTokenResponse {
    const now = Date.now();
    return {
      token_type: 'Bearer',
      access_token: pair.access,
      expires_in: Math.max(0, Math.floor((pair.accessExpiresAt.getTime() - now) / 1000)),
      refresh_token: pair.refresh,
      refresh_expires_in: Math.max(0, Math.floor((refreshExpiresAt.getTime() - now) / 1000)),
      session_id: sessionId,
      user: who.user,
      tenant: who.tenant,
    };
  }

  /** Spent and expired tokens of the past day go (the family row keeps the history). */
  private async cleanupExpired(): Promise<void> {
    await this.identity.tx((trx) =>
      trx.mobile_token.deleteMany({
        where: { expires_at: { lt: new Date(Date.now() - 86_400_000) } },
      }),
    );
  }
}
