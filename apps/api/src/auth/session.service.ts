import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  afterIdentityCommit,
  generateToken,
  hashToken,
  IdentityDb,
  type IdentityTx,
} from '../identity/index.js';
import { PushDevices } from '../push/push-devices.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { asBytes } from '../tenancy/index.js';

/** `__Host-` prefix: the browser only accepts it with `Secure`, `Path=/` and no `Domain` (no subdomain sharing). */
export const SESSION_COOKIE = '__Host-at_session';
/** Cookie name when `SESSION_COOKIE_SECURE=false` (local development over plain HTTP; a `__Host-` cookie requires `Secure`). */
export const SESSION_COOKIE_INSECURE = 'at_session';

/** Name of the session cookie for the configured mode. */
export function sessionCookieName(secure: boolean): string {
  return secure ? SESSION_COOKIE : SESSION_COOKIE_INSECURE;
}

export interface CreatedSession {
  id: string;
  /** The cookie value. Only its SHA-256 is stored. */
  token: string;
  csrfToken: string;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export interface SessionRow {
  id: string;
  createdAt: Date;
  lastSeenAt: Date;
  ip: string | null;
  userAgent: string | null;
  /** `browser` (cookie) or `mobile` (the Expo app's token family, ED-44). */
  clientKind: 'browser' | 'mobile';
  deviceName: string | null;
  devicePlatform: 'ios' | 'android' | 'other' | null;
}

/** `SessionInfo` of the contract (self-service list and the admin list of a user's sessions). */
export function sessionInfoDto(r: SessionRow, currentId: string | null) {
  return {
    id: r.id,
    created_at: r.createdAt.toISOString(),
    last_seen_at: r.lastSeenAt.toISOString(),
    ip: r.ip,
    user_agent: r.userAgent,
    current: r.id === currentId,
    client: r.clientKind,
    device_name: r.deviceName,
    device_platform: r.devicePlatform,
  };
}

export interface MobileDevice {
  id: string;
  name: string | null;
  platform: 'ios' | 'android' | 'other';
}

/** Writes at most this often per session when refreshing the idle timeout (one UPDATE a minute, not per request). */
const TOUCH_INTERVAL_MS = 60_000;

/**
 * Browser sessions (M1-AUTH-03): server-side rows in `identity.session`, an opaque 256-bit token in
 * the cookie (hashed at rest), idle and absolute expiry, rotation on login and privilege change, a
 * CSRF token derived from the token. Methods taking a `trx` run inside the caller's IDENTITY transaction
 * (the sign-in pool, role `app_identity`, M4-DB-01): a session row is never in the same transaction as its
 * audit entry; the callers order the two commits (ED-61).
 */
@Injectable()
export class SessionService {
  private readonly idleMs: number;
  private readonly absoluteMs: number;
  private readonly secure: boolean;
  private readonly cookieName: string;

  constructor(
    private readonly identity: IdentityDb,
    @Inject(APP_CONFIG) config: AppConfig,
    /** M6-MOBL-03 (ED-95): the push tokens of a revoked sign-in go once the revocation committed. */
    @Optional() private readonly push?: PushDevices,
  ) {
    this.idleMs = config.SESSION_IDLE_MINUTES * 60_000;
    this.absoluteMs = config.SESSION_ABSOLUTE_HOURS * 3_600_000;
    this.secure = config.SESSION_COOKIE_SECURE;
    this.cookieName = sessionCookieName(this.secure);
  }

  /** CSRF token of a session: one-way derived from the cookie token, so it needs no storage and dies with the session. */
  csrfFor(token: string): string {
    return createHash('sha256').update(`csrf-v1:${token}`).digest('base64url');
  }

