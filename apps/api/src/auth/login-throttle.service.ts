import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ApiProblem } from '../platform/index.js';
import type { ClientInfo } from './auth-context.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { bucketKey, ThrottleService } from './throttle.service.js';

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

  /** Throws `429 account-locked` or `429 too-many-requests` (with `Retry-After`) while a counter is full. */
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
    if (ipWait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many failed attempts from this address. Try again later.',
        headers: { 'Retry-After': String(ipWait) },
      });
    }
  }

  /**
   * Counts one failed password. `logFailure: false` when the caller writes its own failure event (re-authentication
   * has none today); the `account_locked` events are always written.
   */
  async recordFailure(
    email: string,
    client: ClientInfo,
    event: { subject?: string; tenantId?: string; logFailure?: boolean } = {},
  ): Promise<void> {
    const b = this.buckets(email, client);
    const pair = await this.throttle.hit(b.pair);
    const account = await this.throttle.hit(b.account);
    await this.throttle.hit(b.ip);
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
  }

  /** A completed password reset: the old password is gone, so every counter of the account is cleared. */
  async clearAccount(email: string): Promise<void> {
    await this.throttle.resetTree(`login:acct:${bucketKey(email)}`);
  }

  /** A correct password: clears the counter of this account at this address (see the class comment). */
  async recordSuccess(email: string, client: ClientInfo): Promise<void> {
    await this.throttle.reset(this.buckets(email, client).pair);
  }
}
