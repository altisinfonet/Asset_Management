import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config/env.js';
import type { ClientInfo } from './auth-context.js';
import { LoginThrottle } from './login-throttle.service.js';
import type { SecurityLogService } from './security-log.service.js';
import {
  slidingBlockSeconds,
  THROTTLE_SLOT_MS,
  type ThrottleService,
  type ThrottleSlot,
} from './throttle.service.js';

const MIN = 60_000;
const W = 15 * MIN;

describe('slidingBlockSeconds (AT-009)', () => {
  const at = (start: number, hits = 1): ThrottleSlot => ({ start, hits });

  it('is not blocked below the limit or with no events', () => {
    expect(slidingBlockSeconds([], 0, W, 5)).toBe(0);
    expect(slidingBlockSeconds([at(0, 4)], 1_000, W, 5)).toBe(0);
  });

  it('blocks at the limit until one window after the LAST event', () => {
    const slots = [at(0), at(2 * MIN), at(4 * MIN), at(6 * MIN), at(10 * MIN)];
    // 5 events inside 15 minutes: blocked, and the lock ends at 10 + 15 = 25 minutes
    expect(slidingBlockSeconds(slots, 10 * MIN, W, 5)).toBe(15 * 60);
    expect(slidingBlockSeconds(slots, 24 * MIN, W, 5)).toBe(60);
    expect(slidingBlockSeconds(slots, 25 * MIN - 1, W, 5)).toBe(1);
    expect(slidingBlockSeconds(slots, 25 * MIN, W, 5)).toBe(0);
  });

  it('has no window boundary: 5 events across a quarter-hour mark still block', () => {
    // fixed windows of 15 minutes would split these 3 + 2 and let them through
    const slots = [at(13 * MIN), at(14 * MIN), at(14 * MIN + 30_000), at(15 * MIN), at(16 * MIN)];
    expect(slidingBlockSeconds(slots, 16 * MIN, W, 5)).toBe(15 * 60);
  });

  it('forgets events older than one window before the last', () => {
    const slots = [at(0, 4), at(16 * MIN)];
    expect(slidingBlockSeconds(slots, 16 * MIN, W, 5)).toBe(0);
    // ...but counts them while they are inside it
    expect(slidingBlockSeconds([at(0, 4), at(14 * MIN)], 14 * MIN, W, 5)).toBe(15 * 60);
  });
});

/** The ThrottleService contract in memory, on the same pure rule and the (fake) clock. */
class MemoryThrottle {
  readonly rows = new Map<string, ThrottleSlot[]>();
  async blockedFor(bucket: string, max: number) {
    return slidingBlockSeconds(this.rows.get(bucket) ?? [], Date.now(), W, max);
  }
  async hit(bucket: string) {
    const start = Math.floor(Date.now() / THROTTLE_SLOT_MS) * THROTTLE_SLOT_MS;
    const list = this.rows.get(bucket) ?? [];
    const slot = list.find((s) => s.start === start);
    if (slot) slot.hits += 1;
    else list.push({ start, hits: 1 });
    this.rows.set(bucket, list);
    return list.filter((s) => s.start > start - W).reduce((n, s) => n + s.hits, 0);
  }
  private hitNow(bucket: string) {
    const start = Math.floor(Date.now() / THROTTLE_SLOT_MS) * THROTTLE_SLOT_MS;
    const list = this.rows.get(bucket) ?? [];
    const slot = list.find((s) => s.start === start);
    if (slot) slot.hits += 1;
    else list.push({ start, hits: 1 });
    this.rows.set(bucket, list);
    return list.filter((s) => s.start > start - W).reduce((n, s) => n + s.hits, 0);
  }
  /** ThrottleService.attempt in memory: check every limit, then count in every bucket (one step). */
  async attempt(limits: Array<{ bucket: string; max: number }>) {
    // synchronous between the check and the count, like the transaction under the bucket locks
    for (const [index, l] of limits.entries()) {
      const wait = slidingBlockSeconds(this.rows.get(l.bucket) ?? [], Date.now(), W, l.max);
      if (wait > 0) return { ok: false as const, wait, index };
    }
    const counts: number[] = limits.map((l) => this.hitNow(l.bucket));
    const start = Math.floor(Date.now() / THROTTLE_SLOT_MS) * THROTTLE_SLOT_MS;
    return {
      ok: true as const,
      counts,
      refund: async (only?: readonly string[]) => {
        for (const l of limits) {
          if (only && !only.includes(l.bucket)) continue;
          const slot = this.rows.get(l.bucket)?.find((s) => s.start === start);
          if (slot) slot.hits -= 1;
        }
      },
    };
  }
  async reset(bucket: string) {
    this.rows.delete(bucket);
  }
  async resetTree(bucket: string) {
    for (const key of [...this.rows.keys()]) {
      if (key === bucket || key.startsWith(`${bucket}:`)) this.rows.delete(key);
    }
  }
}

