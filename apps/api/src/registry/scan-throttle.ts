import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type AuthContext, ThrottleService } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ApiProblem } from '../platform/index.js';

/**
 * Enumeration resistance for `GET /v1/scan/resolve` (M2-TAG-01). The `label_code` is 128 random bits
 * and a tag is guessable by design, so a caller who is signed in could still probe codes. Only
 * MISSES count: a caller whose lookups keep failing (`SCAN_RESOLVE_MAX_MISSES` per throttle window,
 * per principal) is answered `429 too-many-requests` with `Retry-After` for the rest of the window,
 * before any lookup happens, so a blocked caller learns nothing more, not even hit versus miss.
 * Hits never count towards the limit (normal scanning is never limited), but once blocked the caller stays blocked until the window ends. Counters live in the shared throttle table, so every API
 * replica applies the same limit. The counters are rows of the sign-in pool (M4-DB-01, ED-61): a call inside a
 * tenant transaction (a keyed stocktake scan) borrows a connection of that other pool for a moment, and a miss
 * counts even when the request then fails.
 */
@Injectable()
export class ScanResolveThrottle {
  private readonly max: number;

  constructor(
    private readonly throttle: ThrottleService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.max = config.SCAN_RESOLVE_MAX_MISSES;
  }

  private bucket(auth: AuthContext): string {
    return createHash('sha256')
      .update(`scan-miss:${auth.tenantId}:${auth.principalId}`)
      .digest('hex')
      .slice(0, 32);
  }

  /** Throws 429 when this caller already used up its misses in the current window. */
  async assertAllowed(auth: AuthContext): Promise<void> {
    const retryAfter = await this.throttle.blockedFor(this.bucket(auth), this.max);
    if (retryAfter > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many codes that do not match an asset. Try again later.',
        headers: { 'Retry-After': String(retryAfter) },
      });
    }
  }

  async recordMiss(auth: AuthContext): Promise<void> {
    await this.throttle.hit(this.bucket(auth));
  }
}
