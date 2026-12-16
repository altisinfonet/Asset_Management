import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ApiProblem } from '../platform/index.js';
import type { ClientInfo } from './auth-context.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { bucketKey, ThrottleService } from './throttle.service.js';

/** One password attempt, reserved by {@link LoginThrottle.begin}: settle it exactly once. */
export interface LoginAttempt {
  /**
   * The password (or re-authentication) was wrong: the reserved attempt stays counted. `logFailure: false` when the
   * caller writes its own failure event (re-authentication has none today); the `account_locked` events are always
   * written.
   */
  failed(event?: { subject?: string; tenantId?: string; logFailure?: boolean }): Promise<void>;
  /** The password was right: the counter of this account at this address is cleared, the others get it back. */
  succeeded(): Promise<void>;
}

/**
 * The password sign-in lockout (M1-AUTH-02; AT-009 and ED-68 amendment of 2026-12-07). Three sliding counters of
 * failed passwords, each over `AUTH_THROTTLE_WINDOW_MINUTES` (15), a lock ending one window after the last failure:
 *
 *  - per account AND address (`LOGIN_MAX_FAILURES_PER_ACCOUNT`, 5): `429 account-locked` for that email from that
 *    address only. A stranger who knows an email locks only their own address out of it, never the owner's;
 *  - per account from every address (`LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES`, 50): `429 account-locked` for
 *    that email everywhere, the brake on guessing spread over many addresses;
 *  - per address over every account (`LOGIN_MAX_FAILURES_PER_IP`, 30): `429 too-many-requests`.
 *
 * The account is the hash of the lower-cased email (an unknown email locks exactly like a known one). A correct
 * password clears only the counter of its own account and address: the account-wide count keeps sliding, so a
 * guesser spread over many addresses gains nothing from the owner signing in. Failed re-authentication of a
 * signed-in user (disable MFA, new recovery codes) counts in the same counters. Every failure is a `login_failed`
 * security event; reaching a lock adds `account_locked` with `detail.scope` `address` or `all_addresses`.
 *
 * The attempt is reserved in all three counters at once BEFORE the password is checked ({@link begin}; independent
 * security review 2026-12-16, authentication M1): parallel guesses are serialised per counter, so no more than the
 * limit are ever evaluated, and the right password after the limit is refused like any other attempt.
 */
@Injectable()
export class LoginThrottle {
  constructor(
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private buckets(email: string, client: ClientInfo) {
    const account = `login:acct:${bucketKey(email)}`;
    const ip = client.ip ?? 'unknown';
    return { pair: `${account}:ip:${ip}`, account, ip: `login:ip:${ip}` };
  }

  private static ipProblem(wait: number): ApiProblem {
    return new ApiProblem({
      code: 'too-many-requests',
      detail: 'Too many failed attempts from this address. Try again later.',
      headers: { 'Retry-After': String(wait) },
    });
  }

  /**
   * Read-only probe: throws `429 account-locked` or `429 too-many-requests` (with `Retry-After`) while a counter is
   * full. Counts nothing; a password check must use {@link begin}.
   */
  async assertNotLocked(email: string, client: ClientInfo): Promise<void> {
    const b = this.buckets(email, client);
    const pairWait = await this.throttle.blockedFor(
      b.pair,
      this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT,
    );
    const accountWait = await this.throttle.blockedFor(
      b.account,
      this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES,
    );
    const acctWait = Math.max(pairWait, accountWait);
    if (acctWait > 0) throw authProblem.accountLocked(acctWait);
    const ipWait = await this.throttle.blockedFor(b.ip, this.config.LOGIN_MAX_FAILURES_PER_IP);
    if (ipWait > 0) throw LoginThrottle.ipProblem(ipWait);
  }

  /**
   * Reserves one attempt in the three counters, atomically, before the password is verified. Throws `429` while a
   * counter is full (nothing is counted then). Until it is settled, the attempt counts as a failure: an error between
   * here and the verdict fails closed.
   */
  async begin(email: string, client: ClientInfo): Promise<LoginAttempt> {
    const b = this.buckets(email, client);
    const reserved = await this.throttle.attempt([
      { bucket: b.pair, max: this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT },
      { bucket: b.account, max: this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES },
      { bucket: b.ip, max: this.config.LOGIN_MAX_FAILURES_PER_IP },
    ]);
    if (!reserved.ok) {
      if (reserved.index < 2) throw authProblem.accountLocked(reserved.wait);
      throw LoginThrottle.ipProblem(reserved.wait);
    }
    const [pair, account] = reserved.counts as [number, number, number];
    let settled = false;
    return {
      failed: async (event = {}) => {
        if (settled) return;
        settled = true;
        const subject = event.subject ?? email;
        if (event.logFailure !== false) {
          await this.securityLog.record({
            eventType: 'login_failed',
            subject,
            tenantId: event.tenantId,
            client,
          });
        }
        if (pair === this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT) {
          await this.securityLog.record({
            eventType: 'account_locked',
            subject,
            tenantId: event.tenantId,
            client,
            detail: { failures: pair, scope: 'address' },
          });
        }
        if (account === this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES) {
          await this.securityLog.record({
            eventType: 'account_locked',
            subject,
            tenantId: event.tenantId,
            client,
            detail: { failures: account, scope: 'all_addresses' },
          });
        }
      },
      succeeded: async () => {
        if (settled) return;
        settled = true;
        await reserved.refund([b.account, b.ip]);
        await this.throttle.reset(b.pair);
      },
    };
  }

  /** A completed password reset: the old password is gone, so every counter of the account is cleared. */
  async clearAccount(email: string): Promise<void> {
    await this.throttle.resetTree(`login:acct:${bucketKey(email)}`);
  }
}
