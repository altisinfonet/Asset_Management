/**
 * An organisation over its plan's file storage (ED-81, amended 2026-12-10): it moved to a smaller plan, its contract
 * lapsed or an agreed quota was lowered. Nothing is deleted and only new uploads are refused; from the day it went
 * over, the Administrators are reminded once and then monthly while it stays over. (The clean-up after 12 months over
 * the limit, with warnings at 30 and 7 days, is `storage-cleanup/` (M6-TOPS-05, ED-94), switched off by default.)
 */

export interface StorageOverState {
  /** The plan's storage quota in bytes; null = unlimited. */
  limitBytes: number | null;
  /** The counted bytes of the organisation's stored files. */
  usedBytes: number;
  /** When it went over (the usage row); null = it was not over at the last check. */
  since: Date | null;
  /** When the Administrators were last reminded; null = never in this period. */
  remindedAt: Date | null;
  now: Date;
}

export type StorageOverDecision =
  /** Not over, and was not before: nothing to do. */
  | { kind: 'none' }
  /** Over for the first time (or again after being back under): record the date and remind. */
  | { kind: 'started' }
  /** Still over and the last reminder is a month old (or was never sent): remind. */
  | { kind: 'remind' }
  /** Still over, reminded this month: nothing to do. */
  | { kind: 'waiting' }
  /** Back at or under the limit (or the limit is gone): end the period. */
  | { kind: 'cleared' };

/** The same day of the next month (UTC), the end of the "at most one reminder a month" window. */
export function nextReminderAt(from: Date): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  // 31 January + 1 month is 28 February, never 3 March
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** Pure: what the daily check does about the storage of one organisation. */
export function decideStorageOver(s: StorageOverState): StorageOverDecision {
  const over = s.limitBytes !== null && s.usedBytes > s.limitBytes;
  if (!over)
    return s.since !== null || s.remindedAt !== null ? { kind: 'cleared' } : { kind: 'none' };
  if (s.since === null) return { kind: 'started' };
  if (s.remindedAt === null || nextReminderAt(s.remindedAt).getTime() <= s.now.getTime())
    return { kind: 'remind' };
  return { kind: 'waiting' };
}
