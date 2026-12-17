import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import type { Tx } from '../tenancy/index.js';
import { AuthMailer } from './auth-mailer.service.js';
import type { ClientInfo } from './auth-context.js';

/** `__Host-` like the session cookie (Secure, Path=/, no Domain); `at_device` over plain HTTP in development. */
export const DEVICE_COOKIE = '__Host-at_device';
export const DEVICE_COOKIE_INSECURE = 'at_device';
/** 400 days: the longest browsers keep a cookie. */
const DEVICE_COOKIE_MAX_AGE_S = 400 * 86_400;

/**
 * The device key of a sign-in (ED-93): SHA-256 (hex) of the browser's device cookie or of the phone's device id, with
 * the kind, so the two never collide. The key says nothing about the device; it only lets a later sign-in from the
 * same browser or phone be recognised.
 */
export function deviceKeyOf(kind: 'browser' | 'mobile', id: string): string {
  return createHash('sha256').update(`device-v1:${kind}:${id}`).digest('hex');
}

/** The browser and system of a user agent, for the mail only (a few common names; null when unknown). */
export function browserAndSystem(userAgent: string | null | undefined): {
  browser: string | null;
  os: string | null;
} {
  const ua = userAgent ?? '';
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser\//.test(ua)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua) && /Version\//.test(ua)
              ? 'Safari'
              : null;
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  return { browser, os };
}

/** The browser device of a sign-in: its key and, when the browser had no device cookie yet, the cookie to set. */
export interface BrowserDevice {
  key: string;
  setCookie: string | null;
}

/**
 * "New sign-in" email (0.8.5, ED-93, lawyer brief F-7). A sign-in (browser or phone, after any second factor) is from
 * a NEW device when no sign-in of the same login in the last `NEW_LOGIN_KNOWN_DEVICE_DAYS` (90) had the same device
 * key. Then `auth.new-login` is mailed to the person, in their language, inside the sign-in's tenant transaction (the
 * mail exists only if the sign-in committed). Not mailed:
 *  - for the very first sign-in of an account, and for any sign-in while the login has no keyed sign-in yet (accounts
 *    from before 0.8.5 start being watched quietly: their first sign-in after the upgrade records its device);
 *  - for support sessions (another code path), organisation switches and session rotations (same device);
 *  - more than `NEW_LOGIN_MAILS_PER_HOUR` (3) times a person an hour (the sessions that mailed are counted); 0 = off.
 * The browser's device key comes from a random cookie (`__Host-at_device`, 400 days, HttpOnly, SameSite=Lax) set at
 * the first sign-in; the phone's from its own device id (made by the app at install). No IP address, user agent or
 * fingerprint is used as the key; the mail names the device by the phone's name or by the browser and system.
 */
@Injectable()
export class NewDeviceService {
  private readonly cookieName: string;
  private readonly secure: boolean;

  constructor(
    private readonly identity: IdentityDb,
    private readonly mailer: AuthMailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.secure = config.SESSION_COOKIE_SECURE;
    this.cookieName = this.secure ? DEVICE_COOKIE : DEVICE_COOKIE_INSECURE;
  }

  /** The browser's device (its cookie, or a new one to set). */
  browser(client: ClientInfo): BrowserDevice {
    const existing = client.deviceCookie ?? null;
    const id = existing ?? randomBytes(32).toString('base64url');
    return {
      key: deviceKeyOf('browser', id),
      setCookie: existing
        ? null
        : `${this.cookieName}=${id}; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=${DEVICE_COOKIE_MAX_AGE_S}`,
    };
  }

  /** The phone's device key (its device id). */
  mobile(deviceId: string): string {
    return deviceKeyOf('mobile', deviceId);
  }

  /**
   * Whether a sign-in of `userId` with `deviceKey` should mail "New sign-in". Read BEFORE its session row is written
   * (on the sign-in pool).
   */
  async shouldMail(tenantId: string, userId: string, deviceKey: string): Promise<boolean> {
    const perHour = this.config.NEW_LOGIN_MAILS_PER_HOUR;
    if (perHour === 0) return false;
    const days = this.config.NEW_LOGIN_KNOWN_DEVICE_DAYS;
    const [row] = await this.identity.tx(
      (itx) => itx.$queryRaw<Array<{ watched: boolean; known: boolean; mailed: number }>>`
        select exists (select 1 from identity.session
                        where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid
                          and device_key is not null) as watched,
               exists (select 1 from identity.session
                        where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid
                          and device_key = ${deviceKey}
                          and greatest(created_at, last_seen_at) > now() - make_interval(days => ${days})) as known,
               (select count(*)::int from identity.session
                 where tenant_id = ${tenantId}::uuid and user_id = ${userId}::uuid
                   and new_login_mailed_at > now() - interval '1 hour') as mailed`,
    );
    if (!row?.watched || row.known) return false;
    return Number(row.mailed) < perHour;
  }

  /** The mail, inside the sign-in's tenant transaction (`trx` is only the proof the caller holds one). */
  async mail(
    _trx: Tx,
    input: {
      to: string;
      displayName: string;
      at: Date;
      userAgent: string | null;
      deviceName?: string | null;
    },
  ): Promise<void> {
    const { browser, os } = browserAndSystem(input.userAgent);
    await this.mailer.newLogin({
      to: input.to,
      displayName: input.displayName,
      at: input.at,
      device: { name: input.deviceName ?? null, browser, os },
    });
  }
}
