# The whole plan: which feature is where

A plain-language map of the whole product plan: every milestone, every story, every later feature, and what is
already built. Updated **2026-12-04**. Nothing here is new: it is a readable view of
[02_product_plan.md](02_product_plan.md) (decisions, the feature tables, pricing), [05_backlog.md](05_backlog.md)
(every story), [STATUS.md](STATUS.md) (where we are today), [FEATURES.md](FEATURES.md) (every feature and its state),
[VERSION.md](VERSION.md) (what each release contains) and [FOUNDER-TODO.md](FOUNDER-TODO.md) (what only you can do).
If this page and those documents ever differ, those documents win.

Full detail of the product versions v1, v1.1, v2, v3: [PRODUCT-V1-V2-V3.md](PRODUCT-V1-V2-V3.md).

## How to read this

**Status marks**

- ✅ built and released (the version number says in which release)
- 🟢 built, not yet released (it is on `main` and goes out with the next release)
- 🟡 partly built (the gap is named)
- ⏳ not started
- 👤 needs you, the founder (the F-number is your task in [05_backlog.md](05_backlog.md) section 8)

**Priority (MoSCoW):** **Must** ships in that milestone; **Should** ships if time allows and is the first to slip;
**Could** is a nice extra. Every backlog story is a Must unless it says Should or Could.

**Story IDs:** `M2-LIFE-03` means "written for milestone 2, area LIFE (custody), story 3". A story keeps its ID when it
moves, so an `M6-...` story can sit in M4 (the 2026-12-02 re-plan, "Cloud first").

**Versions:** `0.<milestone>.<release>`. 0.1.x = M1, 0.2.x = M2, 0.3.x = M3, 0.4.x = M4, 0.5.x = M5, 0.6.x = M6. Version
1.0 is planned after M6. Released today: **v0.3.6** (2026-12-04). Built and waiting for release: **0.3.7** (web camera
scanning) and **0.4.0** (the first Cloud beta pieces).

---

## 1. The big picture

| #   | Milestone or release                     | Goal in plain words                                                                                    | Status                                                                 | Versions                 | What blocks it                                                                                                                                                |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **M1** Foundations                       | Sign-in, organisations kept apart, the asset register, the web app, all running on a laptop            | ✅ accepted by you 2026-11-19                                          | 0.1.0                    | Nothing                                                                                                                                                       |
| 2   | **M2** Custody, labels and import        | Know where every asset is and who has it, print labels, bring a spreadsheet in, loaners and repairs    | ✅ every feature released; 👤 your walk-through has 5 steps left       | 0.2.1 to 0.2.15          | 👤 a USB scanner, label sheets, a printer (F-02) and real files (F-09)                                                                                        |
| 3   | **M3** The phone app                     | A technician scans, checks out, counts and logs repairs with a phone                                   | 🟡 the app is built and released; store builds and device tests remain | 0.3.1 to 0.3.6; 0.3.7 🟢 | 👤 Apple, Google and Expo accounts, product name (F-03 to F-08, F-30); test phones (F-02)                                                                     |
| 4   | **M4** Cloud beta                        | Our hosted service in India for 5-10 invited design partners; no billing, no public sign-up            | 🟡 6 of 25 stories built (0.4.0)                                       | 0.4.0 🟢, then 0.4.x     | 👤 cloud account (F-16), final domain (F-03), email (F-19), monitoring (F-22), lawyer and DPDP (F-11, F-31), partners (F-10), support (F-27), F-29            |
| 5   | **M5** Migration, licences, reports, API | Snipe-IT importer, software licences, reports, webhooks, audit log screen, a complete API              | ⏳                                                                     | 0.5.x                    | M4 first; 👤 payment account by M5 start (F-17), book the pen test (F-21), SOC 2 platform (F-20)                                                              |
| 6   | **M6** Cloud launch                      | Anyone can sign up and pay; the apps are in the stores; external security test                         | ⏳                                                                     | 0.6.x, then 1.0          | M5 first; 👤 payment provider (F-17), SSO vendor (F-18), pen test (F-21), store listing (F-15, F-24), pricing (F-23), marketing site (F-25), insurance (F-28) |
| 7   | **v1.1**                                 | Small follow-ups cut from the first version on purpose (Intune, Google sync, Slack/Teams, import undo) | ⏳                                                                     | after M6                 | The Cloud launch                                                                                                                                              |
| 8   | **v2**                                   | The next big release: discovery agent, offline phone app, requestable assets, kits, maintenance        | ⏳                                                                     | after v1.1               | v1.1; dates set after re-estimating from measured pace                                                                                                        |
| 9   | **v3**                                   | Depth and intelligence: network and SaaS discovery, AI, ITSM connectors, EU region                     | ⏳                                                                     | after v2                 | v2                                                                                                                                                            |
| 10  | **Self-hosted edition**                  | Customers run it on their own server (Docker)                                                          | ⏳ postponed 2026-12-02                                                | its own version line     | Built only if customers ask (decision 29)                                                                                                                     |

There are no calendar dates: the timeline is re-estimated from the measured pace (decisions 19 and 22).

**Story count per milestone:** M1 63 · M2 63 · M3 22 · M4 25 · M5 27 · M6 21 · Self-hosted 17.

---

## 2. Version by version

Every version also has its own full page in [versions/](versions/README.md): what it brings, where it is on
screen, what changed behind the scenes, how it was checked, your checks, how to try it (planned versions: what you
must provide first, "done when", open questions).

Oldest first. **Released** versions come from [VERSION.md](VERSION.md); your checks come from [STATUS.md](STATUS.md),
[FOUNDER-TODO.md](FOUNDER-TODO.md) and the acceptance checklists in `docs/acceptance/`. Pure test and CI internals are
left out unless they mattered. Story IDs are in brackets.

### Released

#### 0.0.0 — 2026-11-17 — Research, validation and Sprint 0 · [full page](versions/0.0.0.md)

Before any release: the groundwork.

1. The product plan, the system architecture, four validation reports and the milestone backlog M1 to M6.
2. The database design (tested on PostgreSQL 16, 17 and 18) and the first API contract.
3. The empty code base (server, web app, shared packages) and the first engineering decisions (ED-01 to ED-13).

#### 0.1.0 — 2026-11-18 — M1: organisations kept apart, sign-in, asset register · [full page](versions/0.1.0.md)

1. Organisations kept apart by the database itself, proven by tests direct and through the connection sharer (`M1-TEN-01..09`).
2. Sign-in with email and password (breached passwords refused), browser sessions, two-step verification with recovery
   codes, invitations, password reset, five built-in roles, user management (`M1-AUTH-01..08`).
3. The engine underneath: audit log, reliable events, background jobs, encrypted secrets, email, logs and health
   checks (`M1-PLAT-01..09`, `M1-OPS-01`).
4. The asset register: categories with custom fields, makers, models, status labels, vendors, assets with automatic
   tags, search, exact tag and serial lookup, clone, bulk edit, archive and restore (`M1-REG-01..11`).
5. The web app: sign-in screens, navigation, Ctrl+K command palette, register screens, users and roles
   (`M1-WEB-01..11`).
6. Automatic checks: two database versions, security scanning, image build, nightly speed budgets on 2 x 50,000 assets
   (`M1-CI-01..05`).
7. Fixed from your walk-through: cramped role pickers, a stray scrollbar, and no way to turn off two-step or make new
   recovery codes (`M1-UX-01`).

**Your check:** the M1 walk-through, accepted 2026-11-19.

#### 0.2.1 — 2026-11-19 — M2 wave 1: locations, people, custody, files, scanning · [full page](versions/0.2.1.md)

1. A location tree (site, building, room; up to ten levels) with moves and asset counts (`M2-LOC-01`, `M2-LOC-04`).
2. People with or without a login; every login gets its own person (`M2-USR-01`, `M2-USR-02`).
3. Check-out, check-in with condition and photos, transfer, dispose, lost and found, and the full history; 50 people
   checking out one asset at the same moment give exactly one success (`M2-LIFE-01..07`).
4. Files: uploads, virus scanning, thumbnails, the attachments panel (`M2-FILE-01..04`).
5. Scan codes on every asset, the `/s/<code>` label link, the USB scanner panel and typed tags (`M2-TAG-01`,
   `M2-LIFE-08`).
6. Upload safety: content checked against the type, risky types refused, signed download links (`M2-SEC-02`).

#### 0.2.2 — 2026-11-19 — M2 wave 2: labels, stock, repairs, notifications, views, export · [full page](versions/0.2.2.md)

1. PDF label sheets with QR and Code128 on six fixed layouts, a start position, made in the background; 500 labels in
   about 2 seconds (`M2-TAG-02`, `M2-TAG-03`).
2. Accessories and consumables with hand-out, partial returns, a stock ledger, low-stock alerts and the Stock screens
   (`M2-ACC-01..04`).
3. The repair log: open, update, complete, cancel, cost totals per asset (`M2-MNT-01`, `M2-MNT-02`).
4. Notifications: the bell, preferences, administrator rules, a daily digest, email (`M2-NOT-01`, `M2-NOT-02`).
5. Shared saved views and CSV export of assets, people and locations (`M2-REG-01`, `M2-REG-02`).
6. The organisation's two-step rule shown on the Security page (`M2-AUTH-01`).
7. Fixed: an asset still holding accessories can no longer be archived or disposed of.

#### 0.2.3 — 2026-11-24 — Fixes after your review · [full page](versions/0.2.3.md)

1. A dashboard with real numbers: Ready, Assigned, Not deployable, Overdue, and "Needs attention" panels; each tile
   opens the filtered list.
2. A hint when an asset is not deployable but has no open repair, with "Log a repair".
3. "In repair" renamed "Not deployable"; "Accessories and consumables" shortened to "Stock".
4. A repair on an already broken asset keeps its status and returns it to ready when closed.
5. This documentation set (API, FEATURES, VERSION, AUDIT) and version numbers in every package.

**Your check:** your review of the wave 2 build (2026-11-24) produced this release.

#### 0.2.4 — 2026-11-24 — Managed departments and location editing · [full page](versions/0.2.4.md)

1. Settings > Departments: create, rename, archive, merge; pickers on people and assets (`M2-ORG-01`, `M2-ORG-02`).
2. Editing a location always says why a save was refused, field by field (`M2-LOC-05`).

#### 0.2.5 — 2026-11-24 — M2 wave 3 part 1: import, loaners, small extras · [full page](versions/0.2.5.md)

1. CSV and Excel import with a compulsory dry run, the Google Admin ChromeOS preset, ready-made templates and saved
   mappings (`M2-IMP-01..07`).
2. The import wizard: file, matching, values, dry run, commit, results (`M2-IMP-08`).
3. Loaner pools, the loan desk (scan a badge, scan devices), the loaner dashboard, overdue and due-soon alerts, loan
   length rules (`M2-LOAN-01..04`).
4. A default return date for check-outs (`M2-LIFE-09`).
5. Sort the asset list by location, holder and due date (`M2-REG-03`).
6. Link and unlink a person and a login (`M2-USR-03`).
7. Undo for 10 seconds after a check-out, check-in or transfer (`M2-UX-02`).
8. Finished imports lose their rows and file after 30 days (counts and audit stay).

#### 0.2.6 — 2026-11-25 — Limit a person to a site · [full page](versions/0.2.6.md)

1. A role can cover the whole organisation or one location and everything under it; outside it records look like they
   do not exist (`M2-LOC-03`).
2. Fixed: several places where an out-of-site record could be guessed; scan actions follow the site limit.

#### 0.2.7 — 2026-11-25 — M2 wave 3 part 2: access changes, guides, new dashboard · [full page](versions/0.2.7.md)

1. Add and remove access on Settings > Users; pending logins listed with resend and revoke (`M2-USR-04`).
2. The console-style dashboard: five tiles, an "Assets by status" chart, a utilisation meter, needs-attention panels;
   the teal colour scheme; a theme switch.
3. Eight user guides with screenshots (drafts) (`M2-DOC-01`).
4. Google Admin import: the org unit becomes the department; disabled devices become Retired.
5. Loan desk: "Lend next available device"; a device in repair or broken is refused by name.
6. Open the development app from another device on your network.
7. Stronger isolation and speed tests for everything new in M2 (`M2-SEC-01`, `M2-OPS-01`).
8. Fixed: an occasional error on a check-in during the monthly table rotation; GitHub checks green again.

#### 0.2.8 — 2026-11-26 — M2 close-out before your walk-through · [full page](versions/0.2.8.md)

1. Lost, found and dispose on screen; bulk dispose (`M2-LIFE-05`).
2. Bulk move to another location, with a history note (`M2-LOC-02`).
3. Settings > Organisation: name, plan, currency, check-out defaults, file settings.
4. The messy-file test set for imports (`M2-IMP-09`) and your 45-step walk-through checklist (`M2-UX-01`).
5. "Open PDF" on a label sheet; clearer "Too long" import errors; unlinking a login no longer leaves empty duplicates.

