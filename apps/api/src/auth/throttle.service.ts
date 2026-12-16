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

/** One counter an attempt is reserved in: the bucket and how many attempts it allows per window. */
export interface ThrottleLimit {
  bucket: string;
  max: number;
}

/** A reserved attempt ({@link ThrottleService.attempt}); a success hands it back with `refund()`. */
export interface ThrottleTicket {
  ok: true;
  /** Per limit, in the order given: the events in its window including this one. */
  counts: number[];
  /** Hands the attempt back (every bucket, or only those named); at most once. */
  refund(only?: readonly string[]): Promise<void>;
}

export type ThrottleAttempt =
  | ThrottleTicket
  /** A full bucket: nothing was counted. `index` is the limit (in the order given) with the longest wait. */
  | { ok: false; wait: number; index: number };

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

  /**
   * Reserves one attempt in every bucket of `limits`, atomically (independent security review 2026-12-16,
   * authentication M1): the buckets are locked for the transaction (`pg_advisory_xact_lock` per bucket name, in a
   * fixed order), checked by the sliding rule, and counted in the same transaction. Parallel requests are therefore
   * serialised per bucket: at most `max` attempts are ever evaluated, where a check followed by a later count let a
   * burst of parallel guesses all through. Nothing is counted when a bucket is full: the answer is the wait of the
   * fullest one (and which). Otherwise the attempt counts as a failure from now on; a success hands it back with
   * {@link ThrottleTicket.refund} (or clears the bucket with {@link reset}).
   */
  async attempt(limits: readonly ThrottleLimit[]): Promise<ThrottleAttempt> {
    const now = Date.now();
    const start = this.slot(now);
    const since = new Date(now - 2 * this.windowMs);
    const countFrom = new Date(start.getTime() - this.windowMs);
    const buckets = [...new Set(limits.map((l) => l.bucket))].sort();
    const result = await this.identity.tx(async (trx) => {
      for (const bucket of buckets) {
        await trx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`throttle:${bucket}`}, 0))`;
      }
      let blocked: { wait: number; index: number } | null = null;
      for (const [index, limit] of limits.entries()) {
        const rows = await trx.$queryRaw<Array<{ window_start: Date; hits: number }>>`
          select window_start, hits from identity.auth_throttle
          where bucket = ${limit.bucket} and window_start > ${since}`;
        const wait = slidingBlockSeconds(
          rows.map((r) => ({ start: r.window_start.getTime(), hits: r.hits })),
          now,
          this.windowMs,
          limit.max,
        );
        if (wait > 0 && (!blocked || wait > blocked.wait)) blocked = { wait, index };
      }
      if (blocked) return { blocked };
      const counts: number[] = [];
      for (const bucket of buckets) {
        await trx.$executeRaw`
          insert into identity.auth_throttle (bucket, window_start, hits) values (${bucket}, ${start}, 1)
          on conflict (bucket, window_start) do update set hits = identity.auth_throttle.hits + 1`;
      }
      for (const limit of limits) {
        const counted = await trx.$queryRaw<Array<{ hits: number }>>`
          select coalesce(sum(hits), 0)::int as hits from identity.auth_throttle
          where bucket = ${limit.bucket} and window_start > ${countFrom}`;
        counts.push(counted[0]?.hits ?? 1);
      }
      return { counts };
    });
    if ('blocked' in result && result.blocked) {
      return { ok: false, wait: result.blocked.wait, index: result.blocked.index };
    }
    const counts = (result as { counts: number[] }).counts;
    let refunded = false;
    return {
      ok: true,
      counts,
      refund: async (only?: readonly string[]) => {
        if (refunded) return;
        refunded = true;
        const which = only ? buckets.filter((b) => only.includes(b)) : buckets;
        if (which.length === 0) return;
        await this.identity.tx(async (trx) => {
          for (const bucket of which) {
            await trx.$executeRaw`
              update identity.auth_throttle set hits = hits - 1
               where bucket = ${bucket} and window_start = ${start} and hits > 0`;
            await trx.$executeRaw`
              delete from identity.auth_throttle
               where bucket = ${bucket} and window_start = ${start} and hits <= 0`;
          }
        });
      },
    };
  }

  /**
   * A short exclusive lease on `bucket` (independent security review 2026-12-16, M4): true when it was free (nobody
   * took it in the last `ttlMs`) and is now taken, false when somebody holds it. Taken and checked under the bucket's
   * transaction lock; released with {@link reset}. A lease left behind by a crash ends by itself after `ttlMs`. For
   * work that spans several transactions and must not run twice at once for one key (the creation of an organisation
   * for one email: the check of the one-Free rule and the daily limit, then the creation).
   */
  async lease(bucket: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    return this.identity.tx(async (trx) => {
      await trx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`throttle:${bucket}`}, 0))`;
      const held = await trx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n from identity.auth_throttle
         where bucket = ${bucket} and window_start > ${new Date(now - ttlMs)}`;
      if ((held[0]?.n ?? 0) > 0) return false;
      await trx.$executeRaw`delete from identity.auth_throttle where bucket = ${bucket}`;
      await trx.$executeRaw`
        insert into identity.auth_throttle (bucket, window_start, hits) values (${bucket}, ${new Date(now)}, 1)`;
      return true;
    });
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
