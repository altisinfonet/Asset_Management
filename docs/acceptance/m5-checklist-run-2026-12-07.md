# M5 checklist: automated run, 2026-12-07 (0.5.1, software licences)

The [0.5.1 checklist](m5-checklist.md) (section "software licences", steps 1-22 with 2a) run end to end without the
founder, by the method of the [M4 run](m4-checklist-run-2026-12-04.md) (AUDIT B.60), on a stack that took the upgrade
and demo top-up path the checklist describes.

| Where        | What                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Code         | `main` `e1f25fa` (0.5.1 unreleased: licences, New publisher / New manufacturer, the demo licences)                                                                                                                                                                                                    |
| Stack        | compose project `atm5run` with its own env file (API 60500, web 60501, Postgres 60533, PgBouncer 60632, Mailpit 60525/60825, MinIO 60900/60901, clamd 60531; `SESSION_COOKIE_SECURE=false`, `WEB_BASE_URL` on 60501), ClamAV on; every command with `-p atm5run --env-file`; removed afterwards (`down -v --rmi local`) |
| Upgrade path | the stack first built from `9e3c6bc` (licences built, migration 0300, but no demo licences): demo seed, 0 licences in `app.license`; then the worktree switched to `main` and `docker compose up -d --build` run once, as the founder will                                                               |
| Web          | the production export (`next build`) served by `apps/web/scripts/serve-static.mjs --proxy` on `:60501`; Playwright with Chrome (`channel: 'chrome'`), the owner's TOTP code computed from the demo setup key                                                                                            |
| CLI steps    | run as written, with `-p atm5run --env-file <file>` added to `docker compose` (8, 15, 17)                                                                                                                                                                                                              |
| Mail         | not needed by this section (the alerts were read in the bell)                                                                                                                                                                                                                                          |

**Results.** **21 OK, 1 Not OK** (step 19), step 22 a note (nothing to check), none not runnable; the upgrade and
demo top-up OK. One app finding (the licence key in clear on the import's **Match columns**), five checklist lines
corrected, observations for the founder below.

## The upgrade and the demo top-up

| Check                    | Result | How it was checked                                                                                                                                                                                                                                                                                       |
| ------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `9e3c6bc` stack, seeded  | **OK** | `migrate`: 0001 ... 0300 applied, "acme: tenant ... seeded", "globex: ... seeded"; `select count(*) from app.license` = 0                                                                                                                                                                              |
| `up -d --build` on main  | **OK** | exit 0; postgres-roles, pgbouncer-reload, migrate `Exited (0)`, api, worker, scheduler healthy; `migrate`: "no pending migrations", "acme: tenant ... already seeded, left unchanged; demo licences: 13 added (195 seats assigned)" and the same for globex; 13 licences per tenant in `app.license`  |

## Bugs found

Not fixed by this run (no app code changed); the line numbers are those of `main` `e1f25fa`.

1. **Step 19: the licence key is shown in clear on the import's Match columns, and kept after the commit.** Steps:
   **Imports > New import**, **Licences**, upload the checklist's CSV (`Product,Seats,Product Key,Expiration Date` /
   `Microsoft 365,25,M365-KEY-0001,2027-06-30` / `Slack Pro,10,,`). Expected (the checklist and ED-66: a key is shown
   only by **Show key**, which is audited; the import's row reports and error file mask it as `[hidden]`): no screen
   of the import shows the key. Actual: **Match columns** lists `M365-KEY-0001` in the **Examples** column of
   "Product Key" (and in **First rows of your file**) ([screenshot](m5-checklist-run-2026-12-07/step-19-map.png));
   after **Import 2 rows** `GET /v1/imports/{id}` still returns it in `profile[].samples` and `samples` to the owner
   (an Administrator; a Viewer gets the job without them, `/rows` and `errors.csv` answer 403 to the Viewer). The
   dry run, the result page, `/rows` (`[hidden]` during the dry run, the column dropped after the commit) and the
   error report (`...,abc,[hidden]` for a row with an error) do mask it, as B.63 says. Cause: the masking
   (`secretColumns` / `maskCells`, `apps/api/src/importer/importer.service.ts` lines 1323-1342) is applied to the row
   reports and the error CSV only; `importDto` (same file, lines 229-241) returns the analysis' `profile[].samples` and
   `samples` unmasked to `import:run` holders, and the commit does not clear them (only the 30-day purge in
   `importer.module.ts` line 142 sets them to null). Who it reaches: people who may run imports, who are the people
   who may show keys in the built-in roles; not verified for a site-limited importer, who may not show keys (guide
   14). Suggested fix: mask the key column's samples (target `key` of a licence import) in `importDto`, or drop them
   from the stored profile once the mapping names the column; the founder may instead accept it as "the uploader's
   own file" (then the step-19 text should drop "not **Match columns**' Examples").

Observations (not bugs; for the founder to decide):

- **On the upgrade day the demo licences raise no alert by themselves.** The pre-upgrade scheduler had already used
  the day's `expiry-alerts` slot when it started (it raised the 5 demo warranty alerts per organisation then); the new
  scheduler's producer is a singleton per 24-hour bucket (`apps/api/src/jobs/scheduler.ts` line 50), so Adobe Creative
  Cloud All Apps, Slack Business+, ESET PROTECT Entry and the two Chromebooks came only from step 15's command (4
  licence and 3 warranty alerts instead of 1 and 1). Guide 14 says "The scheduler raises the alerts when it starts
  and once a day"; true for a new stack, not for one upgraded that day. The checklist's step 15 now says so.