#### 0.2.9 — 2026-11-26 — Fixes from the automated run of your walk-through · [full page](versions/0.2.9.md)

1. "Print labels for the new assets" right after an import.
2. Import matching says "Needs a decision" with the reason; better column suggestions ("Bought From" is the vendor).
3. Scan, scan, scan: after a scan opens an asset, the cursor stays in the scan box.
4. Five import rules made exact (unknown holder, a serial another asset has, a "TOTAL" footer line skipped).
5. Saved views: "Clear all filters" really returns to All assets.

#### 0.2.10 — 2026-11-27 — Import polish before your real-file trial · [full page](versions/0.2.10.md)

1. Excel's "Unicode text" (.txt) and .tsv files accepted (`M2-IMP-10`).
2. Rupee prices such as "Rs.44000/-" and "₹1,14,900.00" read as numbers.
3. "Match values" says how many rows would fail; a re-import with no changes says "Nothing to change".
4. Uniqueness errors name the record ("Asset tag CHR-00001 is already used by another asset.").

#### 0.2.11 — 2026-11-27 — The currency of a price column · [full page](versions/0.2.11.md)

1. A price column titled "Price (Rs)" or "Cost (USD)" gives that currency to its numbers, shown and changeable in the
   wizard; the dry run says once when prices are not in your organisation's currency.

#### 0.2.12 — 2026-11-30 — Model stock and receiving · [full page](versions/0.2.12.md)

1. Stock > Models: every model's units by state, each number opening the filtered list (`M2-REG-04`).
2. A minimum per model, a Low stock badge and a "Low model stock" notification.
3. Receive a delivery by typing or scanning serial numbers, then print its labels.
4. Guide 9, "Receive stock".

#### 0.2.13 — 2026-11-30 — Tidy filters on the asset list · [full page](versions/0.2.13.md)

1. The asset list's filters in an even grid, labels on top.

#### 0.2.14 — 2026-11-30 — Accessory and consumable categories; deleted files really go · [full page](versions/0.2.14.md)

1. Settings > Categories shows every kind, with restore of an archived category and "New category" in the stock forms
   (`M2-ACC-05`).
2. A deleted file leaves the storage at once; the history stays (`M2-FILE-05`).
3. Copy buttons work on a local network address.

#### 0.2.15 — 2026-11-30 — A polished sign-in · [full page](versions/0.2.15.md)

1. One centred frame for every sign-in screen; the account shown on the two-step step with "Not you?"; a 6-digit code
   sends itself when complete.

**Your check of M2:** the walk-through runs except steps 17, 19, 28, 37 and the wrap-up (they need the scanner, label
stock, printer and real files, F-02, F-09).

#### 0.3.1 — 2026-12-01 — The phone app in Expo Go; phone sign-in · [full page](versions/0.3.1.md)

1. The iPhone and Android app, running in Expo Go (`M3-MOB-01`).
2. Connect by typing the server address or scanning the setup QR from Settings > Organisation (`M3-MOB-03`).
3. Sign in on the phone with email, password, the organisation choice and the 6-digit code (`M3-AUTH-01`,
   `M3-MOB-04`).
4. A home screen with the actions your role allows (`M3-MOB-05`).
5. Phones appear in the signed-in devices list and can be signed out from the web.

**Your check:** the 0.3.1 checklist on Android, done 2026-12-01; iPhone run open.

#### 0.3.2 — 2026-12-01 — Scan a label with the phone · [full page](versions/0.3.2.md)

1. The Scan tab: QR, Code128, DataMatrix, torch, vibration, continuous scanning, "Enter tag manually", camera
   permission help (`M3-SCAN-01`).
2. The asset card: picture, status, holder, place, the actions you may take; an unknown or foreign label reveals
   nothing (`M3-SCAN-02`).
3. Scan timings on the Me tab (for the phone-versus-web comparison).
4. The asset's photo can be set in the web form and shows on the asset page.
5. Fixed: the Viewer's home offered Stocktake; an open app now notices a sign-out done from the web.

**Your check:** the 0.3.2 checklist, steps 1-17 OK on 2026-12-01.

#### 0.3.3 — 2026-12-01 — Check out, check in, transfer from the phone · [full page](versions/0.3.3.md)

1. Check out, check in and transfer from the card or Home, with the web's rules (`M3-FLOW-01`).
2. Photos from the camera or gallery, shrunk on the phone, upload progress (`M3-FLOW-02`).
3. A done screen with Undo for 10 seconds, "Scan next", "Done".
4. Conflicts explained ("already checked out to ...").
5. The retry queue: an action with no answer is kept and sent exactly once later; a banner and a queue list with
   Discard (`M3-FLOW-03`).

**Your check:** the 0.3.3 checklist on 2026-12-02, steps 1-19 OK "more or less"; the airplane-mode check-in was queued
and sent.

#### 0.3.4 — 2026-12-02 — Loans, repairs and quick-create on the phone · [full page](versions/0.3.4.md)

1. Loaner pools on the phone: lend by badge and scans, "lend next available", return by scanning, overdue badges
   (`M3-FLOW-04`).
2. Log and close a repair from a scan, with cost and photos (`M3-FLOW-05`).
3. Create an asset from an unknown scan (asset managers and administrators) (`M3-FLOW-06`).
4. The card shows the asset's repairs and the photos of its last check-out and check-in.
5. Check-out and check-in photos visible on the web, on the History tab and under Attachments.

**Your check:** done on Android (2026-12-03); iPhone run open.

#### 0.3.5 — 2026-12-02 — Stocktake · [full page](versions/0.3.5.md)

1. Stocktake on the web and the phone: count a place, a saved filter or a category; several people at once; never
   counted twice (`M3-STK-01..03`).
2. Finish with "mark the missing as lost", move or ignore; export the differences as CSV.
3. "Checked out, found here" for an asset someone holds; "Flag for review" kept on the server.
4. Asset managers, technicians and auditors may run stocktakes; never a Viewer.
5. Fixed: a picture picked but never saved no longer stays under Attachments.

**Your check:** done on Android (2026-12-03); iPhone run open; you still delete two old copies of a picture by hand.

#### 0.3.6 — 2026-12-04 — The app redesigned · [full page](versions/0.3.6.md)

1. Every phone screen in your design, with a matching light version; System / Light / Dark and eight accent colours on
   Me.
2. Five tabs: Home, Assets (a searchable list with chips), a raised Scan button, Loaners, Me.
3. Home counts (available, on loan, overdue, in repair) with a 12-week trend.
4. "Update required" for an app that is too old, and "A newer version is available" (`M3-QA-03`).
5. Me > About with the app version, Privacy policy and Help links; a splash screen and a placeholder icon.
6. The store-readiness check: 24 store rules with status, draft privacy answers, permission texts fixed (`M3-QA-02`).
7. Fixed: the loan desk's pool counts follow loans and returns; an old "No asset with that label" no longer lingers.

**Your check:** Android "more or less OK" (2026-12-03); steps 18-21 (Update required) and 22-24 open; iPhone run open.

### Built, not yet released 🟢

#### 0.3.7 — Web camera scanning · [full page](versions/0.3.7.md)

1. "Scan with camera" next to the scan panel's field, in stocktake counting and at the loan desk: a laptop webcam or a
   tablet or phone browser reads QR, Code128, DataMatrix, Code39 and EAN-13 (`M3-WEB-01`).
2. One read opens the asset, or continuous counting (a label held in view counts once).
3. Torch and camera switcher where available; plain messages for an insecure address, blocked access or no camera.
4. Scan timings in the camera window for the phone-versus-web comparison.
5. The loan desk's fields wrap on narrow screens.

**Your check:** 👤 the 0.3.7 checklist with a webcam and a printed label; an iPhone and Android browser once an https
address exists.

#### 0.4.0 — Cloud beta, first pieces · [full page](versions/0.4.0.md)

1. **Operator console**: our own sign-in at `/operator` (code every time), the list of organisations with counts only,
   create an organisation and invite its owner, resend, suspend, reactivate, the operator audit log; accounts only
   from the command line (`M4-TOPS-01`).
2. **Switch organisation** on the web's user menu and the phone's Me tab, now a pop-up sheet on the phone (`M4-TOPS-02`).
3. **First-run set-up guide**: name, currency, team, import, labels; the name and currency now editable on Settings >
   Organisation; activation moments shown in the console (`M4-TOPS-03`).
4. **Full data export**: Settings > Data export, one zip with everything, a notification and email when ready, deleted
   after 7 days; guide 13 (`M4-SHA-02`).
5. **Sign-in on its own database account**: passwords, sessions and tokens out of reach of every other query
   (`M4-DB-01`).
6. **Clean-up database account**: old history dropped after 36 / 84 months, a departed organisation purged, one person
   erased on request, all recorded (`M4-DB-02`).
7. The plan reads **Beta** everywhere (it said "free" on Settings > Organisation).
8. The connection sharer re-reads its user list on every start (fixes the operator sign-in error you saw).
9. The phone's picker says **Remove** instead of **None**.

**Your check:** 👤 the 0.4.0 sections of `m4-checklist.md` (operator console, Switch organisation, first-run set-up,
database roles and retention, data export) on the local stack.

### Planned (proposed groupings; you decide)

The version numbers below are a **proposal** built from the backlog's stories and their dependencies. The backlog fixes
which milestone a story is in, not which release; you decide the split.

**Rest of M3 (0.3.x, proposed)**

- **0.3.8** ([full page](versions/0.3.8.md)) — store test builds for TestFlight and Play testing (`M3-MOB-02`), then the MDM pre-set address and
  fingerprint / Face ID unlock that need such a build (`M3-MOB-03`, `M3-MOB-04`); the device test matrix (`M3-QA-01`)
  and your field test (`M3-QA-04`). 👤 F-02, F-06, F-07, F-08, F-30.

**Rest of M4, Cloud beta (0.4.x, proposed)** — the production settings need the cloud servers first (`M4-CLD-01`
depends on `M6-INF-03` and `M6-INF-05`), so the servers come first:

- **0.4.1 Cloud servers** ([full page](versions/0.4.1.md)) — cloud foundation, managed database, servers and front door, delivery pipeline, cloud keys,
  email and files (`M6-INF-01..05`); safe database upgrades (`M4-REL-03`). 👤 F-16, F-19.
- **0.4.2 Production settings and the Cloud default** ([full page](versions/0.4.2.md)) — HTTPS, secure cookies, real email, the final address on labels
  (`M4-CLD-01`); the phone connects to the Cloud by default (`M4-CLD-02`). 👤 F-03.
- **0.4.3 Monitoring, backups and the restore drill** ([full page](versions/0.4.3.md)) — monitoring and error tracking, alerts to your phone and
  runbooks, backups with a timed restore, isolation tests on the real servers (`M6-MON-01..03`, `M6-SEC-01`). 👤 F-22.
- **0.4.4 Data protection, security review and partners** ([full page](versions/0.4.4.md)) — DPDP documents and the breach plan (`M4-CLD-03`), the
  compliance pack (`M6-SEC-04`), the support process (`M6-GTM-02`), the security review (`M4-SHA-04`), the partner kit
  (`M4-SHA-05`), the organisation lifecycle and a purge button in the console (`M6-TOPS-02`). 👤 F-10, F-11, F-27,
  F-29, F-31.
- Then **your Cloud beta acceptance** with at least 5 partners (`M4-CLD-04`).

**M5 (0.5.x, proposed)** — licences come first because the Snipe-IT importer and the reports use licence seats
(`M5-SNIPE-02` and `M5-RPT-01` depend on `M5-LIC-02`); about 20% of each release is kept for partner requests
(`M5-BUF-01`):

- **0.5.1 Software licences** ([full page](versions/0.5.1.md)) — records, seats, expiry and warranty alerts, screens and CSV import (`M5-LIC-01..04`).
- **0.5.2 Snipe-IT importer** ([full page](versions/0.5.2.md)) (`M5-SNIPE-01..05`).
- **0.5.3 Reports and dashboard** ([full page](versions/0.5.3.md)) — ten reports, export, the fuller dashboard, depreciation (Should) (`M5-RPT-01..04`).
- **0.5.4 Webhooks and the audit log screen** ([full page](versions/0.5.4.md)) (`M5-HOOK-01..03`, `M5-AUD-01..02`).
- **0.5.5 API keys and the complete API** ([full page](versions/0.5.5.md)) — key screens, rate limits, the screen-to-API check, developer docs,
  conformance and isolation tests, the speed check (`M5-API-01..06`, `M5-QA-01`); then your acceptance (`M5-UX-01`).

**M6, Cloud launch (0.6.x, proposed)**

