import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ENTITLEMENT_SOURCE, type EntitlementSource } from '../control-plane/index.js';
import { IdentityDb } from '../identity/index.js';
import { ApiProblem } from '../platform/index.js';

/** How long an instance keeps an organisation's limit before reading it again (a changed override applies within it). */
export const LIMIT_CACHE_MS = 30_000;
/** One counter row per organisation and minute. */
export const WINDOW_MS = 60_000;

/** What one counted request learned: the limit, what is left of it and when the window ends. */
export interface RateLimitState {
  limit: number;
  remaining: number;
  /** Whole seconds until the window ends (at least 1). */
  resetSeconds: number;
  /** The request is over the limit and is refused. */
  exceeded: boolean;
}

/** The state after the `hits`-th request of a window that ends in `resetMs` (pure, for the unit tests). */
export function rateLimitState(limit: number, hits: number, resetMs: number): RateLimitState {
  return {
    limit,
    remaining: Math.max(0, limit - hits),
    resetSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
    exceeded: hits > limit,
  };
}

/** The IETF draft's `RateLimit-*` fields (draft-ietf-httpapi-ratelimit-headers, the separate-fields form). */
export function rateLimitHeaders(state: RateLimitState): Record<string, string> {
  return {
    'RateLimit-Limit': String(state.limit),
    'RateLimit-Remaining': String(state.remaining),
    'RateLimit-Reset': String(state.resetSeconds),
  };
}

/** `429 too-many-requests` (RFC 9457) with `Retry-After` and the `RateLimit-*` fields. */
export function rateLimitProblem(state: RateLimitState): ApiProblem {
  return new ApiProblem({
    code: 'too-many-requests',
    detail: `This organisation's API keys may make ${state.limit} requests a minute together. Try again in ${state.resetSeconds} s.`,
    headers: { ...rateLimitHeaders(state), 'Retry-After': String(state.resetSeconds) },
  });
}

/**
 * Per-organisation API rate limit (M5-API-02, ED-75). A fixed one-minute window per organisation, counted in
 * `identity.api_request_window` (UNLOGGED) on the sign-in pool: one `insert ... on conflict do update ... returning`
 * per counted request, so several api instances behind a load balancer share one exact count (the row lock
 * orders concurrent increments; no request is lost or counted twice). The window is the database's minute
 * (`date_trunc('minute', now())`), so instance clocks do not matter. There is no Redis in the stack; this service
 * is the only place that knows where the counters live.
 *
 * The limit is the organisation's override (`identity.tenant_api_limit`, set with `cli tenant:api-limit`; null =
 * unlimited), else its plan's rate (M6, ED-77: Free 60, Starter 120, Pro and Enterprise 600; an organisation without a
 * plan row, Beta, has none), else RATE_LIMIT_PER_MINUTE (0 = unlimited), cached per instance for
 * {@link LIMIT_CACHE_MS}. An unlimited organisation costs no counter write at all.
 */
@Injectable()
export class RateLimitService {
  private readonly limits = new Map<string, { limit: number | null; until: number }>();

  constructor(
    private readonly identity: IdentityDb,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ENTITLEMENT_SOURCE) private readonly plans: EntitlementSource,
  ) {}

  /** Forget the cached limit (the organisation's plan changed on this instance). */
  forget(tenantId: string): void {
    this.limits.delete(tenantId);
  }

  /** Requests per minute for the organisation, null = not limited. */
  async limitFor(tenantId: string): Promise<number | null> {
    const now = Date.now();
    const cached = this.limits.get(tenantId);
    if (cached && cached.until > now) return cached.limit;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ requests_per_minute: number | null }>>`
          select requests_per_minute from identity.tenant_api_limit where tenant_id = ${tenantId}::uuid`,
    );
    let limit: number | null;
    if (rows.length > 0) {
      limit = rows[0]!.requests_per_minute ?? null;
    } else {
      const plan = await this.plans.entitlementsFor(tenantId);
      limit =
        plan.hasPlanRow && plan.apiRequestsPerMinute !== null
          ? plan.apiRequestsPerMinute
          : this.config.RATE_LIMIT_PER_MINUTE > 0
            ? this.config.RATE_LIMIT_PER_MINUTE
            : null;
    }
    // a handful of organisations per instance; dropped entries are simply read again
    if (this.limits.size > 10_000) this.limits.clear();
    this.limits.set(tenantId, { limit, until: now + LIMIT_CACHE_MS });
    return limit;
  }

  /** Counts one request of the organisation; null when it is not limited (nothing counted). */
  async hit(tenantId: string): Promise<RateLimitState | null> {
    const limit = await this.limitFor(tenantId);
    if (limit === null) return null;
    const rows = await this.identity.tx(async (itx) => {
      const counted = await itx.$queryRaw<Array<{ hits: number; reset_ms: number }>>`
        insert into identity.api_request_window as w (tenant_id, window_start, hits)
        values (${tenantId}::uuid, date_trunc('minute', now()), 1)
        on conflict (tenant_id, window_start) do update set hits = w.hits + 1
        returning w.hits,
                  (extract(epoch from (w.window_start + interval '1 minute' - clock_timestamp())) * 1000)::float8
                    as reset_ms`;
      // Opportunistic clean-up of finished windows (about 1 in 500 counted requests).
      if (Math.random() < 0.002) {
        await itx.$executeRaw`
          delete from identity.api_request_window where window_start < now() - interval '5 minutes'`;
      }
      return counted;
    });
    const row = rows[0];
    return rateLimitState(limit, row?.hits ?? 1, row?.reset_ms ?? WINDOW_MS);
  }
}