describe('LoginThrottle: per account and address, an account-wide cap, per address (AT-009)', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://u:p@localhost:5432/d',
    IDENTITY_DATABASE_URL: 'postgres://u:p@localhost:5432/d',
  });
  let store: MemoryThrottle;
  let events: Array<{ eventType: string; detail?: unknown; client?: ClientInfo | null }>;
  let lt: LoginThrottle;
  const from = (ip: string): ClientInfo => ({ ip, userAgent: 'test' }) as ClientInfo;
  const owner = from('198.51.100.1');
  const attacker = from('203.0.113.66');
  const email = 'victim@example.org';

  const status = async (client: ClientInfo) => {
    try {
      await lt.assertNotLocked(email, client);
      return 'open';
    } catch (err) {
      const e = err as { problem?: { code?: string }; getResponse?: () => { code?: string } };
      return (e.getResponse?.() ?? e.problem)?.code ?? 'error';
    }
  };
  const fail = async (client: ClientInfo, times: number) => {
    for (let i = 0; i < times; i++) {
      await (await lt.begin(email, client)).failed();
      vi.advanceTimersByTime(1_000);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
    store = new MemoryThrottle();
    events = [];
    const log = {
      record: async (e: { eventType: string; detail?: unknown; client?: ClientInfo | null }) => {
        events.push(e);
      },
    } as unknown as SecurityLogService;
    lt = new LoginThrottle(store as unknown as ThrottleService, log, config);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('has the documented defaults: 5 per account and address, 50 per account, 30 per address, 15 minutes', () => {
    expect(config.LOGIN_MAX_FAILURES_PER_ACCOUNT).toBe(5);
    expect(config.LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES).toBe(50);
    expect(config.LOGIN_MAX_FAILURES_PER_IP).toBe(30);
    expect(config.AUTH_THROTTLE_WINDOW_MINUTES).toBe(15);
  });

  it("an attacker's address locks only itself: the owner's address can still sign in", async () => {
    await fail(attacker, 5);
    expect(await status(attacker)).toBe('account-locked');
    expect(await status(owner)).toBe('open');
    expect(events.filter((e) => e.eventType === 'login_failed')).toHaveLength(5);
    expect(events.filter((e) => e.eventType === 'account_locked')).toEqual([
      expect.objectContaining({ detail: { failures: 5, scope: 'address' } }),
    ]);
  });

  it('the lock ends 15 minutes after the last failure, not at a window boundary', async () => {
    await fail(attacker, 4);
    vi.advanceTimersByTime(10 * MIN);
    await fail(attacker, 1); // the 5th, ~10 minutes after the first
    expect(await status(attacker)).toBe('account-locked');
    vi.advanceTimersByTime(14 * MIN);
    expect(await status(attacker)).toBe('account-locked');
    vi.advanceTimersByTime(1 * MIN);
    expect(await status(attacker)).toBe('open');
  });

  it('the account-wide cap still locks every address, the owner included', async () => {
    // 9 addresses x 5 + 4 = 49 failures (each address locks itself at its 5th): the owner is still open
    for (let n = 0; n < 9; n++) await fail(from(`203.0.113.${n + 1}`), 5);
    await fail(from('203.0.113.10'), 4);
    expect(await status(owner)).toBe('open');
    // the 50th, from yet another address, locks the account everywhere
    await fail(from('203.0.113.10'), 1);
    expect(await status(owner)).toBe('account-locked');
    expect(await status(from('192.0.2.200'))).toBe('account-locked');
    expect(events.filter((e) => e.eventType === 'account_locked').at(-1)).toEqual(
      expect.objectContaining({ detail: { failures: 50, scope: 'all_addresses' } }),
    );
    // and ends 15 minutes after that last failure
    vi.advanceTimersByTime(15 * MIN);
    expect(await status(owner)).toBe('open');
  });

  it('a correct password clears only its own address; a password reset clears the account everywhere', async () => {
    await fail(attacker, 4);
    await fail(owner, 4);
    await (await lt.begin(email, owner)).succeeded();
    await fail(owner, 4);
    expect(await status(owner)).toBe('open');
    await fail(attacker, 1);
    expect(await status(attacker)).toBe('account-locked');
    await lt.clearAccount(email);
    expect(await status(attacker)).toBe('open');
    expect([...store.rows.keys()].filter((k) => k.startsWith('login:acct:'))).toEqual([]);
  });

  it('an attempt counts before it is settled: a burst cannot get more than the limit evaluated (review 2026-12-16, M1)', async () => {
    const begun = await Promise.allSettled(
      Array.from({ length: 20 }, () => lt.begin(email, attacker)),
    );
    expect(begun.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect(await status(attacker)).toBe('account-locked');
    // ...and a success hands its attempt back to the account-wide and address counters
    const owners = await lt.begin(email, owner);
    await owners.succeeded();
    const hits = (key: string) => (store.rows.get(key) ?? []).reduce((n, s) => n + s.hits, 0);
    expect(hits(`login:ip:${owner.ip}`)).toBe(0);
  });

  it('30 failures from one address over any accounts give too-many-requests', async () => {
    for (let i = 0; i < 30; i++) {
      const other = `person-${i}@example.org`;
      await (await lt.begin(other, attacker)).failed();
    }
    expect(await status(attacker)).toBe('too-many-requests');
    expect(await status(owner)).toBe('open');
  });
});
