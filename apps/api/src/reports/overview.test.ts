import { describe, expect, it } from 'vitest';
import { ApiProblem } from '../platform/index.js';
import {
  CARDS,
  CARD_KEYS,
  SERIES,
  SERIES_KEYS,
  addDays,
  autoInterval,
  overviewBuckets,
  overviewQuerySchema,
  resolvePeriod,
  truncDate,
} from './overview.js';

const problemOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as ApiProblem;
  }
  throw new Error('expected a problem');
};

describe('reports overview: periods and buckets (UTC)', () => {
  it('defaults to the last 30 days, today included, compared with the 30 days before', () => {
    const p = resolvePeriod({}, '2026-12-08');
    expect(p).toMatchObject({
      from: '2026-11-09',
      to: '2026-12-08',
      days: 30,
      previousFrom: '2026-10-10',
      previousTo: '2026-11-08',
      interval: 'day',
    });
    expect(p.buckets).toHaveLength(30);
    expect(p.at).toEqual({
      previousStart: '2026-10-10T00:00:00.000Z',
      start: '2026-11-09T00:00:00.000Z',
      end: '2026-12-09T00:00:00.000Z',
    });
  });

  it('picks days up to 31 days, weeks up to 186 days, months beyond', () => {
    expect(autoInterval(1)).toBe('day');
    expect(autoInterval(31)).toBe('day');
    expect(autoInterval(32)).toBe('week');
    expect(autoInterval(186)).toBe('week');
    expect(autoInterval(187)).toBe('month');
    expect(resolvePeriod({ from: '2025-12-09', to: '2026-12-08' }, '2026-12-08').interval).toBe(
      'month',
    );
  });

  it('starts weeks on Monday and months on the 1st, cutting the first and last bucket to the period', () => {
    // 2026-12-02 is a Wednesday
    expect(truncDate('2026-12-02', 'week')).toBe('2026-11-30');
    expect(truncDate('2026-11-30', 'week')).toBe('2026-11-30');
    expect(truncDate('2026-12-06', 'week')).toBe('2026-11-30');
    expect(truncDate('2026-12-31', 'month')).toBe('2026-12-01');
    expect(overviewBuckets('2026-12-02', '2026-12-16', 'week')).toEqual([
      { key: '2026-11-30', start: '2026-12-02', end: '2026-12-06' },
      { key: '2026-12-07', start: '2026-12-07', end: '2026-12-13' },
      { key: '2026-12-14', start: '2026-12-14', end: '2026-12-16' },
    ]);
    expect(overviewBuckets('2026-01-31', '2026-03-01', 'month')).toEqual([
      { key: '2026-01-01', start: '2026-01-31', end: '2026-01-31' },
      { key: '2026-02-01', start: '2026-02-01', end: '2026-02-28' },
      { key: '2026-03-01', start: '2026-03-01', end: '2026-03-01' },
    ]);
  });

  it("starts weeks on the organisation's first day of the week (ED-86)", () => {
    expect(truncDate('2026-12-02', 'week', 7)).toBe('2026-11-29');
    expect(truncDate('2026-11-29', 'week', 7)).toBe('2026-11-29');
    expect(truncDate('2026-12-02', 'week', 6)).toBe('2026-11-28');
    expect(overviewBuckets('2026-12-02', '2026-12-16', 'week', 7)).toEqual([
      { key: '2026-11-29', start: '2026-12-02', end: '2026-12-05' },
      { key: '2026-12-06', start: '2026-12-06', end: '2026-12-12' },
      { key: '2026-12-13', start: '2026-12-13', end: '2026-12-16' },
    ]);
    expect(
      resolvePeriod({ from: '2026-09-01', to: '2026-12-08' }, '2026-12-08', 'UTC', 7),
    ).toMatchObject({
      interval: 'week',
      firstDayOfWeek: 7,
    });
  });

  it('covers a leap day and a year boundary by day', () => {
    const b = overviewBuckets('2027-12-30', '2028-03-01', 'day');
    expect(b[0]!.key).toBe('2027-12-30');
    expect(b.map((x) => x.key)).toContain('2028-02-29');
    expect(b.at(-1)!.key).toBe('2028-03-01');
    expect(b).toHaveLength(63);
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('allows 12 months by day (366 buckets) and refuses more than 400 buckets', () => {
    expect(
      resolvePeriod({ from: '2025-12-08', to: '2026-12-08', interval: 'day' }, '2026-12-08')
        .buckets,
    ).toHaveLength(366);
    const p = problemOf(() =>
      resolvePeriod({ from: '2025-01-01', to: '2026-12-08', interval: 'day' }, '2026-12-08'),
    );
    expect(p.code).toBe('bad-request');
    expect(p.errors?.[0]?.pointer).toBe('query:interval');
  });

  it('refuses a period ending after today, starting after its end, or longer than 731 days', () => {
    expect(
      problemOf(() => resolvePeriod({ to: '2026-12-09' }, '2026-12-08')).errors?.[0],
    ).toMatchObject({ pointer: 'query:to' });
    expect(
      problemOf(() => resolvePeriod({ from: '2026-12-08', to: '2026-12-01' }, '2026-12-08'))
        .errors?.[0],
    ).toMatchObject({ pointer: 'query:from' });
    expect(
      problemOf(() => resolvePeriod({ from: '2024-12-01', to: '2026-12-08' }, '2026-12-08'))
        .errors?.[0],
    ).toMatchObject({ pointer: 'query:from' });
    // one day is a period too
    expect(resolvePeriod({ from: '2026-12-08', to: '2026-12-08' }, '2026-12-08').days).toBe(1);
  });

  it('parses the query: ISO days and the three intervals only', () => {
    expect(overviewQuerySchema.safeParse({ from: '2026-02-30' }).success).toBe(false);
    expect(overviewQuerySchema.safeParse({ interval: 'year' }).success).toBe(false);
    expect(
      overviewQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-31', interval: 'week' })
        .success,
    ).toBe(true);
  });
});

describe('reports overview: what each card and series needs', () => {
  it('gives every card and series its own read permission', () => {
    expect(Object.fromEntries(CARD_KEYS.map((k) => [k, CARDS[k].permission]))).toEqual({
      overdue_returns: 'asset:read',
      licenses_full: 'license:read',
      licenses_expiring: 'license:read',
      warranties_ending: 'asset:read',
      open_repairs: 'repair:read',
      stocktake_missing: 'stocktake:read',
    });
    expect(CARDS.stocktake_missing.kind).toBe('period');
    expect(CARD_KEYS.filter((k) => CARDS[k].kind === 'point_in_time')).toHaveLength(5);
    expect(Object.fromEntries(SERIES_KEYS.map((k) => [k, SERIES[k].permission]))).toEqual({
      checkouts: 'asset:read',
      checkins: 'asset:read',
      new_assets: 'asset:read',
      repairs: 'repair:read',
      people_added: 'person:read',
      people_archived: 'person:read',
      accessories_out: 'accessory:read',
      consumables_out: 'consumable:read',
      consumables_received: 'consumable:read',
      seats_given: 'license:read',
      seats_freed: 'license:read',
    });
  });
});