  csrfMatches(token: string, presented: string | undefined): boolean {
    if (!presented) return false;
    const expected = Buffer.from(this.csrfFor(token));
    const given = Buffer.from(presented);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** `Set-Cookie` value for a new session. */
  cookieFor(token: string, absoluteExpiresAt: Date): string {
    const maxAge = Math.max(0, Math.floor((absoluteExpiresAt.getTime() - Date.now()) / 1000));
    return `${this.cookieName}=${token}; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=${maxAge}`;
  }

  clearCookie(): string {
    return `${this.cookieName}=; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=0`;
  }

  /** Session token from a `Cookie` request header. */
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

  /** A session id chosen before the row exists (the audit row naming it is written first; ED-61). */
  newId(): string {
    return uuidv7();
  }

  async create(
    trx: IdentityTx,
    input: {
      /** Default: a new id. */
      id?: string;
      tenantId: string;
      userId: string;
      mfaVerified: boolean;
      ip: string | null;
      userAgent: string | null;
      /** Keep the lifetime of the session being replaced (rotation must not extend the absolute limit). */
      absoluteExpiresAt?: Date;
      createdAt?: Date;
      /** ED-93: the browser's device key (SHA-256 of its device cookie), and whether this sign-in mailed "New sign-in". */
      deviceKey?: string | null;
      newLoginMailed?: boolean;
      /** ED-98: `oidc` for a sign-in with Google or Microsoft (default `password`). */
      authMethod?: 'password' | 'oidc';
    },
  ): Promise<CreatedSession> {
    const now = Date.now();
    const absoluteExpiresAt = input.absoluteExpiresAt ?? new Date(now + this.absoluteMs);
    const idleExpiresAt = new Date(Math.min(now + this.idleMs, absoluteExpiresAt.getTime()));
    const token = generateToken();
    const id = input.id ?? uuidv7();
    await trx.session.create({
      data: {
        id,
        token_hash: asBytes(hashToken(token)),
        tenant_id: input.tenantId,
        user_id: input.userId,
        auth_method: input.authMethod ?? 'password',
        mfa_verified_at: input.mfaVerified ? new Date(now) : null,
        idle_expires_at: idleExpiresAt,
        expires_at: absoluteExpiresAt,
        ip: input.ip,
        user_agent: input.userAgent,
        device_key: input.deviceKey ?? null,
        new_login_mailed_at: input.newLoginMailed ? new Date(now) : null,
      },
    });
    return { id, token, csrfToken: this.csrfFor(token), idleExpiresAt, absoluteExpiresAt };
  }

  /**
   * Replaces a session with a fresh id and token (login, MFA enrolment, privilege change): the old
   * one is revoked, so an identifier planted or leaked before the change is useless (session fixation).
   */
  async rotate(
    trx: IdentityTx,
    current: { id: string; tenantId: string; userId: string; absoluteExpiresAt: Date },
    opts: { mfaVerified: boolean; ip: string | null; userAgent: string | null },
  ): Promise<CreatedSession> {
    // ED-93: the same browser, so the same device key
    const old = await trx.session.findUnique({
      where: { id: current.id },
      select: { device_key: true },
    });
    const next = await this.create(trx, {
      tenantId: current.tenantId,
      userId: current.userId,
      mfaVerified: opts.mfaVerified,
      ip: opts.ip,
      userAgent: opts.userAgent,
      absoluteExpiresAt: current.absoluteExpiresAt,
      deviceKey: old?.device_key ?? null,
    });
    await trx.session.updateMany({
      where: { id: current.id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    return next;
  }

  /** Unrevoked, unexpired sessions of a user, most recently active first. */
  async listActive(trx: IdentityTx, tenantId: string, userId: string): Promise<SessionRow[]> {
    const now = new Date();
    const rows = await trx.session.findMany({
      where: {
        tenant_id: tenantId,
        user_id: userId,
        revoked_at: null,
        expires_at: { gt: now },
        idle_expires_at: { gt: now },
      },
      orderBy: [{ last_seen_at: 'desc' }, { id: 'desc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      ip: r.ip,
      userAgent: r.user_agent,
      clientKind: r.client_kind === 'mobile' ? 'mobile' : 'browser',
      deviceName: r.device_name,
      devicePlatform: (r.device_platform as SessionRow['devicePlatform']) ?? null,
    }));
  }

  /** Revokes one session of `userId`; false when it is not theirs, unknown or already revoked. */
  async revokeOne(
    trx: IdentityTx,
    tenantId: string,
    userId: string,
    sessionId: string,
  ): Promise<boolean> {
    const result = await trx.session.updateMany({
      where: { id: sessionId, tenant_id: tenantId, user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (result.count > 0) this.forgetPush(trx, tenantId, { sessionIds: [sessionId] });
    return result.count > 0;
  }

  /** Revokes every live session of a user (optionally keeping one). Returns how many. */
  async revokeAll(
    trx: IdentityTx,
    tenantId: string,
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    const result = await trx.session.updateMany({
      where: {
        tenant_id: tenantId,
        user_id: userId,
        revoked_at: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revoked_at: new Date() },
    });
    this.forgetPush(trx, tenantId, { userId, ...(exceptSessionId ? { exceptSessionId } : {}) });
    return result.count;
  }

  /**
   * A mobile sign-in (M3-AUTH-01, ED-44): a session row with no cookie token, holding the device. Its idle
   * window is the refresh-token idle lifetime (pushed forward by each refresh), its absolute end the
   * longest a phone stays signed in. A new sign-in on the same device ends the previous one.
   */
  async createMobile(
    trx: IdentityTx,
    input: {
      tenantId: string;
      userId: string;
      mfaVerified: boolean;
      clientId: string;
      device: MobileDevice;
      ip: string | null;
      userAgent: string | null;
      idleMs: number;
      absoluteMs: number;
      /** M4-TOPS-02 (ED-59): a switch keeps the end of the sign-in it replaces (never later than `absoluteMs`). */
      notAfter?: Date;
      /** ED-93: the phone's device key (SHA-256 of its device id), and whether this sign-in mailed "New sign-in". */
      deviceKey?: string | null;
      newLoginMailed?: boolean;
    },
  ): Promise<{ id: string; idleExpiresAt: Date; absoluteExpiresAt: Date; replaced: number }> {
    const now = Date.now();
    const previous = {
      tenant_id: input.tenantId,
      user_id: input.userId,
      client_kind: 'mobile',
      device_id: input.device.id,
      revoked_at: null,
    };
    const ended = await trx.session.findMany({ where: previous, select: { id: true } });
    const replaced = await trx.session.updateMany({
      where: { ...previous, id: { in: ended.map((s) => s.id) } },
      data: { revoked_at: new Date(now) },
    });
    this.forgetPush(trx, input.tenantId, { sessionIds: ended.map((s) => s.id) });
    const absoluteExpiresAt = new Date(
      Math.min(now + input.absoluteMs, input.notAfter?.getTime() ?? Number.POSITIVE_INFINITY),
    );
    const idleExpiresAt = new Date(Math.min(now + input.idleMs, absoluteExpiresAt.getTime()));
    const id = uuidv7();
    await trx.session.create({
      data: {
        id,
        token_hash: null,
        tenant_id: input.tenantId,
        user_id: input.userId,
        auth_method: 'password',
        mfa_verified_at: input.mfaVerified ? new Date(now) : null,
        idle_expires_at: idleExpiresAt,
        expires_at: absoluteExpiresAt,
        ip: input.ip,
        user_agent: input.userAgent,
        client_kind: 'mobile',
        client_id: input.clientId,
        device_id: input.device.id,
        device_name: input.device.name,
        device_platform: input.device.platform,
        device_key: input.deviceKey ?? null,
        new_login_mailed_at: input.newLoginMailed ? new Date(now) : null,
      },
    });
    return { id, idleExpiresAt, absoluteExpiresAt, replaced: replaced.count };
  }

  /**
   * M6-MOBL-03 (ED-95): once the identity transaction that ended these sign-ins commits, their push tokens are deleted
   * (`app.push_device`, a tenant table: its own tenant transaction, joined when the caller is inside one).
   */
  forgetPush(
    trx: IdentityTx,
    tenantId: string,
    which: { sessionIds: readonly string[] } | { userId: string; exceptSessionId?: string },
  ): void {
    const push = this.push;
    if (!push) return;
    if ('sessionIds' in which) {
      if (which.sessionIds.length === 0) return;
      afterIdentityCommit(trx, () => push.forgetSessions(tenantId, which.sessionIds));
    } else {
      afterIdentityCommit(trx, () =>
        push.forgetUser(tenantId, which.userId, which.exceptSessionId),
      );
    }
  }

  /** Records activity of a mobile session (last seen, address); its idle window moves only on refresh. */
  async touchMobile(
    session: { id: string; lastSeenAt: Date },
    info: { ip: string | null; userAgent: string | null },
  ): Promise<void> {
    if (Date.now() - session.lastSeenAt.getTime() < TOUCH_INTERVAL_MS) return;
    await this.identity.tx((trx) =>
      trx.session.updateMany({
        where: { id: session.id, revoked_at: null },
        data: { last_seen_at: new Date(), ip: info.ip, user_agent: info.userAgent },
      }),
    );
  }

  /** Pushes the idle timeout forward on activity (never past the absolute limit); throttled to one write a minute. */
  async touch(
    session: { id: string; lastSeenAt: Date; absoluteExpiresAt: Date },
    info: { ip: string | null; userAgent: string | null },
  ): Promise<Date> {
    const now = Date.now();
    const idle = new Date(Math.min(now + this.idleMs, session.absoluteExpiresAt.getTime()));
    if (now - session.lastSeenAt.getTime() < TOUCH_INTERVAL_MS) return idle;
    await this.identity.tx((trx) =>
      trx.session.updateMany({
        where: { id: session.id, revoked_at: null },
        data: {
          last_seen_at: new Date(now),
          idle_expires_at: idle,
          ip: info.ip,
          user_agent: info.userAgent,
        },
      }),
    );
    return idle;
  }
}
