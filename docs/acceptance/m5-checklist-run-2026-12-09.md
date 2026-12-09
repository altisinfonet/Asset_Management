# M5 checklist: automated run, 2026-12-09 (0.5.1 to 0.5.5)

Every section of the [M5 checklist](m5-checklist.md) run end to end without the founder, by the method of the
[0.5.1 run](m5-checklist-run-2026-12-07.md) and the [M4 run](m4-checklist-run-2026-12-04.md) (AUDIT B.60, B.64):
software licences (with the phone section through the API the phone uses), the Snipe-IT importer, reports and
dashboard, the audit log, webhooks, the developer docs and API keys.

| Where      | What                                                                                                                                                                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code       | `main` `fb610b6` (0.5.5 and the CI fix)                                                                                                                                                                                                                                                      |
| Stack      | compose project `atm5full` with its own env file (API 61700, Postgres 61733, PgBouncer 61732, Mailpit 61725/61726, MinIO 61790/61791, clamd 61731; `SESSION_COOKIE_SECURE=false`, `WEB_BASE_URL` on 61701, `OUTBOUND_PRIVATE_ALLOWLIST=host.docker.internal:61740,host.docker.internal:61741,...`), ClamAV on, a new stack (demo seed with the 13 demo licences per organisation); every command with `-p atm5full --env-file`; removed afterwards (`down -v --rmi local`) |
| Web        | the production export (`next build`, static-export check passed) served by `apps/web/scripts/serve-static.mjs --proxy` on `:61701`; Playwright 1.65 with Chrome (`channel: 'chrome'`), the owner's TOTP code computed from the demo setup key                                                       |
| CLI steps  | run as written, with `-p atm5full --env-file <file>` added (licences 8, 15, 17; reports 12; audit 15; API keys 10, 12)                                                                                                                                                                      |
| Mail       | Mailpit's API (the invitation of the site-limited user, the "Webhook paused" mails)                                                                                                                                                                                                          |
| Snipe-IT   | **no real Snipe-IT**: the repository's fake (`apps/api/test/support/fake-snipeit.ts`, written from Snipe-IT's public API docs) run as a standalone server on port 61741, 1,200 assets (two of them google2snipe Chromebooks), 240 users, 4 locations, 3 licences, token `DEMO-SNIPE-TOKEN`; the public demo was not used |
| Webhooks   | a small local Node receiver on port 61740 (`/hook` answers 200, `/missing` 404), allow-listed; signatures checked with guide 18's Node sample copied as written                                                                                                                                 |
| Dev docs   | `node docs/engineering/tools/build-api-reference.mjs`, the HTML opened from disk in Chrome with the network off; the Postman collection parsed and two of its requests run with `newman@6.2.1` (instead of the Postman app)                                                                     |
| Phone      | Expo Go cannot be driven here: the phone steps were checked through the API the phone uses (`/v1/auth/mobile/*` sign-in with PKCE, bearer tokens, the same endpoints and `Idempotency-Key`s as `apps/mobile/src/lib/licenses.ts`)                                                                     |

The sections ran on one stack, the Snipe-IT and reports sections at the same time as the first licence steps. So from
the middle of the run Acme also holds the Snipe-IT import (1,200 assets, 240 people, 3 licences); where that changed a
number it is said below.

