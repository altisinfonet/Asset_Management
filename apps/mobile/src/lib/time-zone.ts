import {
  dayInZone,
  effectiveTimeZone,
  hourInZone,
  intlLocale,
  normaliseTimeZone,
  startOfDayInZone,
  utcOffsetMinutes,
} from '@assettracker/schemas';
import { i18n, t } from '@/i18n';
import { latinDigitsFor } from '@/i18n/translator';

/**
 * The zones the phone reads times in (ED-84), set from `GET /v1/auth/me` by the session:
 *  - the ORGANISATION's zone (`tenant.time_zone`) is its day: "today", due today and overdue, the dates a form
 *    starts with;
 *  - the person's EFFECTIVE zone (`effective_time_zone`: their own, else the organisation's) is how instants are
 *    shown (a check-out at 18:00Z is "23:30" in India).
 * Dates without a time (`YYYY-MM-DD`: a due date, a warranty end) are calendar days and are never shifted.
 *
 * Before the first `/v1/auth/me` (or signed out) nothing is set and the helpers fall back to what the phone did
 * before 0.6.9 (the caller says which: the device's day or UTC), so nothing breaks while the session loads.
 */
let organisation: string | null = null;
let effective: string | null = null;

/** Called by the session with the `Me` it loaded (null when signed out). */
export function setTimeZones(
  me: { tenant?: { time_zone?: string }; effective_time_zone?: string } | null,
): void {
  organisation = normaliseTimeZone(me?.tenant?.time_zone ?? null);
  effective = organisation
    ? effectiveTimeZone(me?.effective_time_zone ?? null, organisation)
    : normaliseTimeZone(me?.effective_time_zone ?? null);
}

/** The organisation's zone, or null before the session loaded it. */
export function organisationZone(): string | null {
  return organisation;
}

/** The zone instants are shown in, or null before the session loaded it. */
export function effectiveZone(): string | null {
  return effective;
}

/** `YYYY-MM-DD` of the phone's own calendar (the fallback before the session knows the organisation). */
function deviceDay(now: Date): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

/**
 * The organisation's "today" (`YYYY-MM-DD`): what the server compares due dates and expiry with. Before the
 * session knows the organisation: the device's day (`fallback: 'device'`) or the UTC day (`'utc'`).
 */
export function organisationToday(
  now: Date = new Date(),
  fallback: 'device' | 'utc' = 'device',
): string {
  if (organisation) return dayInZone(organisation, now);
  return fallback === 'utc' ? now.toISOString().slice(0, 10) : deviceDay(now);
}

/** The calendar day an instant falls on for the person (their effective zone; the device's before the session). */
export function instantDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso.slice(0, 10);
  return effective ? dayInZone(effective, at) : deviceDay(at);
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * `HH:mm` of an instant for the person (their effective zone; the device's before the session): the digits of
 * the person's locale (0.8.0), always on the 24-hour clock the phone has shown since 0.3.
 */
export function instantTime(at: Date | number, zone: string | null = effective): string {
  const d = typeof at === 'number' ? new Date(at) : at;
  try {
    const locale = i18n().locale;
    return latinDigitsFor(
      locale,
      new Intl.DateTimeFormat(intlLocale(locale), {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        ...(zone ? { timeZone: zone } : {}),
      }).format(d),
    );
  } catch {
    // an engine without `hourCycle` or the zone: the arithmetic of 0.6.9
    if (!zone) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const minutes = Math.round(d.getTime() / 60_000) + utcOffsetMinutes(zone, d);
    const inDay = ((minutes % 1440) + 1440) % 1440;
    return `${pad(Math.floor(inDay / 60))}:${pad(inDay % 60)}`;
  }
}

/** A calendar day in the person's format (`18 Dec 2026` in English (India)), never shifted. */
export function dayText(day: string): string {
  const [y, m, d] = day.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return day;
  return i18n().formatDate(day, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** `11 Dec 2026, 23:30` of an instant in `zone` (default: the person's effective zone). */
export function formatDateTime(iso: string | Date, zone: string | null = effective): string {
  const at = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(at.getTime())) return String(iso);
  const day = zone ? dayInZone(zone, at) : deviceDay(at);
  return t('common.dateTime', { date: dayText(day), time: instantTime(at, zone) });
}

/** The hour of the organisation's day (0-23), the device's before the session. */
export function organisationHour(now: Date = new Date()): number {
  return organisation ? hourInZone(organisation, now) : now.getHours();
}

/**
 * An instant inside the organisation's calendar day `day` (its noon), for a form that asks only for a date (the
 * day a repair was reported). Noon UTC before the session knows the organisation.
 */
export function dayToOrganisationInstant(day: string): string {
  if (!organisation) return `${day}T12:00:00.000Z`;
  return new Date(startOfDayInZone(organisation, day).getTime() + 12 * 3_600_000).toISOString();
}
