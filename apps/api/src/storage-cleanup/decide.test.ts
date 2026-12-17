import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  decideCleanup,
  earliestRemovalDay,
  type CleanupState,
} from './decide.js';

/** Over the plan since 2026-01-15: the earliest removal day is 2027-01-15, the first warning 2026-12-16. */
const base: CleanupState = {
  enabled: true,
  invoiced: false,
  legalHold: false,
  limitBytes: 1000,
  usedBytes: 5000,
  overSinceDay: '2026-01-15',
  today: '2026-06-01',
  dueOn: null,
  warned30: false,
  warned7: false,
  exportStatus: null,
  done: false,
  blocked: false,
  hasState: false,
};

describe('storage clean-up decision (M6-TOPS-05, ED-94)', () => {
  it('adds days and months on the calendar (month ends clamp)', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
    expect(earliestRemovalDay('2026-01-15')).toBe('2027-01-15');
  });

  it('switched off: nothing at all, whatever the state', () => {
    expect(decideCleanup({ ...base, enabled: false, today: '2027-06-01' })).toEqual({
      kind: 'off',
    });
  });

  it('not over: nothing, or the reset of an earlier period', () => {
    expect(decideCleanup({ ...base, usedBytes: 1000 })).toEqual({ kind: 'none' });
    expect(decideCleanup({ ...base, usedBytes: 900, hasState: true })).toEqual({ kind: 'reset' });
    expect(decideCleanup({ ...base, limitBytes: null, hasState: true })).toEqual({ kind: 'reset' });
    expect(decideCleanup({ ...base, overSinceDay: null })).toEqual({ kind: 'none' });
  });

  it('invoiced (Enterprise) and legal hold are skipped', () => {
    const late = {
      ...base,
      today: '2027-02-01',
      warned30: true,
      warned7: true,
      dueOn: '2027-01-15',
    };
    expect(decideCleanup({ ...late, invoiced: true })).toEqual({ kind: 'none' });
    expect(decideCleanup({ ...late, legalHold: true })).toEqual({ kind: 'none' });
  });

  it('waits until 30 days before the earliest day, then warns with that day', () => {
    expect(decideCleanup({ ...base, today: '2026-12-15' })).toEqual({
      kind: 'wait',
      earliest: '2027-01-15',
    });
    expect(decideCleanup({ ...base, today: '2026-12-16' })).toEqual({
      kind: 'warn',
      warning: 30,
      dueOn: '2027-01-15',
    });
  });

  it('a missed first warning moves the removal day: never fewer than 30 days', () => {
    expect(decideCleanup({ ...base, today: '2027-03-01' })).toEqual({
      kind: 'warn',
      warning: 30,
      dueOn: '2027-03-31',
    });
  });

  it('the second warning 7 days before, moved back when late', () => {
    const warned = {
      ...base,
      warned30: true,
      dueOn: '2027-01-15',
      exportStatus: 'running' as const,
    };
    expect(decideCleanup({ ...warned, today: '2027-01-07' })).toEqual({ kind: 'none' });
    expect(decideCleanup({ ...warned, today: '2027-01-08' })).toEqual({
      kind: 'warn',
      warning: 7,
      dueOn: '2027-01-15',
    });
    expect(decideCleanup({ ...warned, today: '2027-01-14' })).toEqual({
      kind: 'warn',
      warning: 7,
      dueOn: '2027-01-21',
    });
  });

  it('removes on the day only once the export succeeded; a failed export is restarted', () => {
    const both = { ...base, warned30: true, warned7: true, dueOn: '2027-01-15' };
    expect(decideCleanup({ ...both, today: '2027-01-14', exportStatus: 'succeeded' })).toEqual({
      kind: 'none',
    });
    expect(decideCleanup({ ...both, today: '2027-01-15', exportStatus: 'succeeded' })).toEqual({
      kind: 'remove',
      dueOn: '2027-01-15',
    });
    expect(decideCleanup({ ...both, today: '2027-01-15', exportStatus: 'running' })).toEqual({
      kind: 'none',
    });
    expect(decideCleanup({ ...both, today: '2027-01-15', exportStatus: 'failed' })).toEqual({
      kind: 'export',
      dueOn: '2027-01-15',
    });
    expect(decideCleanup({ ...both, today: '2027-01-10', exportStatus: 'missing' })).toEqual({
      kind: 'export',
      dueOn: '2027-01-15',
    });
  });

  it('done stays done while still over; a blocked clean-up is tried again', () => {
    const finished = {
      ...base,
      today: '2027-02-01',
      warned30: true,
      warned7: true,
      dueOn: '2027-01-15',
      exportStatus: 'succeeded' as const,
      done: true,
    };
    expect(decideCleanup(finished)).toEqual({ kind: 'done' });
    expect(decideCleanup({ ...finished, blocked: true })).toEqual({
      kind: 'remove',
      dueOn: '2027-01-15',
    });
  });
});
