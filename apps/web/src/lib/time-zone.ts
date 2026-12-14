import {
  DEFAULT_TIME_ZONE,
  TIME_ZONES,
  dayInZone,
  effectiveTimeZone,
  normaliseTimeZone,
  timeZoneLabel,
} from '@assettracker/schemas';
import type { Me } from '@/lib/auth/types';

/**
 * The organisation's clock on the client (ED-84). The organisation has ONE time zone (`Me.tenant.time_zone`): its
 * day is "today" for due dates, overdue, the default dates of forms and the report periods. A person may choose their
 * own zone (`Me.user.timezone`) for how TIMES are shown; `Me.effective_time_zone` is the one the formatters use.
 * Dates without a time (`YYYY-MM-DD`) are calendar days and are never shifted.
 *
 * The organisation's zone is kept here (set by the auth provider from `/v1/auth/me`) so the plain helpers
 * (`today()`, `dateAfter()`, ...) need no React context. Before sign-in it is unknown and the helpers fall back to
 * what they did before 0.6.9 (the browser's day, or UTC for the helpers that mirrored the server's UTC day).
 */

let organisationZone: string | null = null;

/** Set by the auth provider (`null` when signed out). */
export function setOrganisationTimeZone(zone: string | null | undefined): void {
  organisationZone = normaliseTimeZone(zone ?? null);
}

/** The organisation's zone, or null while it is not known (signed out). */
export function organisationTimeZone(): string | null {
  return organisationZone;
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * Today as `YYYY-MM-DD` in the organisation's zone. Without a known zone: the browser's day (`'local'`) or the UTC
 * day (`'utc'`).
 */
export function organisationToday(
  now: Date = new Date(),
  fallback: 'local' | 'utc' = 'local',
): string {
  if (organisationZone) return dayInZone(organisationZone, now);
  return fallback === 'utc' ? now.toISOString().slice(0, 10) : localDay(now);
}

/** The zones of a person's session: the organisation's, their own (null = the organisation's) and the effective one. */
export function sessionZones(me: Pick<Me, 'tenant' | 'user' | 'effective_time_zone'> | undefined) {
  const organisation = normaliseTimeZone(me?.tenant.time_zone) ?? DEFAULT_TIME_ZONE;
  const personal = normaliseTimeZone(me?.user.timezone ?? null);
  const effective =
    normaliseTimeZone(me?.effective_time_zone) ?? effectiveTimeZone(personal, organisation);
  return { organisation, personal, effective };
}

/** The options of a time zone select: `(UTC+05:30) Asia/Kolkata`, in the order of the list. */
export function timeZoneOptions(at: Date = new Date()): Array<{ value: string; label: string }> {
  return TIME_ZONES.map((zone) => ({ value: zone, label: timeZoneLabel(zone, at) }));
}

/** The browser's own zone when it is one of the list (under its current name), else null. */
export function browserTimeZone(): string | null {
  try {
    return normaliseTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return null;
  }
}
