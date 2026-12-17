/**
 * The storage clean-up after 12 months over the plan (M6-TOPS-05, ED-94; the ED-81 amendment "Storage over the
 * plan"): the pure decision of one daily run for one organisation. Days are the organisation's local calendar days
 * (`YYYY-MM-DD`).
 *
 *  - The earliest removal day is 12 months after the day the organisation went over (`storage_over_since`).
 *  - 30 days before it the first warning goes out (and a full data export is started); the removal day is then fixed
 *    at the later of the earliest day and 30 days after the warning: a warning that went out late moves the day back,
 *    so the 30 days are never shortened.
 *  - 7 days before that day the second warning; again the day moves back if it is late.
 *  - On that day, once both warnings went out and the export finished, the oldest files are removed down to the
 *    limit (never further). When only files that are never removed are left (blocked), it is tried again every day.
 *  - At or under the limit at any time (files deleted, a bigger plan or quota) ends the period: nothing pending
 *    stays, and a later overage starts from zero.
 *  - Invoiced plans (Enterprise: an operator task instead), an organisation under a legal hold, and the switch off
 *    (`STORAGE_CLEANUP_ENABLED`): nothing at all.
 */

export const CLEANUP_AFTER_MONTHS = 12;
export const FIRST_WARNING_DAYS = 30;
export const SECOND_WARNING_DAYS = 7;
/** The export started with the first warning is kept until this many days after the removal day. */
export const EXPORT_KEPT_DAYS_AFTER = 30;

export interface CleanupState {
  enabled: boolean;
  /** Paid by invoice (Enterprise): never cleaned up automatically. */
  invoiced: boolean;
  legalHold: boolean;
  limitBytes: number | null;
  usedBytes: number;
  /** The organisation's local day it went over (from `storage_over_since`); null = not recorded as over. */
  overSinceDay: string | null;
  today: string;
  dueOn: string | null;
  warned30: boolean;
  warned7: boolean;
  /** Status of the export started with the first warning; null = none. */
  exportStatus: 'queued' | 'running' | 'succeeded' | 'failed' | 'missing' | null;
  done: boolean;
  /** The last removal stopped with only files that are never removed left (tried again every day). */
  blocked: boolean;
  /** Any clean-up state recorded (something to clear when the period ends). */
  hasState: boolean;
}

export type CleanupDecision =
  | { kind: 'off' }
  | { kind: 'none' }
  | { kind: 'reset' }
  | { kind: 'wait'; earliest: string }
  | { kind: 'warn'; warning: 30 | 7; dueOn: string }
  | { kind: 'export'; dueOn: string }
  | { kind: 'remove'; dueOn: string }
  | { kind: 'done' };

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` plus `days`. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` plus `months` (31 January + 1 month is 28 or 29 February, never March). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

const later = (a: string, b: string): string => (a >= b ? a : b);

/** The earliest removal day of a period that started on `overSinceDay`. */
export const earliestRemovalDay = (overSinceDay: string): string =>
  addMonths(overSinceDay, CLEANUP_AFTER_MONTHS);

/** Pure: what one daily run does for one organisation. */
export function decideCleanup(s: CleanupState): CleanupDecision {
  if (!s.enabled) return { kind: 'off' };
  const over = s.limitBytes !== null && s.usedBytes > s.limitBytes;
  if (!over || s.overSinceDay === null) return s.hasState ? { kind: 'reset' } : { kind: 'none' };
  if (s.invoiced || s.legalHold) return { kind: 'none' };
  // a finished clean-up stays finished; a blocked one is tried again (a repair closed, a stocktake finished...)
  if (s.done && !s.blocked) return { kind: 'done' };
  const earliest = earliestRemovalDay(s.overSinceDay);
  if (!s.warned30) {
    if (s.today < addDays(earliest, -FIRST_WARNING_DAYS)) return { kind: 'wait', earliest };
    return {
      kind: 'warn',
      warning: 30,
      dueOn: later(earliest, addDays(s.today, FIRST_WARNING_DAYS)),
    };
  }
  const dueOn = s.dueOn ?? earliest;
  if (!s.warned7) {
    if (s.today < addDays(dueOn, -SECOND_WARNING_DAYS)) {
      return s.exportStatus === 'failed' || s.exportStatus === 'missing'
        ? { kind: 'export', dueOn }
        : { kind: 'none' };
    }
    return {
      kind: 'warn',
      warning: 7,
      dueOn: later(dueOn, addDays(s.today, SECOND_WARNING_DAYS)),
    };
  }
  if (s.today < dueOn) {
    return s.exportStatus === 'failed' || s.exportStatus === 'missing'
      ? { kind: 'export', dueOn }
      : { kind: 'none' };
  }
  // the removal refuses to run until the export finished
  if (s.exportStatus !== 'succeeded') {
    return s.exportStatus === 'queued' || s.exportStatus === 'running'
      ? { kind: 'none' }
      : { kind: 'export', dueOn };
  }
  return { kind: 'remove', dueOn };
}
