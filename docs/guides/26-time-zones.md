# Time zones

Asset Tracker uses two time zone settings. The **organisation's time zone** decides when a day starts and ends for
everybody: what is "today", when a loan is **Due today** or **Overdue**, and when the reminder emails go out. Your
**own time zone** only decides how clock times are shown to you. This guide explains both, with examples.

- Written for **version 0.6.9** (ED-84).
- The organisation's time zone is changed by an Administrator; everybody can choose their own.
- Why the time zone (and the language) is both in the organisation's settings and in your preferences: guide
  [28](28-language-and-regional-format.md), "Organisation settings or your own preferences?".

## The organisation's time zone

Open **Settings**, **Organisation**, and in the group **Region and time** pick the **Organisation time zone** (labelled
so since 0.8.2; the **i** button next to the group's heading sums up what it decides): type a city or an offset and
choose it from the list,
for example "(UTC+05:30) Asia/Kolkata". Only Administrators can change it, and every change is in the audit log (guide
[17](17-audit-log.md)).

A new organisation starts on the time zone of the browser it was created in. Organisations that existed before 0.6.9
start on **Asia/Kolkata** (India). The set-up guide asks for it too (guide [12](12-set-up-your-organisation.md)).

It decides, the same for everybody in the organisation:

| Where | What follows the organisation's day |
| --- | --- |
| Loans and check-outs | **Due today**, **Overdue**, the loan desk and the overdue badges (guide [4](04-run-a-loaner-day.md)) |
| Dates you enter | "The return date cannot be in the past" is checked against the organisation's today |
| Licences and warranties | **Expires today**, **Expired** and the expiry alerts (guide [14](14-software-licences.md)) |
| Dashboard and Home | Today's numbers and the 12-week trend |
| Reports | Where a day, a week and a month start and end, and the From and To dates (guide [16](16-reports.md)) |
| List exports (CSV, Excel) | Times are written in the organisation's time zone; a CSV time carries its offset, for example `2026-12-14 11:39 +05:30` |
| Reminder emails | Due-soon and overdue loans, ending licences and warranties, the daily summary and plan notices arrive at about **08:00** in this time zone, once a day |

**Example.** A school in India lends a laptop until 14 December. The loan is **Due today** for the whole of 14 December
in India and becomes **Overdue** at midnight between the 14th and the 15th, India time. The reminder arrives at about
08:00 India time.

The reminders are checked every hour: from 08:00 local time the day's emails go out once. If the service was
unavailable at 08:00, they go out later the same day; they are never sent twice.

## Your own time zone

On the web open the user menu (your name, top right), **Preferences**, **Time zone**; on the phone, the **Me**
tab, **Time zone**. The first choice, **Same as the organisation**, follows the organisation's time zone; it is the
default. Choose another zone when you work somewhere else (guide [7](07-people-and-logins.md), "Your own time zone").

Your choice changes, for you only:

- the clock times in the app: an asset's history, when a loan was made or returned, the audit log, your signed-in
  devices;
- the times in emails sent to you (for example when an invitation expires), with the time zone named.

It does **not** change what is "today", **Due today** or **Overdue**, or when the reminder emails go out: those always
follow the organisation, so everybody sees the same overdue list.

**Example.** Your organisation is on Asia/Kolkata. A colleague travelling in New York chooses America/New_York. A laptop
checked out at 21:00 India time is shown as 9:00 PM to you and as 10:30 AM to your colleague: the same moment. A loan
due on 14 December is **Due today** for both of you during 14 December India time, and **Overdue** for both from
midnight India time, even while it is still the 14th in New York.

## What never changes

- **Dates without a time** (a due date, a purchase date, a warranty end) are calendar days. They are shown exactly as
  entered and never move when a time zone changes.
- **Nothing stored changes.** Times are kept in UTC; a time zone only changes how they are read and shown, so you can
  change either setting at any time without changing any data.
- **The full data export** (guide [13](13-export-all-your-data.md)) keeps times in UTC (ending in `Z`), the usual form
  for a backup or a move to another system.

## Questions

**We changed the organisation's time zone. Did any loan or date change?** No. Due dates stay the same days; only the
moment a day starts and ends, and the hour of the reminder emails, follow the new time zone.

**A loan shows as overdue although it is still the due date where I am.** "Overdue" follows the organisation's day,
not yours. Check **Settings**, **Organisation**, **Organisation time zone**.

**The times I see are different from my colleague's.** One of you has chosen an own time zone under **Preferences**
(on **Account**, **Security** before 0.8.1). Times are the same moments, shown in different zones.

**Reminder emails arrive at the wrong hour.** They follow the organisation's time zone, at about 08:00. If that zone
is wrong, an Administrator corrects it in **Settings**, **Organisation**.

**Which time zone does the API use?** `GET /v1/auth/me` returns the organisation's time zone (`tenant.time_zone`) and
the one used for you (`effective_time_zone`); reports name the time zone they used (`time_zone`). See guide
[20](20-use-the-api.md) and [API.md](../API.md).
