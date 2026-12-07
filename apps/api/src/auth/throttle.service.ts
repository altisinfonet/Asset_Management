import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';

/** Hash used in bucket names, so the throttle table never holds an email address. */
export const bucketKey = (value: string): string =>
  createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 32);

/**
 * Events are counted in one-second slots (`window_start` is the slot's start): a burst within one second is one
 * row, and the sliding count below is exact to the second.
 */
export const THROTTLE_SLOT_MS = 1_000;

export interface ThrottleSlot {
  /** Start of the slot, epoch milliseconds. */
  start: number;
  hits: number;
}

/**
 * The sliding rule (AT-009, ED-68 amendment 2026-12-07), as a pure function for the unit tests. A bucket is blocked
 * when its LAST event and the events in the `windowMs` before it number `max` or more; the block ends `windowMs`
 * after that last event. Callers check before they count (a blocked request adds nothing), so the last event is the
 * one that reached the limit and a lock lasts exactly one window from it. No fixed boundaries: `max` events always
 * need to fit in one window, wherever it starts. Returns the seconds left, 0 when not blocked.
 */
export function slidingBlockSeconds(
  slots: readonly ThrottleSlot[],
  now: number,
  windowMs: number,
  max: number,
): number {
  if (slots.length === 0) return 0;
  const last = Math.max(...slots.map((s) => s.start));
  const endsAt = last + windowMs;
  if (endsAt <= now) return 0;
  const count = slots
    .filter((s) => s.start > last - windowMs && s.start <= last)
    .reduce((sum, s) => sum + s.hits, 0);
  return count >= max ? Math.max(1, Math.ceil((endsAt - now) / 1000)) : 0;
}

/**
 * Sliding counters in `identity.auth_throttle` (M1-AUTH-02; sliding since AT-009, ED-68 amendment). The backlog names
 * Redis; there is no Redis in the stack, so the counters live in PostgreSQL behind this one service and Redis can
 * replace it without touching callers. Used for failed sign-ins (per account and address, per account from every
 * address, per address: `LoginThrottle`), MFA attempts, password-reset requests, invitation lookups, the phone's
 * token endpoint and scan-resolve misses. The window is `AUTH_THROTTLE_WINDOW_MINUTES`: `max` events inside any
 * window of that length block the bucket until one window after the last of them ({@link slidingBlockSeconds}).
 * The table is unchanged since migration 0010: a row is a one-second slot of a bucket (`window_start`).
 *
 * Every call is its own short transaction on the sign-in pool (role `app_identity`, M4-DB-01, ED-61). A caller
 * that holds a tenant transaction (a keyed stocktake scan, M3-STK-01) borrows a connection of that OTHER pool for
 * the moment of the call, so many parallel scans can never exhaust one pool by waiting on themselves.
 */
@Injectable()
export class ThrottleService {
  private readonly windowMs: number;

  constructor(
    private readonly identity: IdentityDb,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.windowMs = config.AUTH_THROTTLE_WINDOW_MINUTES * 60_000;
  }

  private slot(now: number): Date {
    return new Date(Math.floor(now / THROTTLE_SLOT_MS) * THROTTLE_SLOT_MS);
  }

  /** Seconds until the bucket may be used again, or 0 when it is not blocked. */
  async blockedFor(bucket: string, max: number): Promise<number> {
    const now = Date.now();
    // The last event lies within one window of now (or nothing blocks), and what counts lies within a window of it.
    const since = new Date(now - 2 * this.windowMs);
    const rows = await this.identity.tx(
      (trx) =>
        trx.$queryRaw<Array<{ window_start: Date; hits: number }>>`
        select window_start, hits from identity.auth_throttle
        where bucket = ${bucket} and window_start > ${since}`,
    );
    return slidingBlockSeconds(
      rows.map((r) => ({ start: r.window_start.getTime(), hits: r.hits })),
      now,
      this.windowMs,
      max,
    );
  }

  /** Counts one event (a failure, a request); returns how many the bucket holds in the window up to now. */
  async hit(bucket: string): Promise<number> {
    const now = Date.now();
    const start = this.slot(now);
    const since = new Date(start.getTime() - this.windowMs);
    const rows = await this.identity.tx(async (trx) => {
      await trx.$executeRaw`
        insert into identity.auth_throttle (bucket, window_start, hits) values (${bucket}, ${start}, 1)
        on conflict (bucket, window_start) do update set hits = identity.auth_throttle.hits + 1`;
      const counted = await trx.$queryRaw<Array<{ hits: number }>>`
        select coalesce(sum(hits), 0)::int as hits from identity.auth_throttle
        where bucket = ${bucket} and window_start > ${since}`;
      // Opportunistic cleanup of long-dead slots (about 1 in 200 writes; a window is at most a day, a read looks back two).
      if (Math.random() < 0.005) {
        await trx.$executeRaw`delete from identity.auth_throttle where window_start < now() - interval '3 days'`;
      }
      return counted;
    });
    return rows[0]?.hits ?? 1;
  }

  /**
   * Clears a bucket and every bucket named `<bucket>:...` under it (a password reset clears an account's counters
   * at every address). Bucket names are hex hashes and fixed prefixes, so they hold no `LIKE` wildcard.
   */
  async resetTree(bucket: string): Promise<void> {
    const below = `${bucket}:%`;
    await this.identity.tx(
      (trx) =>
        trx.$executeRaw`delete from identity.auth_throttle where bucket = ${bucket} or bucket like ${below}`,
    );
  }

  /** Clears a bucket (successful login). */
  async reset(bucket: string): Promise<void> {
    await this.identity.tx(
      (trx) => trx.$executeRaw`delete from identity.auth_throttle where bucket = ${bucket}`,
    );
  }
}