- Plural forms: "All 1 seats are in use. Free a seat first.", "All 1 seats of Adobe Creative Cloud are in use..."
  (step 11), "1 seats are in use but the licence has only 0. Free 1 seat(s)..." (step 12).
- The bell's sentences give ISO dates ("Zoom Pro ends on 2026-12-17 (in 10 days)"), the screens "Dec 17, 2026".
- The Licences list has no **Publisher** column (Product, Vendor, Seats, Expires, Key), though the messages define
  one; the publisher shows only on the licence page.
- Two licences named "Adobe Creative Cloud" and "Adobe Creative Cloud All Apps" coexist without a warning (names are
  not unique); the seat import found "Microsoft 365" exactly, not the demo "Microsoft 365 Business Standard".

## Checklist text corrected

In [m5-checklist.md](m5-checklist.md) (the app works; the text did not match it, or collided with the demo data):

- Step 2a: the duplicate reads "This value is already in use." under **Name** (in the model form's **New
  manufacturer**); a new name there says "Manufacturer "<name>" added." and is chosen.
- Step 15: on a stack that got the demo licences on that day's `up`, the command raises the demo alerts too: `4
  licence alert(s), 3 warranty alert(s)` (Zoom Pro, Adobe Creative Cloud All Apps, Slack Business+, ESET PROTECT Entry;
  your asset and two demo Chromebooks); the old note named "Adobe Creative Cloud", which is the step-2 licence.
- Step 19: the controls are **Continue** (the dry run runs by itself after the columns) and **Import 2 rows**; the
  dry run and the result show no key column at all, so "the results show the key column as `[hidden]`" could not be
  seen; `[hidden]` is in **Download error report** for a row with an error. The expectation now says no screen of the
  import shows the key.
- Step 20: **Import 1 row**; the licence is found by its exact name, not the demo Microsoft 365 Business Standard.
- Step 21: still as `owner@acme.example`; the Asset manager of steps 1-14 has no **Data export**.

## Steps

**OK** = verified as the step says (with the corrected text where the text was wrong); **Not OK** = the app does not
do what the step expects (a bug above).

| #   | Result              | How it was checked                                                                                                                                                                                                                                                                       |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | admin@acme, **Licences** in the menu: "1-13 of 13"; Adobe Creative Cloud All Apps **Expiring soon** (Dec 27, 2026), Zoom Workplace Pro **Expired** (Nov 27, 2026), Visual Studio Professional 2022 "6 of 4" **Over-assigned**, AutoCAD LT "3 of 3" ([screenshot](m5-checklist-run-2026-12-07/step-01-licences.png)) |
| 2   | **OK**              | "Adobe Creative Cloud created."; the licence page "0 of 2 seats used"; the list row "Adobe Creative Cloud 0 of 2 Dec 7, 2027 Key stored"; `ABCD-1234-EFGH` not in the list page's HTML                                                                                                    |
| 2a  | **OK** (text fixed) | **New publisher** Figma: "Publisher "Figma" added.", Publisher = Figma with the focus ([screenshot](m5-checklist-run-2026-12-07/step-02a-publisher.png)); **Cancel**; Figma in **Settings > Manufacturers**; **Settings > Models**, **New model**, **New manufacturer** Figma: "This value is already in use."; Framework: "Manufacturer "Framework" added.", chosen with the focus |
| 3   | **OK**              | Person Acme Owner: "1 of 2 seats used", Acme Owner under **In use**                                                                                                                                                                                                                      |
| 4   | **OK**              | **Device** MON00033: "2 of 2 seats used", MON00033 under **In use**                                                                                                                                                                                                                      |
| 5   | **OK**              | The dialog says "All 2 seats are in use. Free a seat first."; with Bjorn Haugen picked, **Assign seat**: "All 2 seats of Adobe Creative Cloud are in use. Free a seat or raise the number of seats." ([screenshot](m5-checklist-run-2026-12-07/step-05-refused.png)); still 2 of 2      |
| 6   | **OK**              | MON00033 opened from the Assets list: **Licences** card "Adobe Creative Cloud Since Dec 7, 2026"                                                                                                                                                                                          |
| 7   | **OK**              | `ABCD-1234-EFGH`, **Copy key**, **Hide key**, "This was recorded in the audit log." ([screenshot](m5-checklist-run-2026-12-07/step-07-key.png))                                                                                                                                          |
| 8   | **OK**              | The command as written (with `-p atm5run --env-file`): 4 rows, `license.created` (`has_key: true`), two `license.seat_assigned` (person, asset), `license.key_revealed` with `"sensitive_read": true`; the key in none                                                                    |
| 9   | **OK**              | viewer@acme: the licence with both seats; no **Show key**, **Assign seat**, **Edit**, **Archive**, **Free seat**, **Give to someone else**                                                                                                                                                 |
| 10  | **OK**              | **Give to someone else** on Acme Owner's seat, Alice Johansen, **Give seat**: Alice Johansen holds it; **History**: Alice Johansen, MON00033, Acme Owner with an end time and "Freed"                                                                                                     |
| 11  | **OK**              | **Free seat** on MON00033: "Seat freed."; Seats 1: "Adobe Creative Cloud saved.", "1 of 1 seats used"; MON00033 again: "All 1 seats of Adobe Creative Cloud are in use. Free a seat or raise the number of seats."                                                                      |
| 12  | **OK**              | Seats 0 saved: "1 of 0 seats used", **Over-assigned**, the banner "1 seats are in use but the licence has only 0. Free 1 seat(s): no new seat can be given until then."; **Over-assigned only**: "1-2 of 2", Adobe Creative Cloud and Visual Studio Professional 2022 ([screenshot](m5-checklist-run-2026-12-07/step-12-filter.png)); back to 2 |
| 13  | **OK**              | "Zoom Pro created."; **Expiring soon** in the list; **Expiring** > Within 30 days: "1-2 of 2", Adobe Creative Cloud All Apps and Zoom Pro ([screenshot](m5-checklist-run-2026-12-07/step-13-expiring.png))                                                                              |
| 14  | **OK**              | MON00033, **Edit** (the edit page), **Warranty ends** 2026-12-27, saved; the asset page "Warranty ends Dec 27, 2026"                                                                                                                                                                     |
| 15  | **OK** (text fixed) | `acme 2026-12-07: 4 licence alert(s), 3 warranty alert(s) raised`: `app.expiry_alert` got Zoom Pro (30), Adobe Creative Cloud All Apps (30), Slack Business+ (60), ESET PROTECT Entry (60), MON00033 (30), CHR-00009 and CHR-00010 (30); see Observations                                |
| 16  | **OK**              | owner@acme with the code, the bell: "Licence expiring: Zoom Pro", "Zoom Pro ends on 2026-12-17 (in 10 days). 0 of 5 seats are in use. Renew it or plan the change."; "Warranty ending: MON00033 UltraSharp U2723QE (Warehouse)" "... ends on 2026-12-27 (in 20 days)"; with the demo licences' and assets' alerts ([screenshot](m5-checklist-run-2026-12-07/step-16-bell.png)) |
| 17  | **OK**              | `acme 2026-12-07: 0 licence alert(s), 0 warranty alert(s) raised`                                                                                                                                                                                                                        |
| 18  | **OK**              | **Settings > Organisation**, **Expiry alerts**: licence alerts were "60, 30, 7"; `90, 10`, **Save alert settings**: "Expiry alert settings saved."                                                                                                                                       |
| 19  | **Not OK**          | Dry run "2 Will create, 0 Errors"; result "2 Created"; Licences "1-17 of 17" with Microsoft 365 and Slack Pro; Microsoft 365 "0 of 25 seats used", **Show key** `M365-KEY-0001`. But **Match columns** shows `M365-KEY-0001` in clear (bug 1, [screenshot](m5-checklist-run-2026-12-07/step-19-map.png)); `[hidden]` checked in an extra dry run with an error row (error report and `/rows`), then cancelled |
| 20  | **OK** (text fixed) | `License,Assigned to` / `Microsoft 365,owner@acme.example`, **Licence seats**: columns matched to **Licence** and **Person**, dry run "1 Will create", **Import 1 row**: "1 Created"; Microsoft 365 "1 of 25 seats used", Acme Owner ([screenshot](m5-checklist-run-2026-12-07/step-20-seat.png)) |
| 21  | **OK** (text fixed) | **Export all data**, `data-export-2026-12-07.zip`: `data/licenses.csv` 17 rows (the 13 demo, Adobe Creative Cloud, Zoom Pro, Microsoft 365, Slack Pro) with no key column; `data/license_seats.csv` 202 rows; `ABCD-1234-EFGH`, `M365-KEY-0001` and `DEMO-` nowhere in the unpacked archive |
| 22  | **OK** (note)       | Nothing to check                                                                                                                                                                                                                                                                         |

## What only the founder can judge

- The look of the licence screens, the seat dialogs, the **New publisher** dialog and the bell's licence and
  warranty items in light and dark (this run checked texts and states, not the design).
- Whether the key on the import's **Match columns** is acceptable for the person who uploaded the file (bug 1).
- The licences on the phone (the phone's asset card has no licences yet, B.63).

## Wrap-up

- [x] The upgrade from `9e3c6bc` with `up -d --build`: `demo licences: 13 added` for Acme and Globex.
- [ ] Steps 1-22 with 2a: **21 OK, 1 Not OK** (19: bug 1), step 22 a note.
- [x] Anything Not OK is written down: bug 1 above, not fixed.

Screenshots: [m5-checklist-run-2026-12-07/](m5-checklist-run-2026-12-07/) (nine, the rest kept out of the
repository).