**Results.** **133 OK, 5 Not OK, 12 not runnable here** (150 lines; notes counted as OK). Not OK: Snipe-IT S3, S4,
S5 (bug 1) and S13 (bug 2), reports step 9 (bug 3). Not runnable: the nine phone steps P1-P9 (the behaviour of P1-P8
checked through the API, all as expected), Snipe-IT S1 (needs a real Snipe-IT), webhooks 16 (optional, takes a day),
developer docs 12 (the founder's decision). **The bug of the 0.5.1 run (step 19, the licence key on Match columns) is
fixed**: Match columns shows `[hidden]`. 14 checklist lines corrected.

| Section                     | OK  | Not OK | Not runnable here |
| --------------------------- | --- | ------ | ----------------- |
| 0.5.1 software licences     | 23  | 0      | 9 (phone)         |
| 0.5.2 Snipe-IT importer     | 15  | 4      | 1                 |
| 0.5.3 reports and dashboard | 30  | 1      | 0                 |
| 0.5.4 audit log             | 20  | 0      | 0                 |
| 0.5.4 webhooks              | 18  | 0      | 1                 |
| 0.5.5 developer docs        | 11  | 0      | 1                 |
| 0.5.5 API keys              | 16  | 0      | 0                 |

## Bugs found

Not fixed by this run (no app code changed); the line numbers are those of `main` `fb610b6`.

1. **Snipe-IT S3-S5: Test connection never works for a new address.** Steps: as `owner@acme.example`, **Imports** >
   **Import from Snipe-IT** > **New Snipe-IT import**, any address and token, **Test connection**. Expected: "The
   connection did not work" with the reason (token refused, 401; a private or reserved address), or "Connected" with
   the number of assets and the time estimate. Actual, for every address and token: "We could not test the
   connection. This operation returns secrets and does not accept an Idempotency-Key." with a request id
   ([screenshot](m5-checklist-run-2026-12-09/snipe-S03-wrong-token.png)). Cause: the web's typed client adds an
   `Idempotency-Key` to every POST outside `/v1/auth/` (`packages/api-client/src/typed.ts` lines 72-76);
   `POST /v1/integrations/snipeit/test` is marked `@NoIdempotencyKey()`
   (`apps/api/src/integrations/integrations.controller.ts` line 131) and the guard refuses a request that carries one
   (`apps/api/src/auth/auth.guard.ts` lines 77-85). The webhooks client removes the header for such calls
   (`withoutIdempotencyKey`, `apps/web/src/lib/webhooks/api.ts`); the Snipe-IT client's `test()` does not
   (`apps/web/src/lib/snipeit/api.ts` lines 96-99). The server side is right: called without the header it answers
   "Snipe-IT refused the API token (401)", `blocked-address` for `http://169.254.169.254` and `http://localhost:8080`,
   and "Connected. Snipe-IT has 1200 assets this token can read." with the estimate. The saved connection's **Test**
   (S19) works, and **Next** goes on without a test, so an import can still be run. The web's mock API does not enforce
   the rule, so the web tests did not catch it. Suggested fix: `withoutIdempotencyKey` in `snipeApi.test`, and a
   real-stack test of the button.

   **Fixed on 2026-12-09 in `60cda04`:** the test goes without the key; the web mock now refuses the key on every
   no-key operation, checked against the API's controllers (AUDIT B.75).
2. **Snipe-IT S13: a Snipe-IT custom field is lost when Asset Tracker has a field with the same key in another
   category (here every laptop's MAC Address).** The demo organisation has `mac_address` as a field of Network
   equipment; the fake's Laptops fieldset has "MAC Address". The dry run says "A custom field with this key exists;
   its values go there.", then each of the 1,198 laptop rows warns "The custom field "mac_address" does not apply to
   this category; the value is ignored." and the asset has no MAC address
   ([screenshot](m5-checklist-run-2026-12-09/snipe-S13-asset.png)); the report says 0 problems, so the loss shows only
   in **Review rows**. Expected: the laptops keep the value (a field for their category, or an organisation-wide one).
   Cause: the runner matches an existing field by key only, whatever its category
   (`apps/api/src/integrations/snipeit/runner.ts` lines 744-747 for the dry run, 1472-1476 for the import), while the
   asset handler takes only a field of the asset's category or an organisation-wide one
   (`apps/api/src/importer/handlers/asset.ts` lines 344-356). "RAM (GB)" matched the Laptops field and was kept.

   **Fixed on 2026-12-09 in `60cda04`:** the import adds the field to the laptops' category (same key, name and type)
   and keeps every value; the dry run says so (ED-71, amendment 2026-12-09).
3. **Reports step 9: some report cells show raw codes instead of words.** **Loaners and overdue**, **Assets by
   assignee**, **Asset age**: **Kind** shows `checkout` / `loan`, **Holder type** `person`, **Age band** `3_to_5`
   ([screenshot](m5-checklist-run-2026-12-09/rpt-09-raw-codes.png)); the filters of the same reports show words
   ("Check-out", "Loan", "Person", "3 to 5 years"). Cause: the columns are plain text columns in
   `apps/api/src/reports/definitions.ts` (lines 245, 330, 532, 786, 789) and the web maps `reports.options.*` only in
   the filters (`apps/web/src/components/reports/report-filters.tsx` line 40). The exports were not checked for the
   same codes. Small.

   **Fixed on 2026-12-09 in `60cda04`:** each code column gives its words (`labels`); the screen and the CSV and XLSX
   exports show them (the exports had the codes too).
4. **Minor (no step failed): "Entries are kept for 1 months."** The audit log's retention panel after choosing **1
   month** (audit step 15). The message has no singular form: `audit.retention.kept` in
   `apps/web/src/i18n/messages/audit.ts` line 85.

   **Fixed on 2026-12-09 in `60cda04`:** "Entries are kept for 1 month." (and six other count texts).

The bug of the 0.5.1 run (step 19, the licence key on **Match columns**) is fixed: Examples reads `[hidden]` for
Product Key, the key is in no page of the import (Match columns, First rows, dry run, result), `GET /v1/imports/{id}`
holds no key, and the error report reads `[hidden]` ([screenshot](m5-checklist-run-2026-12-09/lic-19-map.png)).

## Checklist lines corrected

In [m5-checklist.md](m5-checklist.md) (the app works; the text did not match it):

- Snipe-IT S6: the progress counts kinds ("Reading assets: 11 of 17 (65%)") with the number of requests so far; the
  slow-down line reads "Snipe-IT asked us to slow down; continuing at <time>.".
- Reports 16: **At a glance** has three parts; **Low stock** is a panel under **Needs attention**.
- Reports 22: the change reads "20% vs <date> (<number then>)", "was 0 on <date>" or "no change"; "Days are counted
  in UTC" is under **About these numbers**.
- Reports 23: the caption is shown by **About these numbers**, with its exact sentences.
- Audit 1: the columns are **When and who**, **Action**, **Record** (and **From where** on a wide screen).
- Audit 7: a key change has no field changes; **Details** says `key_changed` `true`.
- Audit 15: on a stack made this month nothing is old enough: "nothing to drop", no purge entry.
- Webhooks 1: Acme has demo endpoints, so the page shows them, not **No webhook endpoints yet**.
- Webhooks 4: the event boxes are sentences with the event name ("An asset was added." `asset.created` ...).
- Webhooks 7: **Assets > New asset**.
- Developer docs 4: **Search** (or Ctrl+K); the 422 answer of **Check out an asset** and the **Errors** section (the
  reference has no separate page for the `Problem` schema).
- Developer docs 7: the request is **Assets > List and search assets**.
- API keys 4: the owner column shows the owner's name ("Acme Owner").
- API keys 8: the check-out answers `201`.

## Observations for the founder

UX notes and things to decide, nothing blocking.

- **The demo webhook endpoints get every event.** Acme's demo endpoints point at addresses that do not exist
  (`helpdesk.acme.example`, `hooks.chat.example`). The Snipe-IT import's 1,200 `asset.created` events failed there,
  two endpoints were paused after 50 failures in a row and the owners got two "Webhook paused" mails and bell items on
  a fresh stack. That also showed the auto-pause of webhooks step 16 working (through a different path: 50 failures in
  a row, not 8 tries over 24 hours). Maybe start the demo endpoints paused.
- Snipe-IT (fake instance): the dry run and the import disagree twice (4 licence seats counted as problems in the dry
  run were imported fine; a re-run's dry run said 37 assets would update, the import updated 1); the seat row counts
  only held seats (13 read, 4 created); progress counts kinds, not records, so a big instance sits on "Reading assets"
  for a long time; "Room 2/14" became "Room 2-14" (the slash is the path separator); the three google2snipe fields are
  organisation-wide, so every laptop shows them empty. Times on the fake (no rate limit): read 15 s, dry run 20 s,
  import 40 s for 2,291 records.
- Reports: the panel names run into their counts for a screen reader ("Overdue check-outs5", "Low stock2"); the
  Depreciation totals line has a lower-case "assets"; the demo has only USD, so "each currency counted separately"
  cannot be seen; LAP00001 is checked out Dec 8 with a due date of Nov 29 in the demo data.
- Audit log: some action names read like code ("Snipeit run created", "Tenant bootstrap", "Import analyzed",
  "Session mobile created").
- Webhooks: after the URL was fixed and the failed delivery sent again (step 11), the original delivery still showed
  **Will retry**; whether it then also arrives (a second copy with the same `x-event-id`, which receivers should
  ignore) was not followed to the end. An `http://` address is accepted when its host is in
  `OUTBOUND_PRIVATE_ALLOWLIST` (as the checklist's local-receiver note says).
- The API reference opened offline works, except the small "API docs by Redocly" logo (loaded from `cdn.redoc.ly`).
- API keys step 10: the first of the seven requests showed `Remaining 3`, not 4: a request of step 8 was in the same
  minute.
- The licence list holds 17 licences, not 13, after the Snipe-IT import, and `alerts:expiry` raised 2 licence alerts
  (Zoom Pro and the imported Office 365, ending Jan 1, 2027), not 1. Both as expected with that data.

## 0.5.1 software licences

| #   | Result              | How it was checked                                                                                                                                                                                                                          |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | admin@acme, **Licences**: the 13 demo licences (and the 3 of the Snipe-IT import, see above); Adobe Creative Cloud All Apps **Expiring soon** (Dec 29, 2026), Zoom Workplace Pro **Expired**, Visual Studio Professional 2022 "6 of 4" **Over-assigned** |
| 2   | **OK**              | "Adobe Creative Cloud created."; "0 of 2 seats used"; the list "Key stored"; `ABCD-1234-EFGH` not in the list page's HTML                                                                                                                     |
| 2a  | **OK**              | "Publisher "Figma" added.", Publisher = Figma ([screenshot](m5-checklist-run-2026-12-09/lic-02a-publisher.png)); Figma in **Settings > Manufacturers**; in **New manufacturer** of the model form: "This value is already in use."; "Manufacturer "Framework" added." and chosen |
| 3   | **OK**              | Acme Owner: "1 of 2 seats used", under **In use**                                                                                                                                                                                           |
| 4   | **OK**              | MON00033: "2 of 2 seats used"                                                                                                                                                                                                               |
| 5   | **OK**              | The dialog "All 2 seats are in use. Free a seat first."; Bjorn Haugen, **Assign seat**: "All 2 seats of Adobe Creative Cloud are in use. Free a seat or raise the number of seats." ([screenshot](m5-checklist-run-2026-12-09/lic-05-refused.png)); still 2 of 2 |
| 6   | **OK**              | MON00033's page: **Licences** "Adobe Creative Cloud Since Dec 9, 2026"                                                                                                                                                                      |
| 7   | **OK**              | `ABCD-1234-EFGH`, **Copy key**, "This was recorded in the audit log." ([screenshot](m5-checklist-run-2026-12-09/lic-07-key.png))                                                                                                           |
| 8   | **OK**              | The command as written: `license.created`, two `license.seat_assigned`, `license.key_revealed` with `"sensitive_read": true` (next to the rows of the Snipe-IT import); the key in none                                                       |
| 9   | **OK**              | viewer@acme: the licence with both seats; no **Show key**, **Assign seat**, **Edit**, **Archive**, **Free seat**, **Give to someone else**                                                                                                    |
| 10  | **OK**              | **Give to someone else**, Alice Johansen, **Give seat**; **History**: Alice Johansen, MON00033, Acme Owner with an end time and "Freed"                                                                                                       |
| 11  | **OK**              | "Seat freed."; Seats 1: "1 of 1 seat used"; MON00033 again: "The only seat of Adobe Creative Cloud is in use. Free it or raise the number of seats." (the plural fixes of B.64 are in)                                                       |
| 12  | **OK**              | Seats 0: "1 of 0 seats used", **Over-assigned**, "1 seat is in use but the licence has only 0. Free 1 seat: no new seat can be given until then."; **Over-assigned only**: Adobe Creative Cloud and Visual Studio Professional 2022; back to 2 |
| 13  | **OK**              | "Zoom Pro created.", **Expiring soon**; **Expiring** > Within 30 days: Adobe Creative Cloud All Apps, Office 365 (imported) and Zoom Pro                                                                                                     |
| 14  | **OK**              | MON00033, **Edit**, **Warranty ends** in 20 days: "Warranty ends Dec 29, 2026"                                                                                                                                                              |
| 15  | **OK** (note)       | `acme 2026-12-09: 2 licence alert(s), 1 warranty alert(s) raised`: Zoom Pro and the imported Office 365; MON00033 (a new stack: the demo alerts came from the scheduler at start)                                                            |
| 16  | **OK**              | owner@acme, the bell: "Licence expiring: Zoom Pro", "Zoom Pro ends on Dec 19, 2026 (in 10 days). 0 of 5 seats are in use."; "Warranty ending: MON00033 ..." "ends on Dec 29, 2026 (in 20 days)" (dates now as on the screens) ([screenshot](m5-checklist-run-2026-12-09/lic-16-bell.png)) |
| 17  | **OK**              | `acme 2026-12-09: 0 licence alert(s), 0 warranty alert(s) raised`                                                                                                                                                                           |
| 18  | **OK**              | Licence alerts were "60, 30, 7"; `90, 10`: "Expiry alert settings saved."                                                                                                                                                                   |
| 19  | **OK**              | **Match columns**: Product Key, Examples `[hidden]`; the key nowhere in the page ([screenshot](m5-checklist-run-2026-12-09/lic-19-map.png)); dry run "2 Will create"; **Import 2 rows**: "2 Created"; the job (`GET /v1/imports/{id}`) without the key; both licences listed; **Show key** `M365-KEY-0001`. A second file with an error row: **Download error report** `...,abc,[hidden],2027-06-30` |
| 20  | **OK**              | `License,Assigned to` / `Microsoft 365,owner@acme.example`, **Licence seats**: "1 Will create", **Import 1 row**: "1 Created"; "1 of 25 seats used", Acme Owner                                                                               |
| 21  | **OK**              | owner, **Export all data**: `data/licenses.csv` 20 licences with Microsoft 365 and Slack Pro, no key column; `data/license_seats.csv` 206 rows; `ABCD-1234-EFGH`, `M365-KEY-0001`, `DEMO-KEY` nowhere in the unpacked archive                 |
| 22  | **OK** (note)       | Nothing to check                                                                                                                                                                                                                            |

### On the phone (Expo Go)

Not runnable here (phone): the screens, the sheet, Undo, airplane mode, TalkBack/VoiceOver and the themes need a real
phone. The same behaviour was checked through the API the phone uses, signed in as the phone does (`/v1/auth/mobile/
authorize` and `/token` with PKCE, then bearer tokens):

| #   | Result                            | How it was checked (API)                                                                                                                                                                                                 |
| --- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1  | Not runnable here (phone); API OK | `GET /v1/scan/resolve?code=LAP00001` finds the laptop; `GET /v1/assets/{id}/license-seats`: ESET PROTECT Entry, Microsoft Office LTSC Standard 2021 (since Apr 25, 2025), Windows 11 Pro; the publisher (`/v1/manufacturers/{id}`) Microsoft; no end date |
| P2  | Not runnable here (phone); API OK | LAP00115 holds no licence; `GET /v1/licenses`: AutoCAD LT 3 of 3 (full), Visual Studio Professional 2022 6 of 4 `over_assigned: true`, Office LTSC 15 of 25                                                                 |
| P3  | Not runnable here (phone); API OK | `POST /v1/licenses/{id}/seats` `{asset_id}` with an `Idempotency-Key`: `201`; 15 -> 16 seats used; the laptop's seats list the licence                                                                                     |
| P4  | Not runnable here (phone); API OK | `.../seats/{seat_id}/unassign`: `200`; back to 15; the seat under `state=released` (History)                                                                                                                             |
| P5  | Not runnable here (phone); API OK | The queued action is the same request with its key; airplane mode itself not testable                                                                                                                                    |
| P6  | Not runnable here (phone); API OK | The same request sent twice with the same key (a retry after the connection is back): both `201`, the same seat, exactly **one** active seat for the laptop; a new key while it holds one: `409` "This asset already holds a seat of this licence." |
| P7  | Not runnable here (phone); API OK | LAP00115 is checked out to Lise Bakke: `GET /v1/people/{id}` (name, `lise.bakke@acme.example`), `/license-seats`: Minecraft Education, Google Workspace for Education Plus, Canva for Education; give and free a seat to her: `201`, `200` |
| P8  | Not runnable here (phone); API OK | technician@acme (phone token): reads `200`; give `403`, free `403`; no key in the licence answer                                                                                                                         |
| P9  | Not runnable here (phone)         | Themes, accents and the screen reader need the phone                                                                                                                                                                     |

## 0.5.2 Snipe-IT importer

Against the **fake Snipe-IT** (above), not a real one. "What you wrote down" = the fake's own counts. Acme already had
the demo data, so the counts were compared as increases.

| #   | Result                                    | How it was checked                                                                                                                                                                                                                       |
| --- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Not runnable here (needs a real Snipe-IT) | The fake has a fixed token; there is no Snipe-IT screen to make one                                                                                                                                                                      |
| S2  | **OK**                                    | admin@acme: not under **Imports** or **Settings**, the palette offers only "Import data from a file"; `/imports/snipeit` "You do not have access to this page"                                                                             |
| S3  | **Not OK**                                | Wrong token, **Test connection**: "We could not test the connection. This operation returns secrets and does not accept an Idempotency-Key." (bug 1, [screenshot](m5-checklist-run-2026-12-09/snipe-S03-wrong-token.png))                 |
| S4  | **Not OK**                                | Both addresses: the same message (bug 1); the server itself refuses both as private or reserved (checked without the header)                                                                                                            |
| S5  | **Not OK**                                | The right address and token: the same message, no "Connected" and no estimate (bug 1); **Next** works without a test                                                                                                                     |
| S6  | **OK** (text fixed)                       | "Reading accessories: 11 of 17 (65%)", "6 requests to Snipe-IT so far."; with the fake answering 429 to every 9th request: "Snipe-IT asked us to slow down; continuing at 10:25:57 AM." and it went on by itself                           |
| S7  | **OK**                                    | Tab closed during a slowed read, a minute later **Imports** > **Import from Snipe-IT**: the run once, "Ready for a dry run"; nothing started again (that extra run was then cancelled)                                                     |
| S8  | **OK**                                    | **In Snipe-IT** = **Read** for every kind (users 240, assets 1,200, licences 3, seats 13, history 800 ...)                                                                                                                               |
| S9  | **OK**                                    | The Assets list unchanged during the dry run; per kind would create / update / skip / problems, reasons in words ("Companies are not imported: ...")                                                                                      |
| S10 | **OK**                                    | **Review rows**: the spreadsheet-import review with 1,200 rows and reasons; no import button                                                                                                                                             |
| S11 | **OK**                                    | **Import 2264 records**: progress by kind, about 40 s; the report per kind, 0 problems ([screenshot](m5-checklist-run-2026-12-09/snipe-S11-report.png))                                                                                  |
| S12 | **OK**                                    | Acme +1,200 assets, +240 people, +4 locations, +3 licences, +4 seats, +1 accessory, +1 consumable; companies not imported (the report says so)                                                                                            |
| S13 | **Not OK**                                | SN-00003: assigned to User 4 as in the fake, RAM (GB) filled, history at the original dates; **MAC Address lost** on every laptop (bug 2, [screenshot](m5-checklist-run-2026-12-09/snipe-S13-asset.png))                                 |
| S14 | **OK**                                    | Office 365, **Show key** `DEMO-KEY-AAAA-BBBB` as in the fake; seats User 1, User 2, SN-00002                                                                                                                                             |
| S15 | **OK**                                    | CB-1199: serial, model, Org Unit Path, OS Version, Auto Update Expiration as custom fields ([screenshot](m5-checklist-run-2026-12-09/snipe-S15-chromebook.png)); fixture data, not a real google2snipe                                     |
| S16 | **OK**                                    | "No saved connections."; no connection row left in the database                                                                                                                                                                          |
| S17 | **OK**                                    | Asset 10 renamed in the fake; re-run with a saved connection: **Would create 0** for every kind; 37 assets would update (see Observations)                                                                                               |
| S18 | **OK**                                    | Created 0 everywhere, 1 asset updated; counts unchanged; SN-00010 has its new name                                                                                                                                                       |
| S19 | **OK**                                    | **Test**: "... the connection works."; **Delete**: "Connection ... deleted.", list empty                                                                                                                                                 |
| S20 | **OK** (note)                             | On the fake (no rate limit): 1,200 assets, read with history 15 s, dry run 20 s, import 40 s. The hosted-Snipe-IT time needs a real instance                                                                                             |

## 0.5.3 reports and dashboard

Steps 1-9 ran on the 197 demo assets, from step 10 on with the Snipe-IT assets too.

| #   | Result              | How it was checked                                                                                                                                                                                                              |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | **Reports** opens the overview; **Inventory** `/reports/run/?report=inventory`, "Rows 1 to 50 of 197"; eleven reports                                                                                                            |
| 2   | **OK**              | Main building: 92 rows, only its rooms; the address got `location_id`                                                                                                                                                           |
| 3   | **OK**              | Oldest first, then newest first; assets without a purchase date at the end both times                                                                                                                                           |
| 4   | **OK**              | Serial off, Manufacturer on; **Default columns** brings the 12 back                                                                                                                                                             |
| 5   | **OK**              | Rows 51-100, then the same first 50; no row twice                                                                                                                                                                               |
| 6   | **OK** (note)       | One row per place and currency; one totals line (only USD in the demo, so "each currency counted separately" cannot be seen)                                                                                                    |
| 7   | **OK**              | 16 warranties ending within 90 days, soonest first, **Days left**; with ended ones 93, negative days                                                                                                                            |
| 8   | **OK**              | Adobe Creative Cloud All Apps (In use 4, Free 6), Slack Business+, ESET PROTECT Entry; Zoom Workplace Pro only with **Include ended licences** ([screenshot](m5-checklist-run-2026-12-09/rpt-08-licence-expiry.png))          |
| 9   | **Not OK**          | All six run without an error, rows fit the demo (overdue loans with **Days overdue**); but **Kind** `checkout` / `loan`, **Holder type** `person`, **Age band** `3_to_5` (bug 3, [screenshot](m5-checklist-run-2026-12-09/rpt-09-raw-codes.png)) |
| 10  | **OK**              | `inventory-2026-12-09.xlsx`: one sheet, bold frozen header, 92 rows, the shown columns; cost a number with **Currency**; dates real dates (`yyyy-mm-dd`)                                                                         |
| 11  | **OK**              | Cost summary CSV: the screen's 16 rows, `709220.00` with `USD` beside it                                                                                                                                                        |
| 12  | **OK**              | `export.requested` (twice), `export.completed`, `export.downloaded`                                                                                                                                                             |
| 13  | **OK**              | ThinkPad T14 36 months / 10 %; LAP00017 (cost 1,411.87, bought May 8, 2024): book value $317.67 = 1411.87 - (1411.87 - 141.19) x 31 / 36, fully depreciated on May 8, 2027                                                     |
| 14  | **OK**              | 12 months "(set on this asset)", book value $141.19; the **Depreciation** report the same, totals per currency                                                                                                                  |
| 15  | **OK**              | Residual 5000.00: "Residual value: Must not be more than the purchase cost." ([screenshot](m5-checklist-run-2026-12-09/rpt-15-residual-refused.png))                                                                            |
| 16  | **OK** (text fixed) | Placeholders first; **Overdue check-outs** with holder, **Loan** / **Check-out**, due date, "10 days late", longest first, **Open the report** ([screenshot](m5-checklist-run-2026-12-09/rpt-16-overdue.png)); three parts under **At a glance**, **Low stock** under **Needs attention** |
| 17  | **OK**              | The bar "Ready to deploy": the asset list filtered by that status                                                                                                                                                               |
| 18  | **OK**              | viewer: no **Reports**; `/reports` "You do not have access to this page"; the dashboard shows                                                                                                                                   |
| 19  | **OK**              | technician: the same                                                                                                                                                                                                            |
| 20  | **OK**              | No demo user is site-limited: the run invited `bergen.manager@acme.example` (Asset manager, Bergen campus) through Mailpit; dashboard, Inventory and its CSV export only Bergen's 68 assets                                    |
| 21  | **OK** (note)       | Nothing to check                                                                                                                                                                                                                |
| 22  | **OK** (text fixed) | "Last 30 days", the dates compared, six cards with numbers and the change ("1,200% vs Nov 10, 2026 (1)", "was 0 on ...", "no change") ([screenshot](m5-checklist-run-2026-12-09/rpt-22-overview.png))                            |
| 23  | **OK** (text fixed) | **About these numbers** shows the three sentences                                                                                                                                                                               |
| 24  | **OK**              | **Overdue returns** (5): Assets by assignee, Overdue only, 5 rows; Warranties ending in 30 days: Warranty expiry 30 days, 7 rows; Open repairs: the repairs list                                                                 |
| 25  | **OK**              | Lines with totals in the legend, the previous period dashed; hover shows every series that day; an empty period "Nothing happened in this period."                                                                              |
| 26  | **OK**              | Tab reaches the chart; arrows move the readout day by day (an `aria-live` text); Escape clears it                                                                                                                               |
| 27  | **OK**              | **Show the numbers**: a row per day with the previous period; **Download CSV** the same numbers                                                                                                                                 |
| 28  | **OK**              | Per week, per month, per day; the address keeps the period (reload); a start after the end refused, **Show** greyed out                                                                                                         |
| 29  | **OK**              | Eleven cards in five groups, each opens its report                                                                                                                                                                              |
| 30  | **OK**              | The old link opens Cost summary by Location on `/reports/run/`                                                                                                                                                                  |
| 31  | **OK**              | Bergen user: smaller numbers, licence cards organisation-wide; 390 px: one column, no sideways scroll                                                                                                                           |

## 0.5.4 the audit log

Before it: an asset edit (LAP00002 notes) and a licence key change (Adobe Creative Cloud) as admin@acme; check-outs
came from the other sections.

| #   | Result              | How it was checked                                                                                                                                                                                                                       |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK** (text fixed) | **Settings** > **Audit log**: **When and who**, **Action** ("Licence updated" with `license.updated` under it), **Record**; our login, the licence and asset edits at the top ([screenshot](m5-checklist-run-2026-12-09/aud-01-log.png)) |
| 2   | **OK**              | **Who** Demo Asset Manager: only those entries, `?actor=...`; reload: the same                                                                                                                                                           |
| 3   | **OK**              | Asset, Asset updated, today: 4 entries, all "Asset updated" today (`entity_type=asset&action=asset.updated&from=...&to=...`); **Clear filters**: everything back                                                                          |
| 4   | **OK**              | "Entries 1 to 25", **Next** "Entries 26 to 50", no entry twice, **Previous** the same first page                                                                                                                                         |
| 5   | **OK**              | The panel: when, who, the record as a link, IP address, request ID, browser; **Changes** notes Before "Empty", After the new text ([screenshot](m5-checklist-run-2026-12-09/aud-05-entry.png))                                           |
| 6   | **OK**              | The link "Asset: LAP00002 - EliteBook 840 G10 (Warehouse)" opens the asset's page                                                                                                                                                        |
| 7   | **OK** (text fixed) | The licence key change: no key anywhere, "This entry has no field changes.", **Details** `key_changed` `true` ([screenshot](m5-checklist-run-2026-12-09/aud-07-licence.png))                                                              |
| 8   | **OK**              | **Show all changes to this record**: the chip "Record: Adobe Creative Cloud", 11 entries all of it; the cross: everything again                                                                                                         |
| 9   | **OK**              | Kind of record Licence, **Export CSV**: `at,actor,actor_type,actor_user_id,action,entity_type,entity_id,entity_name,ip,user_agent,request_id,changes`, 36 licence rows; no key and no password in the file                               |
| 10  | **OK**              | **Export XLSX**: the same 36 rows; **at** a number with the format `yyyy-mm-dd hh:mm` (a real date and time)                                                                                                                             |
| 11  | **OK**              | **Action** Export requested: our two exports (and the owner's data exports); details `sensitive_read` `true`                                                                                                                             |
| 12  | **OK**              | "Entries are kept as long as the service keeps them (36 months). The oldest entries shown are from Dec 1, 2023."; "Only an Administrator can change this."; no **Save**                                                                  |
| 13  | **OK**              | owner: 12 months, **Save**: "Keep entries for a shorter time? Entries older than 12 months will be removed for good at the next daily clean-up..."; **Remove older entries**: "Entries are kept for 12 months. The oldest entries shown are from Dec 1, 2025."; a new "Tenant settings audit log updated" entry |
| 14  | **OK**              | **36 months (the longest)** saved without a question                                                                                                                                                                                     |
| 15  | **OK** (text fixed) | 1 month (bug 4: "kept for 1 months"), `retention:run` as written: "nothing to drop (every month is within its retention period)", "no organisation has audit entries past its own retention": the oldest Acme entry is from today, so no **Audit log purged** entry; set back to 36 |
| 16  | **OK**              | viewer and technician: no **Audit log** in Settings; `/settings/audit-log` "You do not have access to this page"                                                                                                                         |
| 17  | **OK**              | 390 px: cards, a tap opens the panel, page width 390 (no sideways scroll) ([screenshot](m5-checklist-run-2026-12-09/aud-17-phone.png)); 768 px: the table 734 px wide in a 768 px window, all four columns                                |
| 18  | **OK**              | Dark: the log and the panel readable ([screenshot](m5-checklist-run-2026-12-09/aud-18-dark.png)); the look by eye is the founder's                                                                                                       |
| 19  | **OK**              | LAP00004 archived; **Asset archived**: "Asset: LAP00004 - EliteBook 840 G10 (Lab)" with the link; licence entries "Licence updated" / "Licence: ..." in the list, the panel and the **Action** menu                                       |
| 20  | **OK** (note)       | Nothing to check                                                                                                                                                                                                                         |

## 0.5.4 webhooks

| #   | Result              | How it was checked                                                                                                                                                                                                                      |
| --- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK** (text fixed) | The sentence, **Add endpoint**, and Acme's demo endpoints (two **Paused after failures**, see Observations) instead of "No webhook endpoints yet"                                                                                         |
| 2   | **OK**              | `http://example.com/hook`: "Use an https:// address: events carry your organisation's data."                                                                                                                                            |
| 3   | **OK**              | Both: "This address is on a private or reserved network (or the cloud metadata service); events are never sent there."                                                                                                                  |
| 4   | **OK** (text fixed) | The local receiver `http://host.docker.internal:61740/hook` (allow-listed), `Test bin`, three events: **Endpoint added**, `whsec_...`, "Copy this secret now. You will not see it again."; **Copy secret** put it on the clipboard ([screenshot](m5-checklist-run-2026-12-09/hook-04-secret.png)) |
| 5   | **OK**              | **I have copied the secret**; the endpoint page (reloaded) does not hold the secret                                                                                                                                                     |
| 6   | **OK**              | **Send test event**: the receiver got `POST` `"type":"ping"` with `x-signature` `v1=...`, `x-timestamp`, `x-event-id`, `x-delivery-id`; the log "ping Delivered 200"                                                                    |
| 7   | **OK** (text fixed) | **New asset** (Laptops), **Save**: `asset.created` with the asset under `data` (LAP00116, "Webhook test laptop", status Ready to deploy ...); the log **Delivered**                                                                     |
| 8   | **OK**              | Check out to Alice Johansen, then **Status** In repair: `asset.checked_out` (`context.person_id`) and `asset.status_changed` (`context.previous_status_id`); no `asset.updated`                                                         |
| 9   | **OK**              | The delivery: request headers, the JSON body, the answer (HTTP 200, body "ok"), the try list ([screenshot](m5-checklist-run-2026-12-09/hook-09-delivery.png))                                                                         |
| 10  | **OK**              | URL to `/missing` (404), another asset: **Will retry**, **404**, "The endpoint answered HTTP 404; only a 2xx answer counts as delivered.", **Next attempt** a minute later ([screenshot](m5-checklist-run-2026-12-09/hook-10-retry.png)); the 5- and 25-minute tries were not waited for |
| 11  | **OK**              | URL back, **Send again**: the receiver got the **same** `x-event-id` (…96f0d157) with a new `x-delivery-id`; the log "Sent again ... Delivered 200"                                                                                     |
| 12  | **OK**              | Guide 18's Node sample with the secret on the last received body: `true`; one character changed: `false`                                                                                                                              |
| 13  | **OK**              | **Rotate secret**, keep 24 hours: a new secret once; "The old secret also works until Dec 10, 2026, 11:19 AM"; test event `x-signature: v1=...,v1=...`, the new and the old secret both verify                                         |
| 14  | **OK**              | **Stop the old secret now**: "The old secret stopped working now."; test event one `v1=`, verifies with the new secret                                                                                                                  |
| 15  | **OK**              | **Pause**: "This endpoint is paused."; a new asset: nothing received, no delivery in the log; **Resume**, another asset: `asset.created` received                                                                                       |
| 16  | Not run (optional)  | Takes a day. Seen anyway on the demo endpoints: paused after 50 failures in a row, "Webhook paused" in Mailpit for the owner (see Observations)                                                                                         |
| 17  | **OK**              | admin and viewer: no **Webhooks** in Settings; `/settings/webhooks` "You do not have access to this page"                                                                                                                               |
| 18  | **OK**              | 390 px, light and dark: the list, the add dialog and the endpoint page with its log are 390 px wide (no sideways scroll), the long URL wraps ([screenshot](m5-checklist-run-2026-12-09/hook-18-endpoint-dark.png)); a delivery's details were not opened at that width |
| 19  | **OK**              | **Delete**: "Delete this endpoint? We stop sending events to ... This cannot be undone."; gone from the list; a new asset: nothing received                                                                                              |

## 0.5.5 developer docs

| #   | Result              | How it was checked                                                                                                                                                                                                           |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | "Woohoo! Your API description is valid.", `API reference: build\api-reference\index.html (3768 KB)`                                                                                                                       |
| 2   | **OK**              | Opened from disk with the network off: **Asset Tracker API reference**, the areas (Auth, System, Search, Access, Assets, Custody ... Webhooks), the search box; only the Redocly logo is missing offline                       |
| 3   | **OK**              | **Check out an asset**: the description, "permission asset:checkout", `Idempotency-Key` required, `person_id`, `expected_return`, `note`, the responses (201, 400 ... 429) with examples, a curl sample ([screenshot](m5-checklist-run-2026-12-09/docs-03-checkout.png)) |
| 4   | **OK** (text fixed) | Search `checkout` finds Check out an asset ([screenshot](m5-checklist-run-2026-12-09/docs-04-search.png)); its 422: `type`, `title`, `status` 422, `code` `validation`; **Errors** says the catalogue is the `x-problem-codes` extension |
| 5   | **OK**              | **Settings > API keys** is there: a key `Checklist docs` with only **See assets** (`asset:read`), shape `xxxxxxxxxxxx.xxxx...`                                                                                              |
| 6   | **OK**              | `asset-tracker.postman_collection.json`: "Asset Tracker API", Postman v2.1, 33 folders, 302 requests, variables `baseUrl`, `apiKey`; run with `newman@6.2.1` (the Postman app is not on this PC)                             |
| 7   | **OK** (text fixed) | `baseUrl=http://localhost:61701`, `apiKey` = the key: **Assets > List and search assets** `200`, 50 assets in `data`, `page.next_cursor` set                                                                                |
| 8   | **OK**              | **Create location**: `403`, `"code": "forbidden"`, a problem document with `request_id` (the request carried its `Idempotency-Key`)                                                                                         |
| 9   | **OK**              | PowerShell `Invoke-RestMethod ...?limit=2`: two assets; the page loop of pagination.md as written: "1396 assets" = the live Acme assets in the database                                                                    |
| 10  | **OK**              | Both pages read; all 62 codes of the catalogue have a "How to fix it" (plain English: the founder's judgement)                                                                                                             |
| 11  | **OK**              | **Revoke** in Settings > API keys; step 7 again: `401` `unauthorized`                                                                                                                                                       |
| 12  | Not runnable here   | The founder's decision (ED-76 questions 1 and 2)                                                                                                                                                                            |

## 0.5.5 API keys

| #   | Result              | How it was checked                                                                                                                                                                                                                  |
| --- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | "An API key lets a script or another system use Asset Tracker for you. ..."; **No API keys yet**; **Create API key**                                                                                                                |
| 2   | **OK**              | Grouped by area ("All of Assets", "All of People and users" ...); **Read only**: "19 chosen", all "See ..." (and "Search"); no permission to manage API keys                                                                         |
| 3   | **OK**              | **Clear** "0 chosen", **Custodian** "6 chosen", **Create key**: **Your new API key**, "Copy it now. You will not see it again.", **Copy key** (the clipboard held the key), a curl example ([screenshot](m5-checklist-run-2026-12-09/key-03-secret.png)) |
| 4   | **OK** (text fixed) | "Checklist ... Owner: Acme Owner, Active, 6 permissions, Mar 9, 2027, Created: Dec 9, 2026, Never used"; the key nowhere in the page                                                                                                 |
| 5   | **OK**              | `200`, `RateLimit-Limit: 120`, `RateLimit-Remaining: 119`, `RateLimit-Reset: 33`                                                                                                                                                    |
| 6   | **OK**              | "Dec 9, 2026, 11:06 AM from 172.19.0.1"                                                                                                                                                                                             |
| 7   | **OK**              | `/v1/webhooks`: `403` `forbidden`                                                                                                                                                                                                   |
| 8   | **OK** (text fixed) | `POST /v1/assets/{id}/checkout` with the key and an `Idempotency-Key`: `201`; LAP00109 "Assigned to Bjorn Haugen" on the web (the first asset tried was not deployable: `409 asset-not-deployable`)                                    |
| 9   | **OK**              | **Who**: "Checklist custodian (API key)" ([screenshot](m5-checklist-run-2026-12-09/key-09-audit.png))                                                                                                                                |
| 10  | **OK** (note)       | `acme: API rate limit = 5 requests per minute`; after 30 s: `Limit 5`, Remaining 3, 2, 1, 0, then `429` `too-many-requests` with `Retry-After: 20` (Remaining started at 3: a step-8 request was in the same minute)                  |
| 11  | **OK**              | While limited: the web's Assets "1-50 of 1396", the session's API call `200`; the key still `429`                                                                                                                                   |
| 12  | **OK**              | `acme: API rate limit = the default (RATE_LIMIT_PER_MINUTE)`; a minute later `200`, `Limit 120`, `Remaining 119`                                                                                                                    |
| 13  | **OK**              | "Revoke key "Checklist"? Scripts using it stop working at once. You cannot undo this."; **Revoked**; step 5 `401`                                                                                                                   |
| 14  | **OK**              | An expired key made for the step (created, then its expiry moved into the past in the database): **Active** 1, **Expired** 1, **Revoked** 4, **All** 6, each only its own                                                             |
| 15  | **OK**              | admin and viewer: no **API keys** in Settings; `/settings/api-keys` "You do not have access to this page"                                                                                                                           |
| 16  | **OK**              | 390 px, light and dark: cards (no table), the create dialog and the key shown once fit, page width 390 ([screenshot](m5-checklist-run-2026-12-09/key-16-secret-dark.png)); the look by eye is the founder's                          |

## What only the founder can judge

- The phone: the licences on Expo Go (P1-P9), airplane mode, Undo, the screen reader.
- A real Snipe-IT (a design partner's, his own or the public demo): S1, the real counts, the hosted rate limit (S20),
  files.
- The look of every new screen in light and dark by eye (this run checked texts, states and widths).
- The decisions: ED-76 questions 1 and 2 (developer docs 12); the bugs above; the demo webhook endpoints.

## Notes on the run

- The four sections of the parent run and the two parallel ones (Snipe-IT, reports) shared the stack; the Snipe-IT
  section's data is in every later count, said where it matters.
- A script error while redoing API keys step 8 checked out about 20 demo laptops to Bjorn Haugen with the Custodian
  key (each `201`); it changed no result above (the stack was removed afterwards).
- Screenshots: [m5-checklist-run-2026-12-09/](m5-checklist-run-2026-12-09/) (29; the rest kept out of the repository).
