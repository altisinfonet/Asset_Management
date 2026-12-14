import { DEFAULT_TIME_ZONE, dayInZone, hourInZone, startOfDayInZone } from '@assettracker/schemas';
import { Prisma } from '../generated/prisma/client.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { Tx } from './tenant-tx.js';

/**
 * The organisation's clock (ED-84). An organisation has ONE time zone (`app.tenant.time_zone`); its day ("today",
 * overdue, due today, the days of reports and filters) and the hour of its daily mails follow it. Stored instants
 * stay UTC; dates without a time are the organisation's calendar days.
 *
 * In SQL, {@link TENANT_TODAY} is the organisation's day (`app.tenant_today()`, migration 0740) and
 * {@link TENANT_ZONE} its zone, for `ts at time zone ...`; both are sub-selects, evaluated once per statement. In
 * TypeScript, {@link tenantTimeZone} and {@link tenantToday} read the same row inside the tenant transaction.
 */

/** The organisation's calendar day in SQL (a `date`). Use in place of `(now() at time zone 'UTC')::date`. */
export const TENANT_TODAY = Prisma.sql`(select app.tenant_today())`;

/** The organisation's time zone in SQL (a `text`), for `ts at time zone ${TENANT_ZONE}`. */
export const TENANT_ZONE = Prisma.sql`(select app.tenant_time_zone())`;

/** In SQL: the organisation's calendar day of the timestamp expression `ts` (a `date`). */
export const tenantDayOf = (ts: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`((${ts}) at time zone ${TENANT_ZONE})::date`;

/**
 * In SQL: the instant (a `timestamptz`) at which the organisation's day `day` (`YYYY-MM-DD`, a parameter) begins, so
 * `ts >= ${dayStartSql(from)} and ts < ${dayStartSql(to, 1)}` selects the days `from` to `to` of the organisation.
 */
export const dayStartSql = (day: string, plusDays = 0): Prisma.Sql =>
  Prisma.sql`((${day}::date + ${plusDays}::int)::timestamp at time zone ${TENANT_ZONE})`;

/** The hour of the organisation's day at which the daily jobs send their mails (08:00 local). */
export const DAILY_LOCAL_HOUR = 8;

/** The time zone of the organisation of the transaction (RLS: only its own row is visible). */
export async function tenantTimeZone(tx: Tx): Promise<string> {
  const [row] = await tx.$queryRaw<Array<{ zone: string | null }>>`
    select app.tenant_time_zone() as zone`;
  return row?.zone ?? DEFAULT_TIME_ZONE;
}

/** The organisation's calendar day (`YYYY-MM-DD`) at `now`. */
export async function tenantToday(tx: Tx, now: Date = new Date()): Promise<string> {
  return dayInZone(await tenantTimeZone(tx), now);
}

/** `YYYY-MM-DD` plus `n` days (calendar arithmetic, no zone involved). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The instant at which the organisation's day `day` begins (for "from day X" filters on timestamps). */
export function dayStart(zone: string, day: string): Date {
  return startOfDayInZone(zone, day);
}

/** The run a daily job may do now: the organisation's day it is for. */
export interface DailyRun {
  /** The organisation's day (`YYYY-MM-DD`). */
  today: string;
  zone: string;
}

/**
 * The gate of a daily job that sends mails (ED-84): the job is enqueued every hour for every organisation, and runs
 * its work only once per LOCAL day, from {@link DAILY_LOCAL_HOUR} on. Returns the day to run for, or `null` (too
 * early in the organisation's day, or this day's run already happened). The ledger row (`app.daily_job_run`, unique
 * per organisation, job and day) is written in the caller's transaction: it commits with the work or not at all, so
 * a failed run is retried at the next hour and two schedulers or a retry never send twice.
 */
export async function claimDailyRun(
  tx: Tx,
  job: string,
  now: Date = new Date(),
  hour: number = DAILY_LOCAL_HOUR,
): Promise<DailyRun | null> {
  const zone = await tenantTimeZone(tx);
  if (hourInZone(zone, now) < hour) return null;
  const today = dayInZone(zone, now);
  const inserted = await tx.$queryRaw<Array<{ id: string }>>`
    insert into app.daily_job_run (id, tenant_id, job, local_date)
    values (${uuidv7()}::uuid, nullif(current_setting('app.tenant_id', true), '')::uuid,
            ${job}, ${today}::date)
    on conflict (tenant_id, job, local_date) do nothing
    returning id`;
  return inserted.length > 0 ? { today, zone } : null;
}

/**
 * The organisation's day if `day` (`YYYY-MM-DD`) lies before it, else `null`: for "must not be in the past" checks of
 * due dates. One day of slack: the person's own zone (or the device's) may be a day behind the organisation's.
 */
export async function pastDay(
  tx: Tx,
  day: string | undefined | null,
  now: Date = new Date(),
): Promise<{ today: string; zone: string } | null> {
  if (!day) return null;
  const zone = await tenantTimeZone(tx);
  const today = dayInZone(zone, now);
  return day < addDays(today, -1) ? { today, zone } : null;
}

/** The message of a due date in the past: `must not be in the past (today is 2026-12-11 in Asia/Kolkata)`. */
export const inThePastMessage = (past: { today: string; zone: string }): string =>
  `must not be in the past (today is ${past.today} in ${past.zone})`;
