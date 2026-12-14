import { organisationToday } from '@/lib/time-zone';
import type { License } from './api';

/** A licence whose expiry is this close (days) is shown as "expiring soon". */
export const EXPIRING_SOON_DAYS = 30;

export type ExpiryState = 'none' | 'ok' | 'soon' | 'expired';

const DAY = 86_400_000;

/** Today as `YYYY-MM-DD` in the organisation's time zone (the API's day for expiry, ED-84). */
export const todayUtc = (now: Date = new Date()): string => organisationToday(now, 'utc');

/** Whole days from `today` to `date` (both `YYYY-MM-DD`); negative when it is past. */
export function daysUntil(date: string, today: string = todayUtc()): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
}

/** Where a licence stands with its expiry: none (perpetual), expired, expiring soon, or fine. */
export function expiryState(
  license: Pick<License, 'expiration_date' | 'expired'>,
  today: string = todayUtc(),
): ExpiryState {
  if (!license.expiration_date) return 'none';
  const days = daysUntil(license.expiration_date, today);
  if (license.expired || days < 0) return 'expired';
  return days <= EXPIRING_SOON_DAYS ? 'soon' : 'ok';
}

/**
 * Lead times typed as "60, 30, 7": whole days 0-365, at most five, no repeats, sorted from the
 * longest. `null` when the text is not such a list (an empty text is an empty list: alerts off).
 */
export function parseLeadDays(text: string): number[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const days: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 365 || days.includes(n)) return null;
    days.push(n);
  }
  if (days.length > 5) return null;
  return days.sort((a, b) => b - a);
}

/** "60, 30, 7" for a lead-time list. */
export const formatLeadDays = (days: readonly number[]): string => days.join(', ');

/** The seat request body of the chosen holder: exactly one of `person_id` / `asset_id`. */
export function holderBody(holder: { type: 'person' | 'asset'; id: string }) {
  return holder.type === 'person' ? { person_id: holder.id } : { asset_id: holder.id };
}
