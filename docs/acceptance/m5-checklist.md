# M5 checklist: migration, licences, reports, API

The founder's checks of the M5 stories, one section per release, in the style of [the M4 checklist](m4-checklist.md).
Mark every step **OK** or **Not OK** with a note.

- Words in **bold** are labels on the screen, exactly as written there.
- Demo users: password `Demo-Passw0rd-2026`; `owner@acme.example` (Administrator) needs the 6-digit code (setup key
  `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`); `admin@acme.example` is an Asset manager, `viewer@acme.example` a Viewer.
- The local stack is the one of [getting started](../getting-started.md) (`docker compose up -d --build` in the
  repository, the web app at http://localhost:3001, Mailpit at http://localhost:8025).

## 0.5.1 checklist: software licences

Licences with an encrypted key, seats for people and devices, expiry and warranty alerts, CSV import (M5-LIC-01..04,
ED-66). User guide [14](../guides/14-software-licences.md). About 30 minutes.

- Written for **version 0.5.1** (unreleased). Before release (AUDIT B.63) the whole API suite ran directly and through
  PgBouncer, including 40 seat assignments at the same moment on a 7-seat licence (exactly 7 succeeded), the key
  checked absent from reads, lists, the audit log, events, the import reports and the data export.
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (migration 0300 runs by itself).
- The demo organisations come with **13 demo licences** (guide 14, "The demo licences"; a stack seeded before adds them
  on this `up`, the `migrate` log says `demo licences: 13 added`): **Adobe Creative Cloud All Apps** expires in 20 days,
  **Zoom Workplace Pro** expired 10 days ago, **AutoCAD LT** is full (3 of 3), **Visual Studio Professional 2022** is
  over-assigned (6 in use, 4 seats). The steps below add licences of your own next to them.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this                                                                                                                                                                                                                                             | Expected                                                                                                                                                                  | OK / Not OK, note |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | Sign in as `admin@acme.example` (Asset manager). Open **Licences** in the menu                                                                                                                                                                      | The page **Licences** with the 13 demo licences; Adobe Creative Cloud All Apps shows **Expiring soon**, Zoom Workplace Pro **Expired**, Visual Studio Professional 2022 **Over-assigned** |                   |
| 2   | **New licence**: Product `Adobe Creative Cloud`, Seats `2`, Expiry date a year from today, Licence key `ABCD-1234-EFGH`, **Create licence**                                                                                                         | "Adobe Creative Cloud created."; the licence opens with "0 of 2 seats used"; the list shows **Key stored**, never the key                                                 |                   |
| 2a  | **New licence**, next to **Publisher** press **New publisher**: Name `Figma`, **Create publisher**; then **Cancel** the licence. Same in **Settings > Models**, **New model**: **New manufacturer**                                                    | "Publisher "Figma" added."; Publisher shows Figma and has the focus; Figma is in **Settings > Manufacturers**. Typing `Figma` again (in the model form) says "This value is already in use." under **Name**; a new name says "Manufacturer "<name>" added." and is chosen in **Manufacturer** |                   |
| 3   | **Assign seat**, **Person**: pick a person, **Assign seat**                                                                                                                                                                                         | "1 of 2 seats used"; the person is in **In use**                                                                                                                          |                   |
| 4   | **Assign seat**, **Device**: pick an asset, **Assign seat**                                                                                                                                                                                         | "2 of 2 seats used"; the device is in **In use**                                                                                                                          |                   |
| 5   | **Assign seat** again with another person                                                                                                                                                                                                           | Refused: "All 2 seats of Adobe Creative Cloud are in use. Free a seat or raise the number of seats." (or the dialog says no seat is free); still 2 of 2                   |                   |
| 6   | Open the asset of step 4 (Assets list)                                                                                                                                                                                                              | A **Licences** card with Adobe Creative Cloud                                                                                                                             |                   |
| 7   | Back on the licence: **Show key**                                                                                                                                                                                                                   | `ABCD-1234-EFGH` with a copy button and "This was recorded in the audit log."                                                                                             |                   |
| 8   | The audit log has no screen yet (M5-AUD): in a terminal run `docker compose exec postgres psql -U postgres -d app -c "select action, at, diff from app.audit_log where action like 'license.%' order by at"`                                        | `license.created`, two `license.seat_assigned` and one `license.key_revealed` (with `sensitive_read`); `ABCD-1234-EFGH` appears in none of them                           |                   |
| 9   | Sign in as `viewer@acme.example`, open the licence                                                                                                                                                                                                  | The licence and its seats are shown; no **Show key**, no **Assign seat**, no edit                                                                                         |                   |
| 10  | As `admin@acme.example`: on the person's seat **Give to someone else**, pick another person, **Give seat**; then open the **History** tab                                                                                                           | The new person holds the seat; History shows both, the first one freed                                                                                                    |                   |
| 11  | **Free seat** on the device's seat, then **Edit** the licence: Seats `1`, **Save changes**; then **Assign seat** to the device again                                                                                                                | Saved with 1 of 1; the new assignment is refused: all seats in use                                                                                                        |                   |
| 12  | **Edit**: Seats `0` (lower than the 1 in use), **Save changes**; on **Licences** tick **Over-assigned only**                                                                                                                                        | The licence shows **Over-assigned** and a warning banner; the filter lists it (and the demo Visual Studio Professional 2022). Set Seats back to `2` |                   |
| 13  | Expiry alert: **New licence** `Zoom Pro`, Seats `5`, Expiry date **10 days from today**                                                                                                                                                             | Created; in the list with **Expiring soon**; **Expiring** > Within 30 days lists it and the demo Adobe Creative Cloud All Apps |                   |
| 14  | Warranty alert: open any asset, edit it, set **Warranty ends** to **20 days from today**, save                                                                                                                                                      | Saved                                                                                                                                                                     |                   |
| 15  | In a terminal in the repo: `docker compose run --rm --entrypoint node scheduler dist/cli/main.js alerts:expiry --slug acme`                                                                                                                         | `acme <today>: 1 licence alert(s), 1 warranty alert(s) raised` on a stack created with the demo licences. On a stack that got them on this day's `up` the scheduler had already done its once-a-day run before they existed, so this command raises theirs too: `4 licence alert(s), 3 warranty alert(s) raised` (Zoom Pro, Adobe Creative Cloud All Apps, Slack Business+, ESET PROTECT Entry; your asset and two demo loaner Chromebooks, for example CHR-00009 and CHR-00010) |                   |
| 16  | Wait half a minute, then as `owner@acme.example` open the bell                                                                                                                                                                                      | "Licence expiring: Zoom Pro" (ends on the date, in 10 days) and "Warranty ending: <asset>", next to the alerts of the demo licences and assets |                   |
| 17  | Run the command of step 15 again                                                                                                                                                                                                                    | `0 licence alert(s), 0 warranty alert(s) raised` (each alert once)                                                                                                        |                   |
| 18  | **Settings > Organisation > Expiry alerts**: licence alerts `90, 10`, **Save alert settings**                                                                                                                                                       | "Expiry alert settings saved."                                                                                                                                            |                   |
| 19  | Import licences: save a CSV with the lines `Product,Seats,Product Key,Expiration Date` / `Microsoft 365,25,M365-KEY-0001,2027-06-30` / `Slack Pro,10,,`; **Imports > New import**, type **Licences**, **Continue**, upload, check the matched columns, **Continue** (the dry run runs by itself), then **Import 2 rows** | Dry run: 2 Will create; no import screen shows the key: **Match columns** shows `[hidden]` for Product Key in **Examples** and **First rows of your file**, the dry run and the result show no key, a row with an error shows its key as `[hidden]` in **Download error report**; after the import both licences are on **Licences**; Microsoft 365 **Show key** gives `M365-KEY-0001` |                   |
| 20  | Import seats: a CSV `License,Assigned to` / `Microsoft 365,<an email of a person in Acme>`; type **Licence seats**; dry run and **Import 1 row** (the licence is found by its exact name, not the demo Microsoft 365 Business Standard) | 1 seat created; the licence shows "1 of 25 seats used"                                                                                                                    |                   |
| 21  | Still as `owner@acme.example` (an Administrator; the Asset manager has no **Data export**): **Settings > Data export**, **Export all data**, download, open `data/licenses.csv`                                                                                                                                                                 | The licences are there with their seats in `data/license_seats.csv`; no key column and no key anywhere in the archive                                                     |                   |
| 22  | Note: the Free plan's 25-licence limit is not enforced yet (billing, M6)                                                                                                                                                                            | (nothing to check)                                                                                                                                                        |                   |

### On the phone (Expo Go)

The phone app in Expo Go against the same stack (guide 10), signed in as `admin@acme.example` (an Asset manager can
give and free seats; `technician@acme.example` only sees them). Guide 14, "On the phone". About 10 minutes.

| #   | Do this                                                                                                                                                                                       | Expected                                                                                                                                                                                                     | OK / Not OK, note |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| P1  | On the web open **Microsoft Office LTSC Standard 2021**, **In use**: note a demo laptop there and one that is not (Assets list). On the phone **Scan** the label of the first (or type its tag) | Its card has a **Licences** section with the licences it holds, among them Microsoft Office LTSC Standard 2021 with its publisher (Microsoft) and "since <date>", no badge (perpetual) |                   |
| P2  | Scan the second laptop, **Add licence**                                                                                                                                                       | A sheet **Add licence** slides up; each licence shows "<used> of <seats> seats used"; **AutoCAD LT** is greyed out with "Full: every seat is in use", **Visual Studio Professional 2022** with "Over-assigned: ..."; the ones the laptop already holds with "Already holds a seat" |                   |
| P3  | Type `Office`, choose **Microsoft Office LTSC Standard 2021**, **Give a seat to <tag>**                                                                                                         | The sheet closes; **Seat given** with **Undo (10s)** counting down; the licence is in the card's list. On the web the licence shows one more seat used and the laptop under **In use**                        |                   |
| P4  | Under the new seat **Free seat**, then **Free seat** again to confirm                                                                                                                         | "Free this seat ...?" first; then **Seat freed**; the licence leaves the card; on the web it is back to the count before P3 and the seat is in **History**                                                   |                   |
| P5  | Turn on airplane mode, **Add licence**, choose Microsoft Office LTSC Standard 2021, **Give a seat to <tag>**                                                                                     | "Saved on this phone ... sent when the connection is back"; the card's queue banner shows 1 action waiting                                                                                                   |                   |
| P6  | Turn airplane mode off (or **Retry now**)                                                                                                                                                     | The banner says it was sent; the card lists the licence; on the web exactly **one** seat for this laptop (not two)                                                                                           |                   |
| P7  | Open a demo laptop that is checked out to a person (Assets list), then **Licences of <name>** under the holder; also on **Loaners**, a pool, scan a borrower's badge, **Licences**                     | The person view with their name and email and the licences they hold (for example Microsoft 365 Business Standard), the same badges and dates; **Add licence** and **Free seat** work there too          |                   |
| P8  | Sign out, sign in as `technician@acme.example`, scan the laptop of P1                                                                                                                         | The **Licences** section is there; no **Add licence** and no **Free seat**                                                                                                                                   |                   |
| P9  | Settings on the phone (**Me**): Light and Dark, and two other accents; open a card with licences and the **Add licence** sheet (as `admin@acme.example`)                                        | Readable in every combination; the badges say **Expired** / **Expiring soon** in words; TalkBack or VoiceOver reads each licence as one line and announces **Seat given**                                   |                   |

## 0.5.2 checklist: Snipe-IT importer

Move a Snipe-IT into Asset Tracker with its address and an API token: connection test, dry run, import, re-run,
counts (M5-SNIPE-01..05, ED-71). User guide [15](../guides/15-migrate-from-snipe-it.md). About 45 minutes plus the time
the import takes.

- Written for **version 0.5.2** (unreleased). Before release (AUDIT B.69) the API suite ran directly and through
  PgBouncer against a fake Snipe-IT built from Snipe-IT's public API documentation: a full import of every object type,
  a re-run without duplicates, a crash in the middle and a resume, 429 back-off, the private-address refusals, and a
  5,000-asset import. **It has never run against a real Snipe-IT**: this checklist is that run.
- You need a Snipe-IT you may read: a design partner's (anonymised is fine), your own, or the public demo
  `https://develop.snipeitapp.com` (shared and reset often, so counts move). A Snipe-IT running on this machine or your
  network: put its address in `.env` as `OUTBOUND_PRIVATE_ALLOWLIST` (for example `host.docker.internal:8080` for a
  Snipe-IT container published on port 8080, and use `http://host.docker.internal:8080` as the address), then
  `docker compose up -d`.
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (migration 0360 runs by itself).
- Sign in as `owner@acme.example` (Administrator). Write down before you start, in Snipe-IT: the number of assets,
  users, locations, licences, accessories and consumables (each list's total), and one asset that is checked out.

| #   | Do this | Expected | OK / Not OK, note |
| --- | ------- | -------- | ----------------- |
| S1  | In Snipe-IT: your name (top right) > **Manage API keys** > **Create new token**, name it "Asset Tracker", copy it | A long token is shown once |  |
| S2  | Sign in as `admin@acme.example` (Asset manager): look for the Snipe-IT import (Imports, Settings, palette); open `/imports/snipeit` | Not offered; the page says you do not have access |  |
| S3  | As `owner@acme.example`: **Imports** > **Import from Snipe-IT**. Enter the address and a WRONG token, **Test connection** | "The connection did not work": the token was refused (401), in words |  |
| S4  | Address `http://169.254.169.254`, any token, **Test connection**; then `http://localhost:8080` | Both refused: a private or reserved network address (the server does not connect) |  |
| S5  | The real address and token, **Test connection** | Connected, with the number of assets (equal to Snipe-IT's) and how long reading, history and files take |  |
| S6  | Leave **Save this connection for repeat imports** off. Keep all kinds ticked, tick **Include check-out history** (and **Include files** if the instance has few assets). **Start reading from Snipe-IT** | Progress by kind, counted in kinds ("Reading assets: 11 of 17 (65%)"), with the number of requests to Snipe-IT so far; if Snipe-IT slows us down, a line says "Snipe-IT asked us to slow down; continuing at <time>." and it continues by itself |  |
| S7  | While it reads: close the tab, wait a minute, open **Imports** > **Import from Snipe-IT** and the running import | It carried on (or finished); nothing started again |  |
| S8  | When it is **Ready for a dry run**: compare **In Snipe-IT** and **Read** for each kind | They are equal (a kind the token may not read says so in its reasons) |  |
| S9  | **Run the dry run**; open the **Assets** list in another tab | Nothing new in the Assets list. The table shows, per kind, would create / update / skip / problems; expand a line with problems: reasons in words |  |
| S10 | **Review rows** of assets | The spreadsheet-import review with every row; rows with problems say why; no button to import there (the Snipe-IT import does that) |  |
| S11 | Back on the Snipe-IT import: **Import N records** | Progress by kind; at the end the report: created / updated / skipped / problems per kind |  |
| S12 | Check counts: Assets list, People, Locations, Licences, Accessories, Consumables against what you wrote down | Equal, minus what the report lists as skipped or failed with a reason (companies are never imported) |  |
| S13 | Open the asset that is checked out in Snipe-IT | Checked out to the same person; its custom fields (Snipe-IT's) filled; with history ticked, its **History** shows Snipe-IT's check-outs and check-ins at their original dates |  |
| S14 | Open a licence that has a product key in Snipe-IT; **Show key** | The key, the same as in Snipe-IT; seats given to the same people and devices |  |
| S15 | If a Chromebook came from google2snipe: open it | Serial, model and the Google values (org unit, OS version, auto update expiration) as custom fields |  |
| S16 | **Imports** > **Import from Snipe-IT**: the saved connections list | Empty: the one-off connection (and its token) was deleted when the import finished |  |
| S17 | In Snipe-IT rename one asset. Start a new import, this time with **Save this connection for repeat imports** on (give it a name); read, dry run | The dry run creates **0** assets, people, locations and licences; it updates the renamed asset (and maybe more) |  |
| S18 | **Import**; check the counts of S12 again and the renamed asset | No duplicates; the asset has its new name |  |
| S19 | The saved connection: **Test**; then **Delete** | Test OK; after Delete it is gone from the list |  |
| S20 | Note the time the import of S11 took and the number of assets | Write it down (about 1 minute of reading per 120 pages at hosted Snipe-IT's 120 requests a minute) |  |

## 0.5.3 checklist: reports and dashboard

Eleven standard reports with filters, columns, sorting, CSV and XLSX export; the dashboard's widgets; straight-line
depreciation (M5-RPT-01..04, ED-72). User guide [16](../guides/16-reports.md). About 30 minutes.

- Written for **version 0.5.3** (unreleased). Before it (AUDIT B.70) the whole API suite ran directly and through
  PgBouncer, and every report's first page and every widget was measured at 50,000 assets (at most 233 ms, budget
  500 ms).
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (migrations 0380 and 0381 run by
  themselves). The demo data is enough: the Acme assets have costs, purchase dates and warranties, and its models have
  depreciation periods.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK, note |
| --- | ------- | -------- | ----------------- |
| 1   | Sign in as `admin@acme.example` (Asset manager), open **Reports** in the menu, then the **Inventory** card under **All reports** (since 2026-12-08 the menu opens the overview, steps 22 to 31) | The report opens on **Inventory** (address `/reports/run?report=inventory`) with every Acme asset; **Report** lists eleven reports | |
| 2   | **Filters**: pick a location (a building) | Only the assets of that place and the rooms inside it; the address changed | |
| 3   | Click the **Purchase date** heading twice | Newest purchase first; assets without a purchase date stay at the end both times | |
| 4   | **Columns**: hide **Serial**, show **Manufacturer**; then **Default columns** | The table follows; the defaults come back | |
| 5   | **Next** and **Previous** (Inventory has more than one page) | Other rows, then the first page again; no row twice | |
| 6   | Report **Cost summary**, **Group by** `Location` | One row per place and currency; the **Totals** under the table have one line per currency (mixed currencies say "each currency counted separately") | |
| 7   | Report **Warranty expiry**; then tick **Include ended warranties** | The warranties ending in 90 days, soonest first, with **Days left**; ended ones appear with a negative number | |
| 8   | Report **Licence expiry** | The demo licences that end in 90 days (Adobe Creative Cloud All Apps), with seats **In use** and **Free**; Zoom Workplace Pro only with **Include ended licences** | |
| 9   | Reports **Assets by location**, **Assets by assignee**, **Asset age**, **Check-out history**, **Loaners and overdue**, **Stocktake differences** one after the other | Each shows rows that fit the demo (checked-out laptops under their holders, overdue loans with **Days overdue**, ...); none shows an error | |
| 10  | Back on **Inventory** with a filter: **Export XLSX**; wait for **Download XLSX** and open the file in Excel or LibreOffice | One sheet, a bold header that stays in view, only the filtered rows and the shown columns; costs as numbers with a **Currency** column next to them; dates as dates | |
| 11  | **Export CSV** of **Cost summary** and open it | The same rows as the screen, amounts like `1299.00` with the currency beside them | |
| 12  | In a terminal: `docker compose exec postgres psql -U postgres -d app -c "select action, at from app.audit_log where action like 'export.%' order by at desc limit 6"` | `export.requested`, `export.completed` and `export.downloaded` for the exports of steps 10 and 11 | |
| 13  | **Settings > Models**, edit a laptop model: **Depreciation (months)** `36`, **Residual value (%)** `10`, save; open an asset of that model with a cost and a purchase date | The asset page shows **Book value** with today's value, the residual value, what is depreciated so far and **Fully depreciated on**; the value matches cost - (cost - residual) x months since purchase / 36 | |
| 14  | Edit that asset: **Depreciation period (months)** `12`, save | **Book value** now says **(set on this asset)** and uses 12 months; the report **Depreciation** shows the same value, with totals per currency | |
| 15  | Edit it again: **Residual value** larger than the purchase cost, save | Refused: the residual value must not be more than the purchase cost | |
| 16  | Open the **Dashboard** and scroll down | The tiles and **Needs attention**: **Overdue check-outs** lists each overdue asset with its holder (**Loan** or **Check-out**), due date and **days late**, the longest overdue first, with **Open the report** (one overdue list only, founder decision 2026-12-08); under **At a glance** three parts fill in one by one (placeholders first): status, category and place bars, expiring warranties and licences, recent activity; **Low stock** is a panel under **Needs attention** | |
| 17  | Click a bar of **By status** | The asset list opens filtered by that status | |
| 18  | Sign in as `viewer@acme.example` | No **Reports** in the menu; `/reports` says you do not have access; the dashboard and its widgets still show | |
| 19  | Sign in as `technician@acme.example` | Same as step 18 | |
| 20  | Optional, a site-limited user (guide 06): sign in as a user limited to one building, open **Reports** > **Inventory** and the dashboard | Only that building's assets everywhere, also in an export | |
| 21  | Note: the phone has no reports; your own reports and dashboards, and other depreciation methods, are v2 | | |
| 22  | Reports overview (founder request 2026-12-08): as `admin@acme.example` open **Reports** | **Period** `Last 30 days`; under it the dates compared ("... compared with ..."); **Summary** with six cards (Overdue returns, Licences with no free seats, Licences expiring in 30 days, Warranties ending in 30 days, Open repairs, Missing in stocktakes), each with its number and the change ("20% vs <date> (<the number then>)", "was 0 on <date>" when there was nothing before, or "no change") | |
| 23  | Press **About these numbers** next to **Summary** | It says "Days are counted in UTC.", "Now, compared with <the first day>." (the five first cards count now against the first day of the period) and "Missing in stocktakes counts the stocktakes completed in the period, compared with the same length of time before." | |
| 24  | Click **Overdue returns** | The report **Assets by assignee** with **Overdue only**; the same number of rows as the card (archived assets aside). Back; **Warranties ending in 30 days** opens **Warranty expiry** with 30 days; **Open repairs** opens the repairs list | |
| 25  | Under **Activity**: the charts **Assets**, **People**, **Stock**, **Licences** | A line per series with its total in the legend, the previous period as a faint dashed line; pointing at a chart shows every series' number that day; a chart without data says "Nothing happened in this period." | |
| 26  | Press Tab until a chart is focused, then the arrow keys | The readout moves day by day (a screen reader reads it); Escape closes it | |
| 27  | **Show the numbers** under a chart; then **Download CSV** | A table with a row per day and the previous period under each number; the CSV has the same numbers | |
| 28  | **Period**: `Last 90 days`, then `Last 12 months`, then **Custom** with two dates and **Show** | The charts are per week, then per month, then per day again for a short period; the address keeps the period (reload: same page); a start after the end is refused | |
| 29  | **All reports** | Eleven cards in five groups (Assets, Custody and loans, Licences, Money, Stocktake), each with an icon and one line; each opens its report | |
| 30  | An old link: `/reports?report=cost_summary&group_by=location` | Opens the **Cost summary** grouped by location on `/reports/run` | |
| 31  | Optional: a user limited to one building; then the overview on a phone (or a narrow window) | Smaller numbers (that building only; licence cards stay organisation-wide); on the phone the cards are one column and the charts fit, nothing scrolls sideways | |

## 0.5.4 checklist: the audit log

Settings > **Audit log**: the list of every change with filters, the details of one change with its before and after,
export, and how long entries are kept (M5-AUD-01/02, ED-73). User guide [17](../guides/17-audit-log.md). About 20
minutes.

- Written for **version 0.5.4** (unreleased). Before it (AUDIT B.71) the whole API suite ran directly and through
  PgBouncer, including a test with two organisations where one organisation's clean-up never touched the other's
  entries.
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (migration 0400 runs by itself).
  The demo data is enough; make a few changes first (edit an asset, check one out, change a licence's key) so the log
  has something recent.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK, note |
| --- | ------- | -------- | ----------------- |
| 1   | Sign in as `admin@acme.example` (Asset manager), **Settings** > **Audit log** | The newest changes first: **When and who**, **Action** (plain words with the exact name under it), **Record** (and **From where** on a wide screen); your own changes from just now at the top | |
| 2   | **Who**: pick yourself | Only your changes; the address changed (reload: same filter) | |
| 3   | **Kind of record** `Asset`, then **Action** `Asset updated`; then **From** and **To** set to today | Only asset edits of today; **Clear filters** brings everything back | |
| 4   | **Next** and **Previous** | Other entries, then the first page again; no entry twice | |
| 5   | Click an asset edit | A panel: when, who, the record as a link, IP address, request ID, browser; **Changes** with **Before** and **After** of each changed field | |
| 6   | Click the record link | The asset's page opens | |
| 7   | Back; open the entry of the licence whose key you changed | No key anywhere; **Changes** says "This entry has no field changes." and **Details** says `key_changed` `true`; a secret field, when an entry has one, shows **Hidden** | |
| 8   | In the panel: **Show all changes to this record** | Only that record's entries; a chip with its name; the cross on the chip shows everything again | |
| 9   | **Export CSV** with a filter set; download when ready and open it | Only the filtered entries; columns `at`, `actor`, `action`, `entity_type`, `entity_name`, `ip`, ..., `changes`; no secret anywhere in the file | |
| 10  | **Export XLSX** | The same in a sheet; **at** is a real date and time | |
| 11  | Back in the log: filter **Action** `Export requested` | Your two exports; their details say `sensitive_read` | |
| 12  | **How long entries are kept** as the Asset manager | "Entries are kept as long as the service keeps them (36 months) ..."; **Only an Administrator can change this.** | |
| 13  | Sign in as `owner@acme.example` (Administrator, with the 6-digit code), **Settings** > **Audit log**, **Keep entries for** `12 months`, **Save** | A question: entries older than 12 months will be removed for good; confirm; the panel says 12 months and the oldest date kept; the log has a new entry for the change | |
| 14  | Set it back to **36 months (the longest)** | Saved without a question (nothing is removed) | |
| 15  | Optional, in a terminal (removes old entries for good, so only on demo data): set 1 month in the screen, then `docker compose run --rm --entrypoint node scheduler dist/cli/main.js retention:run` | It prints how many entries it removed for Acme; the log has an **Audit log purged** entry by **System** with the number and the date; set the retention back afterwards. On a stack made this month nothing is old enough: it prints "nothing to drop" and "no organisation has audit entries past its own retention", and no purge entry is written | |
| 16  | Sign in as `viewer@acme.example`, then `technician@acme.example` | No **Audit log** in **Settings**; `/settings/audit-log` says you do not have access | |
| 17  | On a phone (or a window about 390 px wide), as `admin@acme.example`; then a window about 768 px wide | Phone: each entry is a card (the action in bold, the record, then who and when); tap opens the panel; nothing scrolls sideways. 768 px: the table, every column visible without scrolling | |
| 18  | Switch the theme to **Dark** and repeat steps 1 and 5 | Everything readable; **Hidden** and the before/after colours still clear | |
| 19  | Archive an asset (asset page, **Archive**), then filter **Action** `Asset archived` | The entry's record reads "Asset: <tag> - <name>" (an archived asset still exists) and links to the asset; licence entries read "Licence updated" / "Licence: ..." everywhere (list, panel, filter menus) | |
| 20  | Note: the phone app has no audit log; plan-based retention (Free, Starter, Pro) comes with billing in M6 (founder question in ED-73) | | |

## 0.5.4 checklist: webhooks

Endpoints that receive signed events, retries, the delivery log, replay and secret rotation (M5-HOOK-01..03, ED-74).
User guide [18](../guides/18-webhooks.md). About 30 minutes.

- Written for **version 0.5.4** (unreleased). Before it (AUDIT B.72) the whole API suite ran directly and through
  PgBouncer, with a local receiver, hostile DNS and redirect fixtures, and the first attempt was measured at 2.9 s
  p95 after the change (budget 30 s).
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (migration 0420 runs by itself).
  The **worker** container sends the webhooks: `docker compose ps` must show it running.
- A receiver: open **https://webhook.site** in another tab (free, no account). It shows **Your unique URL**
  (`https://webhook.site/<id>`) and every request it gets. It is a public service: send only the demo data to it.
  Without internet, a local receiver works instead: in a terminal `npx http-echo-server 9999` (or any small server on
  port 9999), put `OUTBOUND_PRIVATE_ALLOWLIST=host.docker.internal:9999` in `.env`, `docker compose up -d`, and use
  `http://host.docker.internal:9999/hook` as the address below.
- Webhooks are for Administrators: sign in as `owner@acme.example` (with the 6-digit code).

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK, note |
| --- | ------- | -------- | ----------------- |
| 1   | **Settings > Webhooks** | The page explains webhooks in a sentence; **Add endpoint**; the demo endpoints of Acme (helpdesk, chat channel, an old CRM; their addresses do not exist, so they show failures or **Paused after failures**), or **No webhook endpoints yet** in an organisation without them | |
| 2   | **Add endpoint**: URL `http://example.com/hook` | Refused under the URL: use an https:// address | |
| 3   | URL `https://169.254.169.254/latest`, then `https://localhost/x` | Refused: a private or reserved address (cloud metadata, this computer) | |
| 4   | URL = your webhook.site URL, description `Test bin`, tick "An asset was added." (`asset.created`), "An asset was checked out ..." (`asset.checked_out`) and "An asset got another status ..." (`asset.status_changed`), **Add endpoint** | **Endpoint added** with the **Signing secret** (`whsec_...`) and the warning that you will not see it again; **Copy secret** copies it (paste it into a note: step 12 needs it) | |
| 5   | **I have copied the secret**; reopen the endpoint | The secret is not shown anywhere any more | |
| 6   | **Send test event** | On webhook.site within a few seconds: a `POST` with `"type": "ping"` and headers `x-signature` (`v1=...`), `x-timestamp`, `x-event-id`, `x-delivery-id`; on our page the **Delivery log** shows it **Delivered** with **200** | |
| 7   | **Assets > New asset** (a category is enough), **Save**; wait a few seconds | webhook.site gets `"type": "asset.created"` with the asset under `data` (tag, name, status... as on the asset page); the log shows it **Delivered** | |
| 8   | Check out that asset to a person; then change its status (Edit, **Status**) | Two more: `asset.checked_out` (with `context.person_id`) and `asset.status_changed` (with `context.previous_status_id`); the status edit does not also send `asset.updated` (not ticked) | |
| 9   | Open a delivery in the log | The request headers and the JSON body as sent, the answer (status and body) and the try list | |
| 10  | **Edit**: URL `https://webhook.site/00000000-0000-0000-0000-000000000000` (an address that answers 404), save; add another asset | The log shows the delivery **Will retry** with **404** and the error "only a 2xx answer counts"; the next try is about a minute later, then 5 minutes, then 25 | |
| 11  | **Edit** back to your URL; on the failed delivery press **Send again** | A new delivery (it says it replays the old one) arrives at webhook.site with the **same** `x-event-id` and a new `x-delivery-id` | |
| 12  | Optional, check a signature: save the raw body of a request from webhook.site into `body.json`, then run the PowerShell or Node sample of guide 18 with your secret, the `x-timestamp` and `x-signature` values | `True` (change one character of the body: `False`). Timestamps older than 5 minutes are refused by the sample: run it soon after | |
| 13  | **Rotate secret**, keep **24 hours**, confirm | A new secret shown once; the page says the old secret also works until tomorrow. **Send test event**: its `x-signature` has two values, `v1=...,v1=...` | |
| 14  | **Rotate secret** again with **Stop the old secret now** | **Send test event**: one `v1=` value only | |
| 15  | **Pause**; add an asset; **Resume** | Nothing arrives while paused and the log gets no delivery for that asset; after **Resume** new events arrive again | |
| 16  | Optional, auto-pause (takes a day with the real waits): point the endpoint at the 404 address of step 10 and leave it | After 8 tries over about 24 hours the delivery is **Failed**, the endpoint shows **Paused after failures**, and the bell (and Mailpit at http://localhost:8025) has **Webhook paused** for the Administrators | |
| 17  | Sign in as `admin@acme.example` (Asset manager), then `viewer@acme.example` | No **Webhooks** under Settings; `/settings/webhooks` says you do not have access | |
| 18  | On a phone or a narrow window (about 390 px): the list, the add dialog with the secret, an endpoint page with its log | Everything fits; long URLs and bodies wrap or scroll inside their box, the page never scrolls sideways; light and dark both readable | |
| 19  | **Delete** the endpoint (confirm) | It disappears from the list; webhook.site gets nothing more | |

## 0.5.5 checklist: developer docs

The API reference, the Postman collection and the developer docs (M5-API-03..05, ED-76). Guide
[20](../guides/20-use-the-api.md), developer docs [developers/](../developers/README.md). About 20 minutes. Needs
Node.js on this PC and, for steps 5 to 8, Postman (the free desktop app; Insomnia works too).

- Written for **version 0.5.5** (unreleased). Before it (AUDIT B.74) the conformance suite walked every operation of
  the API directly and through PgBouncer, and the UI-API parity check found no screen action without an operation.
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (no migration).
- The API answers at `http://localhost:3001/v1/...` (the web app forwards it) and at `http://localhost:3000/v1/...`.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK, note |
| --- | ------- | -------- | ----------------- |
| 1   | In the repository: `node docs/engineering/tools/build-api-reference.mjs` (the first run downloads the Redocly tool, about a minute) | It ends with `API reference: build\api-reference\index.html (... KB)`; no lint error | |
| 2   | Open `build\api-reference\index.html` in the browser (double-click; no server) | The **Asset Tracker API** reference: the areas on the left (Auth, Assets, Custody, ... Webhooks), a search box. Works with the network off (try airplane mode) | |
| 3   | Open **Custody > Check out an asset** | The description, the permission, the parameters (`Idempotency-Key` required), an **example request** (`person_id`, `expected_return`, `note`), the **responses** with an example answer, and a **curl** sample | |
| 4   | **Search** (or Ctrl+K) `checkout`, then open the **422** answer of **Check out an asset**, and the **Errors** section at the top | The search finds it; the problem example has `type`, `title`, `status`, `code`; **Errors** says where the error catalogue is (the reference has no separate page for the `Problem` schema) | |
| 5   | Make an API key. Sign in to http://localhost:3001 as `owner@acme.example`. If **Settings > API keys** is there, add a key named `Checklist` with the scope **asset:read** and copy it. If it is not there yet, open the browser's developer tools (F12) > **Console** and paste: `const me = await (await fetch('/v1/auth/me')).json(); const r = await fetch('/v1/api-keys', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': me.csrf_token }, body: JSON.stringify({ name: 'Checklist', scopes: ['asset:read'] }) }); (await r.json()).secret` | A key like `Ab3dE5fG7hJ9.xxxxxxxx...` (shown once: copy it) | |
| 6   | Postman: **Import** > the file `docs\developers\asset-tracker.postman_collection.json` | A collection **Asset Tracker API** with a folder per area and about 300 requests | |
| 7   | Collection > **Variables**: `baseUrl` = `http://localhost:3001`, `apiKey` = the key of step 5; **Save**. Open **Assets > List and search assets**, **Send** | `200` with `data` (the demo assets) and `page.next_cursor` | |
| 8   | Open **Locations > Create location**, **Send** (the example body) | `403` with `"code": "forbidden"`: the key has only `asset:read`. The body is a problem document with `request_id` | |
| 9   | PowerShell: `$h = @{ Authorization = "Bearer <the key>" }; Invoke-RestMethod -Uri "http://localhost:3001/v1/assets?limit=2" -Headers $h` | Two assets. Then the page loop of [pagination](../developers/pagination.md#read-every-page) with `$env:AT_BASE_URL = "http://localhost:3001"`: it prints the number of demo assets | |
| 10  | Read [getting started](../developers/getting-started.md) and [errors](../developers/errors.md) | Plain English; the catalogue at the end of errors has a "How to fix it" for every code | |
| 11  | Revoke the key: in **Settings > API keys** (when there), or in the console: `await fetch('/v1/api-keys/<id>', { method: 'DELETE', headers: { 'x-csrf-token': me.csrf_token } })` with the id of step 5's answer; then **Send** step 7 again | `401` `unauthorized` | |
| 12  | Decide the founder questions 1 and 2 of ED-76 ([decisions.md](../engineering/decisions.md)): publish the docs site, publish the npm package | Your decision noted here | |

## 0.5.5 checklist: API keys

Keys for scripts with chosen permissions, shown once, revoked at once, and the per-organisation rate limit
(M5-API-01, M5-API-02, ED-75). User guide [19](../guides/19-api-keys.md). About 25 minutes.

- Written for **version 0.5.5** (unreleased). Before it (AUDIT B.73) the whole API suite ran directly and through
  PgBouncer, including an API-key pass of the route replay and the site-limited replay.
- Bring the stack up to date first: `git pull`, then `docker compose up -d --build` (migration 0440 runs by itself).
- API keys are for Administrators: sign in as `owner@acme.example` (with the 6-digit code).
- The API is at `http://localhost:3000`. The commands below are for PowerShell; with `curl` use
  `curl -i -H "Authorization: Bearer <key>" http://localhost:3000/v1/assets?limit=2`.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK, note |
| --- | ------- | -------- | ----------------- |
| 1   | **Settings > API keys** | A sentence about API keys; **No API keys yet** (or the list); **Create API key** | |
| 2   | **Create API key**: name `Checklist`, **Expires** In 90 days, quick choice **Read only** | The permissions are grouped by area; **Read only** ticks only "See ..." permissions; the counter says how many are chosen; there is no permission to manage API keys | |
| 3   | **Clear**, then quick choice **Custodian: check out / check in**; **Create key** | **Your new API key** with the warning **Copy it now. You will not see it again.**, **Copy key** and a `curl` example. **Copy key** and paste it into a note | |
| 4   | **Done** | The list shows `Checklist`, the owner (your name, "Acme Owner"), the number of permissions, created today, expires in 90 days, **Never used**, **Active**. Opening the dialog again never shows the key | |
| 5   | PowerShell: `$h = @{ Authorization = "Bearer <your key>" }` then `Invoke-WebRequest http://localhost:3000/v1/assets?limit=2 -Headers $h \| Select-Object StatusCode, Headers` | `200`; the headers include `RateLimit-Limit: 120`, `RateLimit-Remaining: 119` (or a little less) and `RateLimit-Reset` | |
| 6   | Reload **Settings > API keys** | **Last used** is now, with the address `172.x` or `127.0.0.1` | |
| 7   | `Invoke-RestMethod http://localhost:3000/v1/webhooks -Headers $h` | Refused with `403` (the key has no webhook permission) | |
| 8   | Check out an asset with the key: `Invoke-RestMethod -Method Post http://localhost:3000/v1/assets/<asset id>/checkout -Headers ($h + @{ "Idempotency-Key" = "checklist-0001" }) -ContentType application/json -Body '{"person_id":"<a person id>"}'` (ids from the asset and person pages' addresses) | `201` (the check-out is created) and the asset is checked out on the web | |
| 9   | **Settings > Audit log**, **Who** column of that check-out | "Checklist (API key)" | |
| 10  | Rate limit: `docker compose run --rm --entrypoint node migrate dist/cli/main.js tenant:api-limit --slug acme --per-minute 5`, wait 30 seconds, then run step 5 seven times quickly | `acme: API rate limit = 5 requests per minute`; then `RateLimit-Limit: 5`, `Remaining` 4, 3, 2, 1, 0, then an error `429` (Too Many Requests) with `Retry-After` | |
| 11  | While limited, use the web app (open Assets) | The web app works normally: people are not counted | |
| 12  | `docker compose run --rm --entrypoint node migrate dist/cli/main.js tenant:api-limit --slug acme --per-minute default`, wait a minute | Back to 120 a minute | |
| 13  | **Revoke** on `Checklist`, read the dialog, **Revoke key**; run step 5 again | The dialog says scripts stop at once; the key shows **Revoked**; step 5 now answers `401` | |
| 14  | **Show**: Active / Expired / Revoked / All | Each filter shows only those keys | |
| 15  | Sign in as `admin@acme.example` (Asset manager), then `viewer@acme.example` | No **API keys** under Settings; `/settings/api-keys` says you do not have access | |
| 16  | On a phone or a narrow window (about 390 px): the list, the create dialog, the key shown once | Cards instead of a table; everything fits, the page never scrolls sideways; light and dark both readable | |