- **0.6.1 Public sign-up** ([full page](versions/0.6.1.md)) — one Free organisation per person, quotas, the support console (`M6-TOPS-01`, `-03`,
  `-04`).
- **0.6.2 Billing** ([full page](versions/0.6.2.md)) — checkout, the asset meter, upgrades, failed payments and GST (`M6-BILL-01..04`). 👤 F-17.
- **0.6.3 Google / Microsoft sign-in, SAML and SCIM** ([full page](versions/0.6.3.md)) (`M4-SHA-01`, `M6-SSO-01..03`). 👤 F-18.
- **0.6.4 The apps in the stores** ([full page](versions/0.6.4.md)) — reviewer demo, submission, push notifications, over-the-air fixes
  (`M6-MOBL-01..04`). 👤 F-08, F-15, F-24.
- **0.6.5 Security and capacity** ([full page](versions/0.6.5.md)) — penetration test fixes, attack scans and web firewall, load test
  (`M6-SEC-02..03`, `M6-MON-04`). 👤 F-21.
- **0.6.6 Launch** ([full page](versions/0.6.6.md)) — public docs and pricing page, launch review, your launch acceptance (`M6-GTM-01`,
  `M6-LAUNCH-01..02`). 👤 F-23, F-25, F-28.

**1.0 — the first stable release.** VERSION.md: "Major: stays 0 until the first stable release (planned after M6)."
So 1.0 is the public Cloud launch at the end of M6. ([full page](versions/1.0.md))

**After 1.0:** [v1.1](versions/v1.1.md), [v2](versions/v2.md) and [v3](versions/v3.md) as described feature by feature in section 9. The Self-hosted edition, if built, gets its
own version line (section 10).

---

## 3. M1 — Foundations ✅

**Goal.** Prove the riskiest parts first (many organisations safely in one database; the web app built as plain files)
and deliver a usable asset register that runs on a laptop with one command.

**Done when** (all met, accepted by you on 2026-11-19): from a fresh copy, one command starts the whole system with two
demo organisations. You can sign in with a password and a 6-digit code, invite an administrator (the mail is caught
locally), and see a menu that fits the role; build categories with custom fields, makers, models, status labels and a
tag pattern; create, search, filter, clone, bulk-edit and archive assets in the web app, fast even with 50,000 assets;
do the same through the API; see every change in the audit log; and watch the automatic tests prove that one
organisation never sees another's data.

All 63 stories shipped in **0.1.0** (2026-11-18). A few have small technical gaps, marked 🟡.

### Code base and local set-up

1. **Shared developer tooling** — one set of build, lint, format and test tools for the whole code base. `M1-REPO-01` ·
   Must · ✅ 0.1.0
2. **Local stack in Docker** — one command starts the database, API, background workers, mail catcher and file store on
   a laptop. `M1-REPO-02` · Must · 🟡 0.1.0 (works; no separate Redis, not needed so far)
3. **Connection pooler profile** — the database pooler (PgBouncer, a connection sharer) always sits in front of the
   database, as it will in production. `M1-REPO-03` · Must · ✅ 0.1.0
4. **One server image, many jobs** — the same packaged server runs as the API, the worker, the scheduler and the
   database updater. `M1-REPO-04` · Must · 🟡 0.1.0 (read-only file system not set yet)
5. **Demo organisations** — "Acme" and "Globex" with users of every role and 50 assets each, for trying things out.
   `M1-REPO-05` · Must · ✅ 0.1.0
6. **Database access choice** — the decision and setup for how the code talks to the database and changes its
   structure. `M1-DB-01` · Must · ✅ 0.1.0
7. **Database roles and IDs** — restricted database accounts that cannot skip the isolation rules, and time-ordered
   IDs. `M1-DB-02` · Must · ✅ 0.1.0

### Keeping organisations apart (never cut)

8. **Isolation rule for every table** — a helper that gives every customer table the "only your organisation's rows"
   rule. `M1-TEN-01` · Must · ✅ 0.1.0
9. **Safe data access** — every read and write runs inside "this organisation only". `M1-TEN-02` · Must · ✅ 0.1.0
10. **Structure checker** — an automatic check that refuses any table missing the isolation rule. `M1-TEN-03` · Must ·
    ✅ 0.1.0
11. **Two-organisation test harness** — tests try to reach organisation B's data from organisation A on every route.
    `M1-TEN-04` · Must · ✅ 0.1.0
12. **Isolation tests through the pooler** — the same tests through the connection sharer, with a check that a leak
    would be caught. `M1-TEN-05` · Must · ✅ 0.1.0
13. **History tables protected** — the big monthly history tables obey the same rules. `M1-TEN-06` · Must · ✅ 0.1.0
14. **Organisation directory** — the small central list of organisations and their status. `M1-TEN-07` · Must · ✅
    0.1.0
15. **Sign-in lookups** — the few lookups needed before we know the organisation (for example, which organisation an
    email belongs to). `M1-TEN-08` · Must · ✅ 0.1.0
16. **Create an organisation** — sets up a new organisation with its first owner in one step. `M1-TEN-09` · Must · ✅
    0.1.0

### The engine underneath

17. **Server skeleton** — the API application itself. `M1-PLAT-01` · Must · ✅ 0.1.0
18. **API rules** — clear error messages, paging, "someone else changed this" protection and safe retries.
    `M1-PLAT-02` · Must · ✅ 0.1.0
19. **API description and typed client** — a published description of every API call and a client generated from it.
    `M1-PLAT-03` · Must · 🟡 0.1.0 (no static API reference page yet; the M5 developer docs finish it)
20. **Audit log (recording)** — every change is written down: who, what, when, before and after. `M1-PLAT-04` · Must ·
    ✅ 0.1.0
21. **Reliable events** — a change and its event are saved together, so nothing is lost. `M1-PLAT-05` · Must · ✅ 0.1.0
22. **Background jobs** — long work (labels, exports, mail) runs in the background. `M1-PLAT-06` · Must · ✅ 0.1.0
23. **Worker and scheduler** — the processes that run background and timed work. `M1-PLAT-07` · Must · ✅ 0.1.0
24. **Encrypted secrets** — secrets such as two-step seeds are stored encrypted. `M1-PLAT-08` · Must · ✅ 0.1.0
25. **Sending email** — mail templates and sending (caught locally in development). `M1-PLAT-09` · Must · ✅ 0.1.0

### Sign-in and security

26. **Roles and permissions** — five built-in roles: Administrator, Asset manager, Technician, Auditor, Viewer.
    `M1-AUTH-01` · Must · ✅ 0.1.0
27. **Email and password sign-in** — strong password storage, breached passwords refused, lockout after repeated
    failures. `M1-AUTH-02` · Must · ✅ 0.1.0
28. **Browser sessions** — sign-in that times out when idle, protection against forged requests, a list of your
    sessions. `M1-AUTH-03` · Must · ✅ 0.1.0
29. **Two-step verification** — 6-digit codes from an authenticator app, plus ten recovery codes. `M1-AUTH-04` · Must ·
    ✅ 0.1.0
30. **Invitations and password reset** — invite by email; "forgot password" that never reveals whether an account
    exists. `M1-AUTH-05` · Must · ✅ 0.1.0
31. **Organisation from the sign-in** — the organisation always comes from who you are, never from the address.
    `M1-AUTH-06` · Must · ✅ 0.1.0
32. **User management** — invite, change role, disable, reset someone's two-step, end their sessions. `M1-AUTH-07` ·
    Must · ✅ 0.1.0
33. **Sign-in security tests** — automatic attacks on sign-in, sessions and two-step. `M1-AUTH-08` · Must · ✅ 0.1.0

### Asset register

34. **Categories** — kinds of assets (laptops, projectors) with a tag prefix. `M1-REG-01` · Must · ✅ 0.1.0
35. **Manufacturers and models** — the make-and-model catalogue, with a picture. `M1-REG-02` · Must · ✅ 0.1.0
36. **Status labels** — your own status names, each mapped to a fixed meaning (ready, deployed, pending, not
    deployable, archived, lost). `M1-REG-03` · Must · ✅ 0.1.0
37. **Custom fields** — typed extra fields per category (text, number, date, list, checkbox, link). `M1-REG-04` · Must ·
    ✅ 0.1.0
38. **Assets** — create, view and edit assets with purchase, warranty and custom data; stale edits are refused.
    `M1-REG-05` · Must · ✅ 0.1.0
39. **Automatic asset tags** — a tag pattern per organisation; tags are never reused. `M1-REG-06` · Must · ✅ 0.1.0
40. **Fast asset list** — filters and sorting that stay fast with 50,000 assets. `M1-REG-07` · Must · ✅ 0.1.0
41. **Search and exact lookup** — find by name, tag or serial number in a fraction of a second. `M1-REG-08` · Must · ✅
    0.1.0
42. **Clone and bulk edit** — copy an asset; change, archive or restore up to 100 at once. `M1-REG-09` · Must · ✅ 0.1.0
43. **Archive and restore** — soft delete with checks, and undo. `M1-REG-10` · Must · ✅ 0.1.0
44. **Vendors** — suppliers and repair shops. `M1-REG-11` · Must · ✅ 0.1.0

### The web app

45. **Plain-files web app check** — proves the web app works as static files (no special server) and keeps it that
    way. `M1-WEB-10` · Must · ✅ 0.1.0
46. **Web app shell** — pages, the connection to the API, all text ready for translation. `M1-WEB-01` · Must · ✅ 0.1.0
47. **Design system** — the shared buttons, forms, tables and colours, light and dark. `M1-WEB-02` · Must · ✅ 0.1.0
48. **Sign-in screens** — login, two-step, enrolment, accept an invitation, reset a password. `M1-WEB-03` · Must · ✅
    0.1.0
49. **Navigation and command palette** — the sidebar and Ctrl+K search across everything. `M1-WEB-04` · Must · ✅ 0.1.0
50. **Categories and custom-field screens** — build categories and their fields. `M1-WEB-05` · Must · ✅ 0.1.0
51. **Models, statuses, tags and vendors screens** — the catalogue settings. `M1-WEB-06` · Must · ✅ 0.1.0
52. **Assets list screen** — filters, columns, saved views and bulk actions. `M1-WEB-07` · Must · ✅ 0.1.0
53. **Asset page, create and edit** — the asset's details and forms (its History tab filled in with M2). `M1-WEB-08` ·
    Must · ✅ 0.1.0
54. **Users, roles and invitations screens** — Settings > Users. `M1-WEB-09` · Must · ✅ 0.1.0
55. **End-to-end browser tests** — a robot clicks through the real app on every change. `M1-WEB-11` · Must · ✅ 0.1.0

### Automatic checks on every change

56. **Basic checks** — lint, type checks and unit tests on every pull request. `M1-CI-01` · Must · ✅ 0.1.0
57. **Database tests** — the full suite on two database versions, direct and through the pooler. `M1-CI-02` · Must ·
    ✅ 0.1.0
58. **Security scanning** — scans for vulnerable libraries, leaked secrets and image problems. `M1-CI-03` · Must · ✅
    0.1.0
59. **Image build and smoke test** — builds the server once and checks it starts and answers. `M1-CI-04` · Must · ✅
    0.1.0
60. **Speed budgets** — the list, search and lookup must stay under their time limits. `M1-CI-05` · Must · ✅ 0.1.0

### Logs, docs and your acceptance

61. **Logs, metrics and health checks** — structured logs with secrets hidden, health endpoints. `M1-OPS-01` · Must ·
    ✅ 0.1.0
62. **Developer docs and threat model** — decision records, a developer guide, how isolation could fail and why it
    does not. `M1-DOC-01` · Must · ✅ 0.1.0
63. **Your M1 walk-through** 👤 — you used it and accepted it on 2026-11-19. `M1-UX-01` · Must · ✅ done

**Not in M1** (on purpose): locations, people, check-out, files, imports, the phone app, billing, Google/Microsoft
sign-in, API keys, webhooks.

**What you provided for M1:** the GitHub repository and its protection (F-01; branch protection is still open in
FOUNDER-TODO), the working product name (F-03), the legal-entity check (F-04), starting the D-U-N-S number (F-05), and
your acceptance session (F-26).

---

## 4. M2 — Custody, labels and import ✅ (👤 your walk-through has 5 steps left)

**Goal.** Make the register useful on a real desk: know where every asset is and who has it, print labels, and bring
an existing spreadsheet in (including a Google Admin ChromeOS export) with a safe dry run. Add the school workflows that
were made Musts: loaner pool, repair log, accessories and consumables.

**Done when**, using only the web app: you (1) import a real spreadsheet and a real Google Admin ChromeOS export through
the wizard, check the dry run, and commit; (2) build a site > building > room tree and move assets; (3) check a laptop
out, transfer it, check it in with a photo and see the full history; (4) print a label sheet on real label stock and
scan a printed label with a USB scanner and with a phone camera; (5) run a loaner day: lend five Chromebooks, one goes
overdue and raises an alert, return them all by scanning; (6) open and close a repair with a cost and a file; (7) hand
out accessories and use consumables until a low-stock alert; (8) the isolation tests still pass.

Everything is built and released (0.2.1 to 0.2.15). What remains is yours: steps 17 (USB scanner), 19 (print labels),
28 (real-file import), 37 (second device) and the wrap-up of the walk-through.

### Locations and people

1. **Location tree** — site, building, room, up to ten levels; moving a place moves everything inside. `M2-LOC-01` ·
   Must · ✅ 0.2.1
2. **Asset locations and moves** — set where an asset is, move one or many, filter by place including the rooms below.
   `M2-LOC-02` · Must · 🟡 0.2.1, bulk move 0.2.8 (a default location per model or category is not built)
3. **Limit a person to a site** — a role can cover just one school or building; everything outside looks like it does
   not exist. `M2-LOC-03` · Should · ✅ 0.2.6
4. **Locations screen** — the tree with asset counts, create, edit, move, archive. `M2-LOC-04` · Must · ✅ 0.2.1
5. **Location editing never fails silently** — every refused edit says why (your request 2026-11-24). `M2-LOC-05` ·
   Must · ✅ 0.2.4
6. **People** — staff, students and contractors, with or without a login. `M2-USR-01` · Must · ✅ 0.2.1
7. **People screens** — list, page with assets held and history, create, edit, archive. `M2-USR-02` · Must · ✅ 0.2.1
8. **Link a person and a login** — join an existing person to a login account, or undo it. `M2-USR-03` · Should · ✅
   0.2.5
9. **Add and remove access** — give someone another role (whole organisation or one site) or take one away.
   `M2-USR-04` · Must · ✅ 0.2.7
10. **Managed departments (data)** — departments as a fixed list instead of free text (your request). `M2-ORG-01` ·
    Must · ✅ 0.2.4
11. **Departments screen** — create, rename, archive, merge; pickers on people and assets. `M2-ORG-02` · Must · ✅ 0.2.4

### Custody (check-out, check-in, transfer)

12. **Custody records** — one open hand-over per asset at a time, to a person, a place or another asset. `M2-LIFE-01` ·
    Must · ✅ 0.2.1
13. **Check-out** — hand an asset over with a due date, a note and photos; two people can never check out the same
    asset. `M2-LIFE-02` · Must · ✅ 0.2.1
14. **Check-in** — take it back with its condition (good, fair, poor, damaged), photos, status and place.
    `M2-LIFE-03` · Must · ✅ 0.2.1
15. **Transfer** — from one holder to another in one step. `M2-LIFE-04` · Must · ✅ 0.2.1
16. **Dispose, lost and found** — retire with a reason and date; mark lost and found. `M2-LIFE-05` · Must · ✅ 0.2.1
    (screens 0.2.8)
17. **Full history** — a timeline per asset and per person: who did what, when. `M2-LIFE-06` · Must · 🟡 0.2.1 (file
    uploads are not yet written into the history)
18. **Custody dialogs** — check-out, check-in and transfer from the asset page, the list (many at once) and the person
    page. `M2-LIFE-07` · Must · ✅ 0.2.1
19. **Default return date** — the organisation's usual loan length pre-fills the due date. `M2-LIFE-09` · Should · ✅
    0.2.5
20. **Undo for 10 seconds** — after a hand-over the message offers Undo. `M2-UX-02` · Could · ✅ 0.2.5

### Files and photos

21. **File storage and attachments** — attach photos and documents to assets, models, hand-overs and more.
    `M2-FILE-01` · Must · ✅ 0.2.1
22. **Virus scanning** — every upload is scanned before anyone can download it. `M2-FILE-02` · Must · ✅ 0.2.1
23. **Thumbnails and pictures** — small previews, a picture per asset and model, location data stripped from photos on
    request. `M2-FILE-03` · Must · ✅ 0.2.1
24. **Attachments panel** — one upload-and-list panel used everywhere. `M2-FILE-04` · Must · ✅ 0.2.1
25. **Deleted files really go** — a deleted file leaves the storage at once (history kept). `M2-FILE-05` · Must · ✅
    0.2.14
26. **Upload safety** — file type checked against content, risky types refused, signed download links. `M2-SEC-02` ·
    Must · ✅ 0.2.1

### Stock: accessories, consumables and models

27. **Accessories** — cables, docks and mice counted by quantity, lent and partly returned. `M2-ACC-01` · Must · ✅
    0.2.2
28. **Consumables** — things that get used up (toner, batteries): receive, use, return, count. `M2-ACC-02` · Must · ✅
    0.2.2
29. **Low-stock alerts** — a message once when an item drops below its minimum. `M2-ACC-03` · Must · ✅ 0.2.2
30. **Stock screens** — list, low-stock filter, detail, hand-out and return with quantities. `M2-ACC-04` · Must · ✅
    0.2.2
31. **Accessory and consumable categories** — create and manage them on screen (your report 2026-11-30). `M2-ACC-05` ·
    Must · ✅ 0.2.14
32. **Model stock and receiving** — units of each model by state, a minimum per model with an alert, and receiving a
    delivery by scanning serial numbers. `M2-REG-04` · Must · ✅ 0.2.12

### Loaner pool (for example a Chromebook cart)

33. **Loaner pools** — a pool of spare devices with a loan length, a maximum and a limit per person. `M2-LOAN-01` · Must ·
    ✅ 0.2.5
34. **Loan desk** — scan a badge, scan devices, done; return many by scanning; "lend the next available device".
    `M2-LOAN-02` · Must · ✅ 0.2.5
35. **Overdue and due-soon alerts** — daily reminders to the borrower and the pool's managers. `M2-LOAN-03` · Must · ✅
    0.2.5
36. **Loaner dashboard** — per pool: available, on loan, overdue, due today; overdue borrowers and how to reach them.
    `M2-LOAN-04` · Must · ✅ 0.2.5

### Repair log

37. **Repair records** — open and close a repair with vendor, cost, notes and files; the asset shows "in repair" until
    it is closed. `M2-MNT-01` · Must · ✅ 0.2.2
38. **Repair screens** — the open-repairs list and a Repairs tab with the cost total on each asset. `M2-MNT-02` · Must ·
    ✅ 0.2.2

### Labels and scanning

39. **Scan codes** — every asset gets a private, unguessable code for its QR label; scanning opens the asset, a stranger
    learns nothing. `M2-TAG-01` · Must · ✅ 0.2.1
40. **USB scanner and typed tags** — a barcode scanner (or typing) finds an asset from anywhere in the app.
    `M2-LIFE-08` · Must · 🟡 0.2.1 (👤 needs a test with your real scanner, F-02)
41. **Label sheets (PDF)** — QR and Code128 labels on six fixed sheet layouts, made in the background.
    `M2-TAG-02` · Must · ✅ 0.2.2
42. **Print labels screen** — choose assets, a layout and where to start on a half-used sheet. `M2-TAG-03` · Must · ✅
    0.2.2 (copies, outlines and logo are API-only so far)
43. **Print and scan calibration** 👤 — you print each layout on real stock and scan with a USB scanner, an iPhone and
    an Android phone. `M2-TAG-04` · Must · ⏳ (needs F-02)

### Import from spreadsheets

44. **Import engine** — imports run as background jobs you can cancel and resume. `M2-IMP-01` · Must · ✅ 0.2.5
45. **Reading files** — CSV and Excel files in any common encoding and separator, up to 100,000 rows. `M2-IMP-02` ·
    Must · ✅ 0.2.5
46. **Column and value matching** — suggested column matches, value matching (statuses, models, places), saved
    mappings. `M2-IMP-03` · Must · ✅ 0.2.5
47. **Dry run** — every row checked by the same rules as the app, nothing changed, an error report to fix and re-upload.
    `M2-IMP-04` · Must · ✅ 0.2.5
48. **Commit** — writes in batches, never overwrites a record changed since the dry run, keeps the old values for a
    later undo. `M2-IMP-05` · Must · ✅ 0.2.5
49. **Google Admin ChromeOS template** — one click maps a Google Admin device export. `M2-IMP-06` · Must · 🟡 0.2.5
    (👤 still to try with a real export, F-09)
50. **Ready-made templates** — downloadable sheets with examples for assets, people, locations and departments.
    `M2-IMP-07` · Must · ✅ 0.2.5
51. **Import wizard screens** — file, matching, dry run, commit with progress, results, "print labels for the new
    assets". `M2-IMP-08` · Must · ✅ 0.2.5
52. **Messy-file tests and real-data trial** — 19 messy test files pass automatically; 👤 the trial with your real
    file is open. `M2-IMP-09` · Must · 🟡 0.2.8 (needs F-09)
53. **Excel "Unicode text" and .tsv files** — the text files Excel saves are accepted. `M2-IMP-10` · Must · ✅ 0.2.10

### Notifications, views and export

54. **Notifications engine** — events become in-app messages and emails, with rules and a daily digest.
    `M2-NOT-01` · Must · ✅ 0.2.2
55. **Notification screens** — the bell, your preferences, and the administrators' rules. `M2-NOT-02` · Must · ✅ 0.2.2
    (the delivery log has no screen yet)
56. **Saved views** — save filters, columns and sorting; share them with the organisation. `M2-REG-01` · Must · ✅ 0.2.2
57. **CSV export of any list** — assets, people, locations as a download. `M2-REG-02` · Must · ✅ 0.2.2
58. **Sort by location, holder and due date** — on the asset list. `M2-REG-03` · Should · ✅ 0.2.5

### Quality, guides and your acceptance

59. **Isolation tests for every new table** — found automatically, so nothing new escapes the checks. `M2-SEC-01` ·
    Must · ✅ 0.2.7
60. **Speed tests for M2** — check-out, scan, 500 labels, imports stay within budget, checked nightly. `M2-OPS-01` ·
    Must · ✅ 0.2.7
61. **User guides (drafts)** — task guides with screenshots for school and office administrators. `M2-DOC-01` · Must ·
    ✅ 0.2.7
62. **Two-step policy shown** — the Security page says whether your organisation requires two-step.
    `M2-AUTH-01` · Must · ✅ 0.2.2
63. **Your M2 walk-through** 👤 — 45 steps; all but 5 run. `M2-UX-01` · Must · ⏳ (deferred until F-02 and F-09)

**Not in M2:** the phone app, stocktake, software licences, reports and the full dashboard, webhooks, API keys, the
Snipe-IT importer, import undo (v1.1; the old values are already kept), the label template editor (v1.1; fixed layouts
only).

**What you must provide for M2:** a USB barcode scanner, label sheets and a printer (F-02); an anonymised real asset
spreadsheet and a real Google Admin ChromeOS export (F-09); a second device for step 37; your acceptance session
(F-26).

---

## 5. M3 — The phone app 🟡

**Goal.** A technician walks a room with a phone: scans a label, sees the asset, checks it out, in or transfers it,
takes a photo, runs a stocktake and logs a repair, over the same API as the web app. "Online-first": if the network
drops, the phone keeps the action and sends it exactly once later. Full offline work is v2.

**Done when:** on a real iPhone (TestFlight) and a real Android phone (Play internal testing), connected through a
setup QR: scan a printed label, check the device out with a photo, cut the network mid-request and see it complete
exactly once, run a 50-asset stocktake and see the differences on the web, open a repair. The device test results
(QR, Code128, DataMatrix on a cheap Android and an older iPhone) are written down.

**Today:** the app runs in **Expo Go** (a test app, no store build yet) and everything except store builds and device
tests is built. Releases 0.3.1 to 0.3.6; web camera scanning is built for 0.3.7.

### The app itself

1. **App foundation** — the iPhone and Android app, light and dark, sharing the web's colours and API client.
   `M3-MOB-01` · Must · ✅ 0.3.1
2. **Store test builds** 👤 — real installable builds for TestFlight and Play internal testing, made automatically.
   `M3-MOB-02` · Must · ⏳ (needs Apple F-06, Google F-07, Expo F-08 accounts and the product name F-30)
3. **Connect to a server** — type the address or scan the setup QR from Settings > Organisation. `M3-MOB-03` · Must ·
   🟡 0.3.1 (the address pre-set by device management, MDM, needs a store build)
4. **Phone sign-in (server side)** — short-lived tokens that renew safely; phones appear in the sessions list and can
   be signed out from the web. `M3-AUTH-01` · Must · ✅ 0.3.1
5. **Sign-in on the phone** — email, password and the 6-digit code; tokens only in the phone's secure store.
   `M3-MOB-04` · Must · 🟡 0.3.1 (Face ID / fingerprint unlock later; needs a store build)
6. **Home and navigation** — a home screen with the actions your role allows. `M3-MOB-05` · Must · ✅ 0.3.1;
   redesigned in 0.3.6 to your design (five tabs, Assets list, Home counts and trend, light/dark and eight accent
   colours); 👤 your look-and-feel sign-off comes with M3-QA-04

### Scanning

7. **Camera scanner** — reads QR, Code128, DataMatrix (and Code39, EAN-13) with torch, vibration, continuous mode and
   "enter tag manually". `M3-SCAN-01` · Must · ✅ 0.3.2
8. **Asset card** — a scan shows the picture, status, holder, place and the actions you may take; an unknown or foreign
   label reveals nothing. `M3-SCAN-02` · Must · ✅ 0.3.2

### Field work on the phone

9. **Check out, check in, transfer** — the web's rules on the phone, with conflicts explained. `M3-FLOW-01` · Must ·
   ✅ 0.3.3 (a full device test script waits for a store build)
10. **Photos** — take or pick a photo for a hand-over or repair; shrunk on the phone, uploaded with progress.
    `M3-FLOW-02` · Must · ✅ 0.3.3 (repairs and new assets 0.3.4)
11. **Retry queue** — an action that got no answer is kept and sent again exactly once when the network is back.
    `M3-FLOW-03` · Must · ✅ 0.3.3
12. **Loans on the phone** — scan a badge, scan devices to lend, scan to return; overdue badges. `M3-FLOW-04` · Must ·
    ✅ 0.3.4
13. **Repairs on the phone** — log and close a repair from a scan, with cost and photos. `M3-FLOW-05` · Must · ✅ 0.3.4
14. **Create an asset from an unknown scan** — for asset managers: category, model, place, name, a photo.
    `M3-FLOW-06` · Must · ✅ 0.3.4

### Stocktake (counting what is really there)

15. **Stocktake engine** — count a place, a saved filter or a category; found, missing, unexpected, unknown; several
    people at once, never counted twice. `M3-STK-01` · Must · ✅ 0.3.5
16. **Stocktake on the phone** — continuous scanning with "34 of 55 found", finish with "mark the missing as lost".
    `M3-STK-02` · Must · ✅ 0.3.5
17. **Stocktake on the web** — start, watch live, settle differences, export the variance as CSV. `M3-STK-03` · Must ·
    ✅ 0.3.5

### Web camera, store readiness and testing

18. **Camera scanning in the web app** — a laptop or tablet camera instead of a USB scanner, in the scan panel,
    stocktake and the loan desk. `M3-WEB-01` · Should · 🟢 built for 0.3.7 (👤 try it with a webcam and printed
    labels: the 0.3.7 checklist)
19. **Device test matrix** 👤 — read rates of QR, Code128 and DataMatrix on a cheap Android, a mid-range Android and an
    older iPhone, in good and bad light. `M3-QA-01` · Must · ⏳ (needs test phones and labels, F-02)
20. **Store-readiness check** — all 24 App Store and Google Play rules with their status, draft privacy answers,
    permission texts fixed. `M3-QA-02` · Must · 🟡 0.3.6 (👤 your decisions: account deletion, iPad, public or
    unlisted; privacy and support pages F-11, F-27; pictures F-15, F-24; name F-30)
21. **"Please update" and over-the-air updates** — an old app version is told to update (done); signed over-the-air
    fixes wait for your decision at M6. `M3-QA-03` · Must · 🟡 0.3.6 (👤 F-08)
22. **Your field test** 👤 — a 50-asset stocktake and a loaner round with the phone, timed, on iOS and Android.
    `M3-QA-04` · Must · ⏳

**Not in M3:** push notifications (M6, Cloud only), store submission (M6), offline-first (v2), admin screens (web
only), signature capture (v2).

**What you must provide for M3:** the product name and main colour (F-30); domain and business email (F-03); legal
entity details (F-04); D-U-N-S number (F-05, start first, it can take weeks); Apple Developer, $99 a year (F-06);
Google Play Console, $25 once (F-07); a free Expo account (F-08); test phones: a cheap Android, an older iPhone, a
current phone of each kind (F-02); iPhone runs of the 0.3.4 to 0.3.6 checklists and the 0.3.7 webcam checklist; start
the brand pictures (F-15) and store texts (F-24).

---

## 6. M4 — Cloud beta (first real users) 🟡

**Goal.** Run our own hosted service in one India-region data centre, safe enough for 5-10 design partners' real
data: production settings, a managed database with a proven restore, monitoring and alerts to your phone, an operator
console to create organisations and invite their owners, a first-run guide, Switch organisation for people in several
organisations, and the India data-protection (DPDP Act) and legal documents. **No billing and no public sign-up yet**
(M6). Since the 2026-12-02 re-plan ("Cloud first", decision 29) this is the first release to real users.

**Done when**, on the real beta at the final web address: you create a partner's organisation in the operator console
and invite its owner; the owner accepts, walks the set-up guide, imports a spreadsheet, prints labels whose QR codes
carry the final address, and scans one with the phone app, which connects to the Cloud by default; a person with
logins in two organisations switches on web and phone. Behind the scenes: a timed restore of the database into a fresh
copy has passed; a forced failure reaches your phone within minutes; error tracking and uptime checks run; the
isolation tests pass on the real servers; the internal security review is done; the privacy notice, terms and data
processing agreement (DPA) are published; at least 5 partners use it from web and phone.

**Today:** 6 of 25 stories built (🟢, they go out as 0.4.0). Plus two small changes in 0.4.0: the plan reads "Beta"
everywhere, and the phone's picker says "Remove" instead of "None".

### Cloud servers (moved from M6)

1. **Cloud foundation** — the cloud accounts, network, keys and storage written as code, in Mumbai (ap-south-1) unless
   you pick another provider. `M6-INF-01` · Must · ⏳ (👤 needs the cloud account, F-16)
2. **Managed database** — the database with automatic point-in-time backups, behind the connection sharer.
   `M6-INF-02` · Must · ⏳
3. **Servers and the front door** — the API, workers and virus scanner running in the cloud; the web app served
   worldwide; security headers. `M6-INF-03` · Must · ⏳
4. **Delivery pipeline** — every merge is built, scanned, tried on a test copy, then promoted to production with your
   approval. `M6-INF-04` · Must · ⏳
5. **Cloud versions of keys, secrets, email and files** — real key storage, real email sending, real file storage.
   `M6-INF-05` · Must · ⏳ (👤 email provider, F-19)

### Organisations and onboarding

6. **Operator console** — our own sign-in (code every time), the list of organisations with counts only (no customer
   data), create an organisation and invite its owner, resend, suspend, reactivate, everything recorded. `M4-TOPS-01`
   · Must · 🟢 0.4.0
7. **Switch organisation** — one email in several organisations switches from the web's user menu or the phone's Me
   tab; nothing of the old organisation stays behind. `M4-TOPS-02` · Must · 🟢 0.4.0 (opens as a pop-up on the phone)
8. **First-run set-up guide** — the invited owner's first sign-in opens five skippable steps: name, currency, invite the
   team, import, print labels; first-asset, 100-asset and first-label moments are recorded for the beta measures.
   `M4-TOPS-03` · Must · 🟢 0.4.0
9. **Organisation lifecycle** — suspend, cancel, a waiting period, then a full scheduled delete; single-organisation
   restore on request. `M6-TOPS-02` · Must · ⏳ moved from M6 (suspend and reactivate already work in the console; the
   delete itself exists as a command, see item 14)

### Monitoring and backups (moved from M6)

10. **Monitoring and error tracking** — dashboards for speed and errors on the server, web and phone. `M6-MON-01` ·
    Must · ⏳ (👤 monitoring accounts, F-22)
11. **Alerts, status page and runbooks** — problems page your phone; written steps for the ten most likely incidents;
    the public status page may wait for M6. `M6-MON-02` · Must · ⏳
12. **Backups and a timed restore drill (never cut)** — daily copies kept 35 days, a copy in a second region, and a
    real timed restore (at most 15 minutes of data lost, back within 4 hours). `M6-MON-03` · Must · ⏳

### Database safety and data export

13. **Sign-in on its own database account** — passwords, sessions and tokens are out of reach of everything else; the
    sign-in account cannot read customer data. `M4-DB-01` · Must · 🟢 0.4.0
14. **Clean-up account** — drops old audit history after 36 months (asset history after 84), deletes a departed
    organisation completely, erases one person on request (DPDP). Run from the command line, recorded.
    `M4-DB-02` · Must · 🟢 0.4.0 (no console button yet)
15. **Full data export** — Settings > Data export: one zip with every record (CSV and JSON), the original files, and
    import files that load into a new organisation; deleted after 7 days. `M4-SHA-02` · Must · 🟢 0.4.0
16. **Safe upgrades** — database changes are checked so a new version deploys without downtime. `M4-REL-03` · Must · ⏳
    (the self-hosted upgrade script waits for that edition)

### Production settings and data protection

17. **Production settings** — HTTPS only, secure cookies, real email, the final web address (it is printed on every
    label), the real visitor address behind the cloud front door. `M4-CLD-01` · Must · ⏳ (👤 final domain F-03, email
    F-19)
18. **The phone app points to the Cloud** — beta and store builds connect to our service by default; another server
    becomes "Advanced". `M4-CLD-02` · Must · ⏳
19. **Data protection (India DPDP Act)** — privacy notice, terms and DPA published and linked; a grievance contact; a
    rehearsed breach plan; erasure and offboarding work end to end; retention periods written down. `M4-CLD-03` ·
    Must · ⏳ (👤 with your lawyer, F-11, F-31)

### Security, partners and your acceptance

20. **Isolation tests on the real servers** — the full "one organisation never sees another" suite against the beta.
    `M6-SEC-01` · Must · ⏳ moved from M6
21. **Security review before real users** — a structured self-assessment, clean scans, and a fresh reviewer trying to
    break isolation. `M4-SHA-04` · Must · ⏳ (👤 decide on a paid outside review first, F-29)
22. **Compliance pack** — trust page, DPA, list of subprocessors (cloud, email, monitoring), incident plan; SOC 2
    tooling finishes by M6. `M6-SEC-04` · Must · ⏳ moved from M6 (👤 F-11, F-20)
23. **Support process** — a support inbox and response targets for the partners. `M6-GTM-02` · Must · ⏳ moved from M6
    (👤 F-27)
24. **Design-partner kit** — partner agreement, a guided first call, a feedback channel, weekly check-ins, and the
    keep/kill measures (import success on real data, phone vs web scanning, willingness to pay). `M4-SHA-05` · Must · ⏳
    (👤 F-10, F-11)
25. **Your Cloud beta acceptance** 👤 — you run the "done when" script on the real beta; at least 5 partners signed in.
    `M4-CLD-04` · Must · ⏳

**Not in the Cloud beta:** billing, public self-serve sign-up, quotas and the support console (M6); store submission
(M6; partners use TestFlight and Play test builds); the external penetration test and web firewall (M6); SAML/SCIM and
Google/Microsoft sign-in (M6, unless a partner needs Google/Microsoft earlier); the Self-hosted edition.

**What you must provide for M4:** 5-10 signed design partners (F-10); the lawyer's documents: terms, privacy policy,
DPA, subprocessor list, partner agreement, disclosure policy (F-11); the DPDP review: our role, privacy notice, breach
steps, grievance contact, retention (F-31); a cloud account in India, AWS Mumbai or another provider with a managed
database (F-16); email sending with the domain's mail records (F-19); the final domain, which must not change after
the beta (F-03); monitoring and paging accounts (F-22); a support inbox and routine (F-27); the decision on an outside
security review (F-29); business insurance (F-28); choose Stripe, Razorpay or both during M4 (F-17); your acceptance
session (F-26).

---

## 7. M5 — Migration, licences, reports, webhooks, API ⏳

**Goal.** Close the gaps that make a move from Snipe-IT and daily work believable: a one-click Snipe-IT importer,
software licences with seats and expiry, reports and a dashboard, signed webhooks (messages to other systems), an
audit log screen, and a complete, documented API. Shipped to the Cloud beta partners as it is built.

**Done when:** (1) a test Snipe-IT with 5,000 assets, people, licences, accessories, consumables and history imports
through the wizard (address + key) with progress, survives a forced restart, and the counts match; (2) licence seats
go to people and assets, and an expiring licence raises an alert; (3) the dashboard and ten reports work with filters
and export to CSV and Excel; (4) a webhook receiver gets signed events, a failing receiver gets retries, the delivery
log can replay; (5) the audit log screen filters and exports; (6) a script with only an API key does the whole custody
workflow, and an automatic check proves every screen action has an API call.

### Snipe-IT importer

1. **Snipe-IT connection** — talks to a Snipe-IT server with its key, respecting its speed limits; resumable; no
   Snipe-IT code copied. `M5-SNIPE-01` · Must · ⏳
2. **Bring everything over** — fields, statuses, suppliers, companies, categories, makers, models, places, people,
   assets, accessories, consumables, licences, repairs, files; a count report per kind; ChromeOS devices loaded by
   google2snipe included. `M5-SNIPE-02` · Must · ⏳
3. **History import** — optional last step for past check-outs and check-ins, with a time estimate (about 42 minutes
   for 5,000 assets); can be skipped. `M5-SNIPE-03` · Must · ⏳
4. **Wizard and dry run** — address and key, test the connection, choose what to bring, preview, progress, resume.
   `M5-SNIPE-04` · Must · ⏳ (👤 a partner's real Snipe-IT if one is offered)
5. **Saved connections, encrypted** — the key is stored encrypted and never shown again; one-off keys are deleted after
   the import. `M5-SNIPE-05` · Must · ⏳

### Software licences

6. **Licence records** — product, vendor, key (encrypted), seats, purchase, expiry, notes. `M5-LIC-01` · Must · ⏳
7. **Seats** — give a seat to a person or an asset; never more than you own. `M5-LIC-02` · Must · ⏳
8. **Expiry and renewal alerts** — warnings at 60, 30 and 7 days (adjustable); warranty-expiry alerts for assets use
   the same mechanism. `M5-LIC-03` · Must · ⏳
9. **Licence screens and CSV import** — list, detail, seats, "expiring" and "over-assigned" filters; showing a key is
   recorded. `M5-LIC-04` · Must · ⏳

### Reports and dashboard

10. **Ten standard reports** — inventory, by location, by holder, age, warranty expiry, licence expiry, check-out
    history, stocktake differences, cost summary, loaners and overdue. `M5-RPT-01` · Must · ⏳
11. **Reports page and export** — pick a report, filter, choose columns, export CSV or Excel. `M5-RPT-02` · Must · ⏳
12. **Fuller dashboard** — counts by status, category and place, expiring items, overdue, recent activity, low stock;
    respects roles and sites. `M5-RPT-03` · Must · ⏳
13. **Straight-line depreciation** — value over time per model or asset, with a depreciation report. `M5-RPT-04` ·
    Should · ⏳

### Webhooks (messages to other systems)

14. **Webhook endpoints and event list** — choose which events go where (asset changed, checked out, licence
    expiring, stocktake done, loan overdue). `M5-HOOK-01` · Must · ⏳
15. **Signed delivery with retries** — each message is signed; failures retried for about a day; dangerous addresses
    blocked. `M5-HOOK-02` · Must · ⏳
16. **Delivery log, replay and key rotation** — see every attempt, resend one, change the signing key safely.
    `M5-HOOK-03` · Must · ⏳

### Audit log screen

17. **Audit log screen and export** — filter by person, record, action and date; see before and after; export.
    `M5-AUD-01` · Must · ⏳
18. **Audit retention per plan** — 30 days Free, 1 year Starter, 3 years Pro, custom Enterprise. `M5-AUD-02` · Must · ⏳

### Complete API

19. **API keys** — keys limited to chosen actions, with expiry, shown once, revocable, last-used date, a screen.
    `M5-API-01` · Must · ⏳ (keys can already be made through the API; the screens and tracking come here)
20. **Rate limits** — requests per minute by plan (Free 60, Starter 120, Pro 600). `M5-API-02` · Must · ⏳
21. **Screen-to-API check** — an automatic check that every screen action has an API call. `M5-API-03` · Must · ⏳
22. **Developer docs** — examples for every call, guides, webhook samples, a published docs site, a TypeScript client.
    `M5-API-04` · Must · ⏳
23. **API conformance tests** — every resource follows the same rules (errors, paging, retries, audit). `M5-API-05` ·
    Must · ⏳
24. **Isolation tests for M5** — keys, webhooks, reports and imports can never cross organisations. `M5-API-06` ·
    Must · ⏳

### Quality, partner requests and your acceptance

25. **Speed check with the full data model** — 2 x 50,000 assets and 5,000 licences. `M5-QA-01` · Must · ⏳
26. **Room for partner requests** — about 20% of the milestone kept for the partners' bugs and top requests.
    `M5-BUF-01` · Must · ⏳ (👤 partner feedback)
27. **Your M5 acceptance** 👤 — the "done when" script, with a real Snipe-IT if a partner offers one. `M5-UX-01` ·
    Must · ⏳

**Not in M5** (the backlog has no separate list; by the plan): billing and public sign-up (M6); push notifications
(M6); the custom report builder, scheduled reports, PDF export and a configurable dashboard (v2); licence compliance,
installed versus owned (v2); Slack and Teams (v1.1).

**What you must provide for M5:** the payment account (Stripe or Razorpay) by the start of M5 (F-17); evaluate an SSO
vendor (F-18); a SOC 2 platform and auditor (F-20); book the penetration test at the start of M5, queues are 4-8 weeks
(F-21); pricing interviews with partners (F-23); a partner's Snipe-IT for the trial if possible; your acceptance
session (F-26).

---

## 8. M6 — Cloud launch ⏳

**Goal.** Open the Cloud service to everyone: billing (Stripe, or Razorpay for India, or both: your decision F-17),
public sign-up with email checks and abuse controls, the apps through store review, an external penetration test,
hardening, quotas and a support console, public docs, and the SAML/SCIM add-on.

**Done when:** a stranger signs up at the public address, verifies the email, lands in the set-up guide, imports a
spreadsheet, pays (or stays on Free with 250 active assets), invites a colleague, signs in on the store-installed app
and scans a label. Behind the scenes: the external penetration test finds no open cross-organisation problem; the load
test and cost model are done; the store apps are approved; the status page and support inbox exist; the dashboards,
alerts, restore drill and isolation tests from the beta are re-run; the go/no-go list is signed.

### Public sign-up and running many organisations

1. **Public sign-up** — anyone creates an organisation, with email verification and bot protection; **one Free
   organisation per person** (a second one needs a paid plan or our approval; invitations are never limited); sign-up
   funnel measured. `M6-TOPS-01` · Must · ⏳
2. **Quotas and noisy neighbours** — limits on jobs, imports, exports and storage per plan; a daily limit on
   organisations created per email and per internet address. `M6-TOPS-03` · Must · ⏳
3. **Support console** — our staff can look inside an organisation only with its permission, for a limited time,
   fully recorded. `M6-TOPS-04` · Must · ⏳

### Billing and plans

4. **Checkout** — the plans (Free, Starter, Pro, Enterprise) in the payment provider, checkout and a customer portal.
   `M6-BILL-01` · Must · ⏳ (👤 F-17)
5. **Plan limits and the asset meter** — counts active assets (retired ones do not count) and enforces the Free limit
   clearly. `M6-BILL-02` · Must · ⏳
6. **Upgrades, failed payments and tax** — change plans with fair pro-rating, grace on failed payments, invoices, GST.
   `M6-BILL-03` · Must · ⏳
7. **Plan rule tests** — the same feature rules tested for paid plans and for a future self-hosted licence.
   `M6-BILL-04` · Must · ⏳

### Capacity

8. **Load test and cost model** — simulate 500 organisations and 2 million assets; measure cost per 1,000 assets.
   `M6-MON-04` · Must · ⏳

### Security

9. **External penetration test** 👤 — an outside firm attacks a test copy, isolation first; every serious finding
   fixed. `M6-SEC-02` · Must · ⏳ (F-21)
10. **Automatic attack scans, web firewall, hardening** — nightly scans of the test copy and firewall rules at the
    front door. `M6-SEC-03` · Must · ⏳

### Sign-in with Google and Microsoft, SAML and SCIM

11. **Google and Microsoft sign-in** — on every plan, free; also on the phone. `M4-SHA-01` · Must · ⏳ moved from the
    old self-hosted M4 (pulled into the beta if a partner needs it)
12. **SAML single sign-on** — company sign-in through an SSO vendor; a paid add-on on Pro, included in Enterprise.
    `M6-SSO-01` · Should (first to slip to v1.1) · ⏳ (👤 vendor, F-18)
13. **SCIM directory sync** — people added and removed automatically from the company directory. `M6-SSO-02` ·
    Could · ⏳
14. **SSO set-up screen and guides** — step-by-step for Entra ID, Google Workspace and Okta, with a test sign-in.
    `M6-SSO-03` · Must · ⏳

### The apps in the stores

15. **Demo organisation for the reviewers** — a permanent demo with a reviewer account for Apple and Google.
    `M6-MOBL-01` · Must · ⏳
16. **Store submission** 👤 — listings, screenshots, privacy forms, links; approved and released. `M6-MOBL-02` ·
    Must · ⏳ (F-15, F-24, your decisions on account deletion, iPad, public or unlisted)
17. **Push notifications** — phone alerts (Cloud only), opt-in. `M6-MOBL-03` · Should · ⏳
18. **Over-the-air fixes** — small fixes sent to phones without store review, staged, with a rollback plan.
    `M6-MOBL-04` · Must · ⏳ (👤 which Expo option, F-08)

### Launch

19. **Public docs, pricing page, migration guides** — docs site, changelog, pricing page ("no minimum band", "retired
    assets don't count", API on every plan), "Migrate from Snipe-IT", the Google Admin import guide. `M6-GTM-01` ·
    Must · ⏳ (👤 F-23, F-25)
20. **Launch readiness review** — the go/no-go list: penetration test closed, restore drill, store approval, live
    billing, status page, support, legal pages. `M6-LAUNCH-01` · Must · ⏳
21. **Your launch acceptance** 👤 — you sign up as a new customer, end to end, including a real payment and refund.
    `M6-LAUNCH-02` · Must · ⏳

**Not in M6:** the v1.1 items (section 9); offline mode and everything else of v2 and v3; the Self-hosted edition.

**What you must provide for M6:** the payment provider account with GST settings (F-17); the SSO vendor contract
(F-18); SOC 2 platform and auditor (F-20); the penetration test vendor (F-21); brand pictures (F-15) and the store
listing: texts, screenshots, privacy and data-safety forms, age rating, reviewer notes (F-24); the over-the-air update
decision (F-08); final pricing (F-23); marketing and docs site (F-25); business insurance before paid customers
(F-28); your launch acceptance (F-26).

---

## 9. After the launch: v1.1, v2, v3

The placement comes from the plan's feature tables (section 5.2), the confirmed cuts (section 5.4) and the backlog's
"parked" list (section 11). **Must / Should / Could** are for that release. Requestable assets stay in **v2** (your
decision of 2026-12-04).

### v1.1 — small follow-ups cut from the first version on purpose

1. **Microsoft Intune + Entra ID sync** — devices and people from Microsoft's management tools. (Should in the first
   version, moved; Must in v2)
2. **Google Admin (ChromeOS) device sync** — automatic, beyond today's CSV import. (moved; Must in v2)
3. **Slack and Microsoft Teams notifications** — (Should in the first version, moved; Must in v2)
4. **Import undo** — roll back a whole import (the old values are already kept; dry run exists).
5. **Label template editor** — design your own label layout (fixed layouts until then).
6. **End-user acceptance / e-signature** — the borrower confirms receipt. (Should; Must in v2)
7. **Passkeys** — sign in with the phone's or laptop's built-in key.
8. **Installable web app (PWA)** — install the web app like an app. (Could)
9. **Push relay for self-hosted servers** — only if the Self-hosted edition exists.
10. **SAML single sign-on**, if it slipped from M6.

### v2 — the next big release

**Asset register**

1. **Components** — parts inside an asset (RAM, disks). Must
2. **Parent-child assets** — a laptop and its dock, a cart and its devices. Must
3. **Straight-line depreciation** — Must in v2 (a Should in M5); **other depreciation methods** Should
4. **Model name suggestions** — Should
5. **End-of-life / end-of-support data** — Could (Must in v3)

**Lifecycle**

6. **Requestable assets with a light self-service portal** — staff ask for an asset, IT approves. Must
7. **Kits** — a bundle of assets checked out together. Must
8. **End-user acceptance / e-signature** — Must
9. **Reservations / booking** for set dates — Should (Could in v3)
10. **Disposal workflow with a certificate** — Should
11. **Lease tracking** — Should
12. **Automatic status changes by rules** — Should
13. **Hardware refresh planning** — Could (Should in v3)

**Mobile and scanning**

14. **Offline mode on the phone** — scan, stocktake and check-out without a network, synced later. Must
15. **Signature capture** on the phone. Must
16. **Thermal label printers** — Should
17. **Work orders on the phone** — Should
18. **GPS capture** — Could
19. **NFC tags** — Could

**Integrations and discovery**

20. **Discovery agent** for Windows, macOS and Linux — finds computers automatically. Must
21. **Installed-software inventory** — Must
22. **More device-management connectors** — Jamf, Kandji, NinjaOne, with Intune. Must
23. **Google Workspace directory sync** — Must
24. **More importers** — Asset Panda, Lansweeper, Freshservice. Should
25. **Generic HTTP/JSON connector** — Should
26. **Zapier / Make / Pipedream** — Should
27. **SDKs and a PowerShell module** — Should
28. **Network (agentless) scanning** — Could (Must in v3)
29. **LDAP / Active Directory** — Could
30. **MCP server** (for AI assistants) — Could (Should in v3)

**Software licences**

31. **Licence compliance** — installed versus owned. Must
32. **Multi-packs and suites** — Should
33. **Usage signals, SaaS discovery, reclamation suggestions, shadow IT** — Could (see v3)

**Maintenance**

34. **Preventive maintenance schedules** with reminders. Must
35. **Inspections and checklists** — Should
36. **Simple work orders** — Should (Must in v3)
37. **Spare parts through consumables** — Should

**Finance and contracts**

38. **Contracts with renewal alerts** — Must
39. **Total cost of ownership** — purchase + repairs + licences. Must
40. **Multi-currency, ledger and cost-centre fields** — Must
41. **Purchase orders, received straight into assets** — Should (Must in v3)
42. **Vendor contacts and documents; warranty alerts and reports** — Should
43. **Export to accounting** — Could

**Workflow**

44. **Rules (when this happens, do that)** — Must
45. **Approvals** — Must
46. **Role-restricted status changes** — Must
47. **Renewal and expiry automation** — Must
48. **Onboarding / offboarding kits** — Should

**Reporting**

49. **Custom report builder (no SQL)** — Must
50. **Scheduled and shared reports** — Must
51. **Compliance and audit reports** — Must
52. **Slack and Teams as standard** — Must
53. **Configurable dashboard** — Should
54. **PDF export** — Should
55. **BI export** — Could (Should in v3)

**Security and admin**

56. **Custom roles** (with location and company scoping) — Must
57. **SAML and SCIM** — Must
58. **SOC 2 Type I done, Type II under way** — Must
59. **IP allow-list** — Should
60. **Multi-company** — up to 5 companies on Pro; the MSP console is a Could pending demand
61. **Three or four more languages** (English only until then; decision 17)
62. **AI help with import matching** — Should
63. **Self-hosted extras** (only if that edition exists): Kubernetes chart, offline (air-gapped) install, SAML via a
    bundled Keycloak, SCIM. Must

### v3 — later ideas ("depth and intelligence")

1. **Network / agentless discovery** (SNMP, unmanaged devices). Must
2. **SaaS discovery** through single sign-on. Must
3. **ITSM connectors** — Jira, Freshservice, ServiceNow. Must
4. **AI plain-language questions and name clean-up** ("which laptops are out of warranty?"). Must
5. **EU data region**. Must
6. **Work orders**. Must
7. **Purchase orders**. Must
8. **End-of-life / end-of-support data**. Must
9. **Distributed probes and cloud infrastructure discovery** — Should
10. **Reclamation suggestions, shadow IT, usage signals** — Should
11. **SaaS spend analytics; accounting (ERP) connectors** — Should
12. **Hardware refresh planning; calibration; BI export; relationships map** — Should
13. **AI document reading, photo grading** — Should
14. **Visual workflow designer** — Should
15. **Self-service portal** — Should
16. **Vault / cloud key store; a dedicated single-organisation cell** — Should
17. **RFID** — Could
18. **Reservations, meter-based maintenance, escalations, low-code forms** — Could

**After v3** (decision 21, each only when paying customers ask): paid add-on modules in this order: **SAM** (software
asset management), **FAM** (fixed assets for accounting), **CMMS** (maintenance management). EAM only on an explicit
decision to go upmarket.

### Not planned

Linear and map (GIS) assets; OT / IoT discovery; publisher-specific licence models and audit defence; condition-based
maintenance, job plans, crews, IoT sensors and permits; predictive maintenance; budgeting and FinOps; a built-in service
desk (we connect to one instead, decision 12); CMDB health and a shared ITAM/ITSM model; an integration bus; DAM (a
media library).

---

## 10. Self-hosted edition (postponed)

**What it is:** the same product, run by a customer on their own Linux server with Docker, verified offline by a
licence file, with no mandatory "phone home".

**When it would be built:** only if customers ask (decision 29, 2026-12-02). The beta interviews ask whether partners
would pay for it rather than use free Snipe-IT (decision 20, F-23). Nothing built for the Cloud is lost: the storage,
mail, key and plan adapters are already in the code. Five of its old stories moved to the Cloud beta (upgrade checks,
data export, security review, the two database accounts) and Google/Microsoft sign-in to M6.

**Done when (if built):** on a clean Linux machine you follow only the install guide: pull signed images, add a licence
file and a certificate, run `install.sh`, sign in, import, scan with the phone, then `upgrade.sh` to a newer version
without losing data. Automatic tests prove the same. At least one customer runs it.

**Its 17 stories** (backlog section 7a):

1. **Self-hosted adapters** — keys and secrets from files, the plan read from the licence. `M4-BND-01` · Must · ⏳
2. **Logs and metrics for the customer's admin**, plus a support bundle. `M4-BND-02` · Must · ⏳
3. **First start** — creates the one organisation and its owner automatically. `M4-BND-03` · Must · ⏳
4. **The Docker Compose bundle** — everything in one package, safe defaults, bring-your-own database or storage.
   `M4-BND-04` · Must · ⏳
5. **Web server image with HTTPS** — your certificate, automatic certificates, or a test mode. `M4-BND-05` · Must · ⏳
6. **Install, upgrade, backup and restore scripts**. `M4-BND-06` · Must · ⏳
7. **Licence file and checker** — signed, verified offline. `M4-LIC-01` · Must · ⏳
8. **Licence rules** — warning at 90% of the asset limit and 30 days before expiry, 30 days' grace, then read-only;
   export always works; a free Community licence up to 250 assets. `M4-LIC-02` · Must · ⏳
9. **Licence issuing tool** 👤 — run by you, offline. `M4-LIC-03` · Must · ⏳ (F-12)
10. **Licence screen and notices**. `M4-LIC-04` · Must · ⏳
11. **Release pipeline** — signed images with a parts list. `M4-REL-01` · Must · ⏳
12. **Private image registry** with per-customer access. `M4-REL-02` · Must · ⏳ (👤 F-13)
13. **Fresh-install test** — under 30 minutes on a clean machine. `M4-REL-04` · Must · ⏳
14. **Upgrade test** from two versions back. `M4-REL-05` · Must · ⏳
15. **Phone test with the customer's own certificate**. `M4-REL-06` · Must · ⏳
16. **Operator documentation** — install, upgrade, backup, hardening, troubleshooting. `M4-SHA-03` · Must · ⏳
17. **Your self-hosted acceptance** 👤 — install from the docs on a clean machine, upgrade, restore. `M4-SHA-06` ·
    Must · ⏳ (F-14)

**Not in its first release (v2):** Kubernetes chart, offline (air-gapped) install, SAML via Keycloak and SCIM, Vault /
cloud key store. The push relay would be v1.1.

**Its price (when built, decisions 23 and 24):** about 0.8x the Cloud price: Community free up to 250 assets
(community support only), about $470 a year for 500 assets, about $1,430 a year for 2,500 assets, Enterprise custom.

**What you would provide:** the licence-signing keys kept safely (F-12), a private image registry (F-13), a clean Linux
machine for install tests (F-14). Nothing to do now.

---

## 11. Plans and pricing (Cloud)

**These are hypotheses** (decision 8), to confirm with the design partners in the beta (F-23) before anything is
published. Prices are per month, billed yearly (monthly billing about 20% more).

| Plan           | Price                    | Active assets included                     | Users     |
| -------------- | ------------------------ | ------------------------------------------ | --------- |
| **Free**       | $0                       | 250                                        | Unlimited |
| **Starter**    | $49                      | 500                                        | Unlimited |
| **Pro**        | $149                     | 2,500 (+$40 per extra 1,000, up to 10,000) | Unlimited |
| **Enterprise** | Custom (from about $600) | 10,000 and more                            | Unlimited |

**What each includes**

1. **Every plan:** the register, custom fields, locations, check-out, labels, the phone app, stocktakes, licences and
   stock (Free: up to 25 licences), CSV import and the Snipe-IT importer, the full API and signed webhooks, two-step
   verification, the audit log, and Google/Microsoft sign-in.
2. **API speed:** Free 60, Starter 120, Pro 600 requests a minute; Enterprise custom.
3. **Alerts:** Free email only; paid plans also Slack/Teams (from v1.1).
4. **Device-management connectors** (from v1.1): Free 1, Starter 2, Pro and Enterprise unlimited.
5. **Audit log kept:** Free 30 days, Starter 1 year, Pro 3 years, Enterprise custom.
6. **SAML / SCIM:** a paid add-on on Pro (proposed $199 a month per SAML connection, $299 with SCIM); included in
   Enterprise; not on Free or Starter.
7. **Roles:** Free built-in; Starter adds location scoping; Pro custom roles and IP allow-list (v2).
8. **Later features by plan:** discovery agent (v2: Starter up to 100 devices, Pro all), contracts / maintenance (v2),
   workflow rules (v2: Starter 3, Pro unlimited), scheduled reports, report builder (v2), BI export (v3), multi-company
   (v2: Pro up to 5), AI features (v3), EU region and dedicated cell (Enterprise).
9. **Support:** Free community and docs; Starter email in 2 business days; Pro email and chat in 1 business day;
   Enterprise a named contact and an SLA.

**The pricing promises:** "no minimum band" and "retired or disposed assets don't count". No add-ons for core asset
tracking; only active assets are counted.

**One Free organisation per person** (decision 30, 2026-12-03): from public sign-up (M6), a verified email may create
one Free organisation; another one needs a paid plan or our approval in the operator console (for example an IT
contractor for several schools). Being invited into other organisations is never limited. Until M6 only we create
organisations, so nothing changes before then.

**Also proposed:** a 30% nonprofit/education discount (or a district plan after talks with school IT teams), a 14-day
Pro trial for Free sign-ups, a public pricing page with a calculator.

---

## 12. Key decisions that shaped the plan

From [02_product_plan.md](02_product_plan.md) section 12 (decisions 1 to 30).

1. **Schools and small organisations first** — horizontal small-business IT and physical assets, with K-12 schools as
   the first reference customers; so the **loaner pool and the repair log are Musts** and the **Google Admin ChromeOS
   CSV template** is in the first version (decision 1).
2. **One shared database, organisations kept apart by the database itself** (row-level security), with tests on every
   change (decision 2).
3. **One language everywhere** — TypeScript for the server, the web app and the phone app (decision 3).
4. **Closed source**, with the agent, SDKs and importers open later (decision 5).
5. **Google/Microsoft sign-in free on every plan; SAML/SCIM a paid add-on** on Pro (decision 7).
6. **Price by active assets, unlimited users**, Free up to 250 assets (decisions 8, 14).
7. **Discovery agent in v2**, device-management sync in v1.1 (decision 9).
8. **A real phone app built with Expo** in the first version; online-first, offline in v2; web camera scanning a
   Should (decision 10).
9. **Light maintenance only** (repairs now, schedules in v2), never predictive (decision 11).
10. **No built-in service desk**; connectors to Jira, Freshservice, ServiceNow instead (decision 12).
11. **SOC 2 Type I at the Cloud launch**, Type II after (decision 15).
12. **AI that suggests, never changes data without asking** (decision 16).
13. **English first**, ready for translation (decision 17).
14. **One founder plus Claude**, delivered as milestones M1 to M6 with no dates until the pace is measured (decision 19).
15. **Validate during the build with 5-10 design partners** instead of a separate research phase (decision 20).
16. **Confirmed cuts** to v1.1: Intune and Google sync, Slack/Teams, import undo, the label template editor; never cut:
    isolation tests, the audit log, the penetration test, tested backups (decision 22).
17. **Cloud first** (2026-12-02): the Cloud beta is M4 in India, the Cloud launch M6, the Self-hosted edition only on
    demand (decision 29).
18. **One Free organisation per person** (2026-12-03), from public sign-up (decision 30).

---

## 13. Feature finder (A to Z)

Every feature name, where it lives, and its state. "Story" is the backlog ID; v1.1 / v2 / v3 are later releases.

- **Accessories** (cables, docks) — M2, ✅ 0.2.2 (`M2-ACC-01`)
- **Account deletion request (app stores)** — M6 store submission, 👤 your decision (F-11, F-24)
- **Activation measures (first asset, 100 assets, first label)** — M4, 🟢 0.4.0 (`M4-TOPS-03`)
- **Agentless / network discovery** — v2 Could, v3 Must, ⏳
- **AI import matching** — v2 Should, ⏳
- **AI plain-language questions, name clean-up** — v3 Must, ⏳
- **Alerts by email and in the app** — M2, ✅ 0.2.2 (`M2-NOT-01`)
- **API (complete, documented)** — M5, ⏳ (`M5-API-03..05`); the API itself exists since M1
- **API keys** — 🟡 created through the API today; screens and tracking M5 (`M5-API-01`)
- **Approvals** — v2 Must, ⏳
- **Archive and restore** — M1, ✅ 0.1.0
- **Asset history (chain of custody)** — M2, 🟡 0.2.1 (`M2-LIFE-06`)
- **Asset register** — M1, ✅ 0.1.0
- **Audit log (recording)** — M1, ✅ 0.1.0; **screen and export** M5, ⏳ (`M5-AUD-01`)
- **Backups and restore drill** — M4, ⏳ (`M6-MON-03`)
- **Billing** — M6, ⏳ (`M6-BILL-01..04`), 👤 F-17
- **BI export** — v2 Could, v3 Should, ⏳
- **Biometric unlock on the phone** — M3, ⏳ later 0.3.x (needs a store build)
- **Bulk edit** — M1, ✅ 0.1.0
- **Camera scanning on the phone** — M3, ✅ 0.3.2
- **Camera scanning in the web app** — M3 Should, 🟢 0.3.7 (`M3-WEB-01`)
- **Categories and custom fields** — M1, ✅ 0.1.0
- **Check-out, check-in, transfer (web)** — M2, ✅ 0.2.1
- **Check-out, check-in, transfer (phone)** — M3, ✅ 0.3.3
- **Clone** — M1, ✅ 0.1.0
- **Cloud servers (India)** — M4, ⏳ (`M6-INF-01..05`), 👤 F-16
- **Command palette (Ctrl+K)** — M1, ✅ 0.1.0
- **Components** — v2 Must, ⏳
- **Consumables** — M2, ✅ 0.2.2
- **Contracts with renewal alerts** — v2 Must, ⏳
- **CSV / Excel import** — M2, ✅ 0.2.5
- **CSV export of lists** — M2, ✅ 0.2.2; Excel export of reports M5
- **Custom fields** — M1, ✅ 0.1.0
- **Custom report builder** — v2 Must, ⏳
- **Custom roles** — v2 Must, ⏳
- **Dashboard (fixed)** — ✅ 0.2.7 (five tiles, charts, needs-attention); **fuller dashboard** M5 (`M5-RPT-03`), ⏳;
  **configurable** v2 Should
- **Data export (full, one zip)** — M4, 🟢 0.4.0 (`M4-SHA-02`)
- **Data protection (India DPDP Act)** — M4, ⏳ (`M4-CLD-03`), 👤 F-11, F-31
- **Departments** — M2, ✅ 0.2.4
- **Depreciation (straight-line)** — M5 Should (`M5-RPT-04`), v2 Must, ⏳; other methods v2 Should
- **Design-partner kit** — M4, ⏳ (`M4-SHA-05`), 👤 F-10
- **Discovery agent (Windows, macOS, Linux)** — v2 Must, ⏳
- **Dispose, lost and found** — M2, ✅ 0.2.1 (screens 0.2.8)
- **Dry run (import)** — M2, ✅ 0.2.5
- **E-signature / end-user acceptance** — v1.1 (Should), v2 Must, ⏳
- **EU data region** — v3 Must, ⏳
- **Files and photos on assets** — M2, ✅ 0.2.1
- **First-run set-up guide** — M4, 🟢 0.4.0 (`M4-TOPS-03`)
- **Google Admin ChromeOS import (CSV)** — M2, 🟡 0.2.5 (👤 real file, F-09)
- **Google Admin ChromeOS sync** — v1.1, v2 Must, ⏳
- **Google / Microsoft sign-in** — M6, ⏳ (`M4-SHA-01`)
- **GPS capture** — v2 Could, ⏳
- **History** — see Asset history
- **Import from Snipe-IT** — M5, ⏳ (`M5-SNIPE-01..05`)
- **Import undo** — v1.1, ⏳
- **Inspections and checklists** — v2 Should, ⏳
- **Installed-software inventory** — v2 Must, ⏳
- **Intune + Entra ID sync** — v1.1, v2 Must, ⏳
- **Invitations** — M1, ✅ 0.1.0
- **IP allow-list** — v2 Should, ⏳
- **ITSM connectors (Jira, Freshservice, ServiceNow)** — v3 Must, ⏳
- **Kits** — v2 Must, ⏳
- **Label printing (PDF sheets)** — M2, ✅ 0.2.2
- **Label template editor** — v1.1, ⏳
- **Lease tracking** — v2 Should, ⏳
- **Licence compliance (installed vs owned)** — v2 Must, ⏳
- **Licences (software, seats, expiry alerts)** — M5, ⏳ (`M5-LIC-01..04`)
- **Load test and cost model** — M6, ⏳ (`M6-MON-04`)
- **Location scoping (limit a person to a site)** — M2 Should, ✅ 0.2.6
- **Locations (tree)** — M2, ✅ 0.2.1
- **Loaner pool, loan desk, overdue alerts** — M2, ✅ 0.2.5; on the phone M3, ✅ 0.3.4
- **Low-stock alerts** — M2, ✅ 0.2.2 (models 0.2.12)
- **MCP server (for AI assistants)** — v2 Could, v3 Should, ⏳
- **MDM pre-set server address** — M3, ⏳ (needs a store build)
- **Model stock and receiving** — M2, ✅ 0.2.12
- **Monitoring and alerts to your phone** — M4, ⏳ (`M6-MON-01..02`), 👤 F-22
- **Multi-company / MSP console** — v2 (multi-company; MSP console Could), ⏳
- **NFC tags** — v2 Could, ⏳
- **Notifications (bell, email, digest, rules)** — M2, ✅ 0.2.2
- **Offline mode on the phone** — v2 Must, ⏳ (today: the retry queue, ✅ 0.3.3)
- **One Free organisation per person** — M6, ⏳ (`M6-TOPS-01`, decision 30)
- **Operator console** — M4, 🟢 0.4.0 (`M4-TOPS-01`)
- **Over-the-air phone fixes** — M6, ⏳ (`M6-MOBL-04`), 👤 F-08
- **Parent-child assets** — v2 Must, ⏳
- **Passkeys** — v1.1, ⏳
- **Penetration test (external)** — M6, ⏳ (`M6-SEC-02`), 👤 F-21
- **People (with or without login)** — M2, ✅ 0.2.1
- **Photos on the phone** — M3, ✅ 0.3.3
- **"Please update" screen** — M3, ✅ 0.3.6
- **Preventive maintenance schedules** — v2 Must, ⏳
- **Public sign-up** — M6, ⏳ (`M6-TOPS-01`)
- **Purchase orders** — v2 Should, v3 Must, ⏳
- **Push notifications** — M6 Should, ⏳ (`M6-MOBL-03`)
- **PWA (installable web app)** — v1.1 Could, ⏳
- **Quick-create from an unknown scan** — M3, ✅ 0.3.4
- **Quotas** — M6, ⏳ (`M6-TOPS-03`)
- **Rate limits (API)** — M5, ⏳ (`M5-API-02`); sign-in throttling ✅ M1
- **Repair log (web)** — M2, ✅ 0.2.2; on the phone M3, ✅ 0.3.4
- **Reports (ten standard)** — M5, ⏳ (`M5-RPT-01..02`)
- **Requestable assets and self-service portal** — v2 Must, ⏳ (kept in v2, your decision 2026-12-04)
- **Reservations / booking** — v2 Should, ⏳
- **Retention, offboarding purge, erasure of a person** — M4, 🟢 0.4.0 (`M4-DB-02`)
- **Retry queue (phone)** — M3, ✅ 0.3.3
- **RFID** — v3 Could, ⏳
- **Roles and permissions (five built-in)** — M1, ✅ 0.1.0
- **Rules / automation** — v2 Must, ⏳
- **SAML single sign-on** — M6 Should (may slip to v1.1), ⏳ (`M6-SSO-01`), 👤 F-18
- **SaaS discovery** — v2 Could, v3 Must, ⏳
- **Saved views** — M2, ✅ 0.2.2
- **Scheduled reports** — v2 Must, ⏳
- **SCIM directory sync** — M6 Could, v2 Must, ⏳ (`M6-SSO-02`)
- **Search** — M1, ✅ 0.1.0
- **Security review before real users** — M4, ⏳ (`M4-SHA-04`), 👤 F-29
- **Self-hosted edition** — postponed, on demand, ⏳ (section 10)
- **Sign-in (email, password, two-step)** — M1, ✅ 0.1.0; on the phone M3, ✅ 0.3.1
- **Sign-in on its own database account** — M4, 🟢 0.4.0 (`M4-DB-01`)
- **Signature capture** — v2 Must, ⏳
- **Slack and Teams** — v1.1, ⏳
- **SOC 2** — Type I at M6 (`M6-SEC-04`), 👤 F-20; Type II v2
- **SSO** — see Google / Microsoft sign-in, SAML
- **Status page** — M4 or M6, ⏳ (`M6-MON-02`)
- **Status labels** — M1, ✅ 0.1.0
- **Stocktake (phone and web)** — M3, ✅ 0.3.5
- **Store builds (TestFlight, Play testing)** — M3, ⏳ (`M3-MOB-02`), 👤 F-06, F-07, F-08, F-30
- **Store submission** — M6, ⏳ (`M6-MOBL-01..02`), 👤 F-15, F-24
- **Support console** — M6, ⏳ (`M6-TOPS-04`)
- **Support process** — M4, ⏳ (`M6-GTM-02`), 👤 F-27
- **Switch organisation** — M4, 🟢 0.4.0 (`M4-TOPS-02`)
- **Tags (automatic numbering)** — M1, ✅ 0.1.0
- **TCO (total cost of ownership)** — v2 Must, ⏳
- **Thermal label printers** — v2 Should, ⏳
- **Two-step verification** — M1, ✅ 0.1.0
- **Undo (10 seconds after a hand-over)** — M2 Could, ✅ 0.2.5
- **USB barcode scanner** — M2, 🟡 0.2.1 (👤 real-scanner test, F-02)
- **User guides** — M2, ✅ drafts 0.2.7 (more added through 0.4.0)
- **Vendors** — M1, ✅ 0.1.0
- **Virus scanning of uploads** — M2, ✅ 0.2.1
- **Warranty expiry alerts** — M5, ⏳ (`M5-LIC-03`)
- **Web firewall and hardening** — M6, ⏳ (`M6-SEC-03`)
- **Webhooks** — M5, ⏳ (`M5-HOOK-01..03`)
- **Work orders** — v2 Should, v3 Must, ⏳
- **Zapier / Make** — v2 Should, ⏳

---

## Where the documents disagree

Found while writing this page; this page follows STATUS/FEATURES for what is built and the plan/backlog for what is
planned.

1. **Current version:** STATUS says v0.3.6 was released on 2026-12-04 and VERSION.md has its entry, but the header of
   VERSION.md and of FEATURES.md still say "Current version: 0.3.5", and FEATURES still calls the 0.3.6 features
   "unreleased".
2. **M4 pieces on branches:** STATUS says the sign-in database account, the clean-up account and the data export are
   "built on a branch"; local `main` already contains them (unreleased, 0.4.0).
3. **Google/Microsoft sign-in:** FEATURES places `M4-SHA-01` in M4; the 2026-12-02 re-plan in the backlog moved it to
   M6.
4. **Cloud stories:** FEATURES section 19 lists the cloud servers, monitoring and backups, isolation on the real stack
   and the compliance pack under M6; the re-plan moved them to the M4 Cloud beta.
5. **Stale FEATURES rows:** section 17 lists the two database accounts (`M4-DB-01/02`) as ⏳ although they are built
   (0.4.0); section 18 still has a ⏳ row for loans, repairs and quick-create on the phone, which shipped in 0.3.4.
6. **Push notifications:** the plan's indicative sequence (5.1) puts them in M5; the backlog has them in M6
   (`M6-MOBL-03`).
7. **SAML priority:** the plan makes SAML a Should that may slip to v1.1; the backlog story `M6-SSO-01` has no Should
   tag (which by its own rule means Must).
8. **End-user acceptance / e-signature:** the plan lists it as a first-version Should (5.3) and a v2 Must (5.2); no
   milestone has a story for it, and the backlog and FEATURES park it in v1.1.
9. **Label template editor:** the plan and backlog put it in v1.1 (decision 22); the previous version of this page had
   it in v2.
10. **Dependencies on postponed stories:** `M6-BILL-02` depends on `M4-LIC-02` and `M4-SHA-04` on `M4-REL-04`, both now
    in the postponed Self-hosted edition.
11. **Old wording:** VERSION.md's versioning section still says the first real users arrive "with the self-hosted
    edition in M4", and STATUS says "all 28 plan decisions" (there are 30). The backlog's M2 epic table counts 6
    stories in "Locations and people" but lists 7.
