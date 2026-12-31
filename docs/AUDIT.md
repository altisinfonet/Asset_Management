# Quality and security audit record

Two things in one place: **(A)** how the product audits itself (what the in-app audit log records, who can read it, what
keeps it trustworthy), and **(B)** the dated record of the verification and security audits done on the project so far, with
their results, findings, fixes and the items still open. Written from the repository: the documents and commits named in
each entry are the evidence. Related: [VERSION.md](VERSION.md) (what shipped when), [API.md](API.md),
[`engineering/threat-model.md`](engineering/threat-model.md), [`engineering/ci.md`](engineering/ci.md).

Entries are added when an audit, review or verification run is done, and when a finding is resolved. Add the entry in the
same change (see [`engineering/contributing.md`](engineering/contributing.md)). Numbers are quoted as recorded in the source
named; where no number was recorded, the entry says so.

---

## A. How the product audits itself

### A.1 What is recorded

Every state-changing operation writes one row to the **audit log** (`app.audit_log`) inside the same database transaction as the
change, so a change that rolls back leaves no audit row and a change that commits always has one. A row holds:

| Field              | Content                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| tenant             | taken from the transaction, never from the caller, so a row can only describe the tenant it belongs to                                            |
| actor              | actor type (`user`, `api_key`, `integration` or `system`) and the actor id: a signed-in user, an API key, or a background job                     |
| action             | the action name (list below)                                                                                                                      |
| entity type and id | what was changed                                                                                                                                  |
| diff               | `before` and `after` of the changed fields, plus optional `meta` (for example `bulk_operation_id`, a reason); secrets are redacted before storing |
| client details     | client IP (after the trusted-proxy rule), user agent (capped at 512 characters), request id (the `X-Request-Id` of the call)                      |
| time               | `at`, the partition key                                                                                                                           |

The outbox event that triggers notifications and later webhooks is written in the same transaction too.

**Audited actions** (as emitted by the code in `apps/api/src`; `<entity>` rows exist for each listed verb):

| Area                  | Action names                                                                                                                                                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in and sessions  | `auth.login.succeeded`, `auth.logout`, `auth.password.reset_requested`, `auth.password.reset`, `session.revoked`                                                                                                                                                                                                                   |
| Two-step verification | `auth.mfa.enabled`, `auth.mfa.disabled`, `auth.mfa.recovery_codes_regenerated`, `auth.mfa.reset` (an administrator resets another user's)                                                                                                                                                                                          |
| Users and invitations | `user.created`, `user.invited`, `user.updated`, `user.role_changed`, `user.archived`, `invitation.accepted`, `invitation.resent`, `invitation.revoked`                                                                                                                                                                             |
| API keys              | `api_key.created`, `api_key.revoked`                                                                                                                                                                                                                                                                                               |
| Settings              | `tenant_settings.files_updated`, `tenant_settings.asset_tag_template_updated`, `notification_rule.updated`                                                                                                                                                                                                                         |
| Catalogue             | `category.*`, `manufacturer.*`, `model.*`, `vendor.*`, `status_label.*`, `custom_field.*` with `created`, `updated`, `archived`                                                                                                                                                                                                    |
| Assets                | `asset.created`, `asset.updated`, `asset.archived`, `asset.restored`, `asset.cloned`, `asset.moved`, `asset.disposed`, `asset.marked_lost`, `asset.marked_found`, `asset.bulk_update`, `asset.bulk_archive`, `asset.bulk_restore`, `asset.bulk_move` (a bulk action also writes the per-asset rows, linked by `bulk_operation_id`); `asset_receipt.created` (receiving units of a model, ED-42: one row per receipt with the model, the count and the ids and first and last tag of the units; the units write no `asset.created` row of their own, each has its own **Created** history entry) |
| Custody               | `asset.checked_out`, `asset.checked_in`, `asset.transferred`, `asset.custody_undone`                                                                                                                                                                                                                                                                       |
| Locations and people  | `location.created`, `location.updated`, `location.moved`, `location.archived`, `person.created`, `person.updated`, `person.archived`, `person.user_linked`, `person.user_unlinked`                                                                                                                                                                                               |
| Repairs               | `repair.opened`, `repair.updated`, `repair.completed`, `repair.cancelled`, `repair.archived`                                                                                                                                                                                                                                       |
| Stock                 | `accessory.created`, `accessory.updated`, `accessory.archived`, `accessory.checked_out`, `accessory.checked_in`, `consumable.created`, `consumable.updated`, `consumable.archived`, `consumable.stock_moved`                                                                                                                       |
| Files                 | `attachment.created`, `attachment.uploaded`, `attachment.linked`, `attachment.scanned`, `attachment.scan_skipped`, `attachment.infected`, `attachment.rejected`, `attachment.abandoned`, `attachment.archived`                                                                                                                     |
| Labels                | `label.batch.requested`, `label.batch.ready`, `label.batch.failed`, `label.batch.expired`, `label.template.calibrated`                                                                                                                                                                                                             |
| Views and exports     | `saved_view.created`, `saved_view.updated`, `saved_view.deleted`, `saved_view.shared`, `saved_view.unshared`, `export.requested`, `export.completed`, `export.failed`, `export.downloaded`                                                                                                                                         |

The list is derived from the code at version 0.2.3. New features add actions; the rule (backlog Definition of Done, item 7) is
that every state-changing endpoint writes an audit record, and the role-matrix and route tests walk every route.

Two neighbouring records are **not** the audit log:

- **Asset history** (`app.asset_history`): the user-facing chain of custody and lifecycle events shown on asset and person
  pages (created, updated, status and location changes, checked out and in, transferred, archived, repair opened and
  completed, and so on). It is append-only and partitioned like the audit log, and is written in the same transaction.
- **Security events** (`identity.security_event`): things that happen before a tenant is known or that fail: `login_failed`,
  `mfa_failed`, `account_locked`, `api_key_invalid`, `csrf_rejected`, `session_invalid`, `tenant_inactive`,
  `password_reset_requested`, `password_reset_failed`. The subject is a lower-cased e-mail or a key prefix, never a secret.
  Writes are best effort so a logging failure cannot turn a 401 into a 500.

### A.2 Who can read it

- **Permission:** `audit:read`, held by the Administrator (all permissions), Asset manager and Auditor roles ([API.md](API.md#4-permissions-model)).
- **Today there is no way to read the audit log from the product.** The contract specifies `GET /v1/audit-log` but it is not
  implemented, and there is no audit screen or export; both are story M5-AUD-01 (filter by actor, entity, action and date,
  before/after view, CSV export that is itself audited). Until then the rows can only be read by someone with database access
  (the application role sees only its own tenant's rows through row-level security). The user-facing asset and person history
  timelines are available now.
- Reading is tenant-scoped: an administrator sees only their own organisation's rows.

### A.3 Append-only guarantees and their limits

What is enforced and tested (evidence in the threat model, T-ISO-11, and in the isolation suite):

- The application database role holds `SELECT` and `INSERT` on the partitioned parent table only. `UPDATE` and `DELETE` fail
  with SQLSTATE 42501; a test checks it. There are no grants on any monthly partition, partitions carry row-level security
  with the tenant policy, and a direct read of a partition is denied (the RLS spike found that a partition grant would leak,
  see B.2).
- Insert rows are tied to the transaction's tenant, actor and request id by the database (`WITH CHECK` on the policy), not by
  application arguments.
- Sensitive values (passwords, tokens, keys) are redacted from the diff and from logs; a unit test covers the redactor.
- Monthly partitions are created ahead of time by a scheduled job (12 months at install plus a default partition).

What is **not** guaranteed today:

- **Retention is not enforced.** Rows are kept indefinitely. The plan is retention by tier (30 days Free, 1 year Starter,
  3 years Pro, custom Enterprise) through a dedicated retention role that holds `DELETE` on the audit tables only, is still
  scoped by row-level security and whose own purges are audited (decision ED-06, ADR 0004; stories M4-DB-02 and M5-AUD-02).
  The application role will never gain `DELETE`.
- **No tamper evidence.** Someone holding the database owner or a superuser role can alter or drop rows. There is no hash chain
  (planned for v3 in the architecture). In self-hosted mode the operator owns the database (threat model exposure 3).
- **Not every read is audited.** Exports are (`export.requested`, `export.downloaded`); ordinary reads and searches are not.

---

## B. Audit and verification log

Chronological, oldest first. Dates are the commit or document dates in the repository. "Result" is what the source recorded.

| #    | Date       | Scope                                                              | Outcome                                                                    |
| ---- | ---------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| B.1  | 2026-11-17 | Desk validation: competitors, market, technical assumptions        | Core design sound; 8 corrections, 3 risks                                  |
| B.2  | 2026-11-17 | Spike: row-level security through PgBouncer and pg-boss            | Assumption holds; 2 hazards found and fixed by design                      |
| B.3  | 2026-11-17 | SQL schema and isolation suite (Sprint 0)                          | 102 of 102 checks on PostgreSQL 16, 17 and 18                              |
| B.4  | 2026-11-17 | Web routing under static export (ADR 0002)                         | 8 of 8 on the chosen design                                                |
| B.5  | 2026-11-18 | Authentication and access design review (ASVS 4.0 level 2)         | Checklist done or n/a with reasons; gaps listed                            |
| B.6  | 2026-11-18 | Tenancy threat model                                               | 11 isolation and 10 authentication threats mapped to tests                 |
| B.7  | 2026-11-18 | M1 registry review and fixes                                       | ReDoS guard, `500` inputs and filter findings fixed                        |
| B.8  | 2026-11-18 | M1 CI security baseline: dependency audit, gitleaks, Trivy, CodeQL | Trivy found 6 HIGH, removed at the source the same day                     |
| B.9  | 2026-11-18 | Trusted proxy default                                              | `TRUST_PROXY` defaults to `false`                                          |
| B.10 | 2026-11-18 | M1 verification: isolation, performance, real-stack browser run    | Performance within budget; isolation green direct and pooled               |
| B.11 | 2026-11-19 | M1 founder acceptance walk-through                                 | Accepted; two findings fixed                                               |
| B.12 | 2026-11-19 | M2 wave 1 verification                                             | Concurrency, upload security and isolation tests added; no totals recorded |
| B.13 | 2026-11-19 | M2 wave 2 verification                                             | API e2e 566 of 566, browser 30 of 30; one unexplained intermittent failure |
| B.14 | 2026-11-19 | Test stability and scanner false positives                         | Four root causes fixed                                                     |
| B.15 | 2026-11-24 | Founder review of M2 and fixes (0.2.3)                             | UX and data consistency fixes; slow-test flake root cause fixed            |
| B.16 | 2026-11-24 | Managed departments and location edit fixes (0.2.4)                | 588/588 API e2e pooled, 54/54 real-stack; edit error root cause found      |
| B.17 | 2026-11-24 | Loaner pool backend                                                | 627/627 API e2e pooled and direct; alert job tested with an advancing clock |
| B.18 | 2026-11-24 | Three deferred M2 stories: list sorts, link a login, undo toast    | 622/622 API e2e pooled and direct, 59/59 real-stack; sort p95 50-100 ms    |
| B.19 | 2026-11-24 | Import backend (CSV / XLSX, dry run, Google Admin preset)          | importer e2e suites green on the branch; two defects found in B.20          |
| B.20 | 2026-11-24 | Wave 3 part 1 integration (four branches, follow-ups a-f)          | 699/699 API e2e direct and pooled, 21/21 clean builds, real-stack 64/64 |
| B.24 | 2026-11-25 | Add and remove role assignments (M2-USR-04, released in 0.2.7)          | 745/745 API e2e direct and pooled twice, mock browser 745, real-stack 68; one deadlock flake root-caused |
| B.25 | 2026-11-25 | Isolation and performance harness extension (M2-SEC-01, M2-OPS-01) | Catalogue-driven probes; attachment owner guard (0170); partition DDL yields |
| B.26 | 2026-11-25 | User guides (M2-DOC-01, drafts)                                     | Eight guides, screenshots by script; eight findings, fixed by B.24 and B.27 |
| B.27 | 2026-11-25 | Guide-writing fixes (ED-29)                                         | Seven fixes; root cause of the B.13 / B.22 deadlock flake (0180)          |
| B.28 | 2026-11-25 | Wave 3 part 2 integration (four branches, guide follow-ups)        | 768/768 API e2e direct and pooled twice, real-stack 68/68; mock e2e starvation root-caused |
| B.29 | 2026-11-25 | LAN access in local development (ED-30, `SESSION_COOKIE_SECURE`)  | Root cause verified; dev-only cookie mode with a production guard; API e2e direct 771/771, unit 660 |
| B.30 | 2026-11-25 | Release 0.2.7: GitHub main (PRs #15, #16) plus wave 3 part 2 and ED-30 | One conflict (dashboard) resolved, GitHub files preserved; API e2e 771/771 direct and pooled, real-stack 68/68, mock 759/759 |
| B.31 | 2026-11-26 | Import test corpus (M2-IMP-09, first criterion; ED-31; released in 0.2.8) | 17 fixtures + generated 100k file; one message fixed, one gap logged (M2-IMP-10); API e2e 790/790 direct and pooled |
| B.32 | 2026-11-26 | Release 0.2.8: M2 close-out before the founder walk-through (ED-32, ED-33), corpus and checklist merged | Lost/found/dispose, bulk move, Organisation page, Open PDF, unlink duplicates fixed; API e2e 791/791 direct and pooled, real-stack 72/72, mock 767/767 |
| B.33 | 2026-11-26 | Release 0.2.9: fixes from the automated run of the founder walk-through (ED-34 to ED-39) | 8 app bugs and 7 checklist/guide errors fixed; walk-through steps 17, 24, 25-28, 39 re-run through the UI: pass; API e2e 798/798 direct and pooled, real-stack 72/72, mock 768/768 |
| B.34 | 2026-11-27 | Release 0.2.10: import polish before the founder's real-file trial (M2-IMP-10, ED-40) | IMP-10 and five import fixes; four sample files and a Unicode text file checked through the UI: 11/11; API e2e 803/803 direct and pooled (one relay-race flake, rerun), real-stack 72/72, mock 775/775 |
| B.35 | 2026-11-30 | Release 0.2.11: the currency a price column's header names (ED-41) | "Price (Rs)" gives INR to its plain numbers; the school sample through the UI: 93 assets, all INR; API e2e 806/806 direct and pooled, real-stack 72/72, mock 780/780 |
| B.36 | 2026-11-30 | Release 0.2.12: model stock and receiving (M2-REG-04, ED-42) | Units of each model by state, a minimum with a Low model stock alert, receiving N units in one request; the counts query rewritten after perf-check (p95 297 to 58 ms); API e2e 823/823 direct and pooled, real-stack 77/77, mock 805/805; UI check passed |
| B.37 | 2026-11-30 | Release 0.2.13: tidy filters on the asset list (founder's screenshot) | The filters as a grid of equal columns, the two checkboxes in one line under it; screenshots before and after at 375 to 1920 px, light and dark; one e2e flake root-caused and fixed; web unit 901, mock 805/805 |
| B.38 | 2026-11-30 | Release 0.2.14: categories of accessories and consumables; deleted files leave the storage (ED-43) | Settings > Categories for every kind with restore, New category in the stock form; a deleted attachment's object and thumbnail removed after the commit (job `attachment.purge`, sweep backfill, migration 0200); API e2e 842/842 direct and pooled, web unit 915, mock 818/818, real-stack 81/81; object and thumbnail proven gone from MinIO |
| B.39 | 2026-11-30 | Release 0.2.15: a polished sign-in and two-step verification (founder request) | One centred frame for every pre-sign-in screen (brand, soft teal backdrop, one card width, links in a footer row); the account and Not you? on the two-step card, a code field that sends a complete code once; screenshots before and after at 1280 light and dark and 375; web unit 921, mock 819/819, real-stack 81/81; one verify request per typed code proven on the real stack |
| B.40 | 2026-11-30 | CI green again: the hosted `CI` workflow, red on every push since 0.2.8 | Root causes: a fixture whose zip timestamp depended on the time zone (API e2e), Debian fixes not yet in `node:24-slim` (Trivy), a PDF test on a browser without a PDF viewer and a 15-minute limit (mock web e2e), Node 20 actions; API e2e 842/842 direct and pooled on Postgres 16 and 18 in a UTC Linux replica of the job, Trivy 0 HIGH/CRITICAL without exceptions, mock 819/819 |
| B.41 | 2026-12-01 | Release 0.3.1: the mobile app in Expo Go; the mobile sign-in (ED-44, ADR 0012) | Expo SDK 58 app (Expo Go only, checked), PKCE sign-in with rotating refresh tokens and replay revocation, phones in the device lists, bearer tokens through the cookie's tenancy path, capabilities endpoint, setup QR; API e2e 861/861 direct and pooled (route and scope replay also with bearer tokens), web unit 924, mock 826/826, real-stack 81/81 on a fresh stack from the built API image, app unit 36, the app's JavaScript against a live API 2/2, Metro served the app over the LAN |
| B.42 | 2026-12-01 | CI green, part 2: the three failures of the first hosted run after B.40 | Root causes: the app's first component test over jest's 5 s inside the root turbo run, a password-reset link dropped while PgBouncer's pool stayed busy past Prisma's 5 s wait (and a test relying on mail order), a new critical `cross-spawn` advisory under Expo; turbo 24/24 in a clean Linux replica, API e2e 861/861 direct and pooled on Postgres 16 and 18, production audit clean without exceptions |
| B.43 | 2026-12-01 | Release 0.3.2: scan a label with the phone and see the asset card (ED-45) | Scan tab (QR, Code128, DataMatrix, torch, haptics, 2 s repeat window, continuous scan, manual entry, permission recovery) and asset card from existing endpoints, no API change; unknown, foreign and out-of-scope labels read not found (live, with a location-scoped technician and a Globex label); mobile unit 124, live 33/33 (+2 skipped), turbo 24/24, real-stack 81/81, mock 826/826 (one flaky a11y case passed on rerun); then the asset's photo in the web (ED-46): picture rule tightened to clean files, purge never removes a picture; API e2e 863/863 direct and pooled, real-stack 86/86, mock 841/841, live 33/33 |
| B.44 | 2026-12-01 | Release 0.3.3: check out, check in and transfer from the phone; the retry queue (ED-47) | Sheets with the web dialog's rules over the existing custody endpoints, photos (1600 px JPEG, native presigned PUT), done screen with Undo, conflicts reloaded and explained, a persisted retry queue (written before sending, frozen body, same key, order per asset, wiped with the tokens); no API change. Proven live with a chaos proxy: the connection killed after the API applied a check-out, and the app killed mid-drain, each end with exactly one custody period; mobile unit 194, live 51/51 (+2 skipped) with both fetch variants, turbo 24/24 |
| B.45 | 2026-12-02 | Check-out and check-in photos visible on the web (unreleased, in 0.3.4) | Custody photos are re-linked to the assignment, so the asset's Attachments never listed them and History only counted them: thumbnails under History events (asset and person) with the full-size dialog, a read-only "Check-out and check-in photos" section on the Attachments tab; one list read per assignment, no API change; web unit 942, mock 849/849 (axe light and dark), real-stack 91/91 on a fresh stack (new spec 5/5), turbo 24/24 |
| B.46 | 2026-12-02 | Release 0.3.4: loans, repairs and quick-create on the phone (ED-49, ED-50) | Loaner pools and quick flows with the web desk's rules (borrower by badge, devices scanned and lent one per request, refusals in the desk's words, next available, bulk check-in, overdue), the repair log (cost, in-repair status, photos, close with the ETag), quick-create from an unknown code for `asset:create` (a label never adopted; tag, serial or neither; photo set after the create), the card's repairs and custody photos; every write through the retry queue; no API change. Proven live: a quick loan whose answer was lost is replayed into exactly one loan; viewer, technician (no create) and a site-limited technician; mobile unit 252, live 73/73 (+2 skipped) with both fetch variants, turbo 24/24 |
| B.47 | 2026-12-02 | A picture picked in the asset form but never saved is deleted (ED-48; unreleased, in 0.3.5) | Founder report: unsaved Photo-field uploads stayed under Attachments. The form deletes every upload of its session that is not saved (a replaced pick at once; Cancel, leaving, closing the tab with a keepalive DELETE); uploads go with `purpose: picture`, marked `pending_picture` (migration 0220, CHECK: only an asset's or model's photo), cleared when set as the picture; the sweep archives and purges marked uploads older than 24 h that are no picture, never Attachments-tab files, custody photos or import files; API e2e 877/877 direct and pooled (new `pending-picture` 14 = 7 x local and MinIO), web unit 946, mock 852/852, real-stack 94/94 (+1 sweep case skipped there, run alone with a 120 s age: 4/4), turbo 24/24 |
| B.48 | 2026-12-02 | Release 0.3.5: stocktake (M3-STK-01..03; ED-51, ED-52, ED-53) | Migration 0230 (`stocktake`, `stocktake_item`, `stocktake:read`/`stocktake:manage` for technician, asset manager, auditor; never a viewer), 9 operations under Stocktakes, problem `stocktake-closed`, export resource `stocktake_items`; scans classified found / unexpected / unknown (another organisation's or out-of-scope asset reads unknown), no double counting under concurrency, completion through the asset services; phone (MOB-06, every write through the retry queue in order) and web (WEB-18); API e2e 892/892 direct and pooled (new stocktakes 14), perf 2,000 assets / 200 scans p95 27 ms, web unit 984, mock 898/898, real-stack 99/99 (+1 skipped), mobile unit 296, live 85 (+2 skipped), turbo 24/24. Note: checked-out assets found during a stocktake (founder report; ED-54, migration 0231, `flagStocktakeItem`): API e2e 899/899 direct and pooled, web unit 998, mock 910/910, real-stack 102 (+1 skipped), mobile unit 306, live 91 (+2 skipped), turbo 24/24 |
| B.49 | 2026-12-03 | The app redesigned (ED-55; unreleased, in 0.3.6) | Every phone screen in the founder's design with a light scheme, System / Light / Dark and five accent presets on Me (kept on the phone; eight and a splash screen since the change request of 2026-12-03, mobile unit 375), five tabs with the Assets list, Home counts and a 12-week trend from the new `GET /v1/assets/summary` (each count equal to an asset-list total in scope); the phone's palette in `tokens.mobile`, the web unchanged; WCAG AA over 59 pairs per scheme and every preset; API e2e 906/906 direct and pooled (new summary 7), perf 50,000 assets p95 184 ms, API unit 705, web unit 1000, mock 910/910, real-stack 102 (+1 skipped), mobile unit 332, live 91 (+2 skipped), turbo 24/24 |
| B.50 | 2026-12-03 | Automated run of the 0.3.4 and 0.3.5 phone checklists (no version) | The real app walked through both checklists on a fresh stack (both fetch variants, directly and through the web proxy), the web steps with Playwright and Chrome, a second phone, airplane mode by the chaos proxy, real photos; 0.3.4: 16 OK, 1 Not OK (the open pool's Overdue badge), 3 need the phone; 0.3.5: 14 OK, 3 need the phone; three phone-UI findings reported (not fixed), nine checklist texts corrected; no API, web or app change |
| B.51 | 2026-12-03 | The three phone-UI findings of B.50 fixed (unreleased, in 0.3.6) | The loan desk's badges are read again after every loan and return, a saved one sent, the desk in front again; offline a scanned QR label reads "the scanned label" (or the tag an earlier answer named) on the desk, the stocktake and the queue, and the sent line names the tag; the scanner drops its old answer on every return; no API change; mobile unit 346, live 95 (+2 skipped) both fetch variants, turbo 24/24 |
| B.52 | 2026-12-03 | The minimum app version and the store-readiness assessment (unreleased, in 0.3.6) | `X-App-Version` on every app request, `X-App-Min-Version` / `X-App-Latest-Version` on the answers, `426 app-update-required` for an older app (web never checked), Update required with the queue kept, the newer-version banner, Me > About; store-readiness.md (24 rows: 6 OK, 7 fixed, 12 founder, 2 at M6), permission texts, Android blockedPermissions, encryption answer; ED-56; API e2e 911 direct and pooled, mobile unit 363, live 99 (+2 skipped) both fetch variants, turbo 24/24 |
| B.53 | 2026-12-03 | Web camera scanning (unreleased, in 0.3.7) | **Scan with camera** in the scan panel, stocktake counting and the loan desk; the browser's `BarcodeDetector` or the lazy ZXing WebAssembly fallback (`.wasm` same-origin), a read through the field's own handler, single or continuous with the 2 s repeat window, plain problem messages, timings in memory only; ED-57; no API change; web unit 1036, web mock e2e 913 (a real ZXing decode of a painted QR), turbo 24/24 |
| B.54 | 2026-12-03 | The operator console (unreleased, in 0.4.0) | Separate operator sign-in (email, password, TOTP always; own cookie, session, CSRF; CLI-only accounts), own database role `app_operator` that cannot read tenant data, organisations with counts only, create through bootstrapTenant with the owner invitation, resend, suspend and reactivate (requests and jobs refused, data kept), operator audit log; migration 0232; ED-58; API unit 717, API e2e 901 direct and pooled (0 skipped), web unit 1025, web mock e2e 921, turbo 24/24; after the rebase on Switch organisation: API e2e 910, web unit 1066, web mock e2e 927, mobile 378 |
| B.55 | 2026-12-03 | Switch organisation on web and phone (M4-TOPS-02, unreleased, in 0.4.0) | Only the person's own organisations; never one without a reachable login (none, disabled, never taken up, suspended); no password, the target login's own code; old sign-in revoked; audited in both organisations; the phone's queue blocks the switch and is bound to its sign-in; API e2e 920/920 direct and pooled, mobile unit 378, live 101 (+2 skipped), web unit 1007, web mock e2e 913 |
| B.56 | 2026-12-03 | First-run onboarding of an invited organisation (M4-TOPS-03, unreleased, in 0.4.0) | Settings > Set-up guide (name, currency, team, import, labels; every step skippable, reachable again, dashboard card, first-visit redirect), organisation name and currency editable, activation events (first asset, 100 assets, first label sheet) recorded once per organisation and shown in the operator console as timestamps only; migration 0233; ED-60; API unit 722, API e2e 925/925 direct and pooled (0 skipped), web unit 1073, web mock e2e 931, turbo 24/24 |
| B.57 | 2026-12-04 | The sign-in on its own database role (M4-DB-01, unreleased, in 0.4.0) | Role `app_identity` with its own PgBouncer pool and `IDENTITY_DATABASE_URL` (api only) holds the sign-in tables; `app_user` keeps only SELECT and INSERT on the directory (42501 on `identity.credential`, `session` and the rest); exact role audit both ways; no transaction spans the two pools (ED-61 commit order); migration 0240 refused without the role, applied on a 0233 database after the compose one-shots; ED-61; API unit 724, API e2e 930/930 through PgBouncer (0 skipped) and 925 + 5 (health, fixed) direct |
| B.58 | 2026-12-04 | Retention, offboarding and erasure on a retention role (M4-DB-02, unreleased, in 0.4.0) | Role `app_retention` (`RETENTION_DATABASE_URL`, scheduler and CLI) owns and drops the monthly partitions past 36 / 84 months, purges a suspended organisation (two-tenant test: the other unchanged row for row) and erases one person (sign-ins deleted, person and login anonymised, audit kept); every action in the operator audit; migration 0241; ED-62; API unit 729, API e2e 939/939 direct and through PgBouncer (one stale bundled spec, rerun), turbo 24/24, compose smoke PASS, upgrade of a 0233 stack with `docker compose up -d --build` (old session kept), mobile test:live 101 passed |
| B.59 | 2026-12-04 | Full data export (M4-SHA-02, unreleased, in 0.4.0) | Settings > Data export for organisation-wide Administrators: one zip with README, manifest, a CSV and JSON for 36 tables (audit log 365 days), import files that round-trip into a new organisation through the M2 importers, the original files; worker reads under RLS, streams to disk, progress in separate transactions, signed links audited, deleted after 7 days; every table classified, no secrets, no other organisation's rows (tested); migration 0260; ED-63; API unit 731, API e2e 939/939 direct and 939/939 through PgBouncer (0 skipped), web unit 1083, web mock e2e 934, turbo 24/24; 10,000 assets exported in about 2 s (2.9 MB) |
| B.60 | 2026-12-04 | Automated run of the 0.4.0 checklist (no version) | Every section of the M4 checklist on a stack upgraded from `1f85655` (before 0232) with `docker compose up -d --build`, the web with Playwright and Chrome, the phone steps through a new walk of the real app (both fetch variants, airplane mode by the chaos proxy), operator step 21 waited out; database roles 21 OK, operator console 23 OK and 1 Not OK (a suspended organisation: sign-in says "You do not have access to this.", an open session says the server did not answer), switch organisation 29 OK, first-run set-up 19 OK, data export 17 OK (screen 150 KB vs mail 147 KB); 17 checklist lines corrected; no app code changed |
| B.62 | 2026-12-07 | Security review before real users (M4-SHA-04, ED-65; unreleased, in 0.4.0) | Four fresh reviewers by area, every finding reproduced by a failing test: 1 High (email change + Switch organisation = takeover of another organisation's login), 5 Medium, 5 Low fixed (migration 0280); 3 Low deferred, founder items listed; ASVS L2 self-assessment; threat model for the hosted beta; scans clean; interim external test recommended (F-29) |
| B.64 | 2026-12-07 | Automated run of the 0.5.1 checklist, software licences (no version) | Steps 1-22 with 2a on a stack upgraded from `9e3c6bc` with `docker compose up -d --build` (demo licences: 13 added for Acme and Globex), the web with Playwright and Chrome, the CLI steps as written; 21 OK, 1 Not OK (19: the import's Match columns shows the licence key in clear, kept in the job's samples after the commit); 5 checklist lines corrected; no app code changed. **Fixed** the same day (bug 1 and the observations on plurals, notification dates and the Publisher column; see the note) |
| B.65 | 2026-12-07 | External test report of 2026-12-04: custody, inventory and data integrity (ED-67; unreleased, in 0.5.1) | 17 findings triaged, each reproduced on `main` by a failing test first: 7 fixed (AT-003, AT-006, AT-016, AT-017, AT-021, AT-022, AT-025), 3 by design with better words (AT-026, AT-033, AT-035), 2 by design (AT-001, AT-002), 5 founder decisions (AT-013, AT-014, AT-029, AT-034, AT-036); API e2e 1006/1006 direct and pooled, 0 skipped; web unit 1128, mock browser 954; no migration. Note 2026-12-07: founder decisions taken (AT-001, AT-013 kept; AT-014 warn, AT-029 Edit/Delete, AT-034 `stock-on-hand`, AT-036 `must_exist` fixed); API e2e 1017/1017 direct and pooled, web unit 1161, mock e2e 986, app 428. Note 2026-12-08 (ED-67 amendment, in 0.5.2): files on a closed repair: added with `attachment:write` + `repair:manage` (`403` otherwise), never deleted (`409` for every role); the drawer offers the drop zone with a note and no delete; API e2e 1048/1048 direct and pooled after the rebase on main b91b07d, 0 skipped; API unit 942, web unit 1243, mock e2e 1037/1037, app 435; no migration |
| B.66 | 2026-12-07 | External bug report of 2026-12-04, security group (unreleased, in 0.5.1) | 11 findings and every SECURITY.md item re-checked on `main` `1e7332b`: 3 fixed with a test that failed before (API baseline security headers AT-008, attachment names stored sanitised AT-011, Sign out all other devices AT-031), AT-008's web part already fixed by SR-11, 3 by design (AT-015, AT-018 with a clearer notice, AT-023), 2 planned (AT-012 M5-AUD-01, AT-030 M5-API-01), 4 founder decisions (AT-009, AT-010, AT-028, AT-015 option), decided 2026-12-07 and built (AT-009 sliding lockout per account and address, AT-010 no new company grants, AT-015 repetition check, AT-028 kept with the role matrix in guide 07); ED-68 |
| B.67 | 2026-12-07 | External bug report of 2026-12-04, web screens (unreleased, in 0.5.1; ED-69) | 10 findings (AT-004, 005, 019, 020, 024, 027, 032, 043, 044, 046) reproduced by failing unit or mock e2e tests on `main` and fixed in the web (no API change); 0 founder decisions; web unit 1152, mock e2e 963/963, real-stack check 2/2 on an own compose stack, turbo 24/24 |
| B.68 | 2026-12-07 | External bug report of 2026-12-04, layout on phones and tablets (unreleased, in 0.5.1; ED-70) | 10 findings (AT-007, 037, 038, 039, 040, 041, 042, 045, 047, 048) and RESPONSIVE.md's gaps reproduced with Playwright at true CSS sizes (360 to 1280 px, two phone-landscape sizes) and fixed in the shared web components; mock e2e `responsive.spec.ts` 20 tests, failing on `main` but one; 3 founder choices with defaults taken; web unit 1152 (104 files), mock e2e 983/983, turbo 24/24 |

### B.1 Desk validation - 2026-11-17

- **Scope:** `docs/validation/competitor_validation.md`, `market_validation.md`, `technical_validation.md`, consolidated in
  [04_validation_report.md](04_validation_report.md).
- **Method:** official vendor pages, repositories, npm metadata, release calendars and public forums; evidence graded
  Confirmed / Corrected / Risk / Weak / Contradicts. Reddit and review sites were not reachable, so market evidence is
  second-hand; no first-person evidence from the target buyer.
- **Result:** competitor facts mostly confirmed with several corrections; market demand weak to moderate (paid self-hosting
  has no demand evidence); technical design sound with 8 corrections and 3 risks (PostgreSQL 18 instead of 16, Next.js
  static-export routing, EAS update signing plan, self-hosted push, SSO vendor cost, SAML libraries).
- **Follow-ups:** 28 plan decisions adopted (decided 2026-11-17); pricing and edition changes; real-customer validation moves
  to the M4 beta with design partners (report section 6). Market validation by interview is still open.

### B.2 Spike: RLS through PgBouncer and pg-boss - 2026-11-17

- **Scope:** [spike_rls_pgbouncer.md](validation/spike_rls_pgbouncer.md): does tenant isolation hold with PgBouncer in
  transaction mode, and does the job queue work through the pooler.
- **Method:** hands-on in Docker on PostgreSQL 18.7 and 16.16, PgBouncer 1.26.1, pg-boss 12.38.2: nine isolation tests plus a
  prepared-statement test, direct and pooled; 600 interleaved transactions across two tenants; 100 queued jobs per scenario.
- **Result:** all tests passed on both versions, direct and pooled; pg-boss 100 of 100 jobs, 0 policy violations. Findings:
  F1 (medium) an empty-string tenant setting on a reused connection makes the policy error instead of returning no rows; F2
  (high if ever granted) querying a partition directly bypasses the parent's policy; F3 (high, confirms the rule) a
  session-level `SET` leaks the tenant across pooled clients, reproduced; F4 `FORCE ROW LEVEL SECURITY` neutralises owner and
  definer-view bypasses; F5 pg-boss works through the pooler except listen/notify (off by default).
- **Resolution:** policies use `NULLIF(current_setting('app.tenant_id', true), '')::uuid` (generated by the migration helper and
  checked by the schema lint); the application role is granted on partitioned parents only, enforced by the lint and a
  direct-partition test; the isolation suite runs through PgBouncer with a **negative control** (a deliberate session-level leak
  that must be observed, so a green run cannot be vacuous); PgBouncer `max_prepared_statements` is set; job payloads carry ids only.
- **Limits and follow-ups:** one PgBouncer version and image, no TLS, not a performance test; RDS Proxy not tested (the architecture
  requires a staging test; M6-SEC-01 reruns the isolation suite on the staging cell through the production PgBouncer
  configuration).

### B.3 SQL schema and isolation suite - 2026-11-17 (`ba8dc0d`)

- **Scope:** `docs/engineering/schema.sql` and `docs/engineering/tests/`.
- **Method:** `tests/run_one.sh <16|17|18>` starts a throwaway database, applies the schema and runs the isolation and
  constraint checks (tenant isolation, direct partition denial, append-only audit and history, partition factory, composite
  foreign keys, partial returns).
- **Result:** 102 of 102 checks pass on PostgreSQL 16, 17 and 18 (the earlier run had 70).
- **Follow-ups:** none open; the same rules are now enforced by the migrations' schema lint in CI.

### B.4 Web routing under static export - 2026-11-17

- **Scope:** [ADR 0002](adr/0002-web-routing-static-export.md), story M1-WEB-10.
- **Method:** eight browser routing cases (`apps/web/e2e/routing.spec.ts`, kept as a permanent test) run against five hosting
  behaviours: the dev server, a static export whose unknown paths return `404.html` with status 200, the same with status 404,
  a Caddy-style trailing-slash redirect, and a fallback that serves `index.html` for every unknown path.
- **Result:** 8 of 8 on the first four behaviours with the chosen query-string design; the "serve `index.html` for
  everything" mode passes only 5 of 8 and is therefore not supported (QR links `/s/<code>` need the edge fallback). A CI
  feature check fails the build on features static export cannot use. ADR accepted by the founder 2026-11-18.

### B.5 Authentication and access review (ASVS) - 2026-11-18

- **Scope:** [`engineering/auth-security.md`](engineering/auth-security.md), stories M1-AUTH-01 to 08.
- **Method:** design walk-through plus an OWASP ASVS 4.0 level 2 checklist for authentication, session management and access
  control, each row tied to a named test (`apps/api/test/auth/*`, unit tests); an auth security suite covers enumeration,
  fixation, CSRF, replayed tokens, MFA bypass, cross-tenant access and throttling.
- **Result:** every applicable row `done` with a test; `n/a` rows have reasons (passkeys and mobile tokens later, no SMS or
  e-mail codes by design).
- **Follow-ups (recorded gaps):** the breached-password list is a 10,000 entry subset (the optional online check covers the
  rest); passkeys later; per-tenant rate limits not built (M5-API-02); the pre-tenant lookups still use the application role
  with narrow grants until the dedicated role and pool of decision ED-05, a hard gate before M4.

### B.6 Tenancy threat model - 2026-11-18

- **Scope:** [`engineering/threat-model.md`](engineering/threat-model.md): isolation, authentication, jobs and outbox, mail,
  secrets and supply chain, self-hosted deployment.
- **Method:** STRIDE table per area; each mitigation names the test or file that proves it; a mitigation without a test is
  listed as a gap.
- **Result:** isolation rows T-ISO-1 to 11, authentication rows T-AUTH-1 to 10, plus jobs, mail, secrets and self-hosted rows.
  Six accepted exposures recorded: job-queue tables have no RLS (ids-only payloads compensate), non-RLS identity tables,
  superuser and owner bypass, the partition rule, whole-database restore granularity, and storage-level encryption only.
- **Follow-ups (section 9 of the document):** no general rate limit; no load test of concurrent argon2 logins; no
  single-tenant restore test (M6-TOPS-02); no production Compose or "refuse default password" check (M4); SPF/DKIM guidance
  (M4); CODEOWNERS and branch protection inactive until the founder acts. T-SH-4 and section 9 used to describe the six npm
  findings as accepted exceptions although they were removed the same day (B.8); corrected on 2026-11-24.

### B.7 M1 registry review - 2026-11-18 (`4fd487d`)

- **Scope:** the asset registry module (M1-REG-01..11).
- **Method:** a review pass on the merged module (the Definition of Done asks for a separate reviewer that gets the diff, not
  the author's conclusion), followed by tests: registry end-to-end, a contract walk, a route-replay harness that replays every
  registry route with foreign ids, and a 50,000-asset performance suite.
- **Result:** findings fixed: a ReDoS guard on search input, a shared sort term, NUL and date inputs that caused `500`,
  filter behaviour and edits of archived assets, scan with a slash; forged-cursor guard added (`e8f92a6`, ADR 0005); key
  columns made leak-proof for lookups under RLS.
- **Follow-ups:** none recorded as open.

### B.8 M1 CI security baseline - 2026-11-18

- **Scope:** [`engineering/ci.md`](engineering/ci.md): dependency audit (`pnpm audit` with an expiring allow-list), gitleaks
  8.30.1 (secrets, history and tree), Trivy 0.76.2 (image, fixable HIGH and CRITICAL) plus a CycloneDX SBOM, CodeQL
  `security-extended`, Dependabot.
- **Method:** each command run locally; workflows linted with `actionlint`; allow-list entries must have a reason and expire
  within 90 days.
- **Result:** the first Trivy scan found **six HIGH findings in the npm CLI bundled in the Node base image** (not run at
  runtime). They were first excepted with an expiry (2026-12-18), then **removed at the source on the same day** by deleting
  `npm` and `npx` from the runtime stage (`7078baf`): scan result 0 HIGH or CRITICAL with **no exceptions**
  (`.github/security/trivy-ignore.yaml` is empty). One dependency exception remains: `picomatch` GHSA-fc5q-39xc-vjpf (ReDoS,
  no patched release, dev tooling only, never in the runtime image), expires 2027-01-15. A strict `permissions` default and no
  `pull_request_target` in the workflows.
- **Follow-ups:** the hosted behaviour of these workflows is unverified (see "What could not be verified" in ci.md section 6);
  CodeQL on a private repository needs GitHub Advanced Security: **CodeQL status is unknown**, the founder is to check the first
  runs and set `CODEQL_DISABLED=true` if unavailable; review the open Dependabot pull requests; replace `@OWNER` in
  `.github/CODEOWNERS` and set branch protection (backlog F-01).

### B.9 Trusted proxy default - 2026-11-18 (`70e7be0`)

- **Scope:** client address handling for per-IP throttling, security events and audit rows.
- **Finding:** trusting every `X-Forwarded-For` would let a client forge its address and dodge per-IP throttling.
- **Resolution:** `TRUST_PROXY` defaults to `false` (the header is ignored); it accepts a hop count or a list of proxy
  addresses and is validated at start-up. An end-to-end test proves a spoofed header is ignored by default.
- **Follow-up:** self-hosted operators behind a reverse proxy must set it (documented in `auth-security.md`).

### B.10 M1 verification - 2026-11-18

- **Scope:** the M1 build (merge `6634c54`).
- **Method:** API end-to-end suites with every environment variable set and a no-skipped-tests gate, **direct and through
  PgBouncer** on PostgreSQL 16 and 18 in the CI matrix; route-replay isolation suite; perf budgets on 2 x 50,000 assets
  (`scripts/ci/perf-check.mjs`); real-stack Playwright smoke against the Compose stack of the production image; Compose smoke.
- **Result (as recorded):** asset list p95 61 ms (budget 500 ms), search p95 89 ms (budget 200 ms), tag lookup p95 56 ms
  (budget 150 ms), measured locally. The number of tests passing was not recorded in the documents for M1.
- **Follow-up:** the first hosted CI run and the first nightly performance run were pending when recorded.

### B.11 M1 founder acceptance - 2026-11-19 (`c682619`)

- **Scope:** M1-UX-01, the founder's walk-through of the running stack.
- **Result:** accepted. Two findings fixed during it: cramped inline role selects and a stray tab-list scrollbar (`d36a5e2`);
  no way to turn off two-step verification or regenerate recovery codes (`3d30054`). A follow-up became M2-AUTH-01 (show the
  organisation's MFA policy).

### B.12 M2 wave 1 verification - 2026-11-19 (`916b15c`)

- **Scope:** locations, people, custody, files with virus scanning, scan codes and their screens.
- **Method:** wave-1 end-to-end and contract walk (every operation of the new tags called live), route replay and isolation
  for the new tables, a concurrency test (50 simultaneous check-outs of one asset), the ClamAV test with the EICAR file against a
  real scanner, upload-security tests (type sniffing, SVG and HTML refused, signed links, enumeration throttle on scan
  resolve), real-stack browser tests for the new flows including photos through MinIO and ClamAV and the second tenant.
- **Result:** 50 concurrent check-outs gave one `201` and 49 `asset-already-checked-out`. Overall totals were not recorded for
  this wave.
- **Follow-ups:** the real USB scanner test (backlog F-02) is still open.

### B.13 M2 wave 2 verification - 2026-11-19 (`2f7c467`)

- **Scope:** labels, accessories and consumables, repairs, notifications, saved views, CSV export, MFA policy.
- **Method:** API end-to-end in both modes (direct, and through PgBouncer) with the full environment and 0 skipped, a contract
  walk of the new tags, tenant-isolation tests for the new tables, real-stack browser tests, label PDFs rasterised with every
  QR and Code128 decoded back.
- **Result:** **API e2e 566 of 566** (direct and through PgBouncer) and **real-stack browser tests 30 of 30** on the merged
  code ([STATUS.md](STATUS.md)). Label rendering: 500 labels in about 2 s, every sampled code decodes.
- **Open finding:** **one unidentified intermittent API test failure was seen in 1 of 5 runs under extra load**; the cause is
  not known. Follow-up: watch the first CI runs; if it recurs, capture the test name and logs. (A flake root cause fixed on
  2026-11-24, B.15, may or may not be the same one; this is not confirmed.)
- **Other follow-ups:** label die-line geometry is unverified until the founder's print test (M2-TAG-04).

### B.14 Test stability and scanner false positives - 2026-11-19

Root causes found and fixed after the wave 2 runs showed flaky behaviour under load:

- **Database starved by the e2e suite** (`d920186`): every test file booted its own app, so a busy machine opened 60 or more
  pooled and 300 or more direct connections on a pool of 4. Fixed with bounded parallelism (at most six files, pool of 6 each),
  PgBouncer pool 16, Postgres `max_connections` 300, partition DDL retries, and a partition test that cleans both tables.
- **Stale static web server** (`155c592`): the real-stack browser test could reuse a leftover static server that was proxying to
  a different API. It now never reuses one.
- **Tight timing in web tests** (`46becfa`, `953544e`, `b650623`): debounced search and scanner tests and toast counts depended
  on machine load; `findBy`/`waitFor` now wait up to 5 s and assertions are exact.
- **Shared demo data** (`d6a308f`): a seed test asserted exact counts on tenants other suites change; it now seeds its own.
- **gitleaks false positives** (`14ceb94`, `7f53ccb`): a label template key, a fake storage key and a fixture idempotency key were
  flagged as secrets; allow-listed narrowly (path plus pattern), the scan itself is unchanged.

### B.15 Founder review of M2 and fixes - 2026-11-24 (`2d9a14b`, version 0.2.3)

- **Scope:** the founder's review of the M2 wave 2 build; dashboard, naming and data consistency.
- **Method:** fixes with unit, component, API and real-stack browser tests (real-stack tests for the demo repairs, the
  no-open-repair hint and the banner).
- **Result:** see [VERSION.md](VERSION.md) 0.2.3. Slow API unit tests that flaked under a loaded parallel run were traced to a
  scan that walked the generated Prisma client (5 s down to 36 ms) and to PDF decoding budgets (`c583591`); two web assertions
  fixed (`a147719`, `e5bd3e8`).
- **Follow-up:** after the timeout fixes, three consecutive clean-state `pnpm turbo run lint typecheck test build --force`
  runs passed 21/21 at default concurrency (orchestrator run, 2026-11-24, before merging `2d9a14b`).

### B.16 Managed departments and location edit fixes - 2026-11-24 (`000b648`, version 0.2.4)

- **Scope:** founder requests: the location edit error and managed departments (migration `0100`, new tenant table
  `app.department`, permissions `department:read` / `department:manage`).
- **Method:** the change author reproduced 15+ location-edit scenarios against a real stack before and after the fix; new API
  e2e, web unit, mock e2e and real-stack scenarios; migration of free-text departments tested twice on messy values. The
  orchestrator re-ran the checks independently on the branch before merging.
- **Result:** clean-state build 21/21; API e2e **588/588 through PgBouncer**, 0 skipped (orchestrator run; the author also
  reports 588/588 direct); real-stack browser tests **54/54** (orchestrator run); mock browser tests 559/559 (author). Root
  cause of the founder's error: an address value over its limit (a country name instead of the two-letter code) produced a
  validation error the dialog could not attach to a field. No server error (5xx) on any edit path.
- **Follow-ups:** a department-name saved-view warning and department search are not built; viewers and technicians can open
  Settings → Departments only by URL (read-only).
- **Incident noted:** during this work the founder's local default Compose stack (containers and named volumes) was found
  removed. All automated runs used their own project names and ports; the cause was not determined. Only local demo data was
  affected; `docker compose up -d --build` recreates it.

### B.17 Loaner pool backend - 2026-11-24 (branch from `f687c04`, released in 0.2.5)

- **Scope:** M2-LOAN-01 and -03, the API of M2-LOAN-02 and -04, M2-LIFE-09 (migration `0120`, tables `loaner_pool`,
  `loaner_pool_member`, `loan_alert`, the assignment -> pool foreign key, queue `loan.alerts`, ED-20, ED-21, ADR 0011).
- **Method:** new API e2e (34 loaner tests plus a live contract walk of all 18 Loaners operations and the custody settings, with
  response bodies validated against the contract schemas), role matrix, route rules and route replay extended (tenant B against
  tenant A's pool, members, loans and settings), seed counts, the SQL design suite on `schema.sql` (`run_one.sh 18`), an own
  Compose project on alternate ports with the demo seed run by the migrate service.
- **Result:** clean-state build 21/21 (API unit 586, web 590, client 14); API e2e 627/627 through PgBouncer and direct, 0
  skipped (one run of the 100k-asset performance budget missed its search p95 under load and passed alone); SQL suite
  102/102; `schema:lint` 0 violations; drift check clean; Redocly lint 0 errors. The alert job was tested with an advancing
  clock: exactly one notification per loan, recipient and day, none on a second run, the reminder re-armed by an extension.
- **Follow-ups:** the tenant day is UTC (no tenant time zone); the demo tenants have 210 assets (web tests that count demo
  assets may need the new number); web screens for pools, quick loan, bulk return, the dashboard and the dialog pre-fill.

### B.18 Sort by location / assignee / due, link a person and a login, undo toast - 2026-11-24 (0.2.5)

- **Scope:** M2-REG-03, M2-USR-03 and M2-UX-02 (ED-22, ED-23): keyset paging with empty values last, `link-user` / `undo-custody`
  operations, migration `0130` (history event type), three new groups of problem codes.
- **Method:** each story built end to end (API, contract through `gen.mjs`, web, MSW mock) with its own tests: API e2e that
  compare every page of every sort with an independent SQL order, replay of every new route as another tenant, a contract
  walk of the new operations, mock-handler tests, web unit tests with axe, mock browser tests (axe in light and dark) and real-stack
  browser tests. The 50,000-asset performance suite gained the sort scenarios (15 scenarios x 120 samples, plans captured).
- **Result:** clean-state build 21/21; API unit 565, web unit 606; API e2e **622/622 through PgBouncer and 622/622 direct**, 0
  skipped; mock browser tests **572/572**; real-stack browser tests **59/59**; `schema:lint` 0 violations, Prisma drift clean.
  Sort p95 between 50 and 100 ms on 50,000 assets per tenant (budget 500 ms; table in ED-22).
- **Findings fixed during the work:** (1) the first version of the sorts sorted wide rows (100-500 ms): now two-phase, index-only
  scan of the existing partial indexes; (2) a join to a derived location-path table was evaluated once per asset when the planner
  under-estimated a tenant (RLS makes the tenant unknown at plan time): 450 ms in the full suite although 38 ms alone, now a single
  jsonb map; (3) the new perf test updated 45,000 assets and slowed the search measurements that followed: it is now the last test.
- **Known flake:** one pooled run of the full API e2e suite failed the pre-existing "custody check-in p95 < 300 ms" check (p95
  573 ms, max 4.7 s; p50 28 ms) and the next two pooled runs passed, as did the direct run; the host was shared with other
  Compose stacks. The perf suite measures wall-clock time and is sensitive to a busy machine.
- **Follow-ups:** scan-batch mode has no undo; there is no person merge; the web sorts of Location sort by the whole path, not the
  leaf name.

### B.19 Import backend - 2026-11-24 (branch from `f687c04`, integrated in B.20)

- **Scope:** M2-IMP-01..07 (migration `0110`, ADR 0010, ED-18, ED-19): import framework, file analysis (CSV encodings, XLSX
  through a streaming reader), column and value mapping, dry run with the real validators, batched resumable commit, Google
  Admin ChromeOS preset, generic templates, saved mappings, notification, 19 operations.
- **Method:** importer e2e suites (assets, entities, flows, a 100,000-row compose run with the worker killed mid-commit),
  isolation and route-replay cases for every operation, an in-process performance test with scaled gates (commit >= 10,000
  rows/min, dry run of 100,000 rows < 10 min) that the nightly job enforces.
- **Result:** all green on its branch (written before this record: the branch did not update AUDIT.md; the numbers are in the
  M2-IMP-04 and M2-IMP-05 backlog entries).
- **Findings after integration (B.20):** two defects that only the real-stack Google Admin run showed, both fixed (a row
  undone at commit left its created references in the resolver cache; the dry run did not report a tag another asset
  already has when matching on the serial).
- **Follow-ups:** imports do not undo (v1.1); the founder's real files (F-09) are still missing.

### B.20 Wave 3 part 1 integration - 2026-11-24 (version 0.2.4 plus four merges, released as 0.2.5)

- **Scope:** merged import backend (B.19), loaner backend (B.17), deferred items (B.18) and the web of wave 3 in that order;
  regenerated the contract (203 operations), the client and API.md; then the follow-ups: the import wizard against the real
  API (real MSW mock, `.xlsx`), the founder's loaner decisions (ED-24, migration `0140`), import data retention (ED-25,
  migration `0141`), performance suites that enforce budgets only with `PERF`, real-stack specs for the import wizard and
  the loaner desk, docs.
- **Conflicts:** gen.mjs (all backend blocks kept, the web proposal block dropped), problem catalogue, scheduler, registry
  module exports, subscriptions comment, route-replay, custody service (two methods added at the same place), docs;
  generated files regenerated, never merged.
- **Method:** clean-state build twice, API e2e direct and pooled (pooled twice) with the full environment, mock browser
  suite, real-stack suite on a fresh stack, drift check, schema lint, Redocly, generator reproducibility.
- **Result:** clean-state `turbo run lint typecheck test build --force` 21/21 twice (API unit 635, web 780, client 14); API
  e2e 699/699 direct, pooled and pooled again, 0 skipped; mock browser suite 719 of 719 (axe in light and dark);
  real-stack run 64 of 64 on a fresh stack; drift clean, schema lint 0, Redocly 0 errors, generator reproduces the yaml.
- **Findings fixed during the work:** (1) the real Google Admin run committed 22 of 48 rows: a row undone by its savepoint left
  the model it had created in the reference cache and the next rows hit a foreign key error: the resolvers are dropped
  after an undone row (regression test in flows); (2) the dry run said "create" for rows whose tag another asset already
  had (matching on serial): now an error in the dry run; (3) the mail tests of the loaner alerts failed when another test
  file's outbox relay claimed the events (its mail went to its own fakes): the tests hand the events to the subscriptions
  in-process; (4) real-stack tests that count "In repair" assets now ignore assets an import made.
- **Known flakes closed:** the perf suites (registry, custody, search) record numbers and assert a 10x sanity ceiling unless
  `PERF` is set; the nightly job sets it and runs them.
- **Follow-ups:** API details the web works around are listed in STATUS.md section 5; `a11y-w3` axe scenarios for the import
  wizard were edited by the web agent and run in the mock suite.

### B.21 Release 0.2.5 independent verification - 2026-11-24 (version 0.2.5)

- **Method:** a second pass on the merged code by a separate verifier, then the release checks on `main`.
- **Result:** 21/21 turbo tasks; API e2e direct 699/699; pooled 699/699 on the rerun; real-stack browser suite 64 passed; contract and drift checks clean.
- **Findings:** (1) one pooled run saw 5 schema-lint violations for temporary far-future partitions (for example `app.asset_history_2044_01`) that `schema-lint.e2e.test.ts` creates while a parallel file's lint ran: test-only flake, fixed by a shared helper that the six isolation files use (the product lint function is unchanged); (2) `docs/engineering/tools/gen.mjs` failed from a plain checkout (`yaml` not installed): `yaml` is now a pinned root devDependency and contributing.md names the commands.

### B.22 Location scoping for roles (M2-LOC-03) - 2026-11-25 (released in 0.2.6, branch `worktree-agent-a06c49586ab451805`)

- **Scope:** role assignments limited to a location subtree, enforced per permission by an application-layer predicate
  (`location_id IN` the subtree; RLS stays tenant-only; ED-26), on every scoped surface: assets, custody, people,
  locations, stock, repairs, loaner pools, loans and the loaner dashboard, labels, exports, imports, search, scan resolve,
  attachments, counts, saved views and notification recipients. Org-only permissions are never granted by a scoped
  assignment. Migration 0150, contract (`Me.location_scope`, scope notes), web (users screen, "Scoped to", forms).
- **Method:** API e2e per surface with a negative case each (`test/scoping`, 23 tests); a scoped route replay of every route
  as a location administrator against another site's records and records without a location: it fails on any marker of
  them in a response, on any write to them (version snapshot), and on any route without a scoped case. Independent code
  review by a separate agent on the diff. Clean-state build, API e2e direct once and pooled twice on the final code, mock
  browser suite, real-stack suite on a fresh stack, drift check, schema lint, generator reproducibility.
- **Result:** clean-state `turbo run lint typecheck test build --force` 21/21 (0 cached; API unit 647, web 792, client 14,
  ui-tokens 15, schemas 3); `format:check` clean; gen.mjs reproduces openapi.yaml with no diff, `gen-api-md --check` and
  client `generate:check` up to date, Redocly valid; API e2e on the final code: 725/725 in 58 files direct, pooled and
  pooled again, 0 skipped; mock browser suite 736 passed, 0 skipped; real-stack suite 65 passed on a fresh stack (the new
  spec: an administrator scopes a technician to one site, who then sees only that site's assets); drift clean, schema
  lint 0 violations.
- **Findings fixed during the work (review):** (1) the scope came from the route's permission only, so a bundle holding
  `export:run`, `import:run` or `search:read` org-wide but the data permission at a location could export, import or find
  records outside the scope. Scopes are now intersected with the records' own permission (exports, imports, search types,
  stock in scan resolve, the check-in half of a forced repair, undo). (2) A user with an org-wide `user:manage` and a
  location-scoped role could grant that role org-wide, including to themselves; grants now need each permission held as
  widely as granted. (3) A loan return sent the device to the pool's home even when that place lay outside the caller's
  scope; it now stays where it is. Regression tests for all three (custom role bundles inserted by SQL, since custom
  roles are v2). A reported issue about undo restoring an out-of-scope holder was already covered (the holder is
  resolved through the scoped target check).
- **Flake root-caused:** the first pooled run had two check-ins answer 500. The Postgres log showed `deadlock detected` on
  `UPDATE app.asset` against a process holding a table lock: the schema-lint e2e fixture for foreign keys created a table
  referencing the live `app.asset` inside its transaction (SHARE ROW EXCLUSIVE lock until rollback). The fixture now
  references a table of its own transaction. A mock browser run done while Docker rebuilt three images in parallel had
  one axe scenario time out waiting for a list (CPU contention caused by the verifier); the same spec passed 332/332 with
  four repeats, and the full suite 736/736 without the contention.
- **By design (ED-26):** catalogue records stay tenant-wide; uniqueness conflicts (tag, serial, email) remain tenant-wide
  signals; an in-scope asset's own history and current holder may name places or people outside the scope; company
  scope is still not enforced.
- **Independent verification and security review (2026-11-25):** every check passed again (API e2e 725/725 direct and
  pooled twice, real-stack 65, contract and drift checks). The founder confirmed the three ED-26 questions as built (a
  scoped Administrator is a site administrator; records without a location stay hidden; the holder's name shows on
  in-scope assets). Review findings and what was done:
  (1) **Accepted and documented:** an in-scope asset names an out-of-scope holder (id and name in `current_assignment`,
  history, custody list, CSV export), and filtering by that holder id returns those in-scope assets; the person record stays
  `404`. ED-26 states it, an e2e test asserts the boundary, and the scoped replay now has an in-scope asset lent to a
  person outside the scope (the holder is reachable on the asset and `404` as a person).
  (2) **Fixed:** the saved-view reference check was an existence oracle (an out-of-scope location or person gave no
  warning, an unknown id `not-found`); both now warn `not-found`.
  (3) **Fixed:** the import default location accepted an out-of-scope id (200) where an unknown id was `422`, and the value
  mapping by id resolved out-of-scope locations and people (their names in the dry-run preview); both now behave exactly
  like an unknown id. While fixing it, a second bug of the same family was found and fixed: a Prisma `where` of the form
  `{ id: x, ...locationScopeWhere(trx, 'id') }` lets the spread replace the `id` match, so any in-scope location matched;
  those filters are now `AND: [...]` (the saved-view check had passed by accident).
  (4) **Info items:** ED-26 now documents the ancestor path in `/auth/me` and that a location filter on an ancestor of the
  scope root returns the in-scope descendants (the earlier wording "outside the scope returns nothing" is corrected).
  Scan resolve's `allowed_actions` now follows the scope of each action's permission (small change, tested).
  Regression tests: 5 more in `test/scoping` (28), the scoped replay 4 tests.
- **Re-verification after the fixes:** clean-state `turbo run lint typecheck test build --force` 21/21 (0 cached; API unit
  647, web 792, client 14, ui-tokens 15, schemas 3); `format:check` clean; gen.mjs reproduces openapi.yaml with no diff,
  `gen-api-md --check` and client `generate:check` up to date, Redocly valid; drift clean, schema lint 0 violations; API
  e2e 731/731 in 58 files direct, pooled and pooled again, 0 skipped. No web code changed after the earlier mock (736) and
  real-stack (65) runs.

### B.23 Release 0.2.6 verification - 2026-11-25 (version 0.2.6)

- **Method:** the branch of B.22 merged to `main` with a no-fast-forward merge, the six `package.json` versions set to 0.2.6, then the release checks on `main` in the order of `contributing.md`, from a clean state (`next-env.d.ts`, `.next`, `src/generated` and `openapi.generated.json` removed), on a separate compose project (`atrel6`, alternate ports) that was torn down with `down -v` afterwards; the founder's stack was not touched.
- **Result:** `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck test build --force` 21/21 (0 cached; API unit 647, web 792, api-client 14, ui-tokens 15, schemas 3); `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with no diff (203 operations), `gen-api-md --check` and api-client `generate:check` up to date; `db:pull` drift clean, `schema:lint` 0 violations and role audit OK; API e2e through PgBouncer, default settings, full environment: 731/731 in 58 files, 0 skipped, twice (both runs green, no rerun needed); real-stack browser suite 65 passed on a fresh stack (port 4174 free before the run).
- **Findings:** none. The deadlock flake of B.13 / B.22 did not recur in the two pooled runs.

### B.24 Add and remove role assignments (M2-USR-04) - 2026-11-25 (released in 0.2.7; built on branch `worktree-agent-a9d418d6e26683175`)

- **Scope:** `POST /v1/users/{id}/role-assignments` and `DELETE /v1/users/{id}/role-assignments/{assignment_id}` (ED-27), the "Add access" and per-assignment "Remove" actions of the access dialog on Settings > Users, mocks that mirror the API, no migration. The known gap of 0.2.6 (the screen could only edit existing assignments). Two Users-screen fixes added at the founder's request: pending logins are listed on the Users tab (badge, access, link to a person, resend, revoke; a pending login can be linked, decision in ED-27), and the "Link to a login" picker shows the email and role names under each name (search already matched the email).
- **Method:** API e2e (`test/scoping/role-assignments.e2e.test.ts`, 14 tests): add and remove with the new ETag and the audit rows read back from `app.audit_log`; `If-Match` (428 / 412); 422 pointers at the one-assignment body; duplicate, unknown and archived user, foreign assignment; sessions revoked on add and on remove, and kept for the editor; each guard (the only assignment, the last active administrator, your own last administrator access with another administrator present); the ED-26 escalation refusals (a user manager who is a Technician at one site cannot add the role org-wide, at another site, as a bigger role, or to themselves, and cannot touch a more privileged user); a location administrator gets 403 on both routes; an Administrator assignment added at a location gives its holder no org-only permission. Route replay (tenant B against tenant A) and the scoped replay (location administrator, 403) have a case for each new route. Web: unit tests of the dialog (4) and of the mock handlers (3), mock browser e2e with axe in light and dark for the dialog, the add form, its error state and the remove confirmation, the pending logins (unit 4, mock e2e 1 plus an axe scenario in both themes), the picker (unit 1: two accounts of one name told apart by email and role, found by email) and real-stack e2e (3 tests: add a Technician limited to a site, read the assignment back, remove it, read back again; the 409 of the only assignment).
- **Result:** clean-state `turbo run lint typecheck test build --force` 21/21 (0 cached; API unit 647, web 803, api-client 14); `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with no diff (205 operations), `gen-api-md --check` and api-client `generate:check` up to date, Redocly valid; `db:pull` drift clean, `schema:lint` 0 violations and role audit OK; API e2e 745/745 in 59 files direct, pooled and pooled again, 0 skipped (the first direct run had one failure, see below); mock browser suite 745 passed, 0 skipped (`PW_CHANNEL=chrome`); real-stack suite 68 passed on a fresh stack (port 4174 free before the run).
- **Findings:** (0) Review of the two founder fixes: the user picker already searched the email (the API `q` matches name or email) and showed it; what was missing was the role and a clear marker for a pending account, so the change is the second line, not the search. (1) The mock browser test "adds Viewer limited to Room 204" and the real-stack run first failed in the same way: after choosing "Limited to a location" the test typed into the location field at once, but the Radix select hands focus back to its own trigger as it closes (a moment later against the real API), the field lost focus and its list closed. The tests now wait for the trigger to be focused first (the real-stack scope spec of M2-LOC-03 had the same race and failed once in a full run (66 passed, 1 failed), so it got the same wait and then passed 68/68). (2) A web unit test, "cancels a running commit after the current batch" (`w3-import-handlers.test.ts`), timed out once in a full parallel run: it set the slow mock pace (300 ms per row) before reviewing the import, so the dry run before the commit was slow as well (2.2 s quiet, past the 15 s limit on a loaded machine). It now sets the slow pace after the review (0.7 s).
- **Flake root-caused (not fixed, pre-existing):** the first direct API e2e run had one failure, `loaner-defaults` "lends the member that has been idle the longest": a `POST /v1/loans/return` answered 500. The Postgres log shows `deadlock detected`: the partition rotation test in `schema-lint.e2e.test.ts` runs `app.ensure_partitions` for a far-future year on the live `app.asset_history`, which takes SHARE ROW EXCLUSIVE locks on the history table and on `app.asset` (foreign key), in the opposite order to a request that updates the asset and then inserts its history row; Postgres picked the request as the victim. It is the family of B.13 / B.22 (DDL on the live hot tables while other test files write); the earlier fix covered a different fixture. It did not recur in a second direct run or in two pooled runs. The same exposure exists in production for the monthly rotation job (a user request can be the deadlock victim). Not changed here (it would be a migration of `app.ensure_partitions`, or a test that runs alone); tracked in section C.
- **Review note:** the product has no separate Owner role: the Owner of a tenant is an Administrator, so ED-27's last-administrator guard is the last-Owner guard.

### B.25 Isolation and performance harness extension (M2-SEC-01, M2-OPS-01) - 2026-11-25 (branch from `d52775c`, v0.2.6)

- **Scope:** M2-SEC-01 (every acceptance criterion re-checked; what was missing added) and M2-OPS-01 (the nightly budgets that were open). Migration 0170, ED-28.
- **Already covered before this change:** the schema lint and the route replay / scoped replay read the catalogue and the route table (an unregistered route fails both; checked again with a temporary dummy route `GET /v1/sec01-dummy/:id`, which both registration tests reported, then removed); per-wave isolation files for wave 1, stock, labels, wave 2 and imports (RLS, WITH CHECK, composite keys); attachment key CHECKs and fuzzed attachment / file-token URLs (`test/files`); the pooled `app_one` negative control; the perf suites for list, search, lookup, scan resolve, check-out, import throughput and dry run.
- **Added (SEC-01):** catalogue-driven probes in the route replay (`catalogue-probes.ts`): all 43 tenant tables of schema `app` (B sees none of A's rows, A all of its own) and all 84 foreign keys between tenant tables (a row re-pointed at a clone of its referenced row that exists only in another tenant must fail with 23503), with a control (a composite key whose triggers are disabled is reported as accepting); fixture rows for every remaining table (import row, loan alert, mail outbox, delivery, preference, rule, transfer, scoped role assignments, identity rows). `loaners-isolation.e2e.test.ts`: the loaner tables' RLS and named cross-tenant inserts (assignment, loan, loan alert, repair, import row, import, pool memberships, pool owner, attachments). `storage-keys.e2e.test.ts` (local and S3 drivers): every object-key column carries the tenant-prefix CHECK, every stored key is under its tenant, tampered label PDF / export file / import upload URLs (another tenant's key, forged or truncated signature, junk) fail without serving the bytes, fuzzed ids in the file routes are a 4xx. `job-payloads.e2e.test.ts`: the e2e in-memory queue applies the adapter's payload lint (`assertEnqueueable`), and the real producer of each of the 16 catalogued queues runs through it (a queue nobody produces fails the test). Schema lint rule 8 now requires `tenant_id` paired with `tenant_id` (failing fixture added).
- **Findings and fixes:** (1) **Isolation gap (database level, no leak through the API):** `app.attachment.entity_id` is polymorphic and was checked only by the API; a row written outside the API (script, future importer, bug) could name another tenant's record as its owner. Fixed by the trigger `attachment_owner_guard` (0170): 23503 for an owner that is not a record of the same tenant, also for the owner role and a superuser; regression tests in `loaners-isolation` and the adjusted `test/files/isolation` fixture. (2) Lint rule 8 accepted a key pairing `tenant_id` with an id column (no existing key did); tightened. (3) **Root cause of the intermittent e2e failure of B.13 / B.22:** a 500 on a check-in, from a deadlock between the partition DDL of the schema-lint test (`ensure_partitions` / dropping `asset_history` partitions locks `app.asset` and `app.assignment` one after the other) and a custody transaction holding one of them; the Postgres log of the baseline run showed it. The same can hit production when the rotation job creates a partition. Fixed: `ensurePartitions` runs with `lock_timeout = 200ms` (below `deadlock_timeout`) and retries, the test's partition drop does the same, so the DDL always yields.
- **Added (OPS-01):** `labels-perf.e2e.test.ts` (500-label PDF, 5 renders, p95 < 30 s) and a location-scoped user (one site, one room) in `registry-perf` for list, search, tag lookup and scan resolve; `perf.yml` uploads `apps/api/test-results/*.json` and writes a summary (`scripts/ci/perf-summary.mjs`). One `PERF=1` run of the three perf files (651 s): labels and import green; the new scoped test failed on its own fixture (the chosen room held no assets), was fixed and `registry-perf` re-run with `PERF=1`: green. p95: check-out 26 ms, scan resolve 11 ms, tag lookup 10 ms, list 13 ms (worst shape 216 ms), search 42-61 ms, scoped site list 44 / search 35 / lookup 17 / scan 17 ms, scoped room 21 / 25 / 20 / 21 ms, 500-label PDF 1.94 s, import commit 17,477 rows/min, dry run of 100k rows 46 s (table in `ci.md` section 4). The machine also ran two other compose stacks (idle during the measurement).
- **Verification** (compose project `atsec`, ports 150xx, torn down with `down -v`; founder stack untouched): clean-state `turbo run lint typecheck test build --force` 21/21 (0 cached; API unit 647, web 792, api-client 14, ui-tokens 15, schemas 3); `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with no diff, `gen-api-md --check` and api-client `generate:check` up to date (no contract change); `db:pull` drift clean; `schema:lint` 0 violations, role audit OK; API e2e 750/750 in 62 files, 0 skipped: direct once, pooled twice. The first direct run after the guard found two test issues (an attachment fixture that relied on an asset id passing as a model owner, now expected 23503; the key probe picking a tenant without a referenced row), fixed. One pooled run had a 30 s timeout of the scoped replay while two other agents ran their suites (run 588 s against about 340 s); the two replays now have a 120 s timeout, and the repeated pooled run was green. The baseline run before any change (direct) had the check-in 500 of finding 3.

### B.26 User guides (M2-DOC-01) - 2026-11-25 (documentation only, released in 0.2.7)

- **Scope:** eight task-based guides for school and office administrators in `docs/guides/` (import, Google Admin,
  labels, loaner day, repairs, location scoping, people and logins, schools / K-12), an index, and a script that remakes
  the screenshots (`docs/guides/tools/shoot.mjs`, samples in `tools/samples`). No application code changed.
- **Method:** every button and label in the guides was copied from `apps/web/src/i18n/messages/*.ts` and the behaviour
  checked against ED-22, ED-24, ED-25 and ED-26. The screenshots were taken from a fresh seeded compose stack (project
  `atdoc`, alternate ports, the founder's stack untouched) by driving the real screens as `admin@acme.example`,
  `owner@acme.example` (with the authenticator code) and, for the scoping guide, `technician@acme.example` limited to one
  site. The whole script ran end to end from a freshly created stack (`down -v`, `up`), 55 pictures, each under 200 KB
  (about 3.5 MB together), and every picture was looked at. All image and file links in the guides resolve; the guides,
  the script and the tool notes pass Prettier (checked explicitly, because `docs/` is in `.prettierignore`).
- **Findings** (noticed while writing; none fixed, the guides describe the screens as they are):
  1. The loaner desk has no "lend the next available device" action; ED-24's rule (the device idle the longest) exists
     in the API only. The guide says so.
  2. The desk accepts the tag of a not-deployable device (for example one that is In repair) into its list and refuses it
     only when "Lend" is pressed.
  3. On a first import every dry-run row repeats "A category, model or other reference is created by this import; the
     rest of the checks run when it is committed.", which is noise to a reader and also means a row marked "Create" can
     still fail at commit.
  4. In a Google Admin import, DISABLED devices get the default undeployable status ("In repair") with no repair record,
     and the Org unit path creates new top-level locations ("Students", "Staff", "Retired") beside the real sites.
  5. On the People page at 1280 px the table is wider than the window and the Login column is partly hidden.
  6. The Link-to-a-login picker lists accounts by display name only, so two accounts with the same name look alike until
     one is chosen and the sentence under it shows the address.
  7. The dashboard tile "Overdue" (all overdue check-outs, 5 in the demo data) and the loaner overview "Overdue" (loans
     only, 2) are two different counts with the same word.
  8. A login whose invitation is still pending is not in the Users tab, so it cannot be linked from that screen until it is
     accepted (it can from the person page).
- **Open:** the location-scoping guide shows the dialog "Change role and access" and must be refreshed when the Users
  screen gets add / remove role assignment; the screenshots must be remade after any change to the screens they show;
  review of the wording by the founder belongs to M2-UX-01.

### B.27 Guide-writing fixes (ED-29) - 2026-11-25 (released in 0.2.7; built on branch `worktree-agent-a57e722d6ff88727d`)

- **Scope:** seven issues found while writing the user guides: next available device at the loaner desk, not-deployable devices refused when scanned, the per-row "checked at commit" noise and the commit-only failures of the import dry run, the Google Admin mapping (org unit -> department, disabled -> Retired), the People table at 1280 px, the two meanings of "Overdue", and the hint of the loan default.
- **Method:** unit, mock e2e (with axe in light and dark for the new desk states) and API e2e for each fix; the dry-run rehearsal is tested to leave every registry, audit and outbox count unchanged, to find a failure the old dry run left to the commit (a required custom field of a row whose model and location are new), and to agree with the commit row for row; the import throughput suite was run with its gates (3,000 rows: dry run 7.2 s, projected 4 min per 100,000 rows against a 10-minute budget; commit 15,009 rows/min against 10,000). Verification on a separate compose project (`atfix`, ports 17000-17099), torn down with `down -v`; the founder's stack was not touched.
- **Result:** from a clean state `turbo run lint typecheck test build --force` 21/21 (API unit 650, web 800); `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with no diff, redocly lint valid, `gen-api-md --check` and api-client `generate:check` up to date; `db:pull` no drift, `schema:lint` 0 violations and role audit OK; API e2e with the full environment on a fresh stack, 735/735 in 59 files with 0 skipped: once direct and twice through PgBouncer (after the fix of finding 2; the first direct run, before it, had the one deadlock failure); mock web e2e 749 passed with the two timing cases of finding 6 (scan burst passed on its retry; the auth axe file 54/54 twice alone); real-stack browser suite 65/65 on a fresh stack (port 4174 free before the run).
- **Findings:** (1) the contract still described the next available device as "lowest asset tag first" (ED-24 changed the rule); corrected in `gen.mjs`. (2) **Root cause of the deadlock flake of B.13 / B.22:** the first direct API e2e run had one failure, a 500 on a check-in in `custody-undo.e2e.test.ts`. The Postgres log showed a deadlock between the check-in (holding `app.asset`, inserting into `asset_history`) and `app.ensure_partitions`, called by the partition-rotation test in `schema-lint.e2e.test.ts` (holding `asset_history` while creating a partition, waiting for `SHARE ROW EXCLUSIVE` on `app.asset` for the cloned foreign key). `ensurePartitions` retries its own deadlocks, but when Postgres picked the check-in as the victim the user got a 500; the monthly rotation and the migrate step can meet live traffic the same way. Fixed by migration 0180: the function takes every lock first, with NOWAIT, and never waits while holding one, so it cannot be part of a cycle (55P03, retried by the caller). A regression test (`schema-lint.e2e.test.ts`, "never deadlocks with a custody write") holds a writer's locks in the order of a check-in with a 400 ms lock timeout; it fails on the 0006 definition (the writer times out behind the rotation) and passes on 0180. (3) **Web unit flake** (`scan.test.tsx`, "reports a code nobody has"; seen once while the turbo run shared the machine with a Docker build): the wedge detector reads `event.timeStamp` and treats a gap over 80 ms as typing, and every `fireEvent` in the test flushes a React render of the shell, which took longer than that on the saturated machine, so the burst read as typing. Reproduced by giving the keys 100 ms gaps (5 of 14 tests fail the same way); the test now gives the burst its own clock (5 ms per key). (4) **Issue 3 seen on the real stack:** the real-stack Google Admin import now reports 4 errors in its dry run: the demo's Chromebook cart already holds the tags CHR-00001, -04, -07 and -10 of the sample file. Before this change those four rows showed "Create" (their new models made the dry run skip the facade, and so the tag check) and failed at commit; the old spec only asserted "at least 40 assets", which hid it. The spec now pins 44 created, 4 errors, 16 Retired, none in repair, the org-unit departments and no new location. (5) The mock e2e found a real bug in the new review sentence (the count was passed as a formatted string, so the plural form was not chosen and the key showed) and a mock gap (it did not count a location below a new parent given as a path); both fixed. (6) Two mock e2e failures outside this change, both timing on a shared machine: the scan spec's real keyboard burst (documented in the spec, passes on its retry) and one axe case of the auth pages whose page was still "Starting the mock API" after the 5 s `expect` timeout (the service worker's cold start); the file passes 54/54 twice alone. Left as is, recorded here.

### B.28 Wave 3 part 2 integration - 2026-11-25 (version 0.2.6 plus four merges, released in 0.2.7)

- **Scope:** the branches of B.25 (M2-SEC-01, M2-OPS-01), B.24 (M2-USR-04), B.27 (ED-29 fixes) and B.26 (M2-DOC-01)
  merged in that order with no-fast-forward merges; the guide follow-ups; no version bump and no tag (a separate release
  step does that after independent verification).
- **Conflicts:** only the maintained docs (`AUDIT.md`, `VERSION.md`, `STATUS.md`, `decisions.md`), resolved by keeping both
  sides (B.24 to B.27 and ED-27 to ED-29 in numeric order, one Unreleased section). `gen.mjs`, the route-replay tables and
  the code merged cleanly; `openapi.yaml`, the api-client and `API.md` were regenerated with the tools and showed no diff.
- **Partition locks, fixed twice and combined:** B.25 made `ensurePartitions` run the function in its own transaction with
  a 200 ms `lock_timeout` and retry; B.27 (migration 0180) made `app.ensure_partitions` take every lock up front with
  NOWAIT. Together: the function never waits while holding a lock, the timeout bounds any wait it still meets, and both
  raise 55P03, which `ensurePartitions` retries (as well as 40P01) with a growing, jittered pause (250 ms x attempt plus
  up to 100 ms, 10 attempts). New unit tests (`maintenance.test.ts`, 4) pin the retry of a NOWAIT 55P03, the give-up after
  the last attempt and no retry of other errors; both e2e regression tests (the drop fixture's timeout-and-retry of B.25,
  the writer-versus-rotation test of B.27) pass. The design is described once, in ED-28 "Partition DDL yields", and
  ED-29 refers to it. `schema.sql` now shows the 0180 `ensure_partitions` and the 0170 `attachment_owner_guard()` function
  (it showed the 0006 version and only the trigger); `data_model.md` lists the trigger function. The open item of the
  B.13 / B.22 / B.24 deadlock is closed (section C): no `deadlock detected` in the Postgres log of the three API runs.
- **Guides:** guide 1 explains the dry-run summary line; guide 2 the org unit as department (`department:manage`, reuse
  by name or last part, Leave it empty), DISABLED / DEPROVISIONED as Retired and the single summary line; guide 4 the
  refusal at scan, the 7-day fallback of the loan-default hint, "Lend next available device", "Overdue loans" and
  "Overdue check-outs" with "Overdue loans only"; guide 5 the refusal at scan and Retired Google devices; guide 6 "Add
  access" and "Remove" with the guards and the sign-out (the "to be refreshed" note removed); guide 7 pending logins on
  the Users tab and the picker with email and roles. `shoot.mjs` drives the new screens (the access dialog, the next
  available device, the pending login, the picker list) and resets sideways-scrolled tables; 59 screenshots (four new:
  `04-desk-next`, `06-remove-dialog`, `07-users-pending`, `07-link-picker`), re-shot from a fresh stack and each affected
  one looked at; 114 links and every image resolve; the guides pass Prettier.
- **Verification** (compose project `atint7`, ports 180xx, torn down with `down -v`; the founder's stack untouched):
  `pnpm install --frozen-lockfile` clean; clean-state `turbo run lint typecheck test build --force` 21/21 twice (0 cached;
  API unit 654, web 811, api-client 14, ui-tokens 15, schemas 3); `format:check` clean; `gen.mjs` reproduces
  `openapi.yaml` (205 operations, 138 paths), `gen-api-md --check`, api-client `generate:check` and Redocly clean;
  `db:pull` drift clean and `schema:lint` 0 violations on a fresh stack; API e2e 768/768 in 64 files, 0 skipped, once
  direct and twice through PgBouncer; real-stack browser suite 68/68 on a fresh stack; mock browser suite (`PW_CHANNEL=chrome`) at the old
  default 758/759 then 759/759, and with the new default 759/759 twice (3.6 min each).
- **Finding (root cause of the mock e2e timeouts):** the first mock run had one failure, `a11y-w2` "consumable page with
  the ledger (light)": the ledger table was not visible within 5 s. The trace shows the page frozen for 5.9 s after the
  click (no screencast frame; two prefetches held by the mock service worker for 5.8 s and passed to the server only
  afterwards). A CPU sample of the next run at the default 14 workers (28 logical cores): above 95 % for 95 s, run queue
  up to 618. The renderer was starved; the scan-burst and auth axe timeouts of B.27 are the same cause. With a quarter of
  the cores (7 workers): average 55 %, queue above 28 for 6 s only, 759/759, 3.7 min instead of 2.8. The mock
  configuration now uses `workers: '25%'` outside CI (`apps/web/playwright.config.ts`).
- **Open:** none from this integration.

### B.29 LAN access in local development (ED-30) - 2026-11-25 (released in 0.2.7; built on branch `lan-dev-access`)

- **Scope:** the founder wants to open the portal at `http://<LAN-IP>:3001` as well as `http://localhost:3001` in local
  development over plain HTTP (static build served by `serve-static.mjs` against the compose API).
- **Root cause (verified):** `SessionService` always named the cookie `__Host-at_session` and always set `Secure`. A browser
  stores a `Secure` cookie received over HTTP only in a secure context, which `localhost` is and a LAN IP is not, so the
  login succeeded and the cookie was dropped. A `__Host-` cookie must be `Secure`, so the name had to change with the flag.
- **Change (ED-30):** `SESSION_COOKIE_SECURE` (default `true`; `false` = `at_session` without `Secure`, rest unchanged),
  refused by `loadConfig` when `NODE_ENV=production`, one start-up warning from the api role, only the active mode's cookie
  name is read. Compose passes `SESSION_COOKIE_SECURE`, `WEB_BASE_URL` and `S3_PUBLIC_ENDPOINT` from `.env` (defaults
  unchanged); `next.config.ts` reads `DEV_ALLOWED_ORIGINS` into `allowedDevOrigins` in the dev-server phase only;
  `.env.example`, getting-started, developer guide (firewall command, HTTPS alternative), threat model T-AUTH-4 / T-SH-2.
- **Tests:** unit 6 new in 2 files (config: default true, false allowed in development and test, refused in production;
  `session.service.test.ts`: cookie strings in both modes and reading only the active name); API e2e file
  `session-cookie-insecure.e2e.test.ts` (3: attributes of `at_session`, me / CSRF / logout, the secure-mode name is not
  accepted). The e2e `Client` learns the cookie name from `Set-Cookie`, so the existing suites are unchanged.
- **Result** (compose project `atlan`, ports 20xxx, torn down with `down -v`; the founder's stack untouched):
  `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck test build` 21/21 (API unit 660, web 811);
  `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with no diff (contract unchanged); API e2e direct 771/771 in
  65 files, 0 skipped. A real container started with `SESSION_COOKIE_SECURE=false` logged the warning and a `curl` login
  returned `Set-Cookie: at_session=...; Path=/; HttpOnly; SameSite=Lax; Max-Age=...` that `GET /v1/auth/me` accepted.
- **Accepted risk:** with the flag off the cookie travels in clear text on the LAN and loses the `__Host-` guard against a
  sibling-subdomain write; acceptable for a trusted development network with demo data, hence the production refusal and
  the warning. Not tested: a real second machine and browser (the cookie behaviour follows from the browser rule above).
- **Open:** none.

### B.30 Release 0.2.7 verification - 2026-11-25 (version 0.2.7)

- **Method:** GitHub `main` (`37ae471` = 0.2.6 plus PR #15, console-style dashboard and teal palette, and PR #16, CI
  fix) was taken as the base, unchanged; branch `release-0.2.7` from it, then one no-fast-forward merge of `lan-dev-access`
  (the wave 3 part 2 candidate `1e37280`, verified as releasable, plus ED-30 and B.29). Follow-ups, the re-shot guide
  screenshots and the release docs are separate commits on top; nothing already published was rewritten.
- **Merge:** one conflict, `apps/web/src/components/dashboard/dashboard.tsx`. GitHub's dashboard was kept as it is and
  the change of `bc59dc1` re-applied: `Panel` takes an optional `hint`, the overdue panel passes
  `dashboard.overduePanel.hint`, drawn through `CardHeading`'s existing muted description line (`text-sm text-muted`,
  as under the chart titles) with `data-testid="panel-overdue-hint"`. `en.ts`, `dashboard.test.tsx` and
  `dashboard.spec.ts` merged on their own and were read: our labels ("Overdue check-outs", the hint, "Overdue loans
  only") sit next to GitHub's new keys; the mock e2e spec now also checks the hint in the browser.
- **GitHub work preserved:** of the 25 files changed in `d52775c..37ae471`, the 21 the branch did not touch are
  byte-identical to `37ae471` (an empty diff for each: tokens, shell, theme switch, design system, ui-tokens, CI
  workflow, audit script and allow-list, workspace override, lockfile). The four shared files differ from `37ae471`
  only by the intended lines (27 added, 5 removed: the hint, the tile label, the loaner link label and their tests). In
  the other direction only those 25 files differ from `lan-dev-access`.
- **Follow-ups from the independent verification:** the route replay's tenant visibility probe skips without
  `ADMIN_DATABASE_URL` (it failed with a SCRAM error), and README, developer guide and `.env.example` now agree with
  `contributing.md` that a full run sets it; three known items recorded in section C (not fixed). The `picomatch` row
  of section C was replaced by the `effect` override of PR #16.
- **Screenshots:** all 59 re-shot with `shoot.mjs` from a fresh stack in the teal design; the dashboard shots and a
  sample of the others were looked at (the info boxes the guides call blue are still blue). Guide 4 describes the five
  tiles, the charts and the overdue table; the guide index names the System / Light / Dark switch. 114 links resolve;
  the guides pass Prettier.
- **Result** (compose project `atrel9`, ports 21xxx, fresh volumes, torn down with `down -v` and its images removed; the
  founder's stack untouched): `pnpm install --frozen-lockfile` clean; clean-state `turbo run lint typecheck test build
  --force` 21/21 (0 cached; API unit 660, web 815, api-client 14, ui-tokens 15, schemas 3); `format:check` clean;
  `gen.mjs` reproduces `openapi.yaml` (205 operations, 138 paths), `gen-api-md --check`, api-client `generate:check` and
  Redocly clean; `db:pull` drift clean, `schema:lint` 0 violations and role audit OK; real-stack browser suite 68/68 on
  the fresh stack; API e2e with the full environment including `ADMIN_DATABASE_URL`: 771/771 in 65 files, 0 skipped,
  direct and through PgBouncer with the `app_one` negative control; mock browser suite (`PW_CHANNEL=chrome`) 759/759 (3.8 min). Every suite passed on its first run; no rerun was needed.
- **Open:** the three known items added to section C.

### B.31 Import test corpus (M2-IMP-09, first criterion; ED-31) - 2026-11-26 (unreleased; branch `imp-09-corpus` from `d1f826c`)

- **Scope:** the first criterion of M2-IMP-09: a corpus of messy files in the repo, run in CI. The second criterion (the
  founder's real files, F-09) was not attempted.
- **Method:** `apps/api/test/importer/corpus.ts` writes 17 fixtures into `apps/api/test/importer/fixtures/corpus`
  (next to the 48-device Google Admin sample), byte for byte as Excel and similar tools write them; `.gitattributes`
  marks the directory `-text` (no line-ending conversion; `git ls-files --eol` shows CRLF kept in the index) and XLSX
  binary. `test/importer/corpus.e2e.test.ts` (18 cases) runs each through the real pipeline at the level of the other
  importer suites (attachment create, upload and content sniffing, scan marked clean, `analyze`, the suggested mapping,
  dry run, rows, `errors.csv`, commit, the created assets read back through `/v1/assets`) and first checks that every
  checked-in file equals the builder's output. The scale case, `test/perf/import-corpus-scale.e2e.test.ts`, generates
  its file at test time (`messyAssetCsv`, deterministic, asserted by building it twice).
- **Results per fixture** (all now pass; "as is" = no code change needed):
  - `utf8-bom.csv` as is (BOM not in the first header; accents, `€` currency hint, CJK). `utf16le-unicode-text.txt`:
    the importer reads it as is (UTF-16 LE, tab), but the upload refuses the `.txt` name (`415`, "The file name
    extension "txt" does not match text/csv"); imported under a `.csv` name; logged as **M2-IMP-10**.
    `windows-1252.csv` as is (é, ü, ñ, smart quotes, `€` = 0x80). `mixed-line-endings.csv` as is (CRLF, LF, lone CR;
    line numbers 2, 3, 4, 7; quoted line breaks kept as `\n`).
  - `semicolon-european.csv` as is: `;`, `1.234,56` = 1234.56, `12.000` = 12000, `1.299,00 €` in EUR, `31.12.2025` and
    `31/12/2025`, the column inferred day-first so `01.02.2025` = 1 February; a lone `12,500` is 12500 under `auto`
    (documented in the contract), 12.5 with `number_format: comma` (re-import updates that one asset).
    `quoted-fields.csv` as is; `unclosed-quote.csv` as is (file fails: "Line 3: a quoted field is never closed").
  - `title-rows.csv` and `merged-header.xlsx` as is (title, blank and merged group rows skipped; header line 5 and
    row 4). `trailing-empty.csv` as is (`Column E..G` unmapped; empty and whitespace rows not data).
    `header-variants.csv` as is.
  - `duplicates.csv` as is (in-file serial and tag repeats in another case or padding skipped with
    `duplicate-in-file` and `duplicate_of`; registry matches skipped, or row errors under `on_match: error`; the dry run
    left every registry count unchanged). `blank-required.csv` as is (blank category = row error on `category`; a row
    with only a category is a valid asset with a numbered tag, as the API allows). `cell-over-limit.csv` as is (file
    fails: "Line 3: a cell is longer than 32,000 characters.").
  - `too-long.csv` **fixed**: the rows were errors with the right field and code `too_big`, but the message was the
    schema library's "Too big: expected string to have <=200 characters". `zodIssues` (shared by the asset, person,
    location and department handlers) now says "Too long: at most 200 characters." (tag 64, notes 10,000).
  - `cell-types.xlsx` as is: styled serials (built-in 14 and custom `dd.mm.yyyy`) to ISO, text numbers and text dates,
    formula cached values (number and text), `#DIV/0!` a `number` row error quoting it, a General-number date a `date`
    row error, leading-zero and 12-digit numeric serials kept, the hidden first sheet skipped (`sheets` lists the two
    visible ones), `parse.sheet` reads the third and the hidden one.
  - `formula-injection.csv` as is: the import stores `=1+1`, `+SUM(...)`, `-2+3`, `@cmd`, a tab-led formula (trimmed)
    and an `=` category as text, removing only an existing apostrophe guard (ED-19); the error report guards the formula
    header and every formula cell (no cell starts with `= + - @` tab or CR); the asset export (`POST /v1/exports`, run
    in process) guards the imported names again.
  - Scale: 2,000 rows in every e2e run (through the real upload); 100,000 rows with `PERF=1` here: 11.1 MB, analysis
    9.3 s, dry run 84.7 s, commit 236.4 s = 24,869 rows/min, exactly 98,000 created, 1,000 duplicates skipped and 1,000
    impossible dates as `date` errors; the perf gates (10,000 rows/min, dry run of 100k under 10 min) held.
- **CI:** `ci.yml` api-e2e already runs `test/**/*.e2e.test.ts` direct and pooled, so both new files run there with no
  workflow change (the scale file at 2,000 rows). `perf.yml` already runs `test/perf` with `PERF=1`, which gives the
  100,000-row case; a comment says so and `perf-summary.mjs` prints `import-corpus-perf.json`.
- **Result** (compose project `atimp`, ports 22xxx, fresh volumes, torn down with `down -v`; the founder's stack
  untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck test build` 21/21, 0 cached (API unit
  660, web 815, api-client 14, ui-tokens 15, schemas 3); `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with
  no diff (205 operations), `gen-api-md --check`, api-client `generate:check` and Redocly clean (no contract change);
  API e2e with `ADMIN_DATABASE_URL`, mail, MinIO and clamd set: 790/790 in 67 files direct and 790/790 through
  PgBouncer with the `app_one` negative control (passed), 0 skipped (`assert-no-skips.mjs`); every suite passed on its first run. Web untouched, so no mock browser run.
- **Open:** M2-IMP-10 (accept `.txt` / `.tsv` import files); the real-file trial of M2-IMP-09.

### B.32 Release 0.2.8: M2 close-out before the founder walk-through - 2026-11-26 (version 0.2.8)

- **Scope:** branch `m2-closeout` from `main` (`d1f826c`): no-fast-forward merges of `imp-09-corpus` (`6c509cd`, B.31)
  and `m2-acceptance` (`dcbb0bd`, the 45-step checklist); both touched `05_backlog.md` and `STATUS.md` and merged
  without conflicts (both sides kept, checked in the diff). Then the gaps of the checklist's preparation run and two
  founder items that came in during the work.
- **What changed:**
  - **Lost, found and dispose on screen** (M2-LIFE-05 web criteria, ED-32): asset page actions over the existing
    `mark-lost`, `mark-found`, `dispose` operations (retry key, optional `If-Match`), bulk **Dispose** (one request per
    asset, checked-out assets left out), the 409 of accessories still on an asset said plainly (`usage.accessory_assignments`),
    a disposal banner on archived assets; a lost or archived status picked by hand in the asset form or bulk edit shows
    a note pointing at the actions (the API still accepts it; ED-32 says why).
  - **Bulk move:** Location in the bulk edit over `bulk-move` with a history note; a location-scoped user sees only its
    scope and cannot clear the location.
  - **Settings > Organisation** replaces the placeholder: the contract has no tenant name or currency endpoint, so the
    page shows name, plan and currency from `GET /v1/auth/me` and edits what exists (`/v1/settings/custody`, shared with
    the loaner pools page, and `/v1/settings/files`).
  - **Open PDF** fetches the sheet into an `application/pdf` blob URL in a new tab (the stored file is an attachment).
  - **Docs:** guide 1 (`category, model`), guide 2 (an Asset manager can run the first Google import: `import:run`,
    `catalog:manage`, `department:manage` in `auth/permissions.ts`), `getting-started.md` (**Use**, **Save count**,
    user menu > **Notification settings**).
  - **Founder item 1:** the System / Light / Dark switch removed from the sidebar footer (with its test and the
    `theme.systemShort` key); the top-bar Theme menu stays. Design system, guides index, FEATURES, STATUS, walk-through
    step 2 updated; `06-scoped-assets.png` (the one guide picture showing the sidebar footer) re-shot.
  - **Founder item 2 (ED-33):** unlinking the login's own automatic person record made one more empty record with the
    same name each time. `DELETE /v1/people/{id}/link-user` now answers 409 for it; `Person.is_login_placeholder`
    (read-only, through `gen.mjs`); badge, no Unlink button with the reason in its place, no Unlink person in the Users
    menu, and an unlink message that says where the login went with **Open the new record**. The rule is "no
    `created_by` and no `updated_by`": `created_by` alone took the seeded Alice Johansen, linked to a new login while
    re-shooting guide 7, for the login's record (caught by the screenshot script and fixed before release; a unit test
    pins it). The founder's three empty duplicates were not touched.
  - Walk-through steps 2, 4, 5, 13, 18, 38, 39 and 44 updated and the "known issue" notes resolved; step 4 uses LAP00042
    and LAP00047 (LAP00046 is not in the demo data); steps 4, 5 and 13 were clicked through on a fresh stack with a
    throw-away script (labels, demo data, refusal texts as written).
- **Tests added:** web unit (lifecycle helpers, asset page actions, bulk move and dispose, form hint, Organisation page,
  accessory sentence, login's own record, mock handlers), mock e2e `e2e/lifecycle.spec.ts` (8, axe in each) and
  updated people and a11y specs, real-stack `e2e-real/lifecycle.spec.ts` (4) and an extended
  `link-undo-sorts.spec.ts`, API e2e for the unlink refusal (people-link) and an API unit test of the rule.
- **Result** on the final code (compose project `atclose`, host ports 24000 to 24901, every stack fresh with `down -v`;
  the founder's `assettracker` stack and folder untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint
  typecheck test build --force` 21/21, 0 cached (API unit 662, web 843, api-client 14, ui-tokens 15, schemas 3);
  `format:check` clean; `gen.mjs` reproduces `openapi.yaml` with no diff (205 operations), `gen-api-md --check`,
  api-client `generate:check` and Redocly (0 errors, 0 warnings) clean; `db:pull` no drift, `schema:lint` 0 violations;
  API e2e with `ADMIN_DATABASE_URL`, mail, MinIO and clamd: 791/791 in 67 files direct and 791/791 through PgBouncer
  with the `app_one` negative control, 0 skipped; web mock e2e 767/767 (Chrome); web real-stack e2e 72/72 on a fresh
  stack.
- **Reruns and fixes during verification:** the new real-stack bulk-move test ticked rows before the search had
  replaced the list (a new search clears the selection) and matched a toast text twice: fixed in the test. The new
  real-stack refusal check sent a body-less DELETE with a JSON content type (400): fixed in the test. One mock e2e run
  had `axe: users: remove access confirmation (dark)` time out picking a location option (the light variant passed;
  unrelated to this change); the final full run passed.
- **Open:** M2-IMP-09 real-file trial (F-09), M2-IMP-10, M2-UX-01 (the founder's walk-through).

### B.33 Release 0.2.9: fixes from the automated walk-through run - 2026-11-26 (version 0.2.9)

- **Credit and input:** an automated run of the founder checklist `docs/acceptance/m2-walkthrough.md` (a real browser
  driven step by step by the acceptance tester, on a fresh 0.2.8 demo stack, compose project `atwalk`; step 28 with the
  substitute files in `E:\Sayak\import-samples\`): 33 OK, 12 Not OK, eight app bugs with reproduction steps and
  screenshots (BUG-1 to BUG-8, plus the "TOTAL ITEMS" row) and seven checklist or guide errors. Two founder decisions
  came with it: a new tag with a taken serial errors the row (ED-35); after a scan, focus stays in the scan box (ED-39).
- **Scope:** branch `m2-walkfixes` from `main` (`14d5f20`). Contract: `ImportValue.issue` (ED-37) and the asset list /
  label filter `import_job_id` (ED-38), through `gen.mjs`; api-client regenerated; the API.md catalogue is unchanged. No
  migration.
- **What changed (bug, fix, test):**
  - **BUG-1 saved views** (web): the bar remembers the filters a view applied; when the list's filters are back to the
    defaults it shows **All assets** (so re-choosing the view is a real change), and "<view> (changed)" when edited by
    hand. Export already used the shown filters. Unit test in `assets-table-w2.test.tsx`.
  - **BUG-2 print labels for an import** (ED-38): `import_job_id` filter (`a.id in (select created_id from import_row
    where job_id = ... and result = 'created')`), the button opens the label dialog with it; mock API parity. API e2e
    (`walkthrough.e2e.test.ts`: list and label batch count exactly the created assets), web unit test (dialog says "4
    assets match").
  - **BUG-3 raw zod codes:** every schema code (`too_big`, `too_small`, `invalid_type`, `invalid_format`, ...) plus
    `serial-taken`, `archived`, `integer`, `currency`, `unknown-field` have words in `importCodes`. Unit test.
  - **BUG-4 unknown person** (ED-34): the documented rule (ED-18, guides 1 and 2, the value step) is "error", the handler
    alone warned; now a row error when the import hands assets over, a warning with `assign: false`. The e2e test that
    pinned the warning pins the error, the `assign: false` warning and the `create` policy.
  - **BUG-5 value step versus dry run** (ED-37): the values endpoint uses the dry run's resolver rules (a model in its
    rows' category and manufacturer after the value map; a bare location name counting the paths of the same column,
    the same in the value step, the rehearsal and the commit, whatever the row order) and returns `issue`; the web shows
    **Needs a decision**. API e2e: both row orders give the same verdicts and message, "Store" next to "Annex > Store" is
    one location, a model of another category is flagged and settled by mapping the category; unit and mock tests.
  - **BUG-6 taken serial** (ED-35): `serial-taken` in `match` (dry run and commit; in-file repeats keep `dup_of`); wizard
    hint, template notes, guide 1. Corpus row in `duplicates.csv` and an e2e case where the serial is taken between the
    dry run and the commit.
  - **BUG-7 column suggestions:** synonyms ("bought from", "date of purchase", "tag no", "item") and a phrase score (a
    synonym found as whole words scores by the share of the header it covers; generic words such as "name" only as the
    whole header; substrings lowest). Unit tests with the messy register's headers; the guide sample still matches 10
    columns (re-shot picture checked).
  - **BUG-8 scan focus** (ED-39): focus stays in the app shell's scan box (cleared at once on submit), the asset page no
    longer focuses its custody button, a polite live region announces the asset. Unit tests and a mock e2e of a
    simulated scanner (10 tags, 2 ms per key, Enter, back to back).
  - **"TOTAL ITEMS" footer** (ED-36): a skipped `summary-row` (the preferred option). Unit tests of the detector, API e2e.
  - **Docs:** checklist steps 6, 12, 17, 20, 24, 27, 28, 39, 40, 41, 43 and exit item 8 (the API suite only, with SMTP,
    Mailpit, MinIO and clamd variables; else the 5 platform-services tests skip), a "Notes from the automated run"
    section; guides 1, 2, 3 (thermal template name), 4 (User menu, Notification settings) and 6 (oldest access first);
    `01-import-options.png` re-shot with `shoot.mjs --only=import` (the only guide picture whose screen changed; the
    other eight pictures of that stage were compared and left as they were).
- **Found during verification and fixed:** Redocly flagged the `import_job_id` description of `LabelAssetFilter` as an
  object (struct error): fixed in `gen.mjs`. The first UI re-run of step 28 found that the value step did not flag
  "UniFi U6 Pro" when the row's category ("Network") is one the import creates, although the dry run rejects it: the
  value step now treats such a category as new and empty (e2e case added). The first location e2e showed that the
  ambiguity message depended on whether the file's path had been created yet: it now names the path "named in this
  file" either way.
- **Walk-through re-run through the UI** (an automated browser on the final code, fresh demo stack): step 17 simulated
  (10 tags in 0.5 s, the 10th asset open, focus in the empty scan box, "Opened LAP00010, ..." announced, no lost
  characters, unknown EAN message as written) PASS; step 24 (Ready 41, Clear all filters shows All assets and 197,
  re-choosing restores 41, CSV 41 rows) PASS; step 25 (10 / 0 / 0 / 0, 10 created) PASS; steps 26 and 27 (7 / 0 / 1 / 2,
  7 created, print labels "7 assets match") PASS; step 28 file 1 (Match values not skipped, UniFi U6 Pro **Needs a
  decision**; after mapping the category 100 / 0 / 0 / 0, 100 created, "100 assets match", PDF ready 16.3 s of machine
  time after choosing the file), file 2 (the four suggestions right, "Lab 1" and "Latitude 5440" need a decision, the
  TOTAL line skipped as a summary line, "a value is too long or too large (name)", all "Lab 1" rows alike), file 3
  (59 rows "Serial number ... is already used by OFF-...."), file 4 (20 addresses "Not found", 20 rows "No person named
  ...") PASS; step 39 (10 skipped) PASS.
- **Result** on the final code (compose project `atfix9`, host ports 26000 to 26901, every stack fresh with `down -v`;
  the founder's `assettracker` stack and folder untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint
  typecheck test build --force` 21/21, 0 cached (API unit 666, web 850, api-client 14, ui-tokens 15, schemas 3);
  `format:check` clean; `gen.mjs` reproduces `openapi.yaml` (205 operations), `gen-api-md --check`, api-client
  `generate:check` and Redocly (valid) clean; `db:pull` no drift, `schema:lint` 0 violations; API e2e with
  `ADMIN_DATABASE_URL`, mail, MinIO and clamd: 798/798 in 68 files direct and 798/798 through PgBouncer with the
  `app_one` negative control, 0 skipped; web mock e2e 768/768 (Chrome); web real-stack e2e 72/72 on a fresh stack.
- **Rerun:** the first real-stack run shared its stack with the UI re-run, whose imports left assets in "In repair"
  without a repair record (an import writes none), so `not-deployable.spec.ts` counted 17 against 12 and 3 tests did not
  run; on a fresh stack the suite passed. Not a code change.
- **Seen, not changed (candidates for stories):** a model flagged **Needs a decision** says "its rows will be errors"
  for all its rows although only the rows of the other category fail; the "No person named ..." row text still offers
  "allow creating missing people" (true: the person policy can be **Create it**, as guide 2 now says); two Google rows
  whose tag exists say only "is already in use" without the field in the sentence; on **Match values** a long reason
  runs into the next column; the amber "No row can be imported" banner on a re-import where nothing changed; prices
  written "Rs.44000/-" are not read as numbers. (All but the "No person named" text were fixed in 0.2.10, B.34.)
- **Open:** M2-IMP-09 real-file trial (F-09), M2-IMP-10, steps 17 and 19 with the founder's scanner and printer, and
  M2-UX-01 (the founder's walk-through).

### B.34 Release 0.2.10: import polish before the founder's real-file trial - 2026-11-27 (version 0.2.10)

- **Scope:** branch `imp-polish` from `main` (`629c47b`): M2-IMP-10 and the import items B.33 listed as "seen, not changed"
  (ED-40). Contract: `ImportValue.issue.rows` and `.categories`, the `summary` description (`skipped_by_code`), the attachment
  and import create texts, through `gen.mjs`; api-client regenerated; the API.md catalogue is unchanged. No migration. ADR
  0006 has an amendment note.
- **What changed (item, fix, test):**
  - **`.txt` / `.tsv` import files** (M2-IMP-10): `checkDeclaredType(..., { importFile })` takes `.csv`, `.tsv`, `.txt`
    declared as `text/csv`, `text/plain` or `text/tab-separated-values` for kind `import_file` only, stored as `text/csv`
    and sniffed by the import-file CSV rules; other kinds unchanged. Wizard `accept=".csv,.tsv,.txt,.xlsx"` and hint; guide 1
    names the Excel save formats. Unit tests (`content.test.ts`: allowed names and types, refused names and types, other
    kinds, sniffing of `.txt` against markup and binaries), the corpus case uploads `utf16le-unicode-text.txt` under its own
    name as `text/plain` (and refuses it as a `document` and as `.html`), web unit and mock e2e (a tab-separated
    `Unicode text.txt`).
  - **Rupee prices:** `parseNumber` reads past a leading `Rs` / `Rs.` / `INR` / currency symbol, a trailing `Rs` and `/-` or
    `/=`; `currencyHint` gives INR for `₹`, and for `Rs` the import's rupee (PKR, LKR, NPR, MUR, SCR) or INR. Unit tests
    (17 notations, lakh grouping, refusals) and the corpus file `rupee-prices.csv` (18 fixtures now; a bare `44000/-`
    takes the organisation's currency, "donated" is a `number` error).
  - **Uniqueness errors name the field and the record:** the dry-run tag clash says "Asset tag X is already used by another
    asset."; the registry's 409s for an asset tag, an external id, a person's email or employee number and a department
    code name the record (`takenBy`); an import row takes the problem's sentence for every `duplicate` field error
    (`issuesOf`). Unit test of `issuesOf`, e2e (`walkthrough.e2e.test.ts`: matching on serial with a taken tag; the 409
    sentences of assets, people and departments).
  - **Row counts on Match values:** `ImportValue.issue.rows` / `.categories` (model scopes grouped with their row counts and
    category texts); the web shows **Needs a decision**, "3 rows in category Network will be errors", then the reason. E2e
    (five rows of one model in two categories: 3 rows, category "Network" once although written three ways), the location
    case (`rows` = `count`, no category), web unit test of the sentence.
  - **Long reason:** the cell wraps (`whitespace-normal`, fixed width), the reason is clamped to two lines with the full
    text as `title` and **Show the whole reason** / **Show less** (`aria-expanded`). Web unit test, mock e2e that measures
    the reason inside its cell collapsed and expanded, axe in light and dark (new screen in `imports.spec.ts`).
  - **"Nothing to change":** `summary.skipped_by_code`; the review shows the info banner when nothing is written, nothing
    fails and every skip is `exists` / `unchanged` (repeats and summary lines aside). E2e (first run `duplicate-in-file`,
    re-runs `exists` and `unchanged`), helper and screen unit tests, mock e2e and axe in light and dark.
  - **Docs:** ED-40 and its index row; ADR 0006 amendment; guides 1 and 2; walk-through header (deferred until the founder's
    hardware and files), steps 25, 28, 38, 39, exit item 8 (803) and "Changes in 0.2.10"; FEATURES, STATUS (section 1 M2
    row, section 3 "Next"), backlog (IMP-09, IMP-10 done, UX-01), VERSION 0.2.10; `01-import-upload.png` re-shot with
    `shoot.mjs --only=import` (the only guide picture whose screen changed).
  - **B.33 candidates:** fixed here: the "its rows will be errors" wording for a model, the bare "is already in use", the
    long reason on Match values, the amber banner on an unchanged re-import, "Rs.44000/-". Not changed: the "No person
    named ..." text offering "allow creating missing people" (correct as written, B.33). None of them was a backlog entry.
- **Result** on the final code (compose project `atpol`, host ports 27000 to 27901, every stack fresh with `down -v`; the
  founder's `assettracker` stack and folder untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck
  test build --force` 21/21, 0 cached (API unit 674, web 854, api-client 14, ui-tokens 15, schemas 3); `format:check` clean;
  `gen.mjs` reproduces `openapi.yaml` (205 operations), `gen-api-md --check`, api-client `generate:check` and Redocly (valid)
  clean; `db:pull` no drift, `schema:lint` 0 violations; API e2e with `ADMIN_DATABASE_URL`, mail, MinIO and clamd: 803/803 in
  68 files direct and 803/803 through PgBouncer with the `app_one` negative control (passed), 0 skipped
  (`assert-no-skips.mjs`); web mock e2e 775/775 (Chrome); web real-stack e2e 72/72 on a fresh stack.
- **Rerun:** the first pooled run failed 1 of 803: `flows.e2e.test.ts` "commits in batches ..." found no `import.completed`
  notification after its own `OutboxRelay.runOnce`. The compose `worker` relays the outbox of every active tenant, the test
  tenants included (`roles/worker.ts`), so it can claim the event first; the same race as the loaner mail tests in B.20.
  Not related to this change; the full pooled rerun passed 803/803. Logged in section C.
- **UI check through the real wizard** (an automated Chrome on a fresh demo stack, production build): the upload box offers
  `.csv,.tsv,.txt,.xlsx` with the new hint; a UTF-16 LE tab-delimited `Unicode text export.txt` (20 rows of file 1 with
  their own tags) uploaded under its name, stored as `text/csv`, read as `utf-16le` / tab, 19 create and 1 error (the
  UniFi row, category not mapped in that run). `1-office-assets-clean.csv`: **UniFi U6 Pro** "Needs a decision", "3 rows in
  category Network will be errors", reason inside its column collapsed and expanded; after mapping Network to Network
  equipment 100 / 0 / 0 / 0 and 100 created; the same file again: 0 / 0 / 100 / 0, `skipped_by_code` `exists` 100, the blue
  "Nothing to change: every row matches what is already there.", no amber banner, **Nothing to import** disabled.
  `2-school-inventory-messy.csv`: the only price error is row 45 "donated"; `Rs.44000/-`, `₹ 58,000` and the other rupee
  cells are INR amounts (plain numbers take the demo organisation's USD); "Latitude 5440" "1 row in category laptop will be
  an error", "EB-X51" "1 row in category LAPTOPS will be an error", "Lab 1" "19 rows will be errors", every reason inside
  its column. `3-office-assets.xlsx`: 60 error rows, "Serial number X40100037 is already used by OFF-0001." and the model
  rows, no bare "is already in use". `4-google-admin-chromeos-sample.csv`: "Asset tag CHR-00004 is already used by another
  asset." and CHR-00010, 20 "No person named ..." rows, no bare "is already in use". 11 of 11 checks passed.
- **Seen, not changed:** a price column whose header names the currency ("Price (Rs)") does not lend it to the plain
  numbers of that column, so on an organisation whose currency is not INR one file can give INR and the organisation's
  currency side by side (a candidate: a column-level currency hint).
- **Open:** the founder's part of M2, deferred until the hardware and real files are there: M2-IMP-09 real-file trial
  (F-09), steps 17, 19, 28, 37 on a real device and the wrap-up of M2-UX-01.

---

### B.35 Release 0.2.11: the currency a price column's header names - 2026-11-30 (version 0.2.11)

- **Scope:** branch `imp-header-currency` from `main` (`c83c157`): the "seen, not changed" item of B.34 (a "Price (Rs)"
  column did not lend its currency to its plain numbers), ED-41. Contract through `gen.mjs`: `ImportMappingColumn.currency`,
  `ImportTemplateColumn.currency`, `ImportColumnProfile.currency_hint`, the `summary` and `default_currency` texts;
  api-client regenerated; the API.md catalogue is unchanged. No migration.
- **What changed (item, fix, test):**
  - **Header hint:** `headerCurrency` (`importer/values.ts`) reads the ED-40 symbols and words in a header, whole tokens
    only, with the Rs rule (the organisation's rupee among INR, PKR, LKR, NPR, MUR, SCR, else INR) and the same rule for `$`;
    stored per column as `profile[].currency_hint` at analysis. `currencyHint` gives a `$` cell its dollar (`US$`, `A$` ...)
    and `parseNumber` reads `US$1,200` and `A$ 99`. Unit tests: 16 header notations, the six rupee organisations, `$` on a
    dollar and a non-dollar organisation, 11 refusals ("Prsice", "Rsvp", "PriceINR", "USD/INR", "ALL", all-capital headers).
  - **Precedence** (`costCurrency`, `importer/mapper.ts`): cell, Currency column, wizard (column choice, then
    `constants.currency`, then `default_currency`), header, organisation. Unit tests per level, the mapRow cases ("Price
    (Rs)" plain, `Rs.44000/-`, `₹ 58,000`, `$1,200`, `EUR 99`; Currency column over header, cell over Currency column;
    `currency: null`; a PKR organisation; `Rs 10` under "Price (LKR)") and the mapping problem for a currency on another
    column. Corpus e2e (`price-rs-header.csv`, 19 fixtures): on a USD tenant every plain number and rupee notation is INR,
    `$1,200` USD, the Currency cell EUR; a Currency column beats the header on every row and a `₹` cell beats the Currency
    column; the choice is stored in the mapping (null and a code), copied into a saved template and back by apply-template,
    and a template with a currency on another column is a 422.
  - **Wizard:** under the Purchase cost match, "Currency: INR (from the column name "Price (Rs)")" and a picker ("From the
    column name (INR)", "Use the organisation's currency (USD)", every ISO code); the choice is dropped when the column maps
    elsewhere. Web unit tests (helpers, the screen, axe), mock e2e (change, back, a chosen EUR kept in the mapping) and axe
    in light and dark (two new screens).
  - **Dry run:** `summary.currencies` and `base_currency`; one line "Prices in this file are in INR; your organisation uses
    USD. They are stored in INR." (or the several-currency sentence); nothing is converted. Web unit and mock e2e.
  - **Docs:** ED-41 and its index row; guide 1 (prices, step 4, step 6); walk-through header, steps 28 and 38, exit item 8
    (806) and "Changes in 0.2.11"; FEATURES, STATUS, backlog, VERSION 0.2.11.
- **Result** on the final code (compose project `atcur`, host ports 28000 to 28901, a fresh stack with `down -v`; the
  founder's `assettracker` stack and folder untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck
  test build --force` 21/21, 0 cached (API unit 684, web 861, api-client 14, ui-tokens 15, schemas 3); `format:check` clean;
  `gen.mjs` reproduces `openapi.yaml` (205 operations), `gen-api-md --check`, api-client `generate:check` and Redocly (valid)
  clean; `db:pull` no drift, `schema:lint` 0 violations; API e2e with `ADMIN_DATABASE_URL`, mail, MinIO and clamd: 806/806 in
  68 files direct and 806/806 through PgBouncer with the `app_one` negative control (passed), 0 skipped
  (`assert-no-skips.mjs`); the relay-race flake of section C did not appear; web mock e2e 780/780 (Chrome); web real-stack
  e2e 72/72.
- **Found and fixed during the verification:** the first direct run failed 1 of 806, the new corpus case for the wizard's
  choice: it re-imports the serials the case before it created, so those rows are skipped and `summary.currencies` is empty
  (it counts only what would be written). The test now expects that (`129f5b7`); the code was right.
- **UI check through the real wizard** (an automated Chrome on the fresh demo stack, production build, Asset manager on the
  USD organisation Acme) with `E:\Sayak\import-samples\2-school-inventory-messy.csv` (read only): Match columns shows
  **Currency: INR (from the column name "Price (Rs)")** and the picker on **From the column name (INR)**. First pass as
  matched: 4 create, 1 skipped (the summary line), 116 errors (status not found, ambiguous dates, "Lab 1", two models, the
  category, "donated"); every one of the 119 rows with a price was INR in the dry run, the only rows without one are
  "donated" (a `number` error) and the summary line; the review showed once "Prices in this file are in INR; your
  organisation uses USD. They are stored in INR."; 4 created, all INR. Second pass with Condition not imported and dates
  day first: 89 create, 7 skipped, 25 errors, `summary.currencies` INR 89, the same single line; 89 created. Read back from
  the database: the 93 assets the two imports created are all INR (0 USD). Pass.
- **Seen, not changed:** none.
- **Open:** as in B.34 (the founder's part of M2, deferred until the hardware and real files are there).

### B.36 Release 0.2.12: model stock and receiving - 2026-11-30 (version 0.2.12)

- **Scope:** branch `model-stock` from `main` (`689fc46`): story M2-REG-04 (new, done), ED-42, migration 0190 (range
  0190-0199), ADR 0005 and 0008 amended. Contract through `gen.mjs`: `GET /v1/model-stock`, `GET /v1/models/{id}/stock`,
  `POST /v1/asset-receipts` (Idempotency-Key required), `POST /v1/asset-receipts/check`, `AssetModel.min_in_stock`, the
  asset list and `LabelAssetFilter` filter `receipt_id`; api-client and API.md regenerated (209 operations). New
  notification type `asset_model.low_stock` (**Low model stock**), audited action `asset_receipt.created`, guide 9.
- **What changed (item, fix, test):**
  - **Counts by model:** Total, In stock, Assigned, Not deployable, Lost and Archived per model, each linked to the asset
    list with the same filter; a location-scoped user counts only its scope. One statement over the new index
    `asset_model_stock_idx` (replaces `asset_model_idx`). API e2e (each count equals its list; paging, filters, cursor
    binding; a scoped user), route replay and scoped replay cases, the registry contract walk, unit tests of the SQL.
  - **Minimum and alert:** triggers queue `asset_model.stock_changed` once per model and transaction; the relay counts
    under the model's row lock and keeps a latch row (`asset_model_stock_alert`, never bumps the model's version).
    API e2e: the crossing at the minimum, still low (no second notice), re-arm above it, the next crossing, a minimum set
    and cleared, a model created with a minimum, a status edit, one queued event for a 20-unit receipt, a redelivered
    event notifies once, a scoped `asset:create` holder is never told, viewers are not told.
  - **Receiving:** all or nothing, automatic tags, one `created` history entry per unit, one audit entry; duplicates and
    taken serials refused with ED-35's words ("another asset" outside the caller's scope); 500 per receipt; replay by
    Idempotency-Key; a failure on the third unit (test trigger) leaves no receipt and no unit; a scoped user only into
    its scope. Web: the Models tab under Stock, the model page with Edit minimum, the receive form (Enter adds a line,
    live check, key kept for retries), Minimum in stock in Settings, low models on the dashboard, the asset list's model,
    not-deployable and receipt filters; MSW parity; web unit, mock e2e with axe in light and dark, real-stack spec.
- **Result** on the final code (compose project `atstk`, host ports 29000 to 29901, fresh stacks with `down -v`; the
  founder's `assettracker` stack and folder untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck
  test build --force` 21/21, 0 cached (API unit 689, web 901, api-client 14, ui-tokens 15, schemas 3); `format:check`
  clean; `gen.mjs` reproduces `openapi.yaml`, `gen-api-md --check`, api-client `generate:check` and Redocly (valid)
  clean; `db:pull` no drift, `schema:lint` 0 violations; API e2e with `ADMIN_DATABASE_URL`, mail, MinIO and clamd:
  823/823 in 70 files direct and 823/823 through PgBouncer with the `app_one` negative control, 0 skipped
  (`assert-no-skips.mjs`); web mock e2e 805/805 (Chrome); web real-stack e2e 77/77.
- **Performance:** `model-stock-perf.e2e.test.ts` with `PERF=1` on 2 x 50,000 assets (p95): first page 26.9 ms,
  `include_total` 37.2 ms, `low_stock=true` 25.2 ms, `low_stock=false` 23.2 ms, scoped to one site 94.3 ms, one model
  9.6 ms (budgets 300 / 150 ms), index-only scan of `asset_model_stock_idx` asserted. `perf-check.mjs` against the demo
  perf seed (`perf-seed.sh`, 2 x 50,000, 10 connections): model-stock p95 58.4 ms (budget 300), the other budgets unchanged
  and passing.
- **Found and fixed during the verification:**
  - `perf-check.mjs` on the perf seed first measured model-stock p95 297 ms (p50 249) of its 300 ms budget: the first
    query joined every asset row to its status label (104 ms for 50,000 assets in 19 models). The counts now group each
    model's assets by status in a lateral subquery straight off the index (14 ms; `22e34a6`).
  - Pooled API e2e failed twice in the partition test (`could not obtain lock on relation "app.asset"`, the known
    `ensurePartitions` item of section C): the new perf file's 50,000-row seeds ran next to registry-perf's. The ordinary
    run now seeds 5,000 per tenant (50,000 with `PERF=1`; `eccee65`); the vitest results cache, which runs failed files
    first, was cleared before the final runs.
  - The real-stack spec expected `/assets?...` links; the production export writes `/assets/?...` (`a3004f0`).
  - The first full mock e2e run had one failure in an existing spec (`a11y-scope`, the Users "Room 204" option in dark
    mode, under load); it passed alone and in the full rerun (805/805).
  - Doc finding not fixed: `docs/engineering/schema.sql` does not define `app.tenant_guard()`, which `ensure_partitions`
    (0180 section) calls, so the file does not run as is (predates this release; found by the documentation check).
- **UI check through the real screens** (automated Chrome, production export, owner of Acme, fresh demo stack): Receive
  units for Catalyst 1000-24T (Total 1, In stock 0) with five pasted serials, the third the serial of NET00004: the form
  showed "Line 3: Serial number SN-0162 is already used by NET00004." and **Create** stayed disabled; with the line fixed,
  **Create 5 assets** gave "5 assets created"; **Print labels for these assets** opened the dialog with "5 assets match the
  current filter", **Generate PDF** made a batch of 5 that became ready; the counts went to Total 6, In stock 5. **Edit
  minimum** 10 (above 5 in stock): the model page showed "Low stock: 5 in stock (minimum 10).", the Models list the **Low
  stock** badge (also under **Low stock only**), and the bell "Low stock: Catalyst 1000-24T ... 5 in stock (minimum 10)."
  linking to the model page. Pass. Guide 9's nine pictures were shot on the same kind of fresh stack.
- **Open:** as in B.35.

### B.37 Release 0.2.13: tidy filters on the asset list - 2026-11-30 (version 0.2.13)

- **Scope:** branch `assets-filters` from `main` (`77efc69`), web only (`apps/web/src/app/(app)/assets/assets-table.tsx`):
  no contract, migration, API or message change. Trigger: the founder's screenshot (about 1540 px wide, dark theme) of a
  ragged second row of filters, **Custody** taller than its neighbours with **Overdue only** under its select (the same for
  **Include sublocations** under **Location**), widths from four different minimums and a gap on the right.
- **What changed (item, fix, test):**
  - **A grid of equal columns:** the filters are a CSS grid whose column count follows the list's own width through a
    container query (the sidebar counts): 1 column below 406 px, then 2, 3, 4 and, from 1232 px, 6 (the root font is
    14 px; every column keeps about 195 px, what "No custom field filter" needs). Search spans two columns. Each cell is a
    label over one control of the same height, so the labels and controls of a row are on one line; a long choice ends in
    an ellipsis instead of widening its column. With six columns the twelve units fill two rows exactly (Search, Status,
    State, Category, Model; Location, Department, Custody, Held by, Show, Custom field).
  - **The checkboxes under the grid:** **Overdue only** (always) and **Include sublocations** (while a location is chosen)
    sit in one line under the grid, Overdue first so it does not move when a location is chosen. Same accessible names and
    state logic (Overdue clears Custody **In stock**; **In stock** clears the person and Overdue).
  - **Custom field:** the value control of the chosen field is a cell of its own, labelled with the field's name (its
    accessible name stays "Value of ...").
  - Unchanged: every label, `aria-label`, the ids `filter-location`, `filter-department`, `filter-person`, the test ids,
    the URL behaviour, the **View** row and its buttons, the chip **Received together**. Covered by the existing web unit
    tests and mock e2e (assets, dashboard tile links with Overdue only, saved views and export, labels, model stock links,
    the axe scenarios of the asset list in light and dark, the no-sideways-scroll checks at 375, 768 and 1440 px).
- **Result** on the final code: `pnpm install --frozen-lockfile` clean; web `lint`, `typecheck` clean, `test` 901/901 in
  76 files, `build` (production export, static-export check) passed; `format:check` clean; web mock e2e (Chrome, port
  30413) 805/805; a sideways-scroll check of the asset list with a custom field chosen at 320, 375, 1280 and 1540 px:
  `scrollWidth` equals the viewport each time.
- **Screenshots** (mock export, Chrome; not committed): the filter area before and after at 1540 and 1280 px in dark and
  light, at 1400, 820 and 1920 px and at 375 px, each without filters and with a location, Overdue only, a custom field
  and its value. After: every row's labels and controls on one line at each width, no column wider than the others.
- **Found and fixed during the verification:**
  - The full mock run failed once in `lifecycle.spec.ts` "bulk edit moves the selected assets to a location": a strict-mode
    clash, because `getByText('Done: 2 assets updated.')` also matched the toast's live region ("Notifications Done: 2
    assets updated."), which exists only for a moment. Not caused by this change: 4 of 30 repeats failed on the `main` build,
    6 of 30 on this one. The spec now matches the text exactly (`bfb6dca`); 80/80 on ten repeats of the file.
  - The first full run failed once in `a11y-scope` (the Users "Room 204" option in dark mode, under load), as in B.36; it
    passed alone (19/19) and in the final full run.
- **Not done:** the guide pictures that show the old filter area, `06-scoped-assets.png`, `06-unplaced-scoped.png`,
  `06-unplaced-owner.png` and `06-holder-asset.png` (guide 6), are outdated; `shoot.mjs` needs a fresh seeded stack, which
  this verification did not start. Guide text is unaffected (it names the fields, not their places).
- **Open:** as in B.35.

### B.38 Release 0.2.14: categories of accessories and consumables; deleted files leave the storage - 2026-11-30 (version 0.2.14)

- **Scope:** branch `stock-categories-files` from `main` (`799b380`): two founder reports, ED-43, stories M2-ACC-05 and
  M2-FILE-05 (new, done), migration 0200 (range 0200-0209), ADR 0006 amended. Contract through `gen.mjs` (block
  `[ED-43]`): `POST /v1/categories/{id}/restore` (`restoreCategory`) and the text of `archiveAttachment` ("Delete an
  attachment"); api-client and API.md regenerated (210 operations). New worker queue `attachment.purge`, new audit
  actions `category.restored` and `attachment.purged`.
- **What changed (item, fix, test):**
  - **Categories of every kind (founder: accessory and consumable categories could not be created):** Settings >
    Categories lists every kind (Kind column, Kind filter, kind chosen on create and read-only on edit, tag prefix and
    custom fields only for asset categories), the archive dialog counts the records of the category's own kind, archived
    categories have **Restore**; the accessory and consumable form has **New category** (a dialog rendered beside the
    form's dialog, so its submit cannot submit the form) and a true empty hint linking to Settings > Categories. Asset
    pickers stay asset-only (`useCategories` unchanged). The API already had kinds; restore was the gap: a generic
    `CatalogService.restore`, routed for categories only. Tests: API e2e `category-kinds.e2e.test.ts` (kinds kept apart,
    kind immutable, names unique per kind, the accessory usage guard, restore 200/409 live/409 duplicate at `/name`/412/
    428/403 viewer/404 other tenant and unknown, audit), the contract walk, route replay (404 for B) and scoped replay
    (403, org-only); mock parity; web unit (categories screen 7, stock form 4, mock handlers 3); mock e2e
    `stock-categories.spec.ts` (13, axe light and dark on four views, no sideways scroll at 375, 768, 1440 px); real-stack
    `stock-categories.spec.ts` (4).
  - **A deleted file leaves the storage (founder decision: at once, no grace period):** `DELETE /v1/attachments/{id}`
    keeps the row archived and queues `attachment.purge` in the same transaction; the worker deletes the object, the
    recorded thumbnail and the derived `<key>.thumb`, stamps `purged_at` and audits once. Only archived rows, only keys of
    the job tenant's prefix; missing object = success; storage errors roll back and retry; a row younger than the upload
    URL's lifetime gets one more purge after that URL expires. The attachment sweep queues the purge of archived rows
    without `purged_at` (backfill, rejected and abandoned uploads); the import retention purge (ED-25) uses the job instead
    of a best-effort delete inside its transaction. No attachment restore exists and owner archives do not archive
    attachments, so no reversible path purges (ED-43 lists them). Tests: `test/files/purge.e2e.test.ts` on the local
    driver and on MinIO (object and thumbnail gone, row kept, URLs issued before stop working, replay makes no storage
    call and one audit row, missing object, storage error retried, a live row never purged, tenant B cannot delete A's
    file, a forged job in B's transaction deletes nothing, B's sweep never queues A's rows, keys tenant-prefixed, the late
    PUT window, the backfill, the CHECK); import retention drains the job; the job payload lint test produces the new
    queue; files isolation lists it.
- **Result** on the final code (compose project `atcat`, host ports 32000 to 32175, a fresh stack with `down -v` before
  the final runs; the founder's `assettracker` stack untouched): `pnpm install --frozen-lockfile` clean; `turbo run lint
  typecheck test build --force` 21/21, 0 cached (API unit 689, web 915, api-client 14, ui-tokens 15, schemas 3);
  `format:check` clean; `gen.mjs` reproduces `openapi.yaml`, `gen-api-md --check`, api-client `generate:check` and
  Redocly (valid) clean; `db:pull` no drift; `schema:lint` 0 violations, role audit OK; API e2e with `ADMIN_DATABASE_URL`,
  mail, MinIO and clamd: 842/842 in 72 files direct and 842/842 through PgBouncer with the `app_one` negative
  control, 0 skipped; web mock e2e 818/818 (Chrome); web real-stack e2e 81/81.
- **UI check through the real screens** (Chrome, production export, owner of Acme, the fresh stack): Settings >
  Categories showed every kind (Audio, Cables ... Accessory; Chromebook, Desktops ... Asset with their field counts; "-"
  for the others); **New category** with **Kind** Accessory and Consumable created two categories; the **Kind** filter
  Accessory listed only accessory categories; a new accessory in the new accessory category and a new consumable in the
  new consumable category were created; **New category** inside **New accessory** created "Headsets ..." and selected it,
  and the accessory was created in it. A PNG photo on LAP00004 became **Ready** with a thumbnail; before the delete the S3
  API (HeadObject on MinIO) answered 200 for `tenants/<acme>/2026/<id>` (2,475 bytes) and `<id>.thumb` (218 bytes); after
  **Delete** both answered 404 and a ListObjectsV2 of the prefix was empty; the row has `archived_at` 10:54:26.782 and
  `purged_at` 10:54:26.991 (0.2 s later). Pass. Screenshots (not committed): the categories list before and after, the
  create dialog with Kind, the Kind filter, the accessory form, the created accessory, the shortcut dialog over the
  consumable form in light and dark, the photo before and after the delete.
- **Found and fixed during the verification:** the contract walk (`contract.e2e.test.ts`) failed on the new operation
  until it was walked (200, 409, 404, 428); the purge e2e's late-window case first moved only `created_at` back in time,
  not the first `purged_at` with it (a test error, fixed in the test).
- **Not changed:** no guide picture shows Settings > Categories or the accessory and consumable form, so none was
  re-shot; guide 9 got a paragraph, the walk-through step 21b and a line in step 14.
- **Founder report after the build (fixed in 0.2.14):** a file uploaded on the record's **Attachments** tab and then
  deleted came back as a row with its name and **Scanning** until the page was reloaded. The upload row of the panel was
  only hidden while the file was in the list (the panel does not poll per upload, so the row kept its first state);
  it is now dismissed once the list has the file, never during a transfer. Web unit test "a file uploaded here and then
  deleted leaves no upload row behind" (failed before the fix); web unit 916/916, typecheck and lint clean, mock e2e of
  the attachment, custody, import and axe specs 260/260 (Chrome).
- **Founder report after the build (fixed in 0.2.14):** **Copy tag** said "Could not copy to the clipboard." when the
  app was opened at the LAN address (`http://192.168.1.101:3001`): `navigator.clipboard` exists only in a secure context
  (HTTPS or localhost). One helper, `copyText` (`apps/web/src/lib/clipboard.ts`), uses the Clipboard API on a secure page
  and otherwise a hidden, focused text area with `execCommand('copy')`; the asset list, the asset page, the setup key and
  the recovery codes use it. Unit tests (secure page, plain HTTP, both refused); web unit 919/919, typecheck, lint and
  format clean; a Chrome check on the mock build opened at `http://192.168.1.101:30500` (`isSecureContext` false)
  showed "Copied PRJ-00010" and no error.
- **Open:** as in B.35.

### B.39 Release 0.2.15: a polished sign-in and two-step verification - 2026-11-30 (version 0.2.15)

- **Scope:** branch `auth-screens` from `main` (`18a2646`), web only: no contract, migration, API, sign-in logic or
  security behaviour change (the same requests, the same error handling, throttling messages and focus rules). Trigger:
  the founder's screenshots of **Sign in** and **Two-step verification** (a plain card left of centre on a flat grey
  page; "Two-step verification" in 30 px broken over two lines; **Forgot password?**, **Use a recovery code** and **Back
  to sign in** indented and far apart, because they were link-styled buttons with button padding).
- **What changed (item, fix, test):**
  - **One frame (`AuthLayout`, `AuthCard`, every screen before sign-in and the forced enrolment):** the theme menu in
    the top-right corner; the mark (48 px) and the product name (`app.name`) centred above the card; the card centred in
    the viewport with more room below than above (`justify-center`, bottom padding 12vh from 640 px wide), 400 px wide
    (544 px for the QR code and recovery codes; px, because the root font is 14 px), 32 px padding (24 px on a phone),
    border and the large shadow token; the heading 24 px, so "Two-step verification" fits on one line at 320 px. The
    backdrop (`.auth-backdrop` in `globals.css`) is a radial glow of `--color-primary` (14 % light, 12 % dark) and a
    22 px dot grid of `--color-border-strong` faded out by a mask: tokens only, no image or font; no text sits on it
    except the product name on the glow (no axe finding). Secondary actions use `authLinkClass` (no button padding,
    underlined, at least 24 px tall for WCAG 2.5.8) and sit in `AuthCardFooter`, a centred row under a full-width
    divider (two-step, organisation choice, forgot password). `Field` got `labelAside` (outside the `label`, so the
    accessible names stay "Password (required)" and so on).
  - **Sign in:** Email has focus on load (an effect, not `autoFocus`); `autocomplete` `username` and `current-password`
    kept; **Forgot password?** on the Password label row (before the field in the tab order, the usual pattern); back
    from the two-step step the focus goes to Email (**Not you?**) or Password (challenge expired, organisation back).
    The submit button keeps its spinner and `aria-busy`.
  - **Two-step verification:** "Signing in as" and the email typed on the first step (test id `mfa-account`) with
    **Not you?** (calls the old **Back to sign in** handler; the old link is gone). The TOTP field: 48 px tall, centred,
    monospace 24 px with 0.5 em letter spacing, `inputMode="numeric"`, `autocomplete="one-time-code"`, `maxLength` 6,
    spaces and dashes dropped as typed and from a paste (the paste is cleaned before `maxLength` could cut "123 456" to
    "123 45"). **Auto-submit:** when the cleaned value is six digits and differs from the last code sent by itself, it
    is sent through the same `verify` as the Verify button; a ref blocks a second request while one is on its way (Enter
    and Verify included) and the field is read-only meanwhile; a refused code stays selected. The recovery-code field
    stays a text field (`maxLength` 32, mono 18 px). Labels, accessible names, `aria-describedby` of the field error and
    the focus on each switch are unchanged.
  - **Set up two-step verification:** the code field has the same style (no auto-submit there); the setup key wraps
    between its groups of four (`overflow-wrap: anywhere` instead of `break-all`).
  - **Tests:** web unit (login screen): Email focused on load; `maxlength` 6, the account and **Not you?** shown; six
    typed digits send the code without Verify and Verify sends it again; new "a complete code is sent once, and a
    pasted "123 456" or "123-456" is cleaned" (one request per code, Enter sends again on request, five digits never
    sent); new "**Not you?** goes back to the email field". Mock e2e `auth.spec.ts`: the TOTP flow relies on the
    auto-submit (wrong code, then Verify, then the right code) and new "**Not you?** on the two-step step goes back to the
    email field". The real-stack sign-in helper (`e2e-real/support.ts`) and the guide tool (`docs/guides/tools/shoot.mjs`)
    no longer click Verify after filling the code (it would send it twice).
- **Result** on the final code: `pnpm install --frozen-lockfile` clean; web `lint` and `typecheck` clean, `test` 921/921
  in 79 files, `build` (production export, static-export check) passed; `format:check` clean; web mock e2e (Chrome, port
  33417) 819/819, including the axe scans of all 16 sign-in screen states (sign in, field errors, wrong password,
  session expired, two-step code, recovery code, organisation choice, forgot password and sent, reset password, its
  field error and invalid link, invitation and expired invitation, enrolment QR code and recovery codes) in light and
  dark with no violation; no sideways scroll at 320 and 375 px (sign in, two-step code, recovery code, forgot password:
  `scrollWidth` equals the viewport).
- **Real stack** (compose project `atauth`, a fresh stack on host ports 33400 to 33491 with its own `.env`, kept out of
  the repository, and the clamd scanner on; the founder's `assettracker` stack untouched): web real-stack e2e 81/81
  (Chrome, production export served with `/v1` proxied to the API), so the sign-in helper that now relies on the
  auto-submit signed in every time. A Playwright check through the real screens (production export on port 33482,
  proxied to the API): as `owner@acme.example`, the two-step card showed the account; **Not you?** went back to **Sign
  in** with the focus in Email and the password empty; signing in again and typing the six digits of a fresh TOTP step
  (key presses, no Verify) made exactly one `POST /v1/auth/mfa/verify` (200) and landed on the dashboard, with no 4xx
  or 5xx on `/v1` after the code was typed (the only one before was the expected `GET /v1/auth/me` 401 while signed
  out). Pass. The stack was removed afterwards (`down -v --rmi local`, `.env` deleted).
- **Screenshots** (mock export, Chrome; not committed): sign in, sign in with the wrong-password alert, two-step empty,
  with a refused code and in recovery-code mode, forgot password and enrolment, each at 1280 x 800 light and dark and at
  375 px, before and after. Iterated on them: the footer row's bottom padding evened out, the card widths set in px after
  the first shots came out at 350 px, the enrolment setup key no longer broken inside a group.
- **Not done:** no guide picture shows a sign-in screen (`docs/guides/img`), so none was re-shot.
- **Open:** as in B.35.

### B.40 CI green again - 2026-11-30 (no version)

- **Scope:** branch `ci-green` from `main` (`cbe0b21`, 0.2.15). The hosted `CI` workflow had failed on every push to
  `main` since 0.2.8: **API e2e + tenant isolation (Postgres 16) and (Postgres 18)**, step "Tenant isolation + e2e,
  DIRECT", exit code 1; **Image scan (Trivy) and SBOM**, step "Trivy gate"; the optional **Web routing e2e (mock API)**
  failed or was cancelled at its time limit; GitHub warned that five `actions/*` v4 actions target the deprecated Node 20.
  Step logs and artifacts need a GitHub login, so each failure was reproduced locally from the job's own steps. No
  product behaviour, contract, migration or package version changed.
- **Method:** the `api-e2e` job rebuilt in Docker as the runner has it: a `node:24` Linux container (4 CPUs, `TZ=UTC`,
  `CI=true`) owning one network namespace that `postgres:16` or `postgres:18`, `axllent/mailpit:v1.34.0`,
  `chainguard/minio`, `clamav/clamav:stable` and `edoburu/pgbouncer:v1.26.1-p0` (the repo's config) share, so every
  service is on `localhost` with the job's ports and environment; a clean `git archive` of the commit, then the job's
  steps in order (install, build, unit, roles, migrate twice, schema lint, `db:pull` drift on 18, e2e DIRECT, e2e
  through PgBouncer, no-skips, CLI and seed twice). Containers `atci-*`, no host port published; the founder's
  `assettracker` stack untouched. Trivy `aquasec/trivy:0.76.2` with the gate's exact flags on the runtime image saved
  as a tar. Public run data (jobs, steps, durations, annotations) from the GitHub REST API.
- **Root causes and fixes:**
  - **API e2e (both Postgres versions, direct and pooled): a time-zone-dependent fixture.** Reproduced on the first
    run: 841/842 on Postgres 18 and 16, the one failure `corpus.e2e.test.ts` "the checked-in fixtures are exactly what
    corpus.ts builds" (`merged-header.xlsx` and `cell-types.xlsx` differ). The zip format stores a local date and time
    and `fflate` fills it with the Date's local-time getters; `corpus.ts` passed the instant `2025-01-01T00:00:00Z`,
    which is 05:30 on the developer machine (Asia/Calcutta) that generated the fixtures and 00:00 on the UTC runner.
    Windows runs passed, every Linux UTC run failed. The corpus arrived with 0.2.8 (`a621cd9`), which is when the job
    started failing. Fix: `mtime: new Date(2025, 0, 1)` (local midnight, the same fields in every zone) and the two
    workbooks regenerated; the whole corpus built under UTC in Linux is byte-identical to the one built under
    Asia/Calcutta on Windows (19 of 19 files).
  - **Trivy gate: Debian security fixes not yet in the base image.** Six fixable HIGH findings in the pinned
    `node:24-slim` (Debian 12.15): `libpam-modules`, `libpam-modules-bin`, `libpam-runtime`, `libpam0g` (CVE-2025-6020),
    `zlib1g` (CVE-2026-85091), `libzstd1` (CVE-2026-124851), all fixed in bookworm-security; the newest `node:24-slim`
    (2026-11-24) still ships the old packages (and the trixie variant has pending security updates too). Fix: the runtime
    stage of `apps/api/Dockerfile` runs `apt-get upgrade` (no new packages, apt lists and logs removed) before the app is
    copied; the base digest is bumped to the current `node:24-slim` (Node 24.22.3) in both Dockerfiles; the `image` job
    builds with `no-cache-filters: runtime`, so the weekly run of an unchanged commit gets that day's updates instead of a
    cached layer. No Trivy exception added (`.github/security/trivy-ignore.yaml` stays empty).
  - **Mock web e2e, "Open PDF shows the sheet in a new tab": not flaky, always failing.** It failed 5 of 5 locally with
    Playwright's default browser, as on CI (both attempts): `chromium-headless-shell` has no PDF viewer and turns a PDF
    navigation into a download, so the new tab never leaves `about:blank` whatever the app does. With the full Chromium
    build in new headless mode (`channel: 'chromium'`, installed by the same `playwright install chromium`) it passes.
    The test moves to its own file `apps/web/e2e/open-pdf.spec.ts` (a browser channel can only be set per file) and is
    stricter: a download in the new tab now fails it too (before, only the opener was watched), and it waits for the tab
    to load; the URL poll allows 15 s for a busy runner. Negative control: forced onto the headless shell
    (`PW_CHANNEL=chromium-headless-shell`) it fails with `about:blank`. `readyAt` moved to `e2e/m2-helpers.ts`.
  - **Mock web e2e job time limit.** The suite ran 13.5 to over 15 minutes on the hosted runner (durations from the
    public API) and the job was cancelled at its 15-minute limit: now 30 minutes. It stays optional.
  - **Node 20 deprecation:** `actions/checkout@v7`, `actions/setup-node@v7`, `actions/cache@v6`,
    `actions/upload-artifact@v7`, `actions/download-artifact@v8`, `docker/setup-buildx-action@v4`,
    `docker/build-push-action@v7`, `docker/login-action@v4` (every one `runs.using: node24`; release notes checked:
    artifacts are downloaded by name, setup-node's automatic caching applies to npm only) in all four workflows and the
    setup action. Tags, not SHA pins, as before.
  - **Visibility:** the API e2e steps add vitest's `github-actions` reporter, so a failed test becomes an annotation that
    the run page and the public API show without a login (this time only "exit code 1" was visible).
- **Result:** before the fixes (`cbe0b21`, the replica of the job): Postgres 18 and 16 each 841/842 DIRECT and through
  PgBouncer, the one failure the corpus fixture test, so the DIRECT step exits 1 as on GitHub; Trivy 6 HIGH. After the
  fixes, each Postgres version on its own fresh replica (one suite per machine, as on the hosted runners): **Postgres
  18** install, build, unit 689/689, roles, migrate twice (second a no-op), schema lint, `db:pull` with no drift, e2e
  **842/842 DIRECT and 842/842 through PgBouncer**, no-skips 0 skipped / 0 todo / 0 failed, `pgboss_e2e` schema present,
  CLI `tenant:create` twice and seed twice; **Postgres 16** the same steps, unit 689/689, e2e **842/842 DIRECT and
  842/842 through PgBouncer**, no-skips clean, CLI and seed idempotent (job exit 0 on both). Runtime image rebuilt from
  the branch: SBOM written, Trivy gate exit 0 (Debian 12.15, 0 HIGH/CRITICAL, no exception). Mock web e2e, CI mode with
  two workers as on the runner: **819/819** in 10.8 minutes; `open-pdf.spec.ts` and `lifecycle.spec.ts` repeated 20
  times with six workers while an API e2e suite ran on the same machine: 160/160 (Open PDF 20/20). `actionlint` 1.7.12:
  no finding. `pnpm install --frozen-lockfile` clean; `turbo run lint typecheck test build` 21/21 tasks (unit: api 689, web 921, api-client 14, ui-tokens 15, schemas 3); `pnpm format:check` clean.
- **Not verifiable locally:** the hosted runner itself (its CPU, the `services:` wiring, artifact hand-over, the GitHub
  cache, the Trivy database on the day of the run). A Debian or npm advisory published after this run can fail the gate
  again; the weekly run shows it.
- **Open:** the B.30 timing test `auth-security.e2e.test.ts` "spends the same time on an unknown email as on a wrong
  password" failed once (ratio 1.6005 against a limit of 1.6) while two API e2e suites ran at once on one machine; it
  passed in every run with one suite per machine, as on the hosted runners (not changed). Otherwise as in B.35.

---

### B.41 Release 0.3.1: the mobile app in Expo Go; the mobile sign-in - 2026-12-01 (version 0.3.1)

- **Scope:** branch `mobile-foundation` from `main` (`cbe0b21`, rebased onto `32e801e`): stories M3-MOB-01, M3-MOB-03,
  M3-MOB-04, M3-MOB-05 and M3-AUTH-01; ED-44, ADR 0012; migration 0210; contract block `[ED-44]` (215 operations); new
  workspace app `apps/mobile`; CI job `mobile` in the gate. Founder decision of 2026-11-30: tested on physical phones
  through Expo Go only, so only Expo Go libraries.
- **Security design checked by tests** (`apps/api/test/auth/mobile-auth.e2e.test.ts`, 17 cases): capability document;
  password sign-in to a bearer token that works like the cookie (`auth.method` `mobile`, a category created without a CSRF
  header, the same 403 for a technician with either credential, a cookie mutation without CSRF still `403 csrf-invalid`);
  the phone in the user's and the administrator's session lists with name and platform, revoked by either and refused at
  once (`401 device-signed-out` on the API and on refresh); a disabled user signed out; refresh rotation (the old access
  token dies, the new pair works) and a replayed refresh token revoking the family (`401 refresh-token-reused`, security
  event written); two parallel refreshes with one token give one 200 and one 401; a refresh token from another device
  refused and the family revoked; PKCE: missing challenge, `plain` and a missing method `422`, a wrong verifier
  `invalid-grant` and the code spent by it, a missing verifier `422`; a code redeemed twice revoking what it issued;
  unknown client and unregistered redirect `invalid-client` before the password is checked, a different registered
  redirect, another device and an expired code `invalid-grant`; an expired access token `access-token-expired` and a
  refresh bringing the phone back; a refresh token, a code and an unknown token are never bearer credentials; logout with
  the bearer, revoke with the refresh token (and an unknown token still 204), a second sign-in on the same device ending
  the first; TOTP and recovery code on the mobile MFA step; a mobile challenge refused by the browser verify endpoint (no
  cookie set) and a browser challenge refused by the mobile one; organisation choice for an email in two tenants;
  throttling (six wrong passwords lock the account for the app and the browser alike; failed grants per IP give 429);
  tenant A's phone gets 404 for tenant B's category. Role matrix unit test: a mobile token is decided exactly like a
  browser session for every role and every operation.
- **Isolation harness:** the route replay replays every route of the application a second time as tenant B's
  administrator with a mobile bearer token (no cookie, no CSRF), same expectations, no marker of A in any answer, A's rows
  unchanged; the scoped replay does the same for the location-scoped principal's phone (its `location_scope` checked
  first). A's administrator also signs in on a phone so the catalogue probe sees rows of the new identity tables.
  Pass in both modes, including the `app_one` negative control.
- **Result** on the final code (atmob stack: compose project `atmob`, ports 35000-35999, git-ignored `.env`; the
  founder's `assettracker` stack, its ports and :3001 untouched):
  - `pnpm install --frozen-lockfile` clean; `format:check` clean; migrations applied, a second run "no pending
    migrations"; `schema:lint` 0 violations, role audit OK; `db:pull` no drift; contract: `gen.mjs` regenerates
    `openapi.yaml` unchanged, `gen-api-md --check` up to date, api-client `generate:check` up to date, Redocly valid
    with no warnings. `schema.sql` applied to a scratch database on the atmob Postgres: the identity part, with the new
    tables, created (11 identity tables); the file then stops at `app.ensure_partitions` in a cluster that is not fresh,
    exactly as the unchanged file of `main` does there (`tests/run_one.sh` needs a throwaway container, not run).
  - API unit 690/690 (57 files). API e2e **861/861 direct and 861/861 through PgBouncer** (73 files, no skips, with
    `ADMIN_DATABASE_URL`, Mailpit, MinIO and clamd). A first run of each mode, made while the Expo export and Metro were
    bundling on the same machine, had one timing failure each (direct: the Mailpit delivery test hit its 10 s timeout;
    pooled: one of the 100 parallel asset creates answered 500 while the pool queued); both files passed when rerun
    alone, and both full suites passed on a quiet rerun.
  - Web: lint, typecheck clean; unit **924/924** (80 files; new `mobile-app-connect.test.tsx`, the Security page with a
    phone); production `build` and the static-export check passed; mock e2e **826/826** (Chrome; with the bundled Chromium the "Open PDF" test timed out on the new tab, the browser case B.40 fixed on `main` (moved to `open-pdf.spec.ts`), and passed with Chrome; new
    `mobile-connect.spec.ts`: the setup QR follows the address field and the organisation checkbox, the http warning,
    the phone on the Security page signed out, axe light and dark on both screens, no sideways scroll at 375 px).
  - Mobile: typecheck and lint clean; unit **36/36** (6 suites, jest-expo + React Native Testing Library: PKCE including
    the RFC 7636 example, base64url, server URL validation and the server check, the token store and device id, the
    AuthClient against an in-memory server: sign-in, organisation choice, TOTP, recovery code, refresh and retry after
    `access-token-expired`, one shared refresh for parallel callers, revoked device and replay wiping the tokens,
    sign-out online and offline; screens: connect, setup-QR auto-connect, sign-in with the six digits sent once and not
    resent after a refusal, organisation choice, the signed-out notice, the role-aware home); `check:react` one copy each
    of react 19.3.0, react-native 0.88.1, react-dom 19.3.0; `check:expo-go` all 18 dependencies bundled in Expo Go SDK 58
    or plain JavaScript; `npx expo install --check` up to date; `expo-doctor` 20/20; `expo export` for Android and iOS
    (3.3 MB Hermes bundles each).
  - **The app's JavaScript against the live API** (`test:live`, the API built from this branch on port 35000 with the
    demo data): server check, technician sign-in, `GET /v1/auth/me` as `mobile`, assets listed through the generated
    client, refresh and sign-out; owner sign-in with a real TOTP code; a replayed refresh token signs the phone out. 2/2.
  - **Metro in LAN mode** on port 35081 (`expo start --lan`): `packager-status:running`, the Expo manifest served at
    `http://192.168.1.101:35081` with `runtimeVersion` `exposdk:58.0.0` and the LAN address in the bundle URL, the iOS
    development bundle (7.0 MB) built and served. Stopped afterwards.
- **Final verification on the rebased commit `1b834a5`** (2026-12-01, after the rebase onto `32e801e`; a quiet machine,
  no Metro or Expo export running), because the browser sign-in path changed (`auth.service`, `session.service`,
  `authentication.service`):
  - **API image**: `docker build -f apps/api/Dockerfile --target runtime` built (`atmob-api:0.3.1`, 673 MB).
  - **Fresh `atmob` stack from that image** (`docker-compose.yml` + `docker/compose.ci.yml`, empty volumes, ports
    35000-35999): `migrate` exited 0 with the demo seed, api, worker and scheduler healthy, clamd healthy;
    `GET /v1/version` = 0.3.1, commit `1b834a5`.
  - **Web real-stack e2e** (`scripts/e2e-real.mjs`, Chrome, production export served on port 35174 with `/v1` proxied
    to the stack's API, Mailpit on 35825): **81/81**, so password and TOTP sign-in, sessions, invitations and sign-out in
    the browser are unchanged.
  - **API e2e** again on that commit: **861/861 direct** and **861/861 through PgBouncer** (with the `app_one` negative
    control), 73 files each, no skips.
  - **Web mock e2e** (mock export rebuilt, Chrome): **826/826** (includes `open-pdf.spec.ts` from B.40 and the new
    `mobile-connect.spec.ts`).
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **Founder's first phone test (Android, Expo Go), fixed in 0.3.1:** the password and code steps, the token exchange and
  `GET /v1/auth/me` all answered 200 (API log), yet the app said "Something went wrong. Try again.". A temporary
  detail line on the phone showed `onResponse: must return new Response() when modifying the response`: the typed
  client's middleware (`packages/api-client/src/typed.ts`) returned the response it was given, and openapi-fetch 0.17
  checks `instanceof Response`, which fails for the Response class of Expo's fetch on React Native. The middleware now
  mutates the request in place and returns nothing in both hooks. New api-client unit test with a Response of another
  class (failed with the phone's message before the fix); api-client 15/15, web unit 924/924, mobile 36/36. The
  founder then signed in as the owner with the 6-digit code on the phone. The jsdom and Node tests could not show this:
  there `fetch` answers with the global `Response`.
- **Not run:** the app on a real phone (no device here; that is the founder's [phone checklist](acceptance/m3-checklist.md)).
- **Deferred (ED-44):** MDM managed configuration and biometric unlock (need a development build), EAS profiles and
  store builds (M3-MOB-02).
- **Open:** as in B.35; ADR 0012 needs the founder's sign-off.
- **Automated run of the phone checklist (2026-12-01, branch `m3-checklist-run` from `6f79abc`, no version change;
  [run file](acceptance/m3-checklist-run-2026-12-01.md)):** fresh stack `atm3` (ports 37000-37999, demo seed), the
  production web export served with `--proxy` on 37080. `test:live` now has two projects: `live-js` (the app's modules
  against the API) and `live-screens` (the real expo-router app rendered with React Native Testing Library and walked
  through steps 1-4, 8-10 and 15-20), each case with Node's fetch and with a fetch whose `Response` is another class (as
  Expo's on a phone); both pass directly and through the web proxy (21 passed; the real 15-minute expiry
  (`MOBILE_IT_REAL_EXPIRY=1`) also passed for both fetches through the proxy: a correct clock refreshes first, a clock that fell behind gets `access-token-expired`, refreshes once and repeats). Playwright with Chrome: the setup QR decoded with jsqr equals the link
  shown, the http:// note, both phones on the Security page by name and platform, Sign out there refusing the app's next
  request (`device-signed-out`), Use another server removing the phone. Metro on 37081 served the Expo manifest and the
  Android and iOS bundles. Mobile unit 57/57 (8 suites; new screen tests for the first screen, the setup QR scanner,
  Scan, Me, dark tokens, font scaling and screen-reader labels). **Two bugs found and fixed:** the Viewer's home also
  offered Stocktake (step 18; `6f133cd`), and an open app noticed a sign-in ended from the Security page only after a
  cold start (step 15; a tab switch and the app coming back to the front now check it; `ad74d1a`). Steps 2, 3, 5, 8-10
  and 14-20 are covered; 1, 4, 6, 7, 11, 12 and 13 still need the phone for Expo Go, the camera, the secure store across
  a real close, and how dark mode, large text and the screen reader look and sound. The stack was removed afterwards.

- **Founder's phone run (Android, Expo Go, 2026-12-01):** steps 1, 4, 6, 7, 11, 12 and 13 of the 0.3.1 checklist OK, the
  parts the automated run could not reach (Expo Go loading the app, the server remembered after a full close, the camera
  on the setup QR, dark mode, large text, TalkBack). With the automated run every step is covered on Android; an iPhone
  run is still open ([run file](acceptance/m3-checklist-run-2026-12-01.md)).
---

### B.42 CI green, part 2 - 2026-12-01 (no version)

- **Scope:** branch `ci-green-2` from `main` (`6f79abc`, 0.3.1). The first hosted run after B.40 (run 46588395418)
  passed Trivy, the image build, the compose smoke test, API e2e on Postgres 18 and the new `Mobile app (Expo)` job, but
  three steps failed: **Lint, typecheck, test, build** (`pnpm turbo run lint typecheck test build`: `apps/mobile`
  `pnpm run test` exited 1); **API e2e + tenant isolation (Postgres 16)**, step "THROUGH PgBouncer":
  `auth-flow.e2e.test.ts:201` "returns a tenant chooser when the email exists in several tenants, then signs in with
  tenant_slug", expected 204, got 404; **Security / Dependency audit**, step "Audit production dependencies (no
  exceptions)", exit 1. Step logs need a GitHub login, so each was reproduced locally. No contract, migration, package
  version or job of the gate changed; no test skipped, no exception added.
- **Method:** as in B.40, Linux replicas of the jobs in Docker: a clean export of the commit (`git archive`) in a
  `node:24` container (4 CPUs, `CI=true`, `TZ=UTC`, no `node_modules`, no `dist`, no `.turbo`), `corepack enable`,
  `pnpm install --frozen-lockfile`, then the job's own commands. The `api-e2e` replica shares one network namespace with
  `postgres:16` or `postgres:18`, `axllent/mailpit:v1.34.0`, `chainguard/minio`, `clamav/clamav:stable` and
  `edoburu/pgbouncer:v1.26.1-p0` with the repo's config (every service on `localhost` with the job's ports, nothing
  published on the host); containers `atci2-*`; the founder's `assettracker` stack and Metro untouched.
- **Root causes and fixes:**
  - **Lint, typecheck, test, build: the app's first component test ran out of jest's default 5 s.** Reproduced on the
    first run of the root turbo command in the clean replica: 16 of 23 tasks successful, `@assettracker/mobile#test`
    failed 35/36, the one failure `screens.test.tsx` "ConnectScreen > checks the server and hands back what to store",
    "Exceeded timeout of 5000 ms" (the file took 38 s; alone it takes 6 s). Not task ordering: `test` already depends
    on `^build` and the workspace packages were built before it. Whichever test runs first in that file pays for
    rendering React Native cold (its lazily required modules are transformed and evaluated inside the test): 2.8 to
    3.5 s alone in the replica, whichever test it is (run first, "shows the person ..." took 2.8 s and "checks the
    server" then 1.1 s; every later test takes milliseconds). In the turbo run that test shares the 4 CPUs with the web
    build, `tsc` and ESLint and passes 5 s; the separate `Mobile app (Expo)` job runs it alone and passes. Fix:
    `testTimeout: 30_000` in `apps/mobile/jest.config.js` (the API e2e suites use the same 30 s), the reason in a comment.
  - **API e2e through PgBouncer (Postgres 16): a reset link dropped while the pool was busy, and a test that relied on
    mail order.** "Forgot password" is per email: one request issues a link for every tenant of the address in a
    background job (one tenant transaction each, the mail sent inside it), and a newer link replaces the older one.
    The test sent two requests (one per tenant), so four links were issued, and took the last two mails as "one per
    tenant". Through PgBouncer, a background transaction that gets no server connection within Prisma's 5 s `maxWait`
    fails with "Transaction API error: Unable to start a transaction in the given time"; the job logs it and that link
    is silently not issued. When it hits the second request's first tenant, the mails are T2 (replaced), T3 (replaced),
    T3, and the test uses the replaced T3 link: 404 `token-invalid`, the failure seen. Reproduced in the Postgres 16
    replica with a probe test (not committed) that repeats the old sequence and keeps PgBouncer's 16 server connections
    busy for 5.5 or 6 s right after the second request: in 10 of 10 passes one of the second request's links was
    missing (that error in the log), in 1 of 10 the last two mails were "replaced, T3", i.e. the 404. With the pool busy
    for 0.2 to 4 s (36 passes) or not at all (60 passes) every link was issued, one request after the other. The test
    file alone passed 20 of 20 before the fix: it takes a pool that stays busy for over 5 s, which the six parallel files
    of the pooled step can cause on a 4-vCPU runner and which the direct step (no PgBouncer queue) does not. The
    behaviour dates from `66d40ca` (mail inside the tenant transaction), not from 0.3.1. Fixes: (1)
    `AuthService.issueResetTokens` gives its per-tenant transactions `maxWaitMs: 30_000` (nobody waits for the
    background job; it now waits for a connection instead of dropping a user's link); the same probe then issued every
    link in 10 of 10 passes. (2) The test sends one request and expects exactly one new link per tenant (two mails), so
    it no longer depends on how two overlapping jobs order their mails.
  - **Dependency audit: a new critical advisory in the Expo / React Native tree.** `pnpm audit --prod --audit-level
    high` reported GHSA-ghv9-86vm-4v8m (critical; `cross-spawn` >=7.0.0 <7.1.0, command injection on Windows when
    spawning batch files), published with the fixed 7.1.0 on 2026-11-28, after 0.3.1 was prepared. Every production path
    runs through `apps/mobile` (`@expo/spawn-async`, `@expo/cli`, `@react-native/debugger-shell`, ...), which resolve
    `^7.0.x` to 7.0.6; Expo SDK 58 has no release with the fix yet. Fix: the override
    `'cross-spawn@>=7.0.0 <7.1.0': 7.1.2` in `pnpm-workspace.yaml` (same API and dependencies; in the lockfile only
    `cross-spawn` changes); remove it when Expo and React Native resolve 7.1 themselves. What remains is moderate
    (`minimatch` via `@expo/fingerprint`, two `glob` in dev tooling), below the gate.
- **Result:** before the fixes (`6f79abc` plus the audit fix): the root turbo command failed in the clean replica as on
  GitHub (above); `pnpm audit --prod --audit-level high` exit 1 (1 critical, 1 moderate). After the fixes (`94825ee`,
  each replica from a clean export): `pnpm install --frozen-lockfile` clean; `pnpm format:check` clean; `pnpm turbo run
  lint typecheck test build --cache-dir=.turbo` **24/24 tasks** (unit: api 690, web 924, mobile 36, api-client 15,
  ui-tokens 15, schemas 12; `screens.test.tsx` passed in 41 s under that load) and the static-export step passed;
  the `mobile` job's steps: typecheck, lint, unit 36/36, one React / React Native / React DOM, `check:expo-go`,
  `expo install --check` "Dependencies are up to date", Android and iOS export; `expo-doctor` 20/20 checks.
  **Postgres 16** job: install, build, unit 690/690, roles, migrate twice (second "no pending migrations"), schema
  lint, e2e **861/861 DIRECT and 861/861 through PgBouncer**, no-skips 0 skipped / 0 todo / 0 failed, `pgboss_e2e`
  present, CLI `tenant:create` twice and seed twice; then the full pooled suite 3 more times (3 of 3 passed),
  `auth-flow.e2e.test.ts` 30 times pooled (30/30) and 10 times direct (10/10). **Postgres 18** job: the same steps plus
  `db:pull` with no drift, unit 690/690, e2e **861/861 DIRECT and 861/861 through PgBouncer**, no-skips clean, CLI and
  seed idempotent; then the full pooled suite 2 more times (2 of 2 passed). `pnpm audit --prod --audit-level high` exit 0
  (1 moderate left) and `node scripts/ci/audit.mjs` "audit OK" (3 moderate, below the gate, allow-list still empty).
  Workflows unchanged (no `actionlint` run needed).
- **Not verifiable locally:** the hosted runner itself (its CPU and load, the `services:` wiring, the advisory database
  on the day of the run). The 30 s pool wait covers a pool that frees a connection within 30 s; a longer saturation would
  fail interactive requests first. An advisory published after this run can fail the daily audit again.
- **Open:** as in B.41.

- **First hosted run after B.42 (run 46610545093, main `41b67a1`):** every job green except one test on Postgres 18 through
  PgBouncer: `auth-security.e2e.test.ts` "rejects a replayed or wrong TOTP code…" got 200 for the replayed code. The
  server was right: the test re-derived "the code used at enrolment" from the clock, so when a 30 s TOTP boundary passed
  between the enrolment and the replay it sent the next step's valid code. `enrolMfa` now returns the step it confirmed
  with (`enrolStep`) and the replay uses exactly that step. Test-only change; API typecheck and lint clean, the e2e
  confirmed by the next hosted run.
---

### B.43 Release 0.3.2: scan a label with the phone and see the asset card - 2026-12-01 (version 0.3.2)

- **Scope:** branch `mobile-scan` from `main` (`41b67a1`, 0.3.1 plus the automated checklist fixes and B.42): stories
  M3-SCAN-01 and M3-SCAN-02; ED-45. **No contract, schema, migration or API code change** (the API's `package.json`
  version only); the web only imports the scan-code parser from `packages/schemas` (`extractScanCode`, `isScannable`,
  moved unchanged from `apps/web/src/lib/scan/parse.ts`). App: the Scan tab (MOB-02), the asset card (MOB-03) as a stack
  route above the tabs, Home's recent assets open the card, scan timings on Me; new dependency `expo-haptics` 58.0.8
  (bundled in Expo Go SDK 58). Founder constraint unchanged: physical phones through Expo Go only.
- **Security and privacy checked by tests:**
  - **No leak on a miss**: unknown codes, another organisation's label and a record outside a location-scoped user's
    scope all read "No asset with that label" (the API answers `404` for each; the app also maps `403` to it). Live:
    a Globex label scanned by an Acme technician; a technician invited with **Limited to a location** (one site) gets
    the card for an asset in a room of that site and "not found" for an asset at another site, by its QR URL and by its
    tag; the demo tags repeat across organisations, and a Globex tag scanned in Acme finds Acme's own asset, never the
    Globex one.
  - **Every card read under the phone's bearer token**: `scan/resolve`, `GET /v1/assets/{id}?expand=`, the location
    ancestors (an ancestor above the user's scope is `404` and is left out of the path), the manufacturer, the picture's
    attachment; no new route, so the route replay and scoped replay of B.41 (which already run every route with a
    mobile bearer token) cover them unchanged.
  - **Nothing editable**: the card's actions are the server's `allowed_actions`, listed as "Coming in 0.3.3 / 0.3.4"
    without a press handler (a screen test asserts the only buttons are **‹ Scan** and **Scan next**); a viewer's
    `allowed_actions` is empty (live).
  - **On the phone**: the scan timings hold milliseconds, outcome and source only (no code, no asset), in memory; a
    scan's result waits for its card in memory and is taken once; both are wiped on sign-out with the rest of the
    session (ED-44).
- **Result** on the final code (stack `atscan`: compose project `atscan`, API image `atscan-api:0.3.2` built from the
  branch, `docker-compose.yml` + `docker/compose.ci.yml`, empty volumes, demo seed, ports 38000-38999, git-ignored `.env`
  with `S3_PUBLIC_ENDPOINT` and `WEB_BASE_URL` on the LAN address and `SESSION_COOKIE_SECURE=false`; the founder's
  `assettracker` stack, its ports and Metro on 8081 untouched; Metro not started):
  - `pnpm install --frozen-lockfile` clean (lockfile: `expo-haptics` only); `pnpm format:check` clean; `pnpm turbo run
    lint typecheck test build --force` **24/24 tasks** (unit: api 690, web 924, mobile 124, api-client 15, ui-tokens 15,
    schemas 19); the web's production build and static-export check passed; api-client `generate:check` up to date
    (contract unchanged).
  - **Mobile**: typecheck and lint clean; unit **124/124** (12 suites; new: `scan.test.ts` (the repeat window, the busy
    gate, typed codes, back on the scanner; resolve outcomes through the real typed client: label URL on any host,
    Code128 tag, 404/403 as not found, 409, 429 with Retry-After, offline, accessory, nothing to send; the card's
    actions), `asset-card.test.ts` (in stock, checked out to a person and overdue, to a location, archived; the
    expanded model with maker, category, the location path with an ancestor out of scope, thumbnail or full picture, no
    picture, a picture that cannot be read, the asset read failing; the handoff taken once), `scan-timings.test.ts`,
    `scan-screens.test.tsx` (24 cases with a stand-in camera: a read opens the card with the result handed over,
    the same label in view opens it once and is read again after a return, reads dropped during a lookup, not found
    with **Try again**, 409/429/offline/accessory answers, continuous scan with the **Last:** line, torch, no camera
    while the tab is hidden, typed tags, the three permission states with **Open settings**, the card's statuses,
    holders, due dates, photo, technician and viewer actions, pull to refresh, not found, archived) and the 0.3.2
    screens in the checklist tests (dark tokens, font scaling, touch targets, screen-reader labels)); `check:react` one
    copy each of react 19.3.0, react-native 0.88.1, react-dom 19.3.0; `check:expo-go` all 19 dependencies bundled in
    Expo Go SDK 58 or plain JavaScript (`expo-haptics@58.0.8` bundled as `~58.0.8`); `npx expo install --check`
    "Dependencies are up to date"; `expo-doctor` 20/20; `expo export` for Android and iOS (3.3 MB Hermes bundles each).
  - **The app against the live API** (`test:live`, `MOBILE_IT_SERVER=http://192.168.1.101:38000`, Mailpit for the
    invitation): **33 passed, 2 skipped** (the two real 15-minute expiry cases,
    `MOBILE_IT_REAL_EXPIRY`, by design): `live-scan.test.ts` **12/12** (6 cases x Node's fetch and the Expo-like fetch:
    a label's QR URL on three different hosts and the card against `GET /v1/assets/{id}` (tag, name, serial, status,
    holder, `Maker Model`, category, `Site / Room` path) and its signed thumbnail fetched (200, `image/*`, after a real
    upload, clamd scan and worker thumbnail); the Code128 tag; unknown codes; a Globex label; the viewer's empty actions;
    the location-scoped technician invited through Mailpit), `live-api.test.ts` 20/20 (the 0.3.1 cases), and
    `live-app.test.tsx` 1/1 walking the real expo-router app twice (both fetches): Home's **Scan a label** opens the
    scanner, a label URL shown to the stand-in camera opens the card from the live API, **‹ Scan** returns, an unknown
    code reads "No asset with that label", **Me** shows "Scan timings, Last 2: …", the viewer's card shows no actions.
    A first full run had the 12 scan cases fail: the fixture's owner sign-in competed with the other live files for
    TOTP steps (a step is accepted once) and gave up after 5 tries without saying so; the helper now waits for a fresh
    step up to 10 times and fails loudly; every later run passed..
  - **Web real-stack e2e** (`scripts/e2e-real.mjs`, Chrome, production export served on 38174 with `/v1` proxied to the
    stack's API, Mailpit on 38825): **81/81** (6.1 min).
  - **Web mock e2e** (mock export rebuilt, Chrome): **825/826**, then the one failure passed on a rerun of its file (120/120):
    `a11y-w3.spec.ts` "axe: imports: match the columns (dark)" reported `color-contrast: .hover:bg-primary-hover` (a
    button's hover colour caught under the pointer while the live tests ran on the same machine); the import wizard is
    untouched by this release.
  - **Not run, because nothing they cover changed:** API e2e direct and through PgBouncer (no API code, route or
    migration change; B.42 ran 861/861 both ways on this API code), the contract generators (`gen.mjs`, `gen-api-md`;
    `openapi.yaml` untouched).
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **Not run:** the camera on a real phone (no device here): reading printed or on-screen labels, the vibration, the
  torch, the phone's camera-permission dialog and its settings screen, how the scanner and card look in dark mode, with
  large text and with VoiceOver / TalkBack, and real scan-to-card times. That is the founder's
  [0.3.2 checklist](acceptance/m3-checklist.md#032-checklist-scan-a-label); read rates across devices and label stock
  are M3-QA-01.
- **Open:** as in B.41.

- **Added to 0.3.2: the asset's photo in the web (ED-46)**, branch `asset-photo` from `16bf099`. Founder report: the
  phone's card shows `image_attachment_id`, but the web could neither set nor show it. Web: a **Photo** field in the
  asset form (new and clone: the file waits in the browser and is uploaded once the asset exists, then set; edit:
  uploaded and scanned at once, **Ready**, set on Save; Replace, Remove; left out without `attachment:write`), the photo
  at the top of the asset page with the full picture in a dialog, the photo marked under Attachments with the 409 of
  its delete worded; no thumbnail column in the asset list (the list returns no URLs: one signed-URL request per row).
  **API rule found and changed** (`registry/picture.ts`, assets and models): an attachment of this very record, live,
  same tenant (RLS + the composite FK), `image/*` (kind not checked), and now **clean**: before, a `pending` file was
  accepted, and a later rejection (size or checksum mismatch, an abandoned upload) archived it and the sweep purged the
  object under a picture still pointing at it; `pending` is now `422` `not-ready`. The check reads the row `FOR SHARE`
  and the attachment delete locks it `FOR UPDATE` before counting its users (they could both pass under READ
  COMMITTED). `attachment.purge` skips, and the sweep does not queue, a file still used as a picture (guard for rows
  from before the rule). No contract, schema or migration change; mock API parity (rule, create refusal, 409 on
  delete).
  - **Result** (stack `atphoto`: compose project `atphoto`, API image `atphoto-api:0.3.2` from the branch, demo seed,
    ports 39000-39999, an ignored `.env` with `S3_PUBLIC_ENDPOINT` and `WEB_BASE_URL` on the LAN address,
    `SESSION_COOKIE_SECURE=false`; the founder's `assettracker` stack and Metro untouched): `pnpm install
    --frozen-lockfile` clean; `pnpm format:check` clean; `turbo run lint typecheck test build --force` **24/24** (unit:
    api 690, web 933 (+9: `asset-photo.test.tsx`), mobile 124, api-client 15, ui-tokens 15, schemas 19); api-client
    `generate:check` up to date (contract unchanged, so `gen.mjs`, `gen-api-md` and Redocly not needed). **API e2e
    863/863 DIRECT** and **863/863 through PgBouncer** (including the `app_one` negative control, route and scope
    replay; 0 skipped), +2 cases: a pending picture refused with `not-ready` and accepted once clean; a picture's file
    refused on delete, skipped by the purge job and the sweep while used, purged once cleared. The first pooled run had
    1 failure in `model-stock.e2e.test.ts` (a low-stock alert not seen after the relay; no picture involved): it passed
    3 of 3 alone, and the full pooled rerun with the stack's own worker and scheduler stopped (their outbox relay shares
    the database) passed 863/863. **Web real-stack e2e 86/86** (new `e2e-real/asset-photo.spec.ts` 5/5: a photo chosen
    in the new-asset form is uploaded to MinIO, scanned by ClamAV and set; the page's thumbnail and the full picture
    load from their signed URLs; Replace is **Ready** before Save; the photo file's delete refused with the worded
    message; Remove clears it). **Web mock e2e** (Chrome) **841/841** (new `e2e/asset-photo.spec.ts` 15/15: new, edit,
    replace, remove, the delete refusal, axe light and dark for the form without and with a photo, the edit form with a
    photo, the page without and with a photo and with the photo open, no horizontal scroll at 375 px). **Mobile**
    `test:live` (`MOBILE_IT_SERVER` on the LAN address, Mailpit) **33 passed, 2 skipped** (by design):
    `live-scan.test.ts` sets a photo through the API after the clean scan and the card's signed thumbnail answers 200
    `image/*` with both fetch variants (the asset row checked afterwards: picture set, clean, thumbnail made). No app
    change. Screenshots of the form and page with a photo, light and dark, were taken for the founder. The stack was
    removed afterwards (`down -v`, the image and `.env` deleted).

- **Founder's phone run of the 0.3.2 checklist (2026-12-01):** steps 1-17 of the 0.3.2 section of
  [m3-checklist.md](acceptance/m3-checklist.md) OK on the founder's phone in Expo Go against the founder's stack: camera
  reads of QR and Code128 labels, not found for unknown and other-organisation labels, torch, permission and manual
  entry, continuous scan, the asset card (incl. the asset photo, step 17), dark mode, large text, TalkBack and the scan
  timings on Me.
- **Hosted run on 0.3.2 (`aa3210a`):** the Postgres 18 direct step failed only on the known timing test
  (`auth-security.e2e.test.ts` "spends the same time on an unknown email as on a wrong password", ratio 1.64 against
  1.6; borderline before in B.30, B.40, B.42) with no code change behind it. The test now takes ten samples per path,
  interleaved with alternating order so a burst of runner load lands on both paths, and accepts a 0.5-2.0 band instead
  of 0.6-1.6. The leak it guards against is an order of magnitude (no argon2 verification for an unknown email, ratio
  near 0.1; or two, near 2+), which the band still catches. Test-only change; typecheck and lint clean.
- **Next hosted run (`1c20f4b`):** that change failed on both Postgres versions with a "known" median of 4 ms: the
  account locks after `LOGIN_MAX_FAILURES_PER_ACCOUNT` (5) failures and then answers 429 without verifying the password,
  so ten samples on one account were mostly lockout answers. The original six-sample test had the same flaw hidden (only
  four real samples), which explains its instability. The test's own app now runs with the per-account and per-IP
  limits raised (1000 / 10000), so every sample is a real argon2 verification; the lockout itself is covered by its own
  tests.

---

### B.44 Release 0.3.3: check out, check in and transfer from the phone; the retry queue - 2026-12-01 (version 0.3.3)

- **Scope:** branch `mobile-custody` from `main` (`bcb1aee`, 0.3.2 plus its notes): stories M3-FLOW-01, M3-FLOW-02 and
  M3-FLOW-03; ED-47. **No contract, schema, migration or API code change** (the API's `package.json` version only); the
  web is unchanged. App: the card's custody actions are real (the server's `allowed_actions`), the check-out, check-in
  and transfer sheet (MOB-04, MOB-05) with a done screen and Undo, photos (camera, gallery, downscale, native presigned
  PUT), the persisted retry queue with its banner and list (MOB-10), Home's Check out / Check in / Transfer through the
  scanner. New dependencies `expo-file-system` 58.0.15, `expo-image-picker` 58.0.10, `expo-image-manipulator` 58.0.16,
  `expo-network` 58.0.6 (all bundled in Expo Go SDK 58). Founder constraint unchanged: physical phones, Expo Go only.
- **"Exactly once", how it is built and how it was proven:**
  - Built: the action is written to the queue file before its request leaves; its body (photos resolved to attachment
    ids) is frozen and written before the first custody request; every retry sends the same body under the same
    `Idempotency-Key` and `If-Match`; only "no answer" (network failure, timeout, `409 idempotency-key-in-flight`,
    `429`/`502`-`504`) keeps it; one drain at a time, in order per asset. The API's idempotency interceptor replays a
    stored answer before the handler (and its `If-Match` check) runs, which is what lets the replay of an applied
    check-out answer `201` instead of `412` (read in `platform/idempotency.ts`, then proven live below).
  - Proven live (`src/integration/live-custody.test.ts`, both fetch variants, a chaos proxy between the "phone" and the
    API on port 40180): (1) the proxy forwards the check-out, the API answers `201`, the proxy kills the phone's
    connection: the phone queues it; on the drain the API answers `201` with `Idempotent-Replayed: true`; **one custody
    period, one `checked_out` event**; (2) the drain's request reaches the API and is committed, the proxy holds the
    answer, the "app" is killed (its storage drops every later write), a new queue opened from the saved file finds the
    action, sends it again, gets the replayed answer: **still one period, one event**; (3) the access token runs out
    while an action waits: the drain refreshes it (the refresh token rotates, same session) and sends once; (4) the
    phone is signed out on the web's Security page while an action waits: the drain's `401 device-signed-out` signs the
    phone out and the queue file is deleted, nothing reaches the API. Unit tests cover the same rules without a server
    (written before sending, same key and body on every retry, kill and resume from storage, order per asset with a
    failed earlier action blocking only its asset, a drain stopping at the first "no answer", 4xx never queued, wipe,
    another sign-in's queue never sent).
- **Security and privacy checked by tests:** every call under the phone's bearer token (no new route, so the route and
  scope replay of B.41 cover them unchanged); a **viewer** is refused (`403`) and nothing is queued; a technician
  **limited to one site** gets `404` for an asset outside it (indistinguishable from missing, not queued) and checks out
  one inside it; `412` (a stale ETag after the asset was checked out on the web) and `409 asset-already-checked-out`
  are refused, explained, never queued. The queue file holds no token or secret (unit test on its text), belongs to
  `<server> <sign-in session id>` and is wiped on sign-out, on a sign-in ended by the server, and with "Use another
  server" (provider test with the session over the fake sign-in server; live revocation case).
- **Result** on the final code (stack `atcust`: compose project `atcust`, API image `atcust-api:0.3.3` built from the
  branch, `docker-compose.yml` + `docker/compose.ci.yml`, empty volumes, demo seed, ports 40000-40999 (API 40000,
  Postgres 40433, PgBouncer 40632, MinIO 40900/40901, Mailpit 40025/40825, ClamAV 40310), git-ignored `.env` with
  `S3_PUBLIC_ENDPOINT=http://127.0.0.1:40900` and `SESSION_COOKIE_SECURE=false`; the founder's `assettracker` stack, its
  ports and Metro on 8081 untouched; Metro not started):
  - `pnpm install --frozen-lockfile` clean (lockfile: the four Expo modules only); `pnpm format:check` clean; `pnpm turbo
    run lint typecheck test build --force` **24/24 tasks** (unit: api 690, web 933, mobile 194, api-client 15, ui-tokens
    15, schemas 19); the contract is untouched (`openapi.yaml`, `gen.mjs`, API.md not changed).
  - **Mobile**: typecheck and lint clean; unit **194/194** (17 suites; new: `custody.test.ts` (dates and the
    organisation's default, chips, validation, request bodies, every refusal's words, photo refusals, transient
    answers, Undo's words), `custody-api.test.ts` (key and `If-Match` headers, ETag and replay, the timeout as a network
    failure even when `fetch` ignores the abort, the photo pipeline's create key, PUT, complete key, each failure kind,
    the people search), `outbox.test.ts` (26 cases), `outbox-context.test.tsx` (drain on reconnect, wipe on revocation
    and sign-out), `photos.test.ts` (1600 px, JPEG 0.8, kept in the queue folder), `custody-screens.test.tsx` (17: the
    check-out with the default date, validation, person search, key and `If-Match`, done, Undo with the new ETag, Recent;
    409 reloaded with the holder and not queued; 412 reloaded and resent with a new key and the new ETag; no answer:
    "Saved, will retry" and the same key on Retry now; a photo taken, downscaled, uploaded and linked; a photo offline
    waiting with the action; check-in Damaged with the repair hint, status and kept location; check-in elsewhere;
    transfer; a viewer; the banner's states; the queue list with Discard; Home's active actions; light and dark tokens;
    labels, 44 pt and font scaling); the 0.3.2 card and home tests updated for active actions); `check:react` one copy
    each of react 19.3.0, react-native 0.88.1, react-dom 19.3.0; `check:expo-go` all 23 dependencies bundled in Expo Go
    SDK 58 or plain JavaScript; `npx expo install --check` "Dependencies are up to date"; `expo-doctor` 20/20; `expo
    export` for Android and iOS (3.5 MB Hermes bundles each).
  - **The app against the live API** (`test:live`, `MOBILE_IT_SERVER=http://127.0.0.1:40000`, Mailpit for the
    invitations; the files now run one after the other): **51 passed, 2 skipped** (the two real 15-minute expiry cases,
    by design): `live-custody.test.ts` **18/18** (9 cases x Node's fetch and the Expo-like fetch: check-out, transfer,
    check-in with condition and location, Undo of the check-in; viewer; location-limited technician; 412 and 409; the
    four chaos cases above; a check-in with a photo taken offline: on reconnect the photo is created, PUT to MinIO by
    its presigned URL with exactly the API's headers and the file's bytes, completed, linked as
    `checkin_attachment_ids`, and ClamAV answers clean), then 3 more runs of that file 18/18 each;
    `live-app.test.tsx` 1/1 (the real expo-router app, both fetches, now also Home > **Check out** > scan > the sheet
    opens > a person found by search > **Check out** > **Checked out** > **Undo** > "is back as it was" > **Done** >
    the card read again with **Check out**); `live-scan.test.ts` 12/12; `live-api.test.ts` 20/20 (home actions now
    include Transfer). A first full run in parallel locked the demo owner (three files competing for its TOTP steps:
    five failures, `account-locked`), hence `--runInBand`; a first run of the new file had two assertion mistakes of
    the test itself (a category of another kind; the saved state of an entry being replayed) and the case list of the
    other variant was entered with the proxy still down (reset added).
  - **Not run, because nothing they cover changed:** API e2e direct and through PgBouncer and the isolation route replay
    (no API code, route or migration change; B.43 ran 863/863 both ways on this API code), web unit beyond the turbo
    run, web mock and real-stack e2e (the web is unchanged except its `package.json` version).
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **What the off-device tests cannot show (the founder's [0.3.3 checklist](acceptance/m3-checklist.md#033-checklist-check-out-check-in-transfer)):**
  the native upload of a photo from the phone (NSURLSession / OkHttp streaming the file; here Node's fetch sends the
  same method, headers and bytes), the iOS background session while the app is in the background, the phone's camera
  and gallery and the manipulator's real output, airplane mode and the expo-network events, how the sheets look in
  light and dark, with large text and with TalkBack / VoiceOver.
- **Open:** the device e2e of M3-FLOW-01 (Maestro or Detox) needs a development build (M3-MOB-02); repair photos with
  M3-FLOW-05 (0.3.4).
- **Founder's phone run of the 0.3.3 checklist (2026-12-02):** steps 1-19 OK ("more or less"; issues to be reported
  later); the airplane-mode check-in was queued and sent.

### B.45 Check-out and check-in photos visible on the web - 2026-12-02 (no version; listed under 0.3.4)

- **Scope:** branch `custody-photos` from `main` (`6d2b14d`, 0.3.3). Founder report: a check-out made on the phone with
  a photo showed "1 photo" in the asset's History, but the photo could not be seen anywhere in the web. Cause (by
  design of the contract): the photos of a check-out, check-in or transfer are uploaded against the asset and the
  custody action re-links them to the assignment (`entity_type=assignment`); the asset's Attachments tab lists only
  `entity_type=asset`, and the History item only counted `payload.attachment_ids`. The same held for photos taken in
  the web dialog. **No contract, schema, migration or API code change**; no version bump, no tag.
- **What was built (web only):**
  - **History** (asset page, and the person page's timeline through the same `HistoryEventItem`): under every event
    whose payload has `attachment_ids` a grid of 64 px thumbnails (lazy images), each opening the photo at full size
    in the asset photo's dialog of ED-46 (now the shared `PhotoDialog`) with **Open the original in a new tab**. A
    photo being scanned shows **Being checked**, an infected one **Rejected**, a scan error **Not scanned**, one that
    is no longer listed (deleted, purged) **Photo removed**. The "N photos" line stays.
  - **Attachments tab**: below the asset's own files, a section **Check-out and check-in photos** listing every photo
    of the asset's check-outs, check-ins and transfers, newest first: thumbnail, file name, the event ("Check-out to
    A. Chen", "Check-in from …", "Transfer to …"), date and who. Read-only (no delete there); the API's rule is
    unchanged: `DELETE /v1/attachments/{id}` with `attachment:write` works on any owner, as before.
  - **How it is read without N+1:** the event names its owner (`payload.assignment_id` for check-out and check-in,
    `payload.to_assignment_id` for a transfer, `payload.repair_id` for a repair event), so one
    `GET /v1/attachments?entity_type=assignment&entity_id=…` per assignment (both signed URLs ride along) serves all of
    its photos; the check-out and the check-in of one period share that read, and so does the Attachments section
    (TanStack Query key `['attachments', type, id]`, the Attachments panel's own key). The section reads the asset's
    custody History (`event_type=checked_out,checked_in,transferred`, 100 a page, **Load more**). A pending photo is
    polled every 2.5 s; the signed URLs (120 s by default) are read again before a photo opens if older than 60 s. An
    event that names no owner falls back to `GET /v1/attachments/{id}` per photo. After a web check-out, check-in or
    transfer the `attachments` queries are refreshed too, so the photo leaves the asset's file list at once.
  - **Decision:** no API filter was added: the History event data plus the existing list endpoint suffice (one request
    per custody period with photos). No ED entry.
  - **Permissions:** the same as the existing Attachments tab: thumbnails and the section need `attachment:read` (a
    Viewer has it); the list endpoint checks the owner's location scope (an assignment by its asset), so a site-limited
    user sees the photos of assets inside their locations; the History of an asset outside them is a `404`.
  - **Mock API parity** (`apps/web/src/mocks`): the seeded past custody period has a check-out photo, a check-in photo
    and a deleted one; `GET /v1/attachments` leaves archived files out and follows the location scope (assets, people,
    assignments by their asset) like the API; an asset's history outside the scope is a `404`.
- **Result** (stack `atcph`: compose project `atcph`, API image built from the branch, `docker-compose.yml` +
  `docker/compose.ci.yml`, empty volumes, demo seed, ports 41000-41999, an ignored `.env`; the founder's
  `assettracker` stack, its ports and Metro on 8081 untouched):
  - `pnpm install --frozen-lockfile` clean; `pnpm format:check` clean; `pnpm turbo run lint typecheck test build
    --force` **24/24 tasks** (unit: api 690, web 942 (+9 in `custody-photos.test.tsx`: owners and labels, thumbnails
    and the full-size dialog with axe, removed, rejected, a Viewer, the section newest first and read-only with axe,
    empty, a site-limited user inside and outside the scope), mobile 194, api-client 15, ui-tokens 15, schemas 19);
    api-client `generate:check` up to date.
  - **Web mock e2e** (mock export rebuilt, Chrome): **849/849** (new `custody-photos.spec.ts` 8: History thumbnails
    and the dialog, the section, a web check-out with a photo appearing in both, 375 px without horizontal scroll, axe
    light and dark for History with photos plus the open photo, and for the Attachments section; the file also passed
    three times in a row, 24/24).
  - **Web real-stack e2e** (Chrome, production export on 41174 with `/v1` proxied to the stack): new
    `custody-photos.spec.ts` **5/5** (photos uploaded against the asset like the web dialog and the phone, PUT to
    MinIO, ClamAV clean, then check-out and check-in with `attachment_ids`; the photo moves to the assignment; the
    History thumbnail is a signed URL that loads, the full-size image loads, the original downloads as a PNG; the
    Attachments section lists both newest first and not among the asset's files; the person's History shows them; a
    deleted photo reads "Photo removed"). Full suite: a first run was **90/91**: `import-wizard.spec.ts` counted 5
    tag errors instead of 4 because the new spec's asset (first category, Chromebook) took a `CHR-` tag the import
    fixture expects free; the spec now uses another category, and the full suite on a fresh stack passed **91/91**
    (8.2 min).
  - **Not run, because nothing they cover changed:** API e2e direct and through PgBouncer, route and scope replay,
    `gen.mjs`, `gen-api-md --check`, Redocly (no API code, route, contract or migration change).
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **Screenshots:** History with photos, the open photo and the Attachments section, light and dark (mock data).
- **Open:** the phone's asset card does not show custody photos yet (0.3.4).

### B.46 Release 0.3.4: loans, repairs and quick-create on the phone - 2026-12-02 (version 0.3.4)

- **Scope:** branch `mobile-loans-repairs` from `main` (`6d2b14d`, 0.3.3), rebased on `main` (`e63bf67`: B.45 and the Cloud-first re-plan, docs only). Stories
  M3-FLOW-04 (loaner quick flows), M3-FLOW-05 (repair log), M3-FLOW-06 (quick-create from a scan) and the repair photos
  of M3-FLOW-02; ED-49, ED-50. **No contract, schema, migration or API code change** (the seven `package.json` versions
  and `app.json` only); the web is unchanged by this branch. Expo Go only: no new module.
- **What was built (app only):**
  - **One queue for every write** (`lib/actions.ts`): the retry queue of ED-47 now also carries `loan` (quick-checkout
    with one code), `loan-next`, `return` (one code), `repair`, `repair-close` (with `If-Match`) and `create`, each one
    request with the `Idempotency-Key` made when the action was taken. The same guarantees as B.44 (written before
    sending, frozen body, same key and body on every retry, only "no answer" kept, refusals never queued, order per
    asset). A device's refusal inside a `200` bulk answer is the action's refusal (one code per request), so a refused
    loan from the queue is **failed** with the desk's words, not "sent".
  - **Loaner pool** (MOB-07): the pools with the server's counts; quick check-out (borrower by badge scan through
    `GET /v1/people?q=` and the desk's exact-match rule, or by search; due date from the pool's effective length with
    chips and the desk's checks; devices scanned one after another, each looked up first so In repair / Broken /
    Retired are refused naming the status before any request, then lent at once); lend next available; bulk check-in;
    open loans with Overdue badges and Check in. The **scanner strip** (`ui/ScanStrip.tsx`) reads one label at a time
    with the 2 s repeat window.
  - **Repair log** (MOB-08): log (date, what happened, cost in `base_currency` as integer minor units, the in-repair
    status, photos uploaded against the asset and moved to the repair by the create) and close (with the repair's
    ETag, final cost, status after); a checked-out asset is refused as on the web (no forced check-in) and the
    check-in's done screen offers **Log a repair** after Poor or Damaged. The card lists repairs (`repair:read`) and
    shows the last check-out and check-in photos (clean only).
  - **Quick-create** (MOB-09): **Create asset** only for `asset:create`; the code's shape decides tag / serial / neither
    (ED-50); an Asset Tracker label (QR URL, 32-hex label code) is never adopted; the photo is uploaded after the
    create, scanned clean and set with the asset's ETag (ED-46).
- **Security and privacy checked by tests:** every call under the phone's bearer token over existing routes (no new
  route: the route and scope replay of B.41 and B.43 cover them unchanged); a **viewer** is refused a loan and a repair
  (`403`), nothing queued; a **technician** is refused a create (`403`) and the scanner offers no Create to them (unit
  and app walk); a technician **limited to one site** does not see a pool outside it, a device outside it reads "No
  device matches" (never queued), a device inside it is lent; quick-create decides from the code's text only, so "not
  found" still reveals nothing (ED-45); a stale repair ETag is refused (`412`), never queued; the queue file still holds
  no token (unchanged format, new kinds only).
- **Result** (stack `atloan`: compose project `atloan`, API image `atloan-api:0.3.4` built from the branch,
  `docker-compose.yml` + `docker/compose.ci.yml`, empty volumes, demo seed, ports 42000-42999 (API 42000, Postgres
  42433, PgBouncer 42632, MinIO 42900/42901, Mailpit 42025/42825, ClamAV 42310, chaos proxy 42180), git-ignored `.env`
  with `S3_PUBLIC_ENDPOINT=http://127.0.0.1:42900` and `SESSION_COOKIE_SECURE=false`; the founder's `assettracker`
  stack, its ports and Metro on 8081 untouched; the parallel branch's 41000s untouched; Metro not started):
  - `pnpm install --frozen-lockfile` clean (lockfile unchanged); `pnpm format:check` clean; `pnpm turbo run lint
    typecheck test build --force` **24/24 tasks** (unit: api 690, web 942, mobile 252, api-client 15, ui-tokens 15, schemas 19); the contract is untouched (`openapi.yaml`,
    `gen.mjs`, API.md not changed).
  - **Mobile**: typecheck and lint clean; unit **252/252** (25 suites; new: `loans.test.ts` (due dates and chips, the
    desk's refusal words, badge matching, statuses that cannot be lent), `repairs.test.ts` (money parsing, both forms'
    rules and bodies, refusals), `quick-create.test.ts` (labels never adopted, tag / serial / neither, the form),
    `actions.test.ts` (paths, keys, `If-Match`, a refused bulk item as the refusal, a loan kept with no answer and sent
    with the same key and body, a refused return failed from the queue with the desk's words), `loan-screens.test.tsx`
    (10: pools and counts; borrower by badge scan; three devices lent with one key each; In repair refused without a
    request, not in the pool, the limit, unknown; the pool's date limit; no answer saved and sent once; next available;
    overdue list and Check in; bulk check-in with lateness; typed codes without camera permission),
    `repair-screens.test.tsx` (11: log with cost, status, photo linked; checked-out refused; queued; a 422 under a new
    key; close with the ETag and the repair's currency; offline close; the card's repairs, Close for managers only,
    none without `repair:read`; custody photos clean only; "check it in first"), `create-screens.test.tsx` (8: Create
    asset only with `asset:create`, never for a QR label; the tag, category, model, location and photo, then the
    PATCH with the ETag and the card; serial suggested; a taken tag with a new key; queued offline)); the 0.3.3 card,
    custody and Home tests updated; `check:react` one copy each of react 19.3.0, react-native 0.88.1, react-dom
    19.3.0; `check:expo-go` all 23 dependencies bundled in Expo Go SDK 58 or plain JavaScript; `npx expo install
    --check` "Dependencies are up to date"; `expo-doctor` 20/20; `expo export` for Android and iOS (Hermes bundles 3.6 MB Android, 3.7 MB iOS).
  - **The app against the live API** (`test:live`, `MOBILE_IT_SERVER=http://127.0.0.1:42000`, Mailpit for the
    invitations, `MOBILE_IT_PROXY_PORT=42180`, the files one after the other): **73 passed, 2 skipped** (the two real
    15-minute expiry cases, by design): `live-loans.test.ts` **22/22** (11 cases x Node's fetch and the Expo-like fetch:
    three devices lent to a person found by badge, scanned by label code, tag and QR URL, with In repair, not a member,
    the borrower's limit and an unknown code refused in the desk's words, the pool's counts; bulk return to the pool's
    home and a second return refused; an overdue loan (due yesterday, accepted by the API) with its badge and "1 day
    late" on return; lend next available; **CHAOS: the proxy forwards the quick-checkout, the API answers, the phone's
    connection is killed: the loan is queued, the drain's replay is answered from the idempotency record, one custody
    period and one `checked_out` event**; viewer refused a loan and a repair, technician refused a create; a
    site-limited technician; a repair logged with a photo (moved to the repair) and a cost, In repair, listed, closed
    with its ETag back to ready, the stale ETag refused; a checked-out asset refused a repair; an unknown Code128 tag
    created by the asset manager, its photo uploaded, scanned clean by ClamAV and set, a second create with the same
    tag "This tag is taken"; the card's check-out photo once clean), then that file **3 more runs 22/22 each**;
    `live-custody.test.ts` 18/18 (unchanged cases over the shared chaos kit `live-kit.ts`); `live-app.test.tsx` 1/1
    (the real expo-router app, both fetches, now also Home > **Loaner pool** > the pool > a borrower by search > a
    device scanned > "lent to" > **Bulk check-in** > the same device by its QR URL > "returned." > Home > **Repairs** >
    scan > **Log a repair** with a cost > **Repair logged** > the card lists the repair; and no **Create asset** for the
    technician); `live-scan.test.ts` 12/12; `live-api.test.ts` 20/20. Two fixes during the runs: the custody file looked
    for its second phone by the old device name (the shared kit names devices per file), and the pools list read only
    50 pools, so with the test runs' pools the walk's pool was cut off: it now reads 200 (the API's page size).
  - **Not run, because nothing they cover changed:** API e2e direct and through PgBouncer and the isolation route
    replay (no API code, route or migration change; B.43 ran 863/863 both ways on this API code), web mock and
    real-stack e2e (no web change on this branch; B.45 ran them on the web of `main`).
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **What the off-device tests cannot show (the founder's [0.3.4 checklist](acceptance/m3-checklist.md#034-checklist-loans-repairs-quick-create)):**
  the camera reading badges and labels one after another in the strip (the 2 s window in the hand), the phone's camera
  and gallery for repair and new-asset photos and the native upload, airplane mode and the expo-network events during a
  loan, how the pools, the desk, the repair and create sheets look in light and dark, with large text and with TalkBack /
  VoiceOver.
- **Open:** extending a loan and a forced check-in for a repair stay web-only (not asked for the phone); a quick-created
  asset queued offline is created without its photo; the device e2e (Maestro or Detox) needs a development build
  (M3-MOB-02).

---

### B.47 A picture picked in the asset form but never saved is deleted - 2026-12-02 (no version; listed under 0.3.5)

- **Scope:** branch `photo-orphans` from `main` (`8ed09cf`), rebased on `main` (`c44ec3a`, 0.3.4). Founder report
  (confirmed in the founder's database): picking a picture in the asset edit form's **Photo** field uploads it at once
  (ED-46); leaving without **Save** (Cancel, another page, closing the tab), or picking another picture first, left the
  upload as an ordinary `entity_type=asset`, `kind=photo` attachment (listed on the Attachments tab) and in the store:
  two copies of `batman-profile.jpg`. The old code deleted a dropped pick only once its scan had finished. Decision
  ED-48 (ED-46 amendment note, ADR 0006 amendment). No version bump, no tag.
- **What was built:**
  - **Marker** (migration **0220**): `app.attachment.pending_picture boolean not null default false`, CHECK
    `attachment_pending_picture_owner` (only a `photo` of an `asset` or `asset_model`), partial index
    `attachment_pending_picture_idx (tenant_id, created_at) WHERE pending_picture AND archived_at IS NULL`. Contract:
    optional `purpose: "picture"` on `POST /v1/attachments` (`422` at `/purpose`, code `invalid`, for anything but a
    photo of an asset or model), through `gen.mjs`; `openapi.yaml`, the generated client and `API.md` (unchanged:
    body fields are not listed there) checked. The mark is cleared, in the same transaction, when the file becomes the
    asset's or model's `image_attachment_id` (`claimPicture`, `registry/picture.ts`; a PATCH refused for another reason
    rolls it back) and when `linkToOwner` re-points the file (custody photos).
  - **Sweep** (`attachment.sweep`, per tenant, in the tenant's transaction, payload `{ tenantId }` unchanged): marked live
    rows older than `FILES_PENDING_PICTURE_MAX_AGE_SECONDS` (default 86400; `docker-compose.yml` passes it through) that
    are no asset's or model's picture are archived (`UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)`, explicit
    tenant filter on top of RLS), audited `attachment.archived` (actor `system`, reason `picture-not-saved`) and their
    `attachment.purge` (ED-43) is queued; the same run's unpurged-rows step skips them (no duplicate job).
  - **Web**: `useUnsavedPictures` (owned by the asset form, handed to the Photo field) records every attachment row the
    field creates; replacing or removing a pick deletes them at once; cancelling an upload in the list deletes it; Save
    keeps the saved one and deletes any other; unmount (Cancel, a link, Back) and `pagehide` (closing or reloading the
    tab) delete what is left with `keepalive` DELETEs through the typed client (cookie plus the in-memory CSRF header;
    `sendBeacon` cannot send that header). The new-asset form uploads with `purpose: picture` too and deletes the upload
    when setting it fails. Mock API parity (`purpose` accepted and checked).
  - **Not changed**: a replaced or removed **saved** photo stays under Attachments (ED-46; no strong reason found to
    change it). Model pictures: same API rule, but Settings > Models has no picture field, so nothing in the web. Rows
    from before 0220 are unmarked and never deleted automatically: the founder's two copies are to be deleted on the
    asset's Attachments tab.
- **Result** (stack `atorph`: compose project `atorph`, API image built from the branch, `docker-compose.yml` +
  `docker/compose.ci.yml`, an ignored `.env` with ports 43000-43999 and `FILES_PENDING_PICTURE_MAX_AGE_SECONDS=120`;
  the founder's `assettracker` stack, its ports and Metro on 8081, and the 0.3.4 agent's 42000s untouched):
  - `pnpm install --frozen-lockfile` clean; `pnpm format:check` clean; `pnpm turbo run lint typecheck test build
    --force` **24/24 tasks** (unit: api 690, web 946 (+4 in `asset-photo.test.tsx`: a pick sent as `purpose: picture`
    and deleted when the form unmounts, deleted on `pagehide` with keepalive, replaced then saved leaves only the saved
    one, a new asset's photo that could not be set is deleted), mobile 194, api-client 15, ui-tokens 15, schemas 19).
  - Migrations applied twice (second a no-op); `db:pull` reproduces the committed `schema.prisma`; `schema:lint` 0
    violations, role audit OK; `gen.mjs` output identical to the committed `openapi.yaml`, `gen-api-md --check` up to
    date, api-client `generate:check` up to date, Redocly 2.79.0 valid.
  - **API e2e** (Postgres 18, MinIO and ClamAV of the stack, no app containers running): **877/877 direct** and
    **877/877 through PgBouncer** (with the `app_one` negative control), 0 skipped (`assert-no-skips`); a first direct
    run had 1 failure, the live contract check, because the local `openapi.generated.json` bundle predated the
    contract change (rebundled, the file passed, then the full rerun 877/877). New `test/files/pending-picture.e2e.test.ts`
    **14** (7 cases, local storage and MinIO): the mark and its 422s (document, default kind, a person's photo, an
    import file, an unknown purpose) and the CHECK; Cancel deletes (row archived, object and thumbnail gone, not
    listed); a pick replaced before saving deleted, the saved one unmarked, a later replaced SAVED photo kept by the
    sweep; a PATCH refused for another reason keeps the mark; a model picture clears it; a marked photo linked by a
    check-out loses it; the sweep takes only the old unsaved pick (not a younger one, an Attachments-tab file, a custody
    photo, an import file, or a marked file that is the picture), audits it as `system`, queues one purge, and the next
    sweep has nothing; cross-tenant: B's sweep never touches A's pick, B cannot delete it or set it as B's picture, a
    purge job with B's tenant for A's row deletes nothing, A's own sweep then takes it. Job payloads linted by the
    suite's queue; route and scope replay and the isolation suites pass unchanged.
  - **Web mock e2e** (Chrome, mock export rebuilt): **852/852** (new in `asset-photo.spec.ts` 3: Cancel, replace before
    Save, Remove; a first full run was 851/852 with an axe timeout on the users screen while the stack was starting, the
    file passed on rerun and the full rerun was 852/852).
  - **Web real-stack e2e** (Chrome, production export on 43174, `/v1` proxied to the stack): new `photo-orphans.spec.ts`
    **4/4** with `E2E_PICTURE_SWEEP_SECONDS=120`: pick (MinIO, ClamAV clean), Cancel: gone from the Attachments tab, `404`
    by id, its signed MinIO URL and thumbnail URL no longer answer; pick, pick another, Save: only the saved one, marked
    **Asset photo**, the first one's object gone; a tab closed with an unsaved pick: deleted (keepalive DELETE); the
    sweep deleted a pending picture made through the API without the browser and left an ordinary file of the same age
    (5.3 min, one scheduler period). In the database afterwards: the four picks archived and purged, the saved picture
    and the Attachments-tab file live and unmarked, one `attachment.archived` audit row by `system` with reason
    `picture-not-saved`. Full suite on a fresh stack: **94/94** (+1 skipped: the sweep case, which needs the short age).
  - **After the rebase on `c44ec3a`**: web unit 946/946; API e2e `test/files`, `test/isolation` and the live contract
    through PgBouncer 207/207, and `pending-picture`, `purge`, `attachments` direct 115/115; real-stack
    `photo-orphans.spec.ts` + `asset-photo.spec.ts` with the sweep **9/9** (5.4 min).
  - The SQL harness `docs/engineering/tests/run_one.sh 18` against `schema.sql` reports PASS=17 FAIL=15 ERRORS=81 with
    and without this change (identical on `8ed09cf`): the harness is out of date with `schema.sql`, not touched here.
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **What the founder sees:** pick a picture in the asset's Edit form and press Cancel (or go elsewhere, or close the tab):
  the asset's Attachments tab no longer lists it. Pick one, then another, then Save: only the saved one is there, as the
  **Asset photo**. The two old copies of `batman-profile.jpg` stay until deleted by hand on the Attachments tab.
- **Open:** Settings > Models has no picture field (the API rule is in place for when it does).

- **Hosted run on `c21ef59` (0.3.4 push):** the Security workflow's gitleaks history scan flagged the fake
  `Idempotency-Key` value `key-12345678` in `apps/mobile/src/lib/actions.test.ts` (four lines) and in an earlier version
  of `apps/mobile/src/screens/custody-screens.test.tsx` (generic-api-key rule, a false positive). A narrow
  `.gitleaks.toml` entry (both paths, that value only) was added; the full history scan (672 commits) and a clean
  checkout's working tree then report no leaks. The same run's "Lint, typecheck, test, build" job failed in the mobile
  unit tests with only "exited (1)" visible without a login; the 252 tests pass locally in UTC with `CI=true`, in the
  full `turbo run lint typecheck test build --force` (24/24), and in a clean Linux `node:24` container with 4 CPUs.
  The mobile jest config now adds the `github-actions` reporter on GitHub so the next failure names the test.
- **Founder report, tabs:** a keyboard focus ring on a tab showed as two vertical lines (the tab list's sideways
  overflow clipped the outside ring). The ring is now drawn inside the tab (`-outline-offset-2`); checked in Chrome
  with a keyboard-focused tab (complete ring); UI unit tests 20/20.
- **Founder follow-up, tabs:** the complete ring still showed after a mouse click (Radix focuses the tab itself, which
  Chrome treats as keyboard focus right after a keyboard action). A tab now records a pointer press
  (`data-pointer`, cleared on a key press or blur) and draws no ring for it; checked in Chrome: a click right after a
  key press shows no ring, an arrow key shows the ring; web unit tests of the UI components and the asset pages 97/97.

---

### B.48 Release 0.3.5: stocktake - 2026-12-02 (version 0.3.5)

- **Scope:** branch `stocktake` from `main` (`c21ef59`, 0.3.4 plus the picture clean-up of B.47), rebased on `main`
  (`8b746f3`: the tab focus ring and two CI fixes, B.47 notes). Stories M3-STK-01 (backend), M3-STK-02 (phone) and
  M3-STK-03 (web), the founder decision of 2026-12-01 (who may run a stocktake); ED-51, ED-52, ED-53. Migration **0230**;
  contract change (tag **Stocktakes**); the app still runs in Expo Go (no new module). Versions 0.3.5 (seven
  `package.json`, `app.json`), tag `v0.3.5`.
- **What was built:**
  - **Data** (migration 0230): `app.stocktake` (status open, in_progress, completed, cancelled; the place with or
    without its sublocations, the category, the saved view and the filters copied at the start; who started, completed
    or cancelled it) and `app.stocktake_item` (one row per expected asset, snapshotted at the start in one
    `INSERT ... SELECT`, and one per unexpected or unknown scan). Composite foreign keys, FORCE RLS through
    `apply_tenant_conventions`, CHECKs tying result, asset and time together. Counts are never stored (one indexed
    aggregate), so phones never contend for the session row. Partial unique indexes on (tenant, stocktake, asset) and
    (tenant, stocktake, code) make the second scan of anything a no-op. `export_job.resource` accepts
    `stocktake_items`. `schema.prisma` pulled; `schema.sql` and `data_model.md` updated (the "Planned M3" note replaced).
  - **Permissions:** `stocktake:read` and `stocktake:manage` for the Asset manager, the Technician and the Auditor (the
    Administrator holds `*`); the **Viewer holds neither** (decision recorded in ED-51: it does not even read
    stocktakes). Not org-only: a site-limited assignment grants them, inside its subtree. `app.provision_tenant`
    replaced from 0100; existing tenants updated in place (role seed e2e).
  - **API** (`src/stocktakes`): list, start, get, variance, items (filters `result`, `variance`, `misplaced`, `q`),
    scans (`Idempotency-Key` required), marks, complete (`Idempotency-Key` required), cancel. A scan of an expected
    asset is found; an asset the caller may see that is not expected is unexpected (with where it is registered);
    everything else is unknown with one answer. The session row is held `FOR SHARE` by counts and `FOR UPDATE` by
    complete and cancel. Completion turns the never-counted into missing and applies each resolution through the asset
    facade (mark lost; move to the counted place, or mark found there for a lost asset) in its own savepoint; a failing
    one is recorded on the item; marking lost or moving also needs `asset:update`, narrowed to that permission's scope
    (an Auditor completes with Ignore only). Variance CSV through the export job (`export:run` + `stocktake:read`).
  - **Found and fixed while testing:** the scan-resolve miss throttle opened a second database connection inside a
    keyed request; 44 parallel scans of two auditors exhausted the pool (every request holding one connection and
    waiting for another, 500 after 5 s). Scans now read and record the throttle inside their own transaction
    (`ThrottleService.blockedForIn` / `hitIn`).
  - **Phone** (ED-52): Home's **Stocktake** for `stocktake:manage`; the sessions, a new stocktake of a place or a saved
    filter, the counting screen of MOB-06 (progress, counters, the scanner strip with haptics per outcome, the Last line,
    the paged not-yet-counted list with Found / Missing, the unexpected sheet Move / Ignore / Flag), Finish with the
    variance and Submit or Keep open; reopened after Expo Go is killed; every write through the retry queue with its own
    key, the writes of one stocktake strictly in order (`inOrder`), so a Submit never overtakes a queued scan.
  - **Web** (ED-53): **Stocktakes** in the sidebar for `stocktake:read`; the list; New stocktake; the stocktake page of
    WEB-18 with live counts (5 s while visible and open), scan or type to confirm, counts as filter tabs, marks,
    per-item and bulk resolutions, Finish, Cancel, the completed resolutions, the variance CSV; Mark lost and Move off
    without `asset:update`. Mock API parity.
- **Security checked by tests:** route replay (tenant B against A's stocktakes, items, place, category and views: 404,
  refused, or lists without A's data; A's open stocktake keeps its ETag and counts) and the site-limited replay (another
  site's and a place-less stocktake 404 by cookie and by mobile bearer; out-of-site and place-less assets scan as
  unknown inside the user's own stocktake; a start with another site's place, without a place or with somebody else's
  private view refused) cover all 9 routes; the auto-discovered isolation checks give both tables a row of A and every
  new foreign key a referencing row; job payloads unchanged (no new job). The e2e `stocktakes.e2e.test.ts` (14): the
  snapshot rules, the classification (tag, label code, label URL, serial; another organisation's label code answers
  exactly like no asset), a replayed key, **two auditors scanning 22 codes at once: 22 rows, each counted once**, marks,
  misplaced, completion with history and audit, a failing resolution, roles, cancel and paging, saved view and
  category, a site-limited technician, another tenant, the CSV.
- **Result** (stack `atstk2`: compose project `atstk2`, API image `atstk2-api:0.3.5` built from the branch,
  `docker-compose.yml` + `docker/compose.ci.yml`, empty volumes and the demo seed for the final runs, git-ignored `.env`
  with ports 44000-44999 (API 44000, Postgres 44433, PgBouncer 44632, Mailpit 44025/44825, MinIO 44900/44901, ClamAV
  44310, chaos proxy 44180, mock e2e 44173, real e2e 44174), `S3_PUBLIC_ENDPOINT=http://127.0.0.1:44900`,
  `SESSION_COOKIE_SECURE=false`; the founder's `assettracker` stack, its ports and Metro on 8081 untouched; Metro not
  started):
  - `pnpm install --frozen-lockfile` clean; `pnpm format:check` clean; `pnpm turbo run lint typecheck test build --force`
    **24/24** after the rebase (unit: api 700, web 984, mobile 296, api-client 15, ui-tokens 15, schemas 19).
  - Contract: `gen.mjs` output identical to the committed `openapi.yaml` (156 paths, 224 operations), `gen-api-md
    --check` up to date, api-client `generate:check` up to date, Redocly 2.79.0 valid.
  - Database: migrations applied, a second run applies nothing; `schema:lint` 0 violations, role audit OK; `db:pull`
    reproduces the committed `schema.prisma`.
  - **API e2e** (Postgres 18 with MinIO, ClamAV and Mailpit of the stack): **892/892 direct** and **892/892 through
    PgBouncer** (with the `app_one` negative control), 0 skipped (`assert-no-skips`). A first direct run, made while the
    real-stack web suite ran against the same database, had 1 failure: the partition-rotation-versus-custody-writer test
    of B.27 (`schema-lint.e2e.test.ts`, a lock-timing test); the file passed alone (24/24) and the full direct rerun
    with nothing else running was 892/892.
  - **Performance** (`test/perf/stocktake-perf.e2e.test.ts`, PERF=1): a 2,000-asset start **101 ms** (budget 2 s),
    200 scans p50 19.9 ms, **p95 26.7 ms** (150 ms), the first page of 200 items 34 ms (300 ms), completion of 1,800
    missing with Ignore 1.0 s (3 s). The nightly summary prints it.
  - **Web**: unit 984; mock e2e (Chrome, mock export rebuilt) **898/898** (new `stocktakes.spec.ts` 6, new
    `a11y-stocktakes.spec.ts` 40: every stocktake screen in light and dark, the Auditor view, 375/768/1440 px; the
    dashboard spec's Stock link matched exactly now that Stocktakes sits next to it); real-stack e2e on the fresh stack
    **99 passed, 1 skipped** (the sweep case, by design) including the new `stocktake.spec.ts` 5 (a room started from
    the web, tags typed: two found, one from another room, an unknown code, one again; one marked missing; finished
    with mark lost and move; counts, resolutions and both assets' history agree; the variance CSV).
  - **Mobile**: unit **296** (30 suites; new stocktake rules, calls, memory, context and 19 screen tests including 200
    scans without an item refetch); `check:react` one copy each of react 19.3.0, react-native 0.88.1, react-dom 19.3.0;
    `check:expo-go` all dependencies bundled in Expo Go SDK 58; `npx expo install --check` up to date; `expo-doctor`
    20/20; `expo export` Android and iOS (Hermes 3.7 MB each). **`test:live`** against the final image (both fetch
    variants, in band): **85 passed, 2 skipped** (the two real 15-minute expiry cases), `live-stocktake.test.ts` 12/12:
    a room started and scanned (found, again, unexpected, unknown), marks, completion with mark lost and move and a
    closed stocktake refused without queueing; **CHAOS: the proxy forwards a scan, the API applies it, the phone's
    connection is killed: queued, a later scan waits behind it, the drain resends the same key, one found, counts not
    doubled**; two phones on the same session (5 finds, 5 duplicates); an Auditor refused mark lost and move (403, not
    queued) and completing with Ignore; a Viewer refused; a site-limited technician; `live-app.test.tsx` walks Home >
    Stocktake > New > a room > Start > scan > the app killed and reopened in the session > Finish > Submit.
  - The API, web and mobile e2e runs above were made on the branch before its rebase on `8b746f3`; the rebase brings
    only the tab focus ring (`components/ui/tabs.tsx`, verified on `main`, B.47 notes) and two CI settings, and after
    it the full turbo run (unit tests of every package, lint, typecheck, builds) passed again, 24/24. The first turbo
    run after the rebase had 1 failed web unit test out of 984 under the run's parallel load (which one was not
    captured: only the summary lines were kept); `vitest run` of the web app twice in a row (984/984 each) and the
    turbo rerun (24/24, web 984/984) passed.
  - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **What only the phone can confirm** (the founder's [0.3.5 checklist](acceptance/m3-checklist.md#035-checklist-stocktake)):
  the camera's read rate while scanning continuously and the 2 s repeat window, the haptics per outcome, the unexpected
  sheet over the camera with TalkBack and VoiceOver, scrolling long lists at large text, airplane mode mid-session with
  the real network events, and reopening after Expo Go is actually killed.
- **Note (2026-12-02, folded into 0.3.5 before the push): checked-out assets found during a stocktake** (ED-54,
  migration 0231; branch `stocktake-checkedout` from `main` `0b628f5`).
  - **Founder report**, confirmed in the founder's database: a stocktake of "Lab 1 and below" ("Test", still open) had
    14 scanned assets **Unexpected** although they are registered in Lab 1; the phone's sheet said "MOB00019 is
    registered in Lab 1" and offered **Move to Lab 1**.
  - **Cause**: those assets are checked out to people (MOB00019 to Julie Dahl, LAP00005 to David Nilsen; status
    Deployed, location still Lab 1). The snapshot leaves assets checked out to a person or an asset out of the expected
    set (ED-51), so their scans became plain unexpected items, and the clients offered a Move to "where it was counted",
    which was where they were already registered. Nothing guarded a Move to the same place.
  - **Fix**: an unexpected item now says why (`unexpected_reason`): `checked_out` (an open custody period; `checked_out`
    names the holder, the due date, overdue), `in_place` (registered at the counted place or below it) or `elsewhere`.
    It is read from the asset when the item is read, not stored, so the founder's 14 existing rows read correctly after
    the update without scanning again (tested with a row inserted exactly as 0.3.5 wrote it). Move is refused by the API
    (`422`) and not offered by the phone or the web for `checked_out` and `in_place` items; the "move the unexpected"
    default moves only `elsewhere` ones. New resolution **Check in here** (`check_in`): a real check-in through the
    custody service at the counted place (no condition, the default status, note with the stocktake's name, history
    `checked_in`, audit `asset.checked_in`), needing `asset:checkin` inside its scope (`403` otherwise; an Auditor sees
    it disabled with the reason). **Flag for review** is stored on the server (`flagged_at` / `flagged_by`,
    `POST .../items/{item_id}/flag`), set and cleared from the phone (through the retry queue, in order) or the web
    (**Flag** / **Unflag**, **Flagged** tab): this closes the open point "Flag lives on the phone only". Counts
    `checked_out`, `flagged`, `needs_attention`; filters `checked_out`, `flagged`; the CSV adds holder, due date, flag.
    Phone: "MOB00019 is checked out to Julie Dahl, but it was found here." with the due date or **Overdue** and **Check
    in here** / **Ignore** / **Flag for review** / **Open the asset** / **Decide later**; the decisions file is version
    2 (version 1 still loads; a remembered Move that may no longer be made is dropped). Web: tab **Checked out, found
    here** (counted under Needs attention), the holder on the row, **Check in here** / **Ignore** per item and in bulk.
  - **Contract**: `flagStocktakeItem` (Stocktakes now 10 operations; 157 paths, 225 operations), the new item and count
    fields, `StocktakeItemFlag`, resolution `check_in`, `resolutions.checked_in`; `gen.mjs` output identical to the
    committed `openapi.yaml`, `gen-api-md --check` and api-client `generate:check` up to date, Redocly 2.79.0 valid.
    Migration 0231 is new because 0230 had already been applied on the founder's stack; `db:pull` reproduces the
    committed `schema.prisma` (two lines for `flagged_by`), `schema:lint` 0 violations, role audit OK.
  - **Tests** (stack `atstk3`: compose project `atstk3`, image `atstk3-api:0.3.5` built from `22f0480`,
    `docker-compose.yml` + `docker/compose.ci.yml`, git-ignored `.env` with ports 45000-45999: API 45000, Postgres
    45433, PgBouncer 45632, Mailpit 45025/45825, MinIO 45900/45901, ClamAV 45310, chaos proxy 45180, mock e2e 45173,
    real e2e 45174; the founder's `assettracker` stack, its ports and Metro on 8081 untouched; Metro not started):
    - `pnpm install --frozen-lockfile` clean; `pnpm format:check` clean; `pnpm turbo run lint typecheck test build
      --force` **24/24** (unit: api 700, web 998, mobile 306, api-client 15, ui-tokens 15, schemas 19).
    - **API e2e 899/899 direct and 899/899 through PgBouncer** (with the `app_one` control), 0 skipped. New
      `stocktakes-checked-out.e2e.test.ts` (7): a checked-out asset registered in the counted place scans as
      `checked_out` with holder, due date and overdue, counted once, listed by `checked_out=true`; never a Move to the
      place it is registered at (explicit `422`, the default moves only the asset from elsewhere); **Check in here
      through the custody service, exactly once** (a person and another asset as holders; the same key replays the
      stored answer, one `checked_in` history row and one `asset.checked_in` audit row each, the assignment closed at
      the room without a condition, `resolutions.checked_in: 2`); an Auditor refused `check_in` (`403`) and completing
      with Ignore; a row written as before the fix reads `elsewhere`, then `checked_out` once the asset is checked
      out, and is checked in; Flag set, kept with the first flagger, counted in the variance once, listed, cleared, and
      refused for a Viewer, another organisation, an unknown item, a bad body and a completed stocktake; a site-limited
      technician cannot flag or check in outside the site. The route replay (tenant B) and the site-limited replay
      cover the new route and `check_in`; the auto-discovered foreign-key probe covers `flagged_by` (a flagged fixture
      item). The stocktake performance budget (`PERF=1`) passed with the new joins.
    - **Web**: unit 998; mock e2e (Chrome, mock export rebuilt) ****910/910**** (new: 3 in `stocktakes.spec.ts`:
      the checked-out row with the holder and Overdue, no Move, Check in here to "Checked in here"; Flag set and
      cleared and the Flagged tab; the Auditor's disabled Check in here with its reason; 6 axe cases in light and dark,
      the checked-out scenario added to the 375/768/1440 layout checks); real-stack e2e on a fresh stack **102 passed,
      1 skipped** (the sweep case, by design), with 3 new in `stocktake.spec.ts` (an asset of a new room checked out to a
      person and typed on the page reads "Checked out, found here" with the holder and no Move; Flag set and cleared;
      finished with Check in here: checked in at the room, no holder, a `checked_in` history entry with the stocktake's
      name, `checked_in: 1`). An earlier real-stack run on the same, non-fresh database (while the mobile live tests ran
      against it) had 1 failure in `not-deployable.spec.ts` (its "In repair" count disagreed with data left by other
      runs); on the fresh stack it passed.
    - **Mobile**: unit **306** (30 suites; new: the choices per reason, the sheet text, Overdue, Check in here enabled
      and disabled with the reason, no Move for in-place and checked-out items, Submit with `check_in`, Flag queued and
      cleared with two keys, offline flag sent once, a flag on a closed stocktake, version-1 memory); typecheck, lint,
      `check:react`, `check:expo-go` clean. **`test:live`** on the fresh stack (both fetch variants, in band): **91
      passed, 2 skipped** (the two real 15-minute expiry cases); new 3 per variant: a checked-out asset read with its
      holder, Flag through the queue and cleared, **the completion with `check_in` whose answer the chaos proxy drops,
      resent by the queue with the same key: checked in once** (no open custody, at the room, one `checked_in`); an
      in-place asset sent no Move; an Auditor's `check_in` refused `403`, not queued.
    - `docs/engineering/tests/run_one.sh 18` (the SQL suite over `schema.sql`) does not run on `main` either:
      `schema.sql` calls `app.tenant_guard()` without defining it (already at `0b628f5`), so the harness stops before
      the checks. Not changed here; the migrations are the source of truth and were verified above.
    - The stack was removed afterwards (`down -v`, the image and `.env` deleted).
- **Open:** the web has no audit-log page, so a stocktake's
  changes are read on each asset's History tab; the device e2e and store builds wait for M3-MOB-02.

---

### B.49 The app redesigned (ED-55) - 2026-12-03 (unreleased, in 0.3.6)

- **Scope:** branch `mobile-redesign` from `main` (`6bc8dcc`), rebased on `main` (`f91a340`, STATUS only). The founder's
  dark redesign (`docs/design/mobile-dark-redesign`) on every phone screen, a matching light scheme, **Appearance** on
  Me (System / Light / Dark and five accent presets, the accent added by the founder on 2026-12-03), five tabs with a
  new Assets list, Home counts and a 12-week trend from the new `GET /v1/assets/summary`. No migration. Not merged, not
  tagged; the version stays 0.3.5 until the release.
- **What was built:**
  - **Contract and API:** `getAssetSummary` (`GET /v1/assets/summary`, `asset:read`, 200/401/403/429; schemas
    `AssetSummary`, `AssetSummaryPoint`; 226 operations) through `gen.mjs`, `openapi.yaml`, API.md and the api-client
    regenerated. `apps/api/src/registry/asset-summary.ts`: one scan of the tenant's assets with `count(*) filter`
    columns built from the asset list's own `assetConditions` (location scope included) in the request's tenant
    transaction, so each count equals the list's `page.total` with the filter (ED-55); the trend from `created_at` /
    `archived_at`. Static route registered before `/v1/assets/:id` (which validates a uuid: `PATCH
    /v1/assets/summary` is 400). Web mock handler with the same rules (the web does not call it).
  - **Tokens:** `tokens.json` namespace `mobile` (colours per scheme, five accent presets, radii, sizes) emitted only in
    `tokens.ts`; `tokens.css` and the Tailwind theme are byte-identical to before (the generator test and the web's
    unchanged unit and e2e runs). `checkMobileContrast` (59 pairs per scheme) and `checkMobileAccentContrast` (the 59
    pairs for each of 5 presets x 2 schemes, 590 checks).
  - **Phone:** `src/ui/theme.ts` (theme from `tokens.mobile`, `ThemeProvider` with the preference and the accent,
    fonts per weight), `src/lib/theme-preference.ts` (`at.theme.v1`, `at.accent.v1` in expo-secure-store), the kit and
    controls restyled, `TabBar` (five tabs, the raised Scan button, permission rules), `AssetsScreen` on `GET
    /v1/assets`, `HomeScreen` with the summary (kept answer offline, dashes before the first), `MeScreen` with
    Appearance, the Loaners tab, and every other screen restyled (Connect, Sign in, Setup QR, Scan, Asset card, Quick
    create, the custody sheets and done state, Repair, Loan desk, Queue and its banner, the scanner strip, Stocktakes,
    New stocktake, the counting screen). Wording, testIDs, accessibility labels and behaviour kept; the few test
    changes are deliberate (below). New dependencies, all in Expo Go or JavaScript only (`check:expo-go`):
    @expo/vector-icons 15.1.1, expo-linear-gradient 58.0.4, react-native-svg 15.16.0, expo-font 58.0.12,
    @expo-google-fonts/inter 0.4.2, @expo-google-fonts/jetbrains-mono 0.4.1; `check:react` one copy of React.
- **Contrast (WCAG 2.2 AA, ui-tokens test):** 0 failures. Dark: text on bg 13.84, muted on surface 5.57, lowest text
  pair muted on raised 4.69 (the design's `#9AA3C7` was 4.32, changed to `#A1AACD`), lowest UI pair the input outline on
  surface 3.24 (the design's `#4C5585` was under 3:1, changed to `#737EAE`); white on the gradient 5.28-5.84; status
  pills 5.21 (violet) to 6.91. Light: text on surface 16.30, muted on bg 5.99, lowest text pair white on the danger
  button 4.70, lowest UI pair the input outline on bg 3.46; status pills 5.26 (ready) to 6.59. Accent presets, lowest
  white-on-gradient / lowest accent text: violet-pink 5.28 / 5.20, teal 5.36 / 4.73, blue 5.17 / 5.55, orange 5.18 /
  5.12, green 5.02 / 5.51 (both schemes each).
- **Tests changed on purpose:** the theme tests of the 0.3.1 and 0.3.3 checklists compare with `tokens.mobile` and
  the primary button's gradient (its own background is the first gradient stop) instead of the web's teal;
  `stateTone('deployed')` is `violet`; Home's Stocktake tile shows the title and reads the subtitle (accessibility
  label); the live walk goes from the loan desk back to the Loaners tab, then Home (no Back on a tab), and checks Home's
  counts and the Assets tab. New: `src/ui/theme.test.tsx` (palette, fonts, System / Light / Dark, the stored choices,
  the tab rules and the tab bar's accessibility), `src/screens/assets-screens.test.tsx`, `src/screens/redesign-screens.test.tsx`
  (Home's counts, trend, offline states and queue button; Me's Appearance; the presets never touch status colours;
  Loaners as a tab), the API's `asset-summary` unit and e2e files, the web mock tests.
- **Results:**
  - API e2e **906/906** direct and **906/906** through PgBouncer, each on fresh volumes, 0 skipped (was 899; new
    `asset-summary.e2e.test.ts` 7: seeded counts equal the list totals, tenant isolation, a site-limited viewer, every
    role reads / an API key without `asset:read` 403 / 401, no clash with `:id`, trend shape, backdated and archived
    assets in the right weeks, also scoped); route and scope replays and the contract walk include the operation.
  - Performance (`registry-perf.e2e.test.ts`, 120 samples through the full pipeline, 2 tenants): 3,000 assets p50 / p95
    14.4 / 21.0 ms org-wide, 11.1 / 15.9 ms scoped to a site; 50,000 assets 166 / 184 ms org-wide (p99 209), 75 / 83 ms
    site, 35 / 43 ms room; inside the list's 500 ms budget.
  - API unit 705, web unit 1000, web mock e2e 910/910 (the web's look unchanged), web real-stack e2e 102 (+1 skipped),
    api-client 15, schemas 19, ui-tokens 22.
  - Mobile unit **332** (33 suites; was 306); `test:live` against a fresh `atred` stack **91 passed (+2 skipped)**, each case with
    Node's fetch and an Expo-like fetch.
  - Contract: `gen.mjs` output equal to the committed `openapi.yaml`, `gen-api-md --check` up to date, api-client
    `generate:check` up to date, Redocly 2.79.0 valid. `pnpm install --frozen-lockfile`, `pnpm format:check`, `turbo run
    lint typecheck test build --force` **24/24**, `check:expo-go` and `check:react` pass.
- **Not verifiable here:** the look on a real screen, the fonts and icons in Expo Go, the status bar, following the
  phone's dark mode live, the tab bar over a real home indicator, larger text and the screen readers on a phone: the
  [0.3.6 section of m3-checklist.md](acceptance/m3-checklist.md#036-checklist-the-app-redesigned) 👤.
- **2026-12-03, the founder's change request (branch `release-0.3.6-polish` from `de131fe`; ED-55 note).** Three more
  accent presets (Rose, Purple, Graphite; eight in all, a 4 x 2 grid of equal tiles, 2 x 4 under 360 pt or above font
  scale 1.3) and a splash screen: `expo-splash-screen` 58.0.15 (bundled in Expo Go SDK 58; pnpm added no
  `minimumReleaseAgeExclude` entry), placeholder icon, adaptive icon and splash image rendered from
  `apps/mobile/assets/brand/mark.svg` by `scripts/generate-brand-assets.mjs` (F-15 replaces them), and an in-app launch
  screen until fonts, Appearance choices and session have loaded. ui-tokens 22 tests: the accent check now covers
  8 presets x 2 schemes x 59 pairs (944 results, all AA); `tokens.css` and the Tailwind theme byte-identical, so the
  web is unchanged. Mobile unit **375** (37 suites; was 363 after B.52): the grid (4 x 2 with equal `flex: 1` tiles,
  2 x 4 narrow and with large text), the eight presets in both schemes, the old stored values loading, a new choice
  kept across a restart, the launch screen (shown until ready then faded out, gone at once with Reduce motion,
  announced once and hidden from screen readers, the native splash hidden only once drawn in the loaded theme and at
  the latest after 3 s). `check:expo-go`, `check:react`, `expo export --platform android` (bundle and the splash
  image), `expo config --type prebuild` (the splash plugin resolves), `turbo run lint typecheck test build --force`
  **24/24**, `format:check` pass. Not verifiable here: the native splash in a store build, how Expo Go's own loading
  screen hands over, the fade and Reduce motion on a phone (checklist 0.3.6 steps 22-24 👤).
- **2026-12-07, the nightly Performance budgets run failed on the summary (unreleased, in 0.4.0; ED-55 note).**
  `registry-perf.e2e.test.ts:280`: `GET /v1/assets/summary` p95 994.5 ms against the 500 ms budget on the 2 x 50,000
  data set (GitHub runner). Reproduced on a local `atperf` stack (PERF=1): p50 / p95 648.5 / 792.6 ms. **Cause:**
  inside `count(*) filter (where ...)` Postgres cannot turn the list's `exists (open assignment)` (on_loan, overdue)
  into a semi-join, so both ran as correlated sub-plans once per active asset (2 x 48,485 index probes); their
  estimate made the plan cost ~648,000, above `jit_above_cost` and `jit_optimize_above_cost` (Postgres defaults), so
  every call compiled the statement with JIT: `EXPLAIN (ANALYZE, BUFFERS)` 584 ms, of which JIT 446 ms (inlining 60,
  optimisation 206, emission 178); the same statement with `jit = off` 240 ms. (B.49's 184 ms was on another
  machine; JIT compile time depends on the CPU, hence ~1 s on the runner.) **Fix** (`asset-summary.ts`;
  no migration): each count is now a scalar sub-select that is exactly the list's own count statement
  (`assetCountSql`, what `include_total=true` runs for `page.total`), so the equality with the list is now literal;
  in a WHERE clause the custody conditions become hash / index semi-joins and the state type an index-only scan of
  `asset_status_idx`. The trend keeps one scan in the scope, now without assets archived before the first point or
  created after the last. Plan cost ~23,000 (no JIT), execution 45-65 ms. A trend index `(tenant_id, created_at,
  archived_at)` was tried (index-only scan, about 10 ms less) and left out: not worth a migration and the write cost.
  `GET /v1/assets` is not affected (its conditions are in WHERE with a LIMIT, already semi-joins): `assigned=true`
  p95 32.6 ms, `include_total=true` 18.0 ms. **Numbers after** (PERF=1, 120 samples, same stack): summary p50 / p95 /
  p99 **34.2 / 43.6 / 48.1 ms** (was 648.5 / 792.6 / 929.2), scoped to a site 134.8 / 155.2 ms (was 198.1 / 276.7),
  to a room 34.2 / 72.5 ms (was 37.9 / 45.6); all 10 registry-perf tests pass, highest p95 of the file 163.2 ms. A
  second PERF=1 run on a fresh stack: 51.1 / 66.6 ms org-wide, site 153.1 / 221.8, room 46.6 / 58.1. The slowest part
  for a site-scoped user is the overdue count (the list's own `overdue=true` count in the scope: the planner crosses
  the overdue assignments with the scope's locations before probing `asset_location_idx`, up to ~140 ms); it is the
  same statement as the list's `include_total`, inside the budget, and left as it is. Unit
  test: the five counts are the `assetCountSql` text and no count filter carries a sub-select. The nightly's own step
  (`test:e2e test/perf`, PERF=1, IMPORT_PERF_ROWS=100000, all 7 files on one fresh stack): **20/20**, summary p95
  63.9 ms, site 200.7, room 83.9. API unit **817** (64 files); API e2e **981/981** direct and **981/981** through
  PgBouncer, each on fresh volumes, `assert-no-skips` 0 skipped (the summary equality tests among them); in that
  shared run (sanity ceiling only) the site-scoped summary read p95 876 / 961 ms, the org-wide one 139 ms. `turbo run
  lint typecheck test build` 24/24, `format:check` pass.
- **2026-12-07, founder report: the Scan button off-centre for a Viewer (unreleased, in 0.5.1; ED-55 note).** A
  Viewer has no Loaners tab (no `loaner:checkout`, by design), so the bar had four equal slots and the raised Scan
  button sat at about 62% of its width. **Fix** (`apps/mobile/src/ui/TabBar.tsx`, no API or package change): the bar
  is [left group | Scan | right group] with flex 2 : 1 : 2 (`splitTabs` puts the tabs before Scan left, those after
  it right) and the tabs of a group share it evenly (`flex: 1`). So Scan is in the middle for every combination the
  app can produce (Viewer and Auditor: Home, Assets | Scan | Me; a custom role with Loaners but no Assets: Home |
  Scan | Loaners, Me; neither: Home | Scan | Me), and with all five tabs every slot is still a fifth of the bar with
  the same styles (same widths as before up to Yoga's pixel rounding). Screen reader order Home, Assets, Scan,
  Loaners, Me unchanged; tab targets 52 dp high and at least 66 dp wide at 360 dp; labels keep font scaling as
  before (a group with fewer tabs gives them more room); safe-area padding unchanged. Mobile unit **435** (42 suites;
  was 428): for the Viewer, Technician, Asset manager and Administrator permission sets and two custom ones the tabs
  and their reading order, and, from the rendered flex shares at 390 and 360 dp, the Scan slot's centre equal to the
  bar's, both sides equal, each tab at least 48 dp wide, and the five slots of a full bar at a fifth each; a bar with
  an empty side keeps Scan centred. Static mocks with the real dark tokens at 390 px measured Scan's centre at the
  bar's centre (195 px) for the Viewer and the full bar. `typecheck`, `lint`, `check:react`, `check:expo-go`,
  `expo export --platform android`, `turbo run lint typecheck test build` **24/24** (API unit 886, web unit 1166),
  `format:check` pass. Not verifiable here: the bar on a phone (checklist 0.3.6 step 14 👤).

### B.50 Automated run of the 0.3.4 and 0.3.5 phone checklists - 2026-12-03 (no version)

- **Scope:** branch `m3-checklist-run-034-035` from `main` (`f91a340`), moved onto `main` `93b70d2` (the 0.3.6 redesign,
  B.49) and every walk re-run there. The [0.3.4](acceptance/m3-checklist.md#034-checklist-loans-repairs-quick-create)
  and [0.3.5](acceptance/m3-checklist.md#035-checklist-stocktake) sections run as far as they can be without a phone,
  by the method of the 0.3.1 run (B.41); [run file](acceptance/m3-checklist-run-2026-12-03.md). No API, web or app
  code changed.
- **Method:** a fresh compose project `atchk` (ports 47000-47999, demo seed, `down -v` and `up` before each run), the
  production web export served with `--proxy` on 47080. Two new `live-screens` walks render the real expo-router app
  with React Native Testing Library: `live-checklist-034.test.tsx` (the demo pool **Chromebook cart**, a badge, three
  devices, bulk check-in, an overdue return, a loan in "airplane mode" (the chaos proxy refusing every request) sent
  by **Retry now**, a repair logged and closed, quick-create, the technician, the viewer and a location-limited
  technician) and `live-checklist-035.test.tsx` (a room with ten printed assets, two never scanned, one from another
  room and one checked out to a person; the second phone is the app's own stocktake code on another device; the app
  closed and started again). A picture chosen from the gallery is a real JPEG put with the presigned URL, so ClamAV
  passes it and the web shows it. Playwright with Chrome checks the web at the moment of the step (a hand-off file):
  0.3.4 step 4, 0.3.5 step 7 and, after Submit, steps 11 and 13 (the CSV opened), then 0.3.4 steps 8, 10, 11, 13 and
  the viewer's sidebar.
- **Results:** directly on the API the walks 4/4 (both checklists, both fetch variants), the browser run 5/5, the other
  live suites 91 passed (+2 skipped, the real 15-minute expiry); through the web proxy on a second fresh stack every
  live suite with the walks 95 passed (+2 skipped). 0.3.4: **16 OK, 1 Not OK, 3 need the phone**; 0.3.5 (with 4a): **14 OK, 3 need the phone**.
- **Found (phone UI, reported, not fixed: the redesign owned those files):** (1) 0.3.4 step 7: after a return on the
  loan desk the pool's **Overdue** badge keeps the count read when the desk opened (`LoanDeskScreen.tsx` reads the
  pool once, lines 139-145; `send` re-reads only the loans, line 177); (2) offline, a scanned QR label shows its
  32-character code instead of the tag in the queued line ("Saved, will send: Lend <code> to …", "Last: <code>
  Saved"; `LoanDeskScreen.tsx` line 234, `lib/loans-api.ts` line 87, `StocktakeScreen.tsx` lines 411 and 434-439);
  sent later, the right asset is lent / counted once; (3) back on the scanner from **Create asset** (or its
  **Cancel**) the old "No asset with that label" stays until **Try again** (`ScanScreen.tsx` lines 116-123 keep
  `problem`). Suggested fixes are in the run file.
- **Checklist text corrected:** the demo pool's 2 loans per borrower (0.3.4 steps 4 and 8), the open pool's badges
  (step 7), the label code offline (0.3.4 step 8, 0.3.5 step 9), **Completed** shown once there is one (0.3.5 step 1),
  the unexpected sheet's words (step 4), the web's counts at step 7 (Not counted 2, Unexpected 2, Checked out, found
  here 1), the tenth label scanned again offline (step 9), the finish summary (step 11).
- **Not verifiable here:** the camera reading badges and labels, vibrations, real airplane mode, photos taken with the
  phone, two real phones, a real swipe-away of Expo Go, dark mode, larger text and the screen readers: 0.3.4 steps
  18-20 and 0.3.5 steps 14-16, and the phone parts listed per step in the run file 👤.
- The stack was removed afterwards (`down -v`, the images and `.env` deleted).

### B.51 The three phone-UI findings of B.50 fixed - 2026-12-03 (unreleased, in 0.3.6)

- **Scope:** branch `phone-ui-fixes` from `main` `22db21f` (the 0.3.6 redesign and the B.50 run); the phone app only,
  in the redesign's look and tokens. No API, web or contract change; Expo Go only, no new module.
- **1. Loan desk badges** (0.3.4 step 7): `LoanDeskScreen.tsx` read the pool once when it opened. A `loadPool` now
  runs with `loadLoans` after every done loan, return and bulk check-in, when a loan or return saved offline is sent
  (the queue's `onSettled`), and when the desk is in front again; a failed read keeps the badges shown.
- **2. The label code shown offline** (0.3.4 step 8, 0.3.5 step 9): new `lib/label-names.ts`. A label code (32
  hexadecimal characters) reads "the scanned label" until an answer names its tag; every answer that names one
  (`scan/resolve`, a loan, a return, a stocktake scan) is remembered for the session (cleared at sign-out), so a label
  already read online shows its tag. The desk's saved line ("Lend the device of the scanned label to …"), the queue's
  summary (no tag set in the code font), the stocktake's **Last:** line and its queue summary ("Count the scanned label
  in …") use it; refusals read "No device matches the scanned label." When the queue sends a saved loan or return
  later, its line on the desk becomes the answer ("CHR-00009 lent to …"). Typed tags and barcodes are shown as typed.
- **3. The scanner's old answer** (0.3.4 steps 13-14): `ScanScreen.tsx` clears `problem` when the scanner comes back
  to the front (from the create screen, its Cancel, the card, another tab); the gate still resumes with the 2 s repeat
  window for the label in view, and continuous scan keeps its **Last** line.
- **Tests:** new unit tests fail on `22db21f` (8) and pass after: the badges after Check in, a loan and a bulk
  check-in; a QR label offline on the desk and in the queue, then sent (the line names the tag, the badges follow); a
  typed tag offline; a label seen earlier shows its tag (bulk check-in); the stocktake's Last line and queue summary;
  the scanner after Create asset, its Cancel and the card; plus guards (an answer stays while the scanner stays in
  front, continuous scan after a return). The live walks now assert the fixed behaviour: 0.3.4 step 7 (the desk's
  three badges equal the server's), step 8 (the saved line names the tag learned in step 4, never the code; sent, the
  line becomes the loan and **On loan** goes up), steps 13-14 (the camera, no **Try again**); 0.3.5 step 9 ("Last:
  the scanned label Saved", then the tag with **Already counted**).
- **Results:** mobile unit 346 (34 suites; 332 before), lint and typecheck clean; on a fresh compose project `atfix` (ports 48000-48999, demo seed) every live suite with both walks, both fetch variants, directly on the API: **95 passed, 2 skipped** (the real 15-minute expiry), as in B.50; `check:expo-go` and `check:react` clean; `format:check` clean; turbo `lint typecheck test build --force` 24/24. The stack was removed afterwards (`down -v`, its images and `.env` deleted).
- **Docs:** the checklist expects the fixed behaviour again (0.3.4 steps 7, 8, 13, 14; 0.3.5 step 9); the run file marks
  the findings fixed with their commits; VERSION "Unreleased (in 0.3.6)" Fixed; STATUS.

### B.52 The minimum app version and the store-readiness assessment - 2026-12-03 (unreleased, in 0.3.6)

- **Scope:** branch `m3-store-minversion` from `main` `a266d9a`, rebased on `c0c5578` (docs only). M3-QA-03 (the
  minimum-version part; EAS Update and its signing stay for M6, F-08) and M3-QA-02. Decision ED-56. No migration; the
  app still runs in Expo Go (no new module; `check:expo-go`, `check:react` clean).
- **API:** `src/platform/app-version-check.ts`, a Fastify `onRequest` hook registered in `createApiApp`: a request with
  a well-formed `X-App-Version` gets `X-App-Min-Version` (and `X-App-Latest-Version` when set); below the minimum it is
  answered `426` problem `app-update-required` (extensions `min_app_version`, `latest_app_version`) before routing,
  authentication and any database access, except `/v1/capabilities`, `/v1/health`, `/v1/version`, `/v1/openapi.json`,
  `/healthz`, `/readyz`. No header (web, scripts) or a malformed one: never checked. `MOBILE_LATEST_APP_VERSION`
  (optional, never older than `MOBILE_MIN_APP_VERSION`, refused at start-up otherwise); `GET /v1/capabilities`
  `mobile.latest_app_version`; `app_version` on every log line of the request. Compose and `.env.example` pass both
  variables (the founder's stack needs them to try the screen).
- **Contract:** `gen.mjs`: problem code `app-update-required` (426), response `AppUpdateRequired` on every `addOp`
  operation (226 operations), headers `AppMinVersion` / `AppLatestVersion`, `Problem.min_app_version` /
  `latest_app_version` (the example was refused by Redocly without them), `CapabilitiesResponse.mobile.latest_app_version`
  (required, nullable), a "Mobile app version" section; openapi.yaml, API.md, api-client regenerated; shared schema and
  header names in `@assettracker/schemas`; web mock `GET /v1/capabilities` (contract parity; the web never calls it).
- **Phone:** `lib/app-version.ts` (gate, `versionedFetch`; plain TypeScript, so the live tests run it in Node) and
  `lib/app-update.ts` (the app's gate, the hook, the banner memory `at.update-dismissed.v1`); the session passes the gate
  to `AuthClient`, which turns a 426 into `UpdateRequiredError` (a `NetworkError`), so the retry queue keeps the action
  ("Waiting for the app update"), a drain stops at the first refusal and photos wait too; the Connect checks send the
  header and name both versions when the app is too old. `UpdateRequiredScreen` over the whole app (`UpdateGate` in the
  root layout; the stack stays mounted and hidden from screen readers), `UpdateAvailableBanner` on Home, Me > About.
  First version found a problem: importing the gate into `auth-client.ts` pulled `expo-constants` into the Node live
  tests (every `live-js` suite failed to load); split into the two modules, the gate injected by the session. The first turbo run failed the API lint (`app.ts` imported the hook from inside `platform`); it is exported through the platform facade.
- **Store readiness:** `docs/engineering/store-readiness.md`, guidelines checked on the web on 2026-12-03 (sources
  listed; what could not be confirmed is said). Fixed in the app: camera and photo texts name every place a photo is
  attached (repairs and new assets were missing), `android.blockedPermissions` (media, storage, microphone; the system
  photo picker needs none), `ios.config.usesNonExemptEncryption: false`, Privacy policy and Help and support on Me
  from `expo.extra.links`, the update screen's accessibility. Founder tasks folded into F-24 (no new F number).
- **Tests:** API unit `app-version-check.test.ts` (6: compare, header parsing, 426 body and headers, exempt path, no
  header, config); API e2e `test/auth/app-version.e2e.test.ts` (5: capabilities and probes to an old app, sign-in
  refused before the password, a signed-in phone told on its next request and its write refused and not applied, web
  and malformed header unchecked, numeric compare) and `mobile-auth` expects `latest_app_version: null`; the contract
  observer saw no undocumented status. Mobile unit: `lib/app-version.test.ts` (gate, fetch wrapper, AuthClient and
  sign-in refused, the queue kept and sent once after, links) and `screens/update-screens.test.tsx` (the screen, store
  vs Expo Go, the overlay and Check again, the banner and its memory, Me > About). Live:
  `integration/live-app-version.test.ts`, an app **0.3.0 against the server's minimum 0.3.1** (the same as raising the
  minimum above the app): Connect says app-too-old with the version, the sign-in is refused, a signed-in phone's
  check-out is kept in the queue (key unchanged, nothing applied on the server), and after the "update" (0.3.6 over the
  same queue file and tokens) it is sent exactly once. Web mock unit test of the capabilities.
- **Results:** API unit 711 (59 files); API e2e **911/911 direct** and **911/911 through PgBouncer** on the fresh
  compose project `atstore` (ports 49000-49999; one fresh stack, the pooled run after the direct one), 0 skipped (906
  before; +5); mobile unit **363** (36 suites; 346 before); `test:live` against `atstore` **99 passed, 2 skipped** (95 before; +4; the 2 are the real 15-minute expiry), both fetch
  variants; web unit 1001, web mock e2e **910/910**; contract: `gen.mjs` output committed, `gen-api-md --check`, api-client
  `generate:check`, Redocly 2.79.0 valid (0 warnings); `pnpm install --frozen-lockfile`, `format:check`, turbo `lint
  typecheck test build --force` **24/24**. The stack was removed afterwards (`down -v`, its images deleted).
- **Not verifiable here:** the screen on a real phone and in Expo Go, opening a real store page (no store links yet),
  `blockedPermissions` and the encryption key (they act only in EAS builds, M3-MOB-02): the 0.3.6 checklist steps
  18-21 and the first store build.

### B.53 Web camera scanning - 2026-12-03 (unreleased, in 0.3.7)

- **Scope:** M3-WEB-01, branch from `main` `1f85655`. Decision ED-57. Web only: **no API change** (contract,
  `API.md`, api-client and migrations untouched), no mobile change. New web dependencies `barcode-detector` 3.2.5 and
  `zxing-wasm` 3.1.8 (released 2026-11-24, both MIT; already in the lockfile through `expo-camera`, so the lockfile
  gains only the two importer entries; no `minimumReleaseAgeExclude` entry added; `scripts/ci/audit.mjs` OK: 4
  moderate advisories, all pre-existing and below the gate).
- **Web:** `src/lib/scan/camera/` (`decoder.ts` native-or-ZXing choice and the lazy ponyfill with `locateFile` pointing
  at the bundler-emitted `.wasm`; `camera.ts` secure-context check, `getUserMedia`, error mapping, torch, device list,
  `stopStream`; `gate.ts` the phone's `ScanGate`; `timings.ts` the phone's `ScanTimings` plus decode time and decoder),
  `src/components/scan/camera-scan.tsx` (`CameraScanDialog`, `CameraScanButton`, the timings disclosure) and the
  messages `cameraScan.*`. Wired into the scan panel (`scan.scan(code, 'panel')`; `run` now returns `{ ok, message }`
  for every outcome), `StocktakeScan` (`send` returns the answer with its tone) and the loan desk's Device and Return
  fields (the last announcement). First version found a problem: closing the dialog left focus on the page body,
  because the Radix dialog returns focus only to a `DialogTrigger`; the button is now handed to `onCloseAutoFocus`
  (unit and e2e tests assert focus back on **Scan with camera**).
- **Build check:** in the mock export the ponyfill is its own 43 kB chunk referenced by no HTML page (loaded only by
  the dynamic import) and the reader is `/_next/static/media/zxing_reader.<hash>.wasm` (946 kB); the e2e test asserts
  the browser fetched it from the app's origin with 200. The production build passed `check-static-export --built`
  (no mock code in `out/`). **CSP:** none is set anywhere today (no Caddy or CloudFront yet); architecture section 9
  now records that the future CSP needs `'wasm-unsafe-eval'` in `script-src` for the fallback.
- **Tests:** web unit `lib/scan/camera/camera.test.ts` (14: decoder selection native / fallback / missing DataMatrix /
  formats that cannot be listed, the phone's format list, insecure checked before anything, unsupported, error
  mapping, constraints, `stopStream`, devices and torch, `ScanGate` window, timings store and median),
  `components/scan/camera-scan.test.tsx` (17: insecure page never asks for the camera, denied then Try again, no
  camera, in use, no camera API, no decoder (camera released), preview and axe, single read (handler once, camera
  stopped, dialog closed, timing kept), continuous (same label once, next at once, answers shown, problem timing),
  Close and Escape stop the camera, unmount, page change, a camera granted after closing stopped at once, no torch or
  switcher with one plain camera, torch and switcher, the timings summary, the button and focus back to it),
  `components/scan/camera-scan-screens.test.tsx` (4, real screens with the browser's camera and detector faked: panel
  open mode opens the asset like a typed tag with the same announcement; panel check-in mode logs two check-ins;
  stocktake counts a label held in view once and an unknown code; the desk queues a device). Mock e2e
  `e2e/camera-scan.spec.ts` (3, the camera a painted canvas stream: stocktake counting with the **real ZXing
  WebAssembly decoder** reading two QR labels made by `qrcode`, one held in view for a second and counted once, Found 2,
  the timings, Escape stops the stream and focus returns, axe; the scan panel through the native-detector path opens
  the asset and stops the camera; permission denied with Try again and axe), stable over 3 repeats.
- **Results:** web unit **1036** (88 files; 1001 before, +35); web mock e2e **913/913** (910 before, +3); web lint,
  typecheck and `format:check` clean; `pnpm install --frozen-lockfile`; turbo `lint typecheck test build --force`
  **24/24** (0 cached; API unit 711, mobile unit 363, web unit 1036, schemas 19, api-client 15, ui-tokens 22; the web
  build passed `check-static-export --built`, `out/` holds the `.wasm` and no mock code). No Docker stack was started (nothing here needs the API).
- **Not verifiable here:** a real webcam and printed labels (focus, glare, label size, low light), Firefox, an
  **iPhone in Safari** (the ZXing path on iOS) and an **Android phone in Chrome** (the native path, the torch, the
  camera switcher with real devices), a phone browser on the LAN `http://` address (the insecure message is unit-tested
  only), screen readers announcing the answers. The 0.3.7 section of the M3 checklist covers the PC part; the phones
  need an https address (Cloud beta) or localhost on the device.
### B.54 The operator console - 2026-12-03 (unreleased, in 0.4.0)

- **Scope:** branch `worktree-agent-a49f9e1c9a16f0bcf`, built from `main` `1f85655` and rebased on `ebe6405` (camera scanning B.53, Switch organisation B.55). M4-TOPS-01 (first story of M4, the Cloud
  beta). Decision ED-58. Migration 0232; new database role `app_operator`; contract tag Operator (9 operations, 238 in
  all with Switch organisation). Built on a fresh compose project `atops` (postgres, pgbouncer, mailpit, minio on ports 55433, 56432, 51025,
  58025, 59000-59001; no ClamAV), created BEFORE the new role existed, so the upgrade path of an existing database was
  exercised too.
- **Database:** `01-roles.sql` creates `app_operator` (login, NOINHERIT, nothing else); compose re-applies the script on
  every `up` (one-shot `postgres-roles`, `migrate` depends on it); PgBouncer userlist. Migration 0232: four `identity`
  tables (`operator_account`, `operator_session`, `operator_audit`, `tenant_overview`), all classified `non-tenant`;
  grants to `app_operator` only (no USAGE on schema `app`). Migration 0232 on the database without the role failed with
  the documented message; after `docker compose run --rm postgres-roles` it applied, and `schema:lint` + role audit
  were clean. `auditRoles` now checks `app_operator`'s exact privilege set (table and column level) and that
  `app_user` holds nothing on the operator tables. Prisma schema regenerated with `db:pull`.
- **API:** `src/operator` (OperatorModule, own pool as `app_operator`, global OperatorGuard for the new access rule
  `operator`; the tenant AuthGuard returns early on it without reading tenant credentials), sign-in (email + password
  + TOTP, one 401, replay refused, throttled from the audit log), sessions (own cookie, SameSite=Strict, 15 min / 4 h,
  own CSRF), organisations (list with counts taken by the system under RLS into `tenant_overview`, create through
  `bootstrapTenant` with the new `onCreated` hook queueing the owner's invitation in the same transaction, resend,
  suspend / reactivate through `ControlPlaneService.setTenantStatus`), audit log with a cursor; CLI
  `operator:create|reset|disable|list` over the owner connection. `Entitlements.plan` (`beta`). Contract through
  `gen.mjs` (`x-operator`, scheme `operatorSession`), `gen-api-md` labels operator operations; API.md and api-client
  regenerated; CI passes `OPERATOR_DATABASE_URL` to both e2e steps.
- **Web:** `/operator`, `/operator/login`, `/operator/audit` outside the app shell, own API client and CSRF memory (no
  tenant sign-out on an operator 401), MSW handlers for the 9 operations (mock operator `operator@assettracker.test`,
  password `operator console passphrase`, code `123456`); the tenant `safeNext` refuses `/operator`.
- **Tests added:** API e2e `test/operator/operator-console.e2e.test.ts` (17, direct and through PgBouncer):
  - the role: `app_operator` gets 42501 on `app.asset`, `person`, `user_account`, `attachment`, `audit_log`, `tenant`,
    `location`, `invitation` (also with `app.tenant_id` set) and on `identity.session`, `credential`, `login_identity`,
    `mfa_factor`, `invitation_token`, `api_key_lookup`, `security_event`; reads the directory and its own tables; cannot
    change a tenant's status, delete or update the audit log; cannot insert an operator or change its password, key or
    status (CLI only; no route creates one); `app_user` gets 42501 on the four operator tables; the role audit is clean
    and reports three deliberately widened grants;
  - sign-in: no code is 422; wrong code, wrong password, unknown email all `401 invalid-credentials` with the same body
    and no cookie; success sets `__Host-at_operator` (HttpOnly, Secure, SameSite=Strict) with 15 min / 4 h; the same
    code again is refused; a disabled operator is refused and its session ends; `operator:reset` issues new working
    credentials; three failures lock the account (`429 account-locked`, Retry-After); sign-out, idle and absolute
    expiry end the session;
  - separation: the operator cookie (and its token planted in the tenant cookie) is 401 on `/v1/auth/me`, assets,
    people, users, locations and a write; a tenant cookie, a tenant token in the operator cookie and an API key are 401
    on operator routes; a mutation without the operator CSRF token, or with the tenant one, is `403 csrf-invalid`;
  - organisations: plan Beta and exactly the documented fields, counts follow archiving after a refresh, the stored
    overview has only counts, name and owner; create runs the bootstrap (roles, categories, currency) and sends one
    invitation whose link works, a taken slug is 409; resend kills the old link, writes `invitation.resent` as `system`
    in the organisation's audit log, is 409 after acceptance and on a suspended organisation, 404 for an unknown id;
    suspend: the owner's session and sign-in 403, a real `JobWorker` skips the tenant's job, the scheduler's tenant list
    drops it, data kept, a second suspend 409; reactivate restores session, job and listing;
  - audit: create, resend, suspend, a refused suspend (`failed`), reactivate, each with operator, organisation, name, IP
    and time; failed and successful sign-ins with the email tried; cursor paging; a bad cursor 400;
  - the console off (no `OPERATOR_DATABASE_URL`): 404, tenant API untouched.
  API unit: `operator-auth.service.test.ts` (4: cookie names never cross, cookie flags, distinct CSRF derivation, 404
  without a pool); role matrix (every operator operation forbidden to every role by session, phone token and API key;
  only `operatorLogin` public under `/v1/operator`); route rules (all 9 implemented, nothing else under the prefix);
  migrations test (19 identity tables). Isolation harnesses: the 9 routes exempt from the tenant and scoped replays with
  the reason, the two operator tables listed as having no rows of the fixture tenant. Web: 23 unit tests (sign-in,
  organisations, audit, mock handlers) and `e2e/operator.spec.ts` (11, incl. axe light and dark).
- **Found and fixed on the way:** the first full e2e run failed the two replay "every route registered" checks and the
  catalogue probe (new tables carry `tenant_id`): registered as above. The second run failed the partition rotation
  tests (lock timeout on `app.asset`, direct 1 and pooled 2) while the operator search counted every never-counted test
  tenant (hundreds of tenant transactions per list request); a search now counts only the rows it shows, the full list
  counts the missing ones. The third run was green.
- **Results:** API unit **717** (60 files); API e2e **901/901 direct** and **901/901 through PgBouncer**, 0 skipped
  (`assert-no-skips`; 302 suites; without ClamAV, so the clamd variants of `test/files` are not generated: B.52's 911
  had them); web unit **1025** (89 files); web mock e2e **921/921**; mobile unit 363; turbo `lint typecheck test build
  --force` **24/24**; `format:check`, `gen-api-md --check`, api-client `generate:check`, Redocly 2.79.0 valid,
  `scripts/ci/audit.mjs` OK (one moderate advisory below the threshold, unchanged). The `atops` stack was removed
  afterwards (`down -v`).
- **After the rebase on `ebe6405`** (camera scanning and Switch organisation; contract regenerated from `gen.mjs`, 238
  operations): API unit 717; API e2e **910/910 direct** and **910/910 through PgBouncer**, 0 skipped (the 9 Switch
  organisation tests added); web unit **1066**; web mock e2e **927/927**; mobile unit **378** (`test --ci`) and
  typecheck; turbo `lint typecheck test build --force` **24/24**; `format:check`, `gen-api-md --check`, api-client
  `generate:check`, Redocly valid; on a fresh `atops` stack (removed afterwards).
- **Not verified:**
  - `docs/engineering/tests/run_one.sh` (the schema.sql harness) could not be used: `schema.sql` fails at `app.ensure_partitions`
    calling `app.tenant_guard()`, which `schema.sql` does not define. Pre-existing at `1f85655` (not caused here); the
    operator tables and grants added to `schema.sql` applied before that point.
  - The CLI inside the compose `migrate` image (`docker compose run --rm --entrypoint node migrate dist/cli/main.js
    operator:create ...`) was not run: no image was built on this machine. The CLI was run from a checkout against `atops`:
    `operator:create` (credentials printed once), `operator:list`, `operator:disable`, and a second create of the same
    email refused; the e2e test runs the same functions. (The first try used `MASTER_KEY_FILE=docker/secrets/...`, which
    `pnpm --filter` resolves from `apps/api`: the runbook now says `../../docker/secrets/master_key.dev`.) CI on GitHub (the new env variable in the e2e steps, compose smoke with
    `postgres-roles`) was not run.
  - The founder's 0.4.0 checklist on the real local stack ([m4-checklist.md](acceptance/m4-checklist.md)), including a
    real authenticator app and the 15-minute idle timeout in a browser.
  - Production concerns: the operator audit row is written after the action in a separate transaction (a crash in
    between leaves an action unaudited, ED-58); no IP allow-list for the console yet.

### B.55 Switch organisation on web and phone - 2026-12-03 (unreleased, in 0.4.0)

- **Scope:** branch `m4-switch-organisation` from `main` `1f85655`. M4-TOPS-02. Decision ED-59. **No migration** (the
  control-plane record uses the existing security event type `other`, so no change to the event-type check another
  branch may also extend). The app still runs in Expo Go (no new module, no package bumped; `check:expo-go`,
  `check:react` clean).
- **API:** `OrganisationSwitchService` (`src/auth/organisation-switch.service.ts`): `GET /v1/auth/organisations`,
  `POST /v1/auth/switch` (browser session, CSRF, new cookie), `POST /v1/auth/mobile/switch` (mobile access token, a
  new token pair for the same device through `MobileTokenService.signInBySwitch`). Target rules: same email
  (`login_identity` active), user active and not archived, organisation active (directory and control plane), a
  `credential` exists and is not locked; else `404`; `409` for the current organisation; `403` on a tenant hostname,
  for an API key or the other client kind. No password; the target login's own TOTP / recovery code (replay
  protection of the sign-in; `mfa:acct` / `mfa:ip` throttle buckets; `mfa_failed` logged). The target's half (checks,
  factor, new session, `auth.organisation.switched_in`) is one transaction of the target tenant with
  `locationScope: null`; then the source session is revoked with `auth.organisation.switched_out` in the source
  tenant; neither row names the other tenant; both carry the request id; the control plane gets one security event
  (`other`, `organisation_switched`, both tenant ids). The new sign-in keeps the source's absolute end
  (`SessionService.createMobile` takes `notAfter`).
- **Contract:** `gen.mjs` block `[M4-TOPS-02]`: operations `listMyOrganisations`, `switchOrganisation`,
  `mobileSwitchOrganisation` (229 operations, 161 paths), schemas `OrganisationChoice`, `OrganisationList`,
  `SwitchOrganisationRequest`, `SwitchOrganisationResponse`, `MobileSwitchOrganisationResponse`; no new problem code;
  openapi.yaml, API.md (catalogue regenerated, section 2.3 item 5 by hand), api-client regenerated; the route-replay
  suite lists the three routes as principal-scoped.
- **Web:** Switch organisation in the user menu (only with two or more organisations; the menu names the current one),
  `SwitchOrganisationDialog` (radio list of the other organisations, the target's code step with authenticator /
  recovery code); after a switch `forgetOrganisationData` (recent items, loaner desk pool, stocktake plans),
  `queryClient.clear()`, a `storage` signal that reloads the browser's other tabs, `location.replace('/')`. Mock API:
  `org-switch-handlers.ts` (the multi-organisation account: Acme Schools without, Globex Clinics with TOTP), the
  session's organisation in `buildMe`.
- **Phone:** the Me tab's Organisation row offers **Switch** (`SwitchOrganisationCard`); refused while the retry queue
  holds anything (the decision: block, not per-organisation queues; ED-59); `session.switchOrganisation` → phase
  `switching` (the signed-in stack replaced by a wait screen), the memory caches wiped (asset card hand-off and cards,
  label names, scan timings, Home's counts; the last one now also on sign-out), `generation` bumped so the retry queue
  and the stocktake memory reopen bound to the new sign-in (their files of the previous one wiped by the owner check),
  then Home. `AuthClient.fetchFor(sessionId)` (the queue's API) refuses to send once the tokens belong to another
  sign-in (`SessionChangedError`, a `NetworkError`: "no answer" to the queue); a request or refresh that left with the
  old token never signs out or overwrites the new sign-in (`stillSession` checks); a switch waits for a refresh in
  flight. The switch request carries `X-App-Version` like every request (ED-56).
- **Tests:** API e2e `test/auth/organisation-switch.e2e.test.ts` (9): only own organisations listed and a single one
  lists itself; a browser switch (new cookie and CSRF, the old session `401 session-expired`, the absolute end carried
  over, the other organisation's data only, a write lands in the target, and back); audit rows in both tenants with
  the same request id and neither naming the other, the control-plane event; no login / unknown / current (404, 404
  with the same detail, 409) with the refusals logged; a disabled login, a login never taken up and a suspended
  organisation (not listed, 404) and the organisation reachable again when reactivated; the target's TOTP (`mfa_required`
  changes nothing, a wrong code 422 changes nothing, method without code 422, the right code with `mfa_verified`, a
  recovery code); CSRF, API key and the wrong client kind refused; a phone switch (new pair for the same device in the
  session list, old access and refresh tokens `device-signed-out`, the new refresh rotates, audit `client: mobile`) and
  a phone's MFA and no-login cases. Mobile unit: `auth-client.test.ts` (+6: switch, MFA, 404, the bound fetch, a late
  request, a refresh in flight), `session.test.tsx` (+1: memory wiped, `generation`, `me` read with the new token),
  `outbox-context.test.tsx` (+1: reopened for the new sign-in, nothing queued in the previous organisation ever sent),
  `screens/switch-organisation.test.tsx` (7: the Me row, the card, the code step, a stale list, the queue block, 404).
  Live: `integration/live-switch.test.ts` (both fetch variants): one new address invited by the Acme and the Globex
  owners (read from Mailpit, two different passwords, TOTP turned on for the Globex login), the app's AuthClient lists
  the two organisations, gets `mfa`, a wrong code refused, switches with the Globex code, the old token refused and the
  bound fetch silent, back to Acme without a code, an unknown organisation 404. Web unit
  `organisation-switcher.test.tsx` (6) and mock e2e `switch-organisation.spec.ts` (3, axe on the dialog).
- **Results:** API unit 711 (59 files, unchanged); API e2e **920/920 direct** and **920/920 through PgBouncer** (80 files, 0 skipped by `assert-no-skips`; 911 before, +9) on the fresh compose project `atswitch` (ports 47000-47901), with its worker and scheduler stopped for the two final runs. A first direct run had two failures: the scoped replay did not yet list the three new routes (fixed: added as principal-scoped), and `model-stock`'s low-stock notification counted one notification too many while the stack's own worker was relaying outbox events (passed on its own and in the full runs with the worker stopped; not caused by this change, noted as a test-environment hazard). Mobile unit **378** (37 suites; 363 before); `test:live` against `atswitch` **101 passed, 2 skipped** (99 before, +2: the switch in both fetch variants; the 2 skipped are the real 15-minute expiry); typecheck, lint, `check:react`, `check:expo-go` clean. Web unit **1007** (1001 before), web mock e2e **913/913** (910 before, +3). Contract: `gen.mjs` output committed, `gen-api-md --check` clean, api-client regenerated, Redocly 2.79.0 valid. `pnpm install --frozen-lockfile`, `format:check`; turbo `lint typecheck test build --force`: 23/24, the web unit run timed out once in `w3-import-handlers.test.ts` (a 15 s mock-import cancel test, untouched here, under the parallel load of all 24 tasks; it passes alone and in the standalone web run), and **24/24** on the re-run (23 from cache, the web tests run again). The stack was removed afterwards (`down -v`, its images deleted).
- **Not verifiable here:** a real phone in Expo Go and a real browser by a person (the founder's
  [0.4.0 checklist](acceptance/m4-checklist.md#040-checklist-switch-organisation)); `TENANT_HOST_SUFFIX` hostnames
  (not set on any stack today; the refusal is in code, not covered by a test); the switch from an SSO session (no SSO
  yet; ED-59 records the rule for M6); `npx expo install --check` fails on `main` for an unrelated Expo patch release
  (not run as a gate).
- **2026-12-04, founder request:** on the phone Switch organisation opens as a bottom sheet over Me (RN `Modal`,
  `SwitchOrganisationCard` renamed `SwitchOrganisationSheet`; backdrop, Close, Cancel and Android back close it, never
  while switching; closes after a switch; title focused, Reduce motion respected); `switch-organisation.test.tsx` 7 →
  19; mobile unit **402** (38 suites; 390 before), typecheck, lint, `check:react`, `check:expo-go`,
  `expo export --platform android` clean; checklist phone steps 15-22 say "in the sheet". Not tried on a real phone.

### B.56 First-run onboarding of an invited organisation - 2026-12-03 (unreleased, in 0.4.0)

- **Scope:** branch `worktree-agent-a9aa1e3a25dee26d1` from `main` `605def7` (operator console B.54 and Switch
  organisation B.55 already in). M4-TOPS-03. Decision ED-60. Migration 0233; new permission `organisation:manage`;
  contract tag Organisation (6 operations, 244 in all). Built and tested on a fresh compose project `atonb` (postgres,
  pgbouncer, mailpit, minio on ports 55633, 56632, 51225/58225, 59200-59201; no ClamAV, no api/worker containers), removed
  afterwards (`down -v`).
- **Database:** `app.tenant_onboarding` (primary key `tenant_id`, FORCE RLS through `apply_tenant_conventions`): the
  guide's status, step states (jsonb), started / completed / dismissed times, and the activation timestamps (first
  asset, 100 assets not archived, first label sheet). `identity.tenant_overview` gains the same seven timestamps and the
  guide status (no grant changed; the role audit expectations are unchanged and clean). `schema:lint` and role audit
  clean after migrating; Prisma schema regenerated with `db:pull`; `schema.sql` updated.
- **API:** module `src/onboarding` (facade; domain module in the lint lists): `OnboardingService` (get, start, dismiss,
  setStep; the row locked per change; audited `onboarding.opened` / `onboarding.dismissed` / `onboarding.step_updated`),
  `OrganisationSettingsService` (`GET/PUT /v1/settings/organisation`, If-Match on the tenant version, ISO 4217 checked
  against `Intl.supportedValuesOf('currency')`, audited `tenant.updated`, outbox), `recordAssetCreated` (registry
  `createInTx`, every creation path) and `recordLabelPrinted` (label worker, batch `ready`), each timestamp set only while
  null and only when no other transaction holds the row (`for update skip locked`). `bootstrapTenant` opens the guide
  (`offerSetupGuide: false` for the demo seed). The operator refresh copies the timestamps into the overview;
  `OperatorOrganisation` gains `activation` and `setup_guide`. Contract through `gen.mjs`; openapi.yaml, API.md
  (catalogue plus the permissions section by hand), api-client regenerated.
- **Web:** Settings > **Set-up guide** (settings section `setup`, permission `organisation:manage`), the dashboard card
  and the first-visit redirect, Settings > Organisation editable for the Administrator (`OrganisationForm`, shared with
  the guide), `InviteDialog` of Settings > Users exported and reused, the operator console's Activation column; mock
  handlers for the 6 operations (owner invitation `inv-owner`, organisation "Riverside School" with the guide open; the
  seeded organisations `not_offered`), `organisation:manage` in the mock's org-only list.
- **Tests added:** API e2e `test/onboarding/onboarding.e2e.test.ts` (14, direct and through PgBouncer): a new
  organisation's guide is open with five pending steps; every other role and a location-scoped Administrator get 403 on
  all six operations; every step skippable, the last one completes once, the same state again changes nothing, pending
  and start reopen, the first completion time kept; dismiss idempotent, start keeps the steps; unknown step 404, bad
  state 422; the demo seed and an organisation without a row are not offered, the first asset creates the row without
  offering it; name and currency: ETag, 428, 412, unknown currency and blank name 422, trimmed, `/v1/auth/me` follows,
  audit and outbox, the custody ETag goes stale; first asset recorded once; 100th asset recorded once whatever path made
  the 99 before it, archived assets not counted; first label sheet recorded once through the real label job; isolation:
  B's guide and activation untouched by A's, in B's RLS context only B's row, no row without a context, an update of A's
  row from B's context changes nothing and an insert is refused by the policy; an invited owner's first sign-in finds the
  guide open. Operator console e2e (+1): the activation and guide status in the list after the owner's first asset and a
  skipped step, the stored overview columns, `app_operator` still denied on `app.tenant_onboarding`. Route replay (B's
  own guide and settings, A's ETag and guide document unchanged) and scoped replay (all six org-only 403) know the routes.
  API unit (+5): `onboarding.test.ts` (dto, defensive step parsing, schemas, currency, org-only permission). Web unit
  (+7): `setup-screen.test.tsx` (6: steps, start recorded, skip all to completion, save name and currency, put back,
  hide and show, card redirect the first time, card progress and Hide, nothing for a set-up organisation and for other
  roles, axe) and the organisation screen (rename, empty name refused); the operator list's Activation column. Web mock
  e2e `e2e/setup-guide.spec.ts` (4, axe): the invited owner lands in the guide, names the organisation (the shell
  follows), picks INR, invites a teammate through the dialog, skips the rest, completed, no card and no redirect
  afterwards; skip, card, Hide, Settings, Show again; a set-up organisation sees no card; an Asset manager sees no card,
  no Settings entry and the 403 page.
- **Results:** API unit **722** (61 files; 717 before); API e2e **925/925 direct** and **925/925 through PgBouncer**
  (82 files, 0 skipped by `assert-no-skips`; 910 before, +15; without ClamAV, so the clamd variants of `test/files` are
  not generated); web unit **1073** (94 files; 1066 before); web mock e2e **931/931** (927 before, +4); turbo `lint typecheck test build --force` **24/24**;
  `format:check`, `gen-api-md --check`, api-client `generate:check`, Redocly 2.79.0 valid.
- **Not verified:**
  - The founder's [0.4.0 first-run set-up checklist](acceptance/m4-checklist.md) on the real local stack (a real
    invitation from Mailpit, the real worker rendering the first label sheet, the operator console refreshing the
    dates); `e2e-real` (the Playwright real-stack project) was not run (no api/web containers built here); the seeded
    Acme owner is `not_offered`, so it should be unaffected.
  - The phone app is unchanged and was not run (owners set up on the web).
  - Concurrency under load: the skip-locked activation writes were proven correct functionally, not measured under a
    concurrent import; an organisation created before 0233 whose very first event comes from two transactions at once
    waits once on the row's insert (ON CONFLICT on an uncommitted row).
  - CI on GitHub was not run.

### B.57 The sign-in on its own database role - 2026-12-04 (unreleased, in 0.4.0)

- **Scope:** branch `worktree-agent-a0e98ef464314ceb7` from `main` `ed5fe1b` (0.3.6 released; 0.3.7 and the 0.4.0
  stories B.53-B.56 in). M4-DB-01, closing ED-05. Decision ED-61. Migration **0240**; new database role
  **`app_identity`**, variable **`IDENTITY_DATABASE_URL`** (api only). No contract change (API.md, openapi.yaml and the
  api-client untouched). Built and tested on its own compose project `atrole` (postgres, pgbouncer, mailpit, minio on
  ports 57433, 57432, 57025/57825, 57900-57901; no ClamAV), first migrated to **0233 by `main`'s code** with the old
  roles, so the upgrade was exercised on a database that predates the change.
- **Database:** `01-roles.sql` creates `app_identity` (login, NOINHERIT, member of nothing, search_path `identity`);
  PgBouncer userlist line. Migration 0240 grants it exactly the sign-in tables (ED-61 table: no USAGE on schema `app`,
  no operator table, the security log INSERT only, the directory SELECT plus UPDATE of `status`) and revokes from
  `app_user` every identity table but `tenant_directory`, where it keeps SELECT and INSERT. On the `atrole` database
  at 0233: `migrate` first refused with "role app_identity does not exist: run docker/postgres/init/01-roles.sql ...";
  after the compose one-shots `postgres-roles` and `pgbouncer-reload` (what every `up` runs) it applied, and
  `schema:lint` printed "schema lint OK (0 violations); role audit OK". By hand: `app_user` `select count(*) from
  identity.credential` -> "permission denied for table credential"; `app_identity` through PgBouncer reads it and gets
  "permission denied for schema app" on `app.asset`.
- **Role audit:** `auditRoles` now checks three exact sets **both ways** with one routine (`auditRolePrivileges`: a
  privilege beyond the set is "<role> has X on t", a missing one "<role> lacks X on t", column grants likewise):
  `app_identity`, `app_operator` (unchanged set) and `app_user` in schema `identity`; plus the ordinary-role checks
  (no CREATEROLE / CREATEDB / REPLICATION / CREATE, member of nothing, owns nothing, no USAGE on `app`).
- **API:** `IdentityDb` (`src/identity/identity-db.ts`, a second `TenancyService` on the new URL, `tx()` only; the
  transaction type `IdentityTx` is branded, so the compiler refuses a tenant `Tx` where sign-in rows are written).
  Moved onto it: the identity lookups, sessions (create, rotate, touch, list, revoke), phone codes and tokens
  (redeem, refresh, revoke, replay), MFA (enrol, confirm, verify, recovery codes, disable, admin reset), throttling
  (including the scan-resolve miss counter, whose in-transaction variant is gone), password reset, invitations, user
  management (email lookup, status, archive), API-key lookups, Switch organisation, the bootstrap, the demo seed and
  logins, the directory's status change (suspend / reactivate). No transaction spans the two pools; the commit order of
  every flow follows ED-61 (spent secrets and revocations first, new factors / passwords / email lookups last, rows
  that point at a new tenant row after the tenant commit through the new `afterTenantCommit` of `tenancy`). `/readyz`
  checks the sign-in pool. `bootstrapTenant`, `addUser`, `seedDemoData` and `seedDemoLogins` take both pools; the
  CLI's `tenant:create` and `seed` read `IDENTITY_DATABASE_URL`; the seed of `migrate` uses a second pool on the
  owner URL.
- **Config and stack:** env `IDENTITY_DATABASE_URL` (required when `APP_ROLE=api`); compose sets it on the **api
  service only** (`docker compose config` shows it once); `.env.example`, CI (both e2e steps and the CLI step),
  `turbo.json` pass-through; the e2e support derives it from `DATABASE_URL` with the dev credentials.
- **Tests added or changed:** API e2e `test/isolation/identity-role.e2e.test.ts` (5, direct and through PgBouncer):
  `app_user` 42501 on `identity.credential` (SELECT of the hash) and on every other sign-in and operator table, and on
  a forged session insert, a password update and a throttle delete; it still reads the directory but cannot change
  or delete a row; `app_identity` reads the sign-in tables, gets 42501 on six tenant tables, the operator tables and
  the security log, may update a status but not a slug, cannot delete a password; sign-in, `GET /v1/auth/me` and
  sign-out through the new pool; the role audit clean and catching a widened grant on each side, a lost grant and a
  widened column grant. `control-plane-identity.e2e.test.ts`: the identity rows written through the sign-in pool,
  the sign-in role refused on every tenant table, the security log unreadable by both runtime roles. The existing
  auth, phone, MFA, reset, invitation, switch, operator, onboarding, user and API-key suites run unchanged against the
  new code. API unit: config (`IDENTITY_DATABASE_URL` required for the api only), readiness with a failing sign-in
  pool (503), every unit config given the new variable.
- **Results:** API unit **724** (61 files; 722 before, +2); `tsc --noEmit`, ESLint and `prettier --check .` clean. API
  e2e through PgBouncer **930/930**, 0 skipped (`assert-no-skips`; 83 files; 925 before, +5). Direct: **925 passed**
  and the 5 tests of `test/health.e2e.test.ts` reported skipped, because that file built its config without the new
  variable (its `beforeAll` failed); fixed, the file alone 5/5 direct, and it is in the pooled 930. Both runs on
  `atrole` without ClamAV (the clamd variants of `test/files` are not generated, as in B.54-B.56).
- **Not verified here** (done on the combined branch with M4-DB-02 and recorded in B.58): the compose smoke path (a
  fresh `up` with the built image), the upgrade of a whole running stack with `docker compose up -d --build`, the
  phone app's `test:live` against such a stack, turbo across the workspace. CI on GitHub was not run. The founder's
  [0.4.0 database roles checklist](acceptance/m4-checklist.md#040-checklist-database-roles-and-retention).

### B.58 Retention, offboarding and erasure on a retention role - 2026-12-04 (unreleased, in 0.4.0)

- **Scope:** the same branch, on top of B.57. M4-DB-02 (after ED-06; serves M4-CLD-03). Decision ED-62. Migration
  **0241**; new database role **`app_retention`**, variable **`RETENTION_DATABASE_URL`** (scheduler only), settings
  `AUDIT_LOG_RETENTION_MONTHS` (36) and `ASSET_HISTORY_RETENTION_MONTHS` (84); CLI `tenant:purge`, `person:erase`,
  `retention:run`. Contract: only the description of `OperatorAuditEvent.action` (three new action codes) through
  `gen.mjs`; openapi.yaml and the api-client regenerated (API.md unchanged by the generator); Redocly 2.79.0 valid.
- **Database:** `01-roles.sql` creates `app_retention` (login, NOINHERIT, member of nothing) and makes `app_owner` a
  member of it; PgBouncer userlist line. Migration 0241 (refuses without the role or the membership): SELECT and
  DELETE on every tenant table (parents only), column UPDATE of the personal fields of `person` and `user_account`,
  SELECT and DELETE on the organisation's sign-in, directory and overview rows (UPDATE of the directory's status),
  INSERT on `identity.operator_audit`, EXECUTE on the two model-stock trigger functions; `apply_tenant_conventions`
  replaced (grants every later tenant table to the role); `ensure_partitions` replaced (hands each new monthly
  partition to `app_retention`); the existing monthly partitions handed over. **Found on the way:** PostgreSQL wants a
  new owner to hold CREATE on the schema at the moment of `ALTER ... OWNER` (the first apply failed with
  "permission denied for schema app"): granted and revoked inside the same transaction, and the role audit now
  reports CREATE on `app` / `identity` / `public` for any narrow role. On `atrole`: 0241 applied, `schema:lint` clean;
  the monthly partitions belong to `app_retention`, the parents and default partitions to `app_owner`; `app_retention`
  has no CREATE on `app`, no INSERT on the audit log.
- **Role audit:** `auditRetentionRole`: the exact set computed from the catalogue (every tenant table SELECT +
  DELETE, nothing else; columns; identity rows; operator audit INSERT), it owns exactly the monthly partitions of the
  two tables and every one of them, `app_owner` is a member; `app_user` is a member of no role.
- **API:** `src/retention` (`purgeTenant`, `erasePerson`, `dropExpiredPartitions`), run as `app_retention` through
  its own `TenancyService` (purge and erasure) or a direct client (the partition drop). The purge deletes every
  tenant table's rows (from the catalogue) and the organisation's identity rows in one statement of writable CTEs,
  after the stored files (storage port), and writes `operator.organisation.purged` in the same transaction. The
  erasure deletes and anonymises as ED-62 lists, `operator.person.erased` (ids and counts only). The drop takes its
  locks with NOWAIT under a 200 ms `lock_timeout` and retries like `ensurePartitions`, writing
  `operator.retention.partitions_dropped`. The scheduler's `maintenance.partition-rotate` job runs the drop after
  creating the coming months (skipped and logged without the variable). Compose: the scheduler gets the variable and
  the two settings; the CLI runs in the scheduler's container.
- **Tests added:** API e2e `test/retention/retention.e2e.test.ts` (9, direct and through PgBouncer), two organisations
  each with an asset, a history row, an asset photo, a person without a login and their photo (fake storage):
  `app_user` 42501 on DELETE / TRUNCATE of the audit log and the history, DROP of a monthly partition and DELETE of the
  directory; the retention role 42501 on INSERT and UPDATE of the audit log and INSERT of a tenant row, zero rows
  without a tenant context; the purge refused for a wrong confirmation, an unknown slug and an active organisation
  (nothing changed); after suspending A: every tenant table and identity table of A at zero rows, every stored file of
  A gone, **B's row counts identical table by table** and its files present, A's admin refused at sign-in, B's admin
  signs in, one `operator.organisation.purged` row with the counts; erasure refused for B's only administrator and a
  wrong confirmation; erasing an invited and MFA-enrolled login of B by its address in capitals: its sign-in rows at
  zero (password, factor, codes, sessions...), user and person anonymised and archived, its photo and stored file
  gone, the audit rows about and by it kept row for row, its session dead and its sign-in refused, the other login of
  B untouched and still signed in, the operator audit row naming ids and never the address; erasing a person without a
  login by id removes their photo and keeps the asset's; partitions of 2001 created by the owner belong to
  `app_retention`, `app_user` cannot drop them, the drop removes the four months, keeps the current month and is
  audited; the role audit clean and catching a widened grant, a lost grant and a partition it does not own. API unit:
  `retentionCutoff`, the drop on a scripted client (nothing to drop writes nothing; NOWAIT locks, drops, audit and
  commit in one transaction; a busy lock retried; other errors not), the retention settings.
- **Results (the combined branch, B.57 and B.58):** API unit **729** (62 files); API e2e direct **939/939**, 0 skipped
  (`assert-no-skips`; 84 files; 930 after B.57, +9); through PgBouncer **938/939** on the first run: the live contract
  test failed because the api's bundled `openapi.generated.json` was older than the regenerated `openapi.yaml` (the
  suite was started with vitest directly, without the `ensure-generated` step of `test:e2e`); bundled again, that file
  5/5 through PgBouncer and direct. Both on `atrole` without ClamAV. Turbo `lint typecheck test build --force` **24/24**
  (web unit 1073, mobile unit 390, api 729, schemas 19, api-client 15, ui-tokens 22); `prettier --check .`,
  `gen-api-md --check`, api-client `generate:check`, Redocly 2.79.0 valid.
- **Upgrade path** (project `atroleup`, ports 56300-56901): `main` at `ed5fe1b` built and started with
  `docker compose up -d --build` (0233, roles app_owner / app_user / app_operator, demo seed), a browser session opened as
  `technician@acme.example`; then this branch's `docker compose up -d --build` on the same volumes: `postgres-roles`,
  `pgbouncer-reload` and `migrate` exited 0 ("applied": 0240, 0241), api, worker and scheduler healthy, `/readyz` ready with
  `identity_db: ok`, **the session opened before the upgrade still served `/v1/auth/me` (200)**, sign-in of the technician
  (authenticated) and the owner (`mfa_required`), `app_user` "permission denied for table credential", `app_identity`
  "permission denied for schema app", `schema:lint` in the migrate container OK. In the scheduler container:
  `retention:run` (nothing to drop), `tenant:purge` of active Globex refused, a test organisation created with
  `tenant:create` in the api container, its invitation accepted, suspended, then purged (`operator.organisation.purged` by
  `cli:node`, directory row gone, its owner's sign-in 401), `person:erase` of `viewer@acme.example` (sign-in 401, the
  technician still signs in), Acme's only administrator refused. **Mobile `test:live`** against this upgraded stack
  (`MOBILE_IT_SERVER=http://localhost:56300`, Mailpit 56825): **101 passed, 2 skipped** (the real 15-minute expiry; the
  first run lost the three screen suites to unbuilt workspace packages, `@assettracker/ui-tokens` among them; built and
  rerun, 5/5), including the phone's sign-in, refresh and Switch organisation (`live-switch`, both fetch variants).
- **Compose smoke path** (`scripts/ci/compose-smoke.sh`, a fresh project `atrolesmoke`, image built from the branch):
  PASS (`/readyz` with `identity_db: ok`, the demo viewer signed in through the new role, worker and scheduler healthy).
- **Not verified:** the scheduler's daily drop on the upgraded stack (that day's partition job had already run before
  the upgrade; the same function ran through `retention:run` and the e2e test); CI on GitHub; an operator-console button
  for the purge (not built); the founder's [0.4.0 database roles and retention checklist](acceptance/m4-checklist.md#040-checklist-database-roles-and-retention).
  Stacks `atrole`, `atroleup` and `atrolesmoke` were removed afterwards (`down -v`).
- **After the rebase on `main` `5c7ab19`** (full data export, B.59: migration 0260 now runs after 0240/0241; contract
  regenerated from `gen.mjs`, 248 operations): `app.data_export` gets SELECT + DELETE for `app_retention` through
  `create_tenant_table` / `apply_tenant_conventions` (checked on a fresh database, and the role audit covers it from the
  catalogue); on a database where 0260 ran before 0240/0241 (main's stack), 0241's grant loop covers it. The purge
  now deletes the organisation's export archives through the storage port with their rows; an erasure deletes every
  existing export archive of the organisation with its row and is refused while an export is queued or running
  (ED-62); the retention e2e seeds a finished export in both organisations and a queued one for the refusal. The
  export job reads only schema `app` as `app_user` (no identity table); `withSeparateTenantTx` opens its own
  outermost transaction, so `afterTenantCommit` work registered inside it runs after that one's commit. Main's
  `data-export-perf` test still called `seedDemoData` with one pool: fixed. **Results:** API unit **738**; API e2e
  through PgBouncer **953/953**, 0 skipped; direct **952/953** with that perf test failing before the fix, then 2/2;
  web unit **1083**, web mock e2e **934/934**; mobile `test --ci` **390**; turbo `lint typecheck test build --force`
  **24/24**; `format:check`, `gen-api-md --check`, api-client `generate:check`, Redocly valid; compose smoke **PASS**
  (fresh project). **Upgrade from `main` at 0260** (`atroleup`): main's image up with the demo seed and a session,
  then this branch's `docker compose up -d --build`: 0240 and 0241 applied, the old session 200, `/readyz` ready with
  `identity_db`, `app_user` refused on `identity.credential`, monthly partitions owned by `app_retention`,
  `schema:lint` OK; a test organisation's real export archive in MinIO removed by `tenant:purge`
  (`app.data_export`: 1, 1 file); `person:erase` on Acme; mobile `test:live` **101 passed, 2 skipped**. All stacks
  removed afterwards.

### B.59 Full data export - 2026-12-04 (unreleased, in 0.4.0)

- **Scope:** branch `worktree-agent-aba612b4818da9641` from `main` `ed5fe1b` (0.3.6 released; 0.3.7 and the 0.4.0 operator
  console, Switch organisation and set-up guide already in). M4-SHA-02. Decision ED-63. Migration 0260 (0260-0269
  reserved); contract tag Organisation (4 operations, 248 in all). Built and tested on a fresh compose project `atexp`
  (postgres, pgbouncer, mailpit, minio on ports 58433, 58432, 58825/58025, 58900-58901; no ClamAV, no api/worker
  containers; migrations from the local build), removed afterwards (`down -v`). No new dependency (the zip is fflate's
  streaming writer, already used by the import templates; the tests read it back with yauzl, already a dependency).
- **Database:** `app.data_export` (FORCE RLS through `create_tenant_table`; select, insert, update): status, phase,
  progress, counts, size, tenant-prefixed storage key, expiry; one queued or running export per organisation (partial
  unique index on `(tenant_id, (true))`, the constant keeping Prisma from reading a one-to-one relation into it).
  `schema:lint` and the role audit clean; Prisma schema regenerated with `db:pull`; `schema.sql` updated.
- **API:** module `src/data-export` (facade; domain module in the lint lists): the catalogue (36 exported tables, 14 not
  exported with a reason; generated, storage and secret-looking columns never), the archive builder (keyset pages of
  `to_jsonb(row) - excluded` under RLS, CSV entries and a temporary JSON bundle, import files in the importers' layout,
  the originals of clean live files, manifest and README), the streaming zip writer (backpressure, 4 GiB and 65,000
  entry limits), the runner (`data_export.run`, reads in the job transaction, phase / progress / outcome with audit and
  outbox in `withSeparateTenantTx`, stored through the new `StorageAdapter.writeFile`, one retry, the object removed
  again on a later failure) and the sweep (`data_export.sweep` hourly: expiry after `DATA_EXPORT_RETENTION_DAYS`, lost
  runs failed), the service (`organisation:manage`; API keys 403; 409 for a second export or a link without an archive;
  `export.requested` / `export.downloaded` audited as sensitive reads) and notification types `data_export.ready` /
  `data_export.failed` (email immediately by default). Contract through `gen.mjs`; openapi.yaml, API.md, api-client
  regenerated; Redocly 2.79.0 valid.
- **Web:** Settings > **Data export** (section `data-export`, `organisation:manage`): the explanation, Export all data,
  progress polled every 2 s in a live region, ready / failed banner, history with Download (a fresh link each time);
  a link from Settings > Organisation; the two notification types; mock handlers for the four operations.
- **Tests added:** API e2e `test/data-export/data-export.e2e.test.ts` (12, direct and through PgBouncer): the handlers
  and queues; every other role, a location-scoped Administrator and an API key scoped to `organisation:manage` 403 on
  all four routes; one at a time (409); another organisation 404 on the id and the link, empty history; queued with an
  ids-only payload, run by the worker, the counts equal to every table's rows (audit log in its window), status
  `succeeded`, the link valid for the configured 2 minutes, audit `export.requested` -> `data_export.completed` ->
  `export.downloaded`, outbox `data_export.ready`, the bell and the email; the archive read back entry by entry with
  CRC-32 checks: every `data/<entity>.csv`, its rows equal to `data.json` and the manifest, custom data and the open
  check-out present, generated columns absent, the formula guard in the CSV and the exact text in the JSON, the PDF's
  bytes identical under `files/<id>/<name>`, the README; **no secrets**: the organisation's argon2 password hashes and
  session token hashes (hex and base64) appear nowhere, no `$argon2`, `password_hash`, `secret_encrypted`, `token_hash`,
  `code_hash`, `key_hash` in any data file, no manifest column matching the secret pattern; **isolation**: every
  `tenant_id` in the bundle is the organisation's, another organisation's id and marker names appear in no entry;
  every table of schema `app` classified (and nothing classified that does not exist); the history shared by a second
  administrator, who may download; retention: not due left alone, due -> `expired`, object gone, row kept, the link of
  the expired archive 404, `data_export.expired` audited; a run lost 3 hours ago ended by the sweep and a new export
  succeeds; storage failing twice -> `failed` with a sentence and `data_export.failed`; **round trip**: a fresh
  organisation (with the custom field created) imports `import/locations.csv`, `departments.csv`, `people.csv`,
  `assets.csv` through analyze, mapping, dry run (0 errors) and commit, and its own export's import files equal the
  original's row for row (locations with their tree, departments, people with department and location, assets with
  category, manufacturer, model, status, location path, department, vendor, holder, dates, cost, currency, order
  number, notes and the custom field), and the catalogue names came along. Perf `test/perf/data-export-perf.e2e.test.ts`
  (2). Route replay (B's own export accepted, A's 404, A's history unchanged), scoped replay (all four 403) and the job
  payload lint (the `data_export.run` producer) know the new routes and queue. API unit (+9) `data-export.test.ts`:
  catalogue (unique, safe identifiers, the story's entities, credentials not exported, excluded columns), safe archive
  paths, a 5,000-line CSV and a 200 KB stored file streamed and read back, the entry limit, the README, `writeFile` on
  the local and fake drivers and the signed link's expiry with a clock (valid, then `expired` after its TTL). Web unit
  (+10: the screen 6, the mock handlers 4) and web mock e2e `e2e/data-export.spec.ts` (+3, axe).
- **Performance** (local stack, direct connection, local storage driver, this workstation): the demo organisation (210
  assets, 855 rows in 36 files, no files) in **0.2 s**, archive **146 KB**; a generated organisation with **10,000
  assets** and 10,000 history rows (20,035 rows) in **1.3-1.8 s**, archive **2.9 MB** (43 entries). Memory stays flat
  (rows are streamed to disk; the only set held is the ids of included attachments). Files add the time to copy them
  from storage.
- **Results:** API unit **731** (62 files; 722 before); API e2e **939/939 direct** and **939/939 through PgBouncer**
  (84 files, 0 skipped by `assert-no-skips`; 925 before, +14; without ClamAV, so the clamd variants of `test/files` are
  not generated); web unit **1083** (96 files; 1073 before); web mock e2e **934/934** (931 before, +3); turbo `lint
  typecheck test build` 24/24; `format:check`, `gen-api-md --check`, api-client `generate:check`, Redocly 2.79.0
  valid, `scripts/ci/audit.mjs` OK.
- **Not verified:**
  - The founder's [0.4.0 data export checklist](acceptance/m4-checklist.md) on the real local stack: the compose
    worker running the job, the real ready mail in Mailpit, a real download through the browser and the import of the
    files by hand; `e2e-real` was not run (no api/web containers built here).
  - S3 (MinIO) for the archive itself: `writeFile` streams a file with a known length in one PUT; the e2e suite stores
    the archive with the local driver (the S3 adapter's other operations run against MinIO in `test/files`).
  - An archive near the 4 GiB limit, organisations with tens of thousands of files, and an export through PgBouncer that
    takes longer than a few seconds (the reading transaction holds one pooled connection for its whole run, up to 55
    minutes).
  - No consistent snapshot across tables (READ COMMITTED): rows written during an export may or may not be included.
  - CI on GitHub was not run.

### B.60 Automated run of the 0.4.0 checklist - 2026-12-04 (no version)

- **Scope:** `main` `a98fffd`; every section of the [0.4.0 checklist](acceptance/m4-checklist.md) in the order its
  "Before you start" gives, by the method of B.50; [run file](acceptance/m4-checklist-run-2026-12-04.md). No API, web
  or app code changed; one new test walk.
- **Method:** compose project `atm4run` (ports 61000-61999, own env file, ClamAV on), first built from `1f85655` (before
  migration 0232) with the demo seed and two browser sessions, then upgraded on `main` with `docker compose up -d
  --build` (postgres-roles, pgbouncer-reload, migrate exit 0; 0232, 0233, 0240, 0241, 0260 applied; the old sessions
  kept). Web: the production export behind `serve-static.mjs --proxy`, Playwright with Chrome, TOTP codes from the
  setup keys, Mailpit's API. Phone: `apps/mobile/src/integration/live-checklist-m4.test.tsx` renders the real
  expo-router app (switch steps 14-24 with both fetch variants, database steps 8-11), airplane mode = the chaos proxy
  `down` plus the phone's network event; a hand-off lets Playwright read **Signed-in devices** and sign the phone out
  (switch 23, database 10-11). Operator step 21 waited out (15 min 40 s untouched). The data export was unzipped and
  searched, its import files imported through the wizard into a new organisation and that organisation's own export
  compared row for row. The stack was removed afterwards (`down -v --rmi local`).
- **Results:** database roles and retention **21 OK**; operator console **23 OK, 1 Not OK** (17); switch organisation
  **29 OK** (A-E and 1-13 web, 14-24 code); first-run set-up **19 OK**; data export **17 OK**; the walk's final run
  **3 passed**.
- **Found (reported, not fixed):** (1) signing in to a suspended organisation reads "You do not have access to this."
  instead of the API's "This workspace is not active." (`app/login/login-screen.tsx` shows `error.forbidden` of
  `toUiError` and drops the problem's `detail`); (2) an open session of a suspended organisation (the one of the
  accepted invitation) shows "We could not check your session. The server did not answer..." because a `403` of
  `/v1/auth/me` becomes the auth context's `error` state (`components/auth/require-auth.tsx`); (3) minor: the export's
  size reads 150 KB on the screen and 147 KB in the mail and the bell (1000 vs 1024). Observations: Users and People
  have no "show archived" (an erased person cannot be seen on the web), the export README names the package version
  0.3.6, select options made in the field builder get label-derived values so a round trip stores other values for
  them, the console shows "Set-up: not counted yet" for the demo organisations right after the upgrade.
- **Checklist text corrected:** database step 9 after the switch set-up; switch E (**Set up**, **Verify and turn
  on**); switch 16-17 (the queue is sent by itself when the connection is back, so the waiting state is seen in
  airplane mode); the operator sign-in error text (5, 23); **Create organisation** and **Base currency**; the slug
  error; the invitation's fields and landing page; **Print label (1)**; the export's quick progress, the bell's
  **View**, "password" as the audit sign-in method; the purge's audit row (`cli:node`, organisation `-`); no "show
  archived" for the erased person.
- **Not verifiable here:** Expo Go on a real iPhone and Android phone (the look, real airplane mode, the camera, a real
  restart), an authenticator app on a phone 👤.
- **2026-12-04, fixed** (bugs 1-3; branch `worktree-agent-a7788c783c558e4fe`): (1, 2) a suspended organisation has
  its own problem code, **`403 tenant-inactive`** ("This workspace is not active. Contact your administrator."), for a
  right password (browser and phone), every browser session whichever way it began, phone tokens and their refresh
  (was `401 device-signed-out`, which signed the phone out) and API keys; credentials are kept; only sign-out still works
  (it was refused, so a signed-out session came back on reactivation), and `/v1/auth/me` adds the session's `csrf_token`
  so a reloaded page can sign out. The web shows the API's sentence on the sign-in page, the organisation choice, the
  two-step step and the invitation, and a full page **This workspace is not active** with **Sign out** for an open
  session (auth state `tenant_inactive`, never "server did not answer"); the phone the same screen over the signed-in
  area (signed in, queue kept, back by itself after a reactivation). The run's `401` for a signed-in session was not
  reproducible: both session kinds take the same check after the session's own validity (e2e for both); a `401` means
  the session had already ended (idle). ED-58 amended. (3) the mail and the bell use the web's decimal size rule
  (150,233 bytes = "150 KB" everywhere). Checklist operator 17-18 expected text updated. Tests: API unit 740; API e2e
  981/981 direct and 981/981 through PgBouncer, no skips (own compose project `atfix60`, ports 62xxx, removed with
  `down -v` afterwards; the new e2e covers both session origins, the phone and an API key, sign-out and reactivation);
  web unit 1088; web mock e2e 939 (new `suspended-organisation.spec.ts`); mobile 409; `test:live` 104 passed, 2
  skipped by design (the opt-in 15-minute token expiry, `MOBILE_IT_REAL_EXPIRY`, once per fetch variant), including `live-checklist-m4` unchanged (the bottom sheet did not affect it);
  `turbo lint typecheck test build` 24/24; `format:check` clean. Not verified: a real browser by hand and a real
  phone.

### B.61 Upgrade mechanics: the migration classifier and the upgrade test - 2026-12-07 (unreleased, in 0.4.0)

- **Scope:** branch `worktree-agent-a595ede1d4edbf082` from `main` `94505e9`, `b3ba934` merged in. M4-REL-03, the Cloud
  part (the backup prompt and rollback by digest wait for the Self-hosted edition). Decision ED-64. No migration, no API
  or app change, no new dependency.
- **Built:** `apps/api/scripts/migration-classifier.mjs` (plain Node, no build; with `migration-classifier.d.mts` for
  the tests): SQL lexer, a schema model replayed from 0001, a class per statement (expand, contract, data, unknown),
  `-- contract:` markers verified against the release tags and `-- compatible:` markers, failures for CONCURRENTLY in a
  transactional file and table rewrites, warnings for index builds without CONCURRENTLY, validation scans and backfills
  in the migration. CI: two steps in `Lint, typecheck, test, build` (fetch the `v*` tags at depth 1, run the
  classifier; enforced after **0260**). `scripts/ci/upgrade-test.sh` with `scripts/ci/upgrade-smoke.mjs` and the nightly
  workflow `.github/workflows/upgrade.yml` (not required). Docs: developer guide "Writing migrations: expand and
  contract", ci.md section 7, ED-64, ADR 0001 note.
- **The past migrations, classified once** (`node apps/api/scripts/migration-classifier.mjs --all`; nothing changed in
  them): 45 migrations, 496 statements: **469 expand, 12 contract, 2 data, 13 unknown**. **8 migrations** held a
  contract step and 10 an unknown one (all `DO` blocks); under today's rule **16** would have failed CI (the 8 with a
  contract step and the 10 with a `DO` block; 0040 and 0240 are in both). The contract steps:
  - 0030: `asset_tag_counter_prefix_check` replaced by a regular expression (wider, but not provable), the unique
    index `asset_tag_uq` dropped and re-created on the new stored key `asset_tag_key` (same rule, other keys), and
    three stored generated columns added to `app.asset` (a table rewrite);
  - 0040: foreign keys on the existing `asset.location_id` and `role_assignment.scope_location_id`;
  - 0050: the check `attachment_clean_needs_upload` on existing attachment columns;
  - 0080 and 0120: foreign keys on the existing `assignment.accessory_id` and `assignment.loaner_pool_id`;
  - 0140: `DROP DEFAULT` on `loaner_pool.default_loan_days`;
  - 0210: the check `session_client_shape_check` on existing `identity.session` columns;
  - **0240** (0.4.0): `REVOKE` of the sign-in tables from `app_user`. This one really breaks the previous release
    (below). The others were harmless in practice (the foreign keys were placeholder columns the previous code left
    NULL, the checks matched what it wrote, 0030's rule was equivalent), which is what the markers and the upgrade test
    now make explicit instead of assumed.
  - Warnings only (not failures): 36, mostly indexes built without CONCURRENTLY on existing tables and constraints
    validated under the table's lock, all on tables that were small then.
- **Upgrade test, run locally** (compose project `atrel`, env file with ports 63300/63301/63433/63432/63025/63825/
  63900/63901/63310; images `assettracker-api:atrel-v0.3.6` from `git archive v0.3.6` and `assettracker-api:atrel-new`
  of this branch; three runs, the first stopped by a Windows env-file path, fixed with `cygpath`; `down -v` each time,
  no container or volume left): **baseline PASS** (0.3.6 on its own schema: ready, health, sign in, list, check-out
  of CHR-00010 to a person, listed as checked out, check-in); the upgrade applied 5 migrations (0232, 0233, 0240, 0241,
  0260; 40 -> 45); **0.3.6 against the 0.4.0 schema: sign-in FAILS** with 500, logged as `42501 permission denied
  for table auth_throttle` (0240), for the api that kept running and for a restarted one; ready and health pass; the
  0.3.6 worker and scheduler stay healthy; **the new api on the upgraded database PASS**. So the script exits 1, as it
  must: a rolling deploy from 0.3.6 to 0.4.0 has a sign-in outage on the old tasks until they are replaced. Accepted
  (ED-64): 0.4.0 is the first Cloud deployment, nothing runs 0.3.6 in the Cloud; the nightly run turns green once
  0.4.0 is tagged and becomes the base.
- **Tests:** classifier unit tests `apps/api/src/db/migration-classifier.test.ts` (**76**: splitting with strings,
  dollar quotes, nested comments and `E''` strings; 25 expand cases, 21 contract cases, data and unknown cases;
  markers valid and five invalid forms, no tags, a migration in its own release, `-- compatible:`; CONCURRENTLY in a
  transaction; table rewrites; Postgres's check naming; the shipped migrations: nothing after 0260 fails, every
  statement parses, 0240 found as a contract). A real `0270` in a copy of the migrations (unmarked drop, a valid marker
  against `v0.3.6` and migration 0231, a marker naming 0260 which is in no release, CONCURRENTLY in a transaction)
  printed the three expected errors and exit 1 with the real tags. API unit **816** (64 files; 740 before, +76); turbo
  `lint typecheck test build` 24/24; `format:check` clean; the two workflow files parse (YAML).
- **Not verified:**
  - CI on GitHub: the tag fetch in the shallow checkout and the nightly `upgrade.yml` (two image builds, the
    `fetch-depth: 0` checkout); actionlint was not run (not installed here, and pulling its image was not allowed).
  - The API e2e suites (no API code changed).
  - Whether the code really stopped using what a `-- contract:` marker says: the marker states it, review checks it.
  - Meaning changes of a column (same type, new values or units) are invisible to the classifier.
### B.62 Security review before real users - 2026-12-07 (unreleased, in 0.4.0)

- **Scope:** M4-SHA-04 on `main` `b3ba934` (0.4.0 unreleased) and the fixes below, branch
  `worktree-agent-a28c266d03f3cfbfe`; decision ED-65; report and ASVS 4.0.3 L2 self-assessment
  [engineering/security-review-2026-12.md](engineering/security-review-2026-12.md); threat model section 8a (the hosted
  Cloud beta). Every API route (the operator, switch, onboarding, data export routes included), the retention CLI,
  the web and phone clients, the Dockerfile, the dev compose file and the CI security jobs.
- **Method:** four fresh reviewers, each with only the repository and an adversarial brief for one area
  (authentication and sessions; isolation and authorisation; input, secrets and errors; web, phone and
  infrastructure); every reported finding reproduced by a test that **failed before the fix** against a live stack
  (own compose project `atsec`, ports 64xxx, own env file; Postgres, PgBouncer, MinIO, ClamAV, Mailpit), then fixed in
  a small commit per area. Scans: `pnpm audit`, `scripts/ci/audit.mjs`, gitleaks 8.30.1 over the history (816 commits)
  and the tracked tree, Trivy 0.76.2 over the API image built from `apps/api/Dockerfile`.
- **Findings and fixes** (report section 2):
  - **High, fixed:** SR-01, cross-organisation takeover: an administrator changed an email to another organisation's
    person and switched into that login without a password. An email change now ends every sign-in of the user and
    deletes the login's password and open links (migration 0280: `app_identity` DELETE on `identity.credential`; role
    audit updated). Commit `f7955c1`.
  - **Medium, fixed:** SR-02 data export by API key (`1fd7e98`); SR-05 ReDoS in the import number parser, 330 ms per
    cell (`cc55761`); SR-06 XLSX text node without a cap (`5970ba2`); SR-10 phone links and QR codes connected to any
    server by themselves (`144995e`); SR-11 no anti-framing for the web, the edge headers now written once
    (`e18c0e3`; the Cloud edge must copy them, M4-CLD-01).
  - **Low, fixed:** SR-03 exports without a re-checked read permission (`5994032`); SR-04 label logo outside the
    location scope (`d43b52d`); SR-07 invitation and file-link secrets in request logs and span names (`21d337f`);
    SR-08 prototype keys as sort and import keys (`741d136`); SR-09 no default `no-store`/`nosniff` (`60e6cd0`).
  - **Low, deferred:** SR-12 (suspended organisation not checked on reset and invitation acceptance; needs a contract
    change, no access results), SR-13 (sign-in time grows with the number of organisations), SR-16 (no web
    `script-src`; per-page hashes). **Founder:** SR-14 (pin Actions by SHA), SR-15 (dev compose ports), SR-17
    (`SCAN_REQUIRED` and `WEB_BASE_URL` in the Cloud configuration), SR-20 (CODEOWNERS). Info: SR-18, SR-19.
- **Scans:** production audit 0 high/critical (2 moderate, minimatch); full audit OK (4 moderate below the gate);
  gitleaks no leaks in history or tree; Trivy 0 fixable HIGH/CRITICAL, 0 secrets; the image runs as `uid=1000(node)`.
- **F-29:** an interim external test of the staging Cloud stack (3-5 days) before the first partner's data is
  recommended (report section 6).
- **Tests:** every fix has a test that failed before it (named in the report). API unit 744 (740 before); API e2e
  984/984 direct and 984/984 through PgBouncer, no skips (`assert-no-skips`; own compose project `atsec`, ports 64xxx,
  removed with `down -v` afterwards); web unit 1090; web mock e2e 939; mobile 409 (`jest --ci`); `turbo lint typecheck
  test build` 24/24 (a first run had one web unit failure under the parallel load that did not reproduce alone or on
  the rerun); `format:check` clean. The identity-role suite now checks the new DELETE grant by privilege (its old
  unfiltered `DELETE` would have removed every password of the test database once 0280 applied).
- **Not covered:** the Cloud stack (not built: TLS, trusted proxy value, secrets manager, backups, alerting, WAF); a
  device test of the phone change (screen tests only); the edge headers against a real CloudFront distribution;
  network-level denial of service.

### B.63 Software licences - 2026-12-07 (unreleased, in 0.5.1)

- **Scope:** branch `worktree-agent-af485f589a7c23b9f` from `main` `94505e9`, `b3ba934`, `67d4ec1` (ED-64, the
  migration classifier) and `16f71d1` (ED-65 security review, migration 0280; the asset summary fix) merged in. M5-LIC-01..04. Decision ED-66. Migration 0300 (expand-only; the classifier passes it,
  the one `DO` block marked `-- compatible:`). No new dependency.
- **Built:** `apps/api/src/licenses` (records, key encryption with the SecretBox, the audited reveal, seats with
  assign / unassign / reassign, a person's and an asset's seats, the expiry alert settings and the daily
  `expiry.alerts` job, CLI `alerts:expiry`); notification types `license.expiring`, `asset.warranty_expiring`
  (subscriptions, templates, org-wide recipients for licences); permissions `license:read` (every built-in role),
  `license:manage` and `license:reveal` (Asset manager; org-only); the data export catalogue (`licenses`,
  `license_seats`; `expiry_alert` not exported; the key excluded); the importer (`license`, `license_seat`; the key
  `[hidden]` in row reports and error files); category / manufacturer / vendor archive refused while a licence uses
  them; the grant rule of ED-26 now checks what an assignment confers (a location-scoped grant never carries the
  org-only permissions). Web: Licences list and page, seat dialogs, Show key, the Licences card on assets and people,
  Expiry alerts settings, licence categories, the two import types, the mock API and `e2e/licenses.spec.ts`. Contract:
  tag Licenses, 14 operations (262 in all), `no-free-seat`; openapi.yaml, API.md and the api-client regenerated
  (Redocly valid, `gen-api-md --check` and `generate:check` clean).
- **Found and fixed on the way:**
  - `license:read` was first org-only; the full suite then failed two ED-26 tests: a user manager whose other roles are
    limited to a site could no longer grant the Technician role at that site, nor manage a Viewer, because both roles
    now carry `license:read`. Fixed by making reading licences scoped (seats outside the scope hidden) and by checking
    a location-scoped grant against the permissions it really confers.
  - The seat guard trigger (a seat keeps its licence and holder) ran BEFORE the foreign keys, so the catalogue FK probe
    saw 23514 instead of 23503; it is an AFTER trigger now (the RI triggers fire first by name).
  - The licence list sorted by expiry needed a non-null keyset key: a generated `expiry_sort` (perpetual last).
  - The import row report and error CSV (readable with `import:read`, every role) would have shown the key cells;
    masked as `[hidden]`.
- **Tests:**
  - API unit: **837** after merging `16f71d1` (832 before it; +16 for the licences and their import) (licences 11: lead-time choice, settings parsing, ids-only events, the DTO never holds the
    key, schemas; importer 5).
  - API e2e, own compose project `atlic` (env file with ports 65433/65432/65025/65026/65090/65091/65310; `-p atlic`
    and `--env-file` every time; `down -v` after): **direct 998, pooled 998 after merging `16f71d1` (995 each before it), no skipped test**
    (`assert-no-skips`). New: `test/licenses/licenses.e2e.test.ts` (10): the key in no read, list, audit row,
    event, notification or stored plaintext; reveal for Administrator and Asset manager, 403 for Viewer, Technician,
    Auditor; key change and removal audited as `key_changed`; seats for a person and an asset, a second seat of one
    holder 409, over-assignment 409 `no-free-seat`; unassign, reassign, history, archive refused with seats;
    lowering seats -> over-assigned, the filters and the expiry sort with a cursor; **40 concurrent assignments on 7
    seats: exactly 7 succeed, 33 `no-free-seat`, 7 rows**; the database refuses a seat beyond the licence and a
    reopened seat; a site-limited reader sees only its seats and cannot manage or reveal; alerts once per lead time,
    the 30-day alert for 25 days left, the 7-day one later, re-armed by a renewal, off with empty lists, notifications
    in the bell; catalogue records used by a licence cannot be archived. `test/importer/license-import.e2e.test.ts`
    (3). Extended: route replay (14 licence routes, A's licence, seats and alert row unchanged), scope replay, the
    data export (licences and seats in the archive, no key column, the key text nowhere), retention (purge counts the
    three tables; an erased person's seat stays, reads "Erased person").
  - Speed (`test/perf/licenses-perf.e2e.test.ts`, 5,000 licences, 50,000 seats, direct, a shared developer machine,
    budgets not enforced without `PERF=1`): list 16 ms, by expiry 15 ms, over-assigned filter 124 ms, free-seats filter
    96 ms, expiring 16 ms, search 15 ms, the seats of one licence 12 ms, one assignment 40 ms.
  - Web: unit **1116** after the merge (1114 before); mock e2e (static export, full suite with axe) **950 passed**
    (before merging `16f71d1`; not run again after it); turbo `lint typecheck test build` 24/24 after the merge;
    `format:check` clean; the migration classifier OK with 0280 and 0300; Prisma schema without drift.
- **Not verified:**
  - CI on GitHub; the real-stack web e2e (`e2e-real`) and the phone app (no licence on the phone's asset card yet).
  - No log-capture test: the key is never passed to a logger (code review; pino request logs do not log bodies).
  - The upgrade test (ED-64) of 0.4.0 code against this schema (classifier only).
  - The import keeps the key in clear in the uploaded file and the importer's staged rows until the import's retention
    (30 days) or the commit clears them (ED-66, ED-25).
- **Demo licences (note 2026-12-07, founder request):** `apps/api/src/seed/licenses.ts` gives each demo organisation 13
  licences (publishers, the seed's vendors, six licence categories, costs in the organisation's currency, order numbers,
  `licensed_to` = the organisation) with seats for demo people (by employee ref) and computers, three freed seats in the
  history, Adobe Creative Cloud expiring in 20 days, Zoom Workplace Pro expired 10 days ago, AutoCAD LT full (3 of 3),
  Visual Studio Professional 2022 over-assigned (6 seats used, lowered to 4 after the seats were assigned, as the API
  allows); dates relative to the seed run; two loaner Chromebooks without a warranty date get one in 12 and 25 days.
  Seven fake keys (`DEMO-XXXXX-...`) are encrypted with the SecretBox under `keyContext` (the API's own context): the
  API's **Show key** reveals them. Top-up by licence name (archived ones count): an already seeded tenant gets the
  missing ones, never duplicates, edits kept; the seed's log line counts them; the demo logins now only touch the
  seeded slugs. Tests: API unit **839** (+2), API e2e **direct 999, pooled 999, no skipped test** (+1: seed with
  encrypted keys, every state, idempotent second run, a founder edit kept, the clear key nowhere in the table), own
  compose project `atseedlic` (ports 57700-57790, `down -v` after). **Top-up path:** stack started from `94505e9`
  (seeded, no licence table), then this branch `up -d --build`: migrate logged `demo licences: 13 added (195 seats
  assigned)` for Acme and Globex; a second `up -d --build`: `0 added`, still 26 licences and 396 seat rows; the API
  revealed a seeded key and listed Visual Studio under **Over-assigned only**. turbo `lint typecheck test build` 24/24,
  `format:check` clean, migration classifier OK (no new migration).
- **Licences on the phone (note 2026-12-07, founder decision; closes "no licence on the phone's asset card yet"):**
  `apps/mobile/src/lib/licenses.ts` (seats of an asset or a person with their licence and publisher, search, the web's
  expiry rule, `pickable`, queue drafts, Undo, refusal words), `LicencesSection` on the asset card and the new
  `PersonScreen` (`/person/[id]`, from the loan desk's borrower and the card's holder), `AddLicenceSheet` (React Native
  `Modal` bottom sheet as Switch organisation). Writes are two new queue kinds `license-assign`
  (`POST /v1/licenses/{id}/seats`) and `license-free` (`POST .../seats/{seat_id}/unassign`) through the one `Outbox`
  (ED-47 / ED-49): key made when the action is taken, saved before it leaves, sent again with the same key when no
  answer came, a refusal never queued; Undo (10 s) sent at once with its own key, as the custody Undo. Gated by
  `license:read` / `license:manage` (the server decides; a technician's assign is 403). Expo Go only, no new package, no
  API change. Tests: mobile unit **426** (409 before; +7 `licenses.test.ts`, +9 `licence-screens.test.tsx`, +1 loan
  desk); new `live-licences.test.ts` **10 passed** (both fetch variants: scan by tag, give, list, free, Undo; full
  licence 409 `no-free-seat` not queued; technician 403 not queued; airplane mode (proxy down) sent once on the drain;
  answer dropped after the API gave the seat, replayed with the same key: exactly one seat, `seats_used` 1). Full
  `test:live` on its own compose project `atmlic` (ports 59200-59290, own env file, `down -v` after): **111 passed, 5
  skipped**, one suite failed to run (`live-checklist-035`, a 5 s hook timeout, untouched; alone it failed once on a
  stocktake step and then passed 2/2). typecheck, lint, `check:react`, `check:expo-go`, `expo export --platform
  android`, turbo `lint typecheck test build` 24/24 and `format:check` clean.
  - Not verified: on a real phone in Expo Go (the checklist's phone section P1-P9), TalkBack / VoiceOver reading,
    every accent on a device (the section uses only theme tokens). While a licence action of an asset waits in the
    queue, the card holds back its custody actions too (the card's rule for any waiting action of the asset).
  - Noted for later, unscheduled: M5-LIC-05 (a read-only licence list on the phone) and M5-LIC-06 (Show key on the
    phone, held back).

### B.64 Automated run of the 0.5.1 checklist (software licences) - 2026-12-07 (no version)

- **Scope:** `main` `e1f25fa`; the [0.5.1 checklist](acceptance/m5-checklist.md), section "software licences",
  steps 1-22 with 2a, by the method of B.60; [run file](acceptance/m5-checklist-run-2026-12-07.md). No API, web or app
  code changed.
- **Method:** compose project `atm5run` (ports 60500-60990, own env file, ClamAV on), first built from `9e3c6bc`
  (licences and migration 0300, no demo licences) and seeded (0 licences), then upgraded on `main` with `docker
  compose up -d --build` once: migrate exit 0, "no pending migrations", "demo licences: 13 added (195 seats
  assigned)" for Acme and Globex. Web: the production export behind `serve-static.mjs --proxy`, Playwright with
  Chrome, the owner's TOTP code from the setup key; the CLI steps (8, 15, 17) as written with `-p` and `--env-file`;
  the data export unzipped and searched for the keys. The stack was removed afterwards (`down -v --rmi local`).
- **Results:** **21 OK, 1 Not OK** (19), step 22 a note; the upgrade and demo top-up OK.
- **Found (reported, not fixed):** (1) the import's **Match columns** shows a licence key in clear (Examples, First
  rows of your file), and `GET /v1/imports/{id}` keeps returning it in `profile[].samples` / `samples` to importers
  after the commit: `importDto` (`apps/api/src/importer/importer.service.ts`) does not apply `secretColumns` /
  `maskCells`, which mask only the row reports and the error report; the commit leaves the profile until the 30-day
  purge. A Viewer gets neither. Not checked for a site-limited importer. Observations: on the upgrade day the demo
  licence alerts come only from the CLI (the pre-upgrade scheduler had used the day's `expiry-alerts` slot; guide 14
  says the scheduler raises them "when it starts"); plural forms ("All 1 seats", "1 seats are in use"); ISO dates in
  the bell's sentences; no Publisher column on the Licences list.
- **Checklist text corrected:** 2a (the duplicate text "This value is already in use.", the model form's own
  message); 15 (on a stack topped up that day: 4 licence and 3 warranty alerts, "Adobe Creative Cloud All Apps", not
  the step-2 licence); 19 (**Continue**, the dry run runs by itself, **Import 2 rows**; no screen shows a key column,
  `[hidden]` is in **Download error report**); 20 (**Import 1 row**, the licence found by its exact name); 21 (as the
  owner: the Asset manager has no **Data export**).
- **Not verifiable here:** the look of the screens in light and dark by eye 👤, the phone (no licences on it yet).
- **Fixed (note 2026-12-07, branch `worktree-agent-a223b4c3cef624ad7` from `main` `1e7332b`; ED-66 note):**
  - **The key on Match columns (bug 1, security).** New `apps/api/src/importer/secrets.ts`: for a licence import the
    secret columns are the column mapped to `key` and every column whose header names a key (the key field's words
    plus "serial key", "cd key", "activation code", "licence/license code", or any header with the word "key"),
    whatever it is mapped to. They show `[hidden]` for every role in `profile[].samples`, `samples` (`importDto`), the
    row reports (also the field they were mapped to), the error report and `/values` (no values). The stored samples
    are masked when the analysis stores them and again on commit, cancel and failure (`forgetSecretSamples`); the
    commit blanks every secret cell of `import_row.raw`. The uploaded file is kept for the 30-day retention (a failed
    import is analysed again from it) but its download URL (`GET /v1/attachments/{id}`, the list) goes only to
    `license:reveal` holders (it went to every `attachment:read` holder, a Viewer included, who can list imports).
    Site-limited users cannot start a licence import (`license:manage` org-only) and see only their own imports.
    The web mock masks the same way.
  - **Plurals:** the `no-free-seat` detail ("The only seat of the licence is in use.", "... 1 seat is in use and it
    has only 0"), the licence expiry notification ("0 of 1 seat is in use."), the web's `_one` / `_other` messages
    (seats used, the over-assigned banner "Free 1 seat", the seat dialogs, the refusal).
  - **Dates in notifications:** `renderNotification` writes the day variables (`date`, `due_date`) as the web does
    (`dateStyle: 'medium'`, UTC: "Dec 17, 2026") for licence, warranty and loan alerts, in the bell, the emails and
    the digest; English while only the English catalogue exists.
  - **Publisher:** the Licences list shows the column at every width (it was `hideBelow: 'wide'`) and has a
    **Publisher** filter (`manufacturer_id`, already in the API); no sort (the list has no sort control).
  - Guide 14: the demo alerts on an upgrade day come with the next daily run or `alerts:expiry` at once; checklist
    step 19's expectation now says Match columns shows `[hidden]`.
  - Tests: API unit **845** (+6: the masking rule, the date format, the seat sentences); API e2e, own compose project
    `atlicfix` (ports 59110-59190, `-p` and `--env-file` every time, `down -v` after): **direct 1001, pooled 1001, no
    skipped test** (+2 in `license-import.e2e.test.ts`: no import response (job, list, rows of both phases, error
    report, values) holds a key for the Administrator, the Asset manager, a custom licence importer without
    `license:reveal`, a Viewer, a Technician or a site-limited Asset manager, after the analysis, the dry run and the
    commit; nothing left in the job's samples or rows; the file's URL only with `license:reveal`; a cancelled import
    forgets a hand-mapped key column at once; the loan due-soon test now expects "Dec 10, 2026"). Web unit **1122**
    (+1: the Publisher column and filter), mock e2e (static export, full suite with axe, own port) **954 passed**, 1 flaky passed on retry (the operator console toast, unrelated) (new: a licence import's Match columns and job show `[hidden]`; the seat texts in
    `licenses.spec.ts`); turbo `lint typecheck test build` 24/24; `format:check` clean; gitleaks clean. No migration, no contract change.

### B.65 External test report of 2026-12-04: custody, inventory and data integrity - 2026-12-07 (unreleased, in 0.5.1)

- **Scope:** branch `worktree-agent-afe3f4e3b9e9c9241` from `main` `1e7332b`; the report of an external tester on
  build `94505e9` (folder `docs/asset-tracker-report/` in the founder's checkout, not in git), findings AT-001,
  AT-002, AT-003, AT-006, AT-013, AT-014, AT-016, AT-017, AT-021, AT-022, AT-025, AT-026, AT-029, AT-033, AT-034,
  AT-035, AT-036 and the open defects of its MATERIAL-FLOW.md in this area. Triage with every verdict:
  [bug-report-2026-12-04-triage.md](acceptance/bug-report-2026-12-04-triage.md). Decision ED-67. No migration, no
  schema change, no new dependency.
- **Method:** each finding reproduced on `main` first. The API findings in a new e2e file,
  `apps/api/test/registry/tester-report.e2e.test.ts`, run on an own compose project (`-p atbugs1`, env file with ports
  59300-59390, migrated from the working tree): before the change 4 of its 7 cases failed exactly as reported
  (AT-003 the device stayed away from the pool home, AT-006 `202` for `statsu_id`, AT-016 pointer `path:`, AT-017
  `tag-ab-...` for a stored `TAG-AB-...`); the 3 by-design cases (AT-002, AT-013, AT-014) passed and stay as pins.
  The web findings in unit tests that failed first (the desk said "2 devices returned" after one loan and one
  return). Label text by the renderer's unit test.
- **Fixed:** AT-003 (an ordinary check-in of a loan without a place goes to the pool's live, in-scope home; the
  loaner return passes its own decision; the web dialog leaves the place empty for a loan), AT-006 (`422
  unknown-filter` for an export filter the list does not know), AT-016 (`path:id`), AT-017 (the stored tag), AT-025
  (the desk counts returns where they are answered), AT-021 (a warning, never a refusal) and AT-022 (the web form
  only); improved wording for AT-026, AT-033 (the phone says "Not deployable") and AT-035 (Latin letters print as
  their base letter). Contract text of `createExport` and `checkinAsset` (gen.mjs; openapi.yaml and the api-client
  regenerated; API.md unchanged).
- **Not changed:** by design AT-001 (ED-32), AT-002 (the action table, ED-13 / ED-21); founder decisions with options
  and a recommendation in the triage: AT-013, AT-014, AT-029, AT-034, AT-036 (and AT-001 optionally).
- **Results:** API unit 841 passed (67 files); API e2e 1006/1006 (90 files) direct and 1006/1006 through PgBouncer, `assert-no-skips` 0
  skipped in both; web unit 1128 passed (102 files); mock browser tests 954 passed (export `out-mock/` rebuilt); app unit 409 passed (40 suites);
  `pnpm turbo run lint typecheck test build` 24/24 tasks; `format:check` clean; the migration classifier OK (no new
  migration). Compose project `atbugs1` removed afterwards (`down -v`).
- **Not verified:** the mock API's check-in does not move a loan home (the web test reads the request body); the
  phone's renamed tile by eye 👤.
- **Note 2026-12-07: the founder's decisions** ("go with your recommendations"; ED-67 amendment, triage section
  "Custody, inventory and data integrity"). Commits `5fe2286` (API, contract, API tests) and `faba6ad` (web, app,
  mock API), on `main` `2c09cf3`.
  - **Kept:** AT-001 (ED-32) and AT-013 (ED-35), no code change; the AT-013 pin renamed.
  - **AT-014 (warn):** the web's Check out dialog (one asset; a selection names the tags) and the phone's check-out
    sheet warn about an open repair, the web with a link to it; the check-out stays allowed, an In-repair status
    still refuses it (`409 asset-not-deployable`). Read from the existing `GET /v1/repairs` filters; no new endpoint.
  - **AT-029 (Edit, Delete):** the repair drawer's **Edit** (`PATCH`, changed fields only) and **Delete** (closed
    repairs, confirmation) for `repair:manage`, by the API's rules (pinned by a new `tester-report` case: a closed
    repair keeps its status and has no status to restore, an open one is refused deletion; both audited). Mock API
    aligned (it allowed deleting an open repair and a restore status on a closed one).
  - **AT-034 (refuse):** new problem code `stock-on-hand` (`409`, `qty_on_hand`) for archiving a consumable with
    stock or an accessory with units on the shelf; the web's archive dialog explains it. "Write off N and archive"
    (option c) left for later.
  - **AT-036 (`must_exist` once a location exists):** set on the import's options when it is created (asset and
    people imports; the first import keeps `create`; the Google Admin preset no longer forces `create`); templates
    merge their policies kind by kind. Two `walkthrough.e2e.test.ts` cases and the web test helpers now choose
    `create` explicitly (their files name new places); the mock e2e wizard case now presses **Create all that are
    missing**.
  - **Results:** API unit 847 (68 files); API e2e 1017/1017 (91 files) direct and 1017/1017 through PgBouncer,
    `assert-no-skips` 0 skipped in both (own compose project `atdec1`, ports 59601-59609, `-p` and `--env-file` each
    time, `down -v` after); web unit 1161 (104 files); mock e2e 986/986 (export rebuilt); app unit 428 (42 suites);
    `pnpm turbo run lint typecheck test build` 24/24; `format:check` clean; migration classifier OK (no migration).
  - **Not verified:** the phone warning on a device and the web dialogs by eye 👤; the bulk lookup reads at most 10
    pages of 200 open repairs (an organisation with more open repairs could miss a warning on a bulk check-out).
- **Note 2026-12-08: files on a closed repair** (founder request, follow-up to AT-029; ED-67 amendment of
  2026-12-08; unreleased, in 0.5.2). Before: the web hid the drop zone of a completed or cancelled repair, while the
  API checked nothing about the owner's status (an upload was accepted, and any file of a closed repair could be
  deleted).
  - **Rules:** `POST /v1/attachments` for a closed repair needs `repair:manage` on top of `attachment:write` (`403
    forbidden` otherwise); `DELETE /v1/attachments/{id}` of a closed repair's file answers `409 conflict` ("The
    repair is closed: its files are kept. Add a corrected file instead.") for every role, the Administrator
    included. Both read the repair's status `FOR SHARE` inside the transaction (the delete after locking the
    attachment). An open repair is unchanged. In the built-in roles the Technician holds `repair:manage`, so it may
    add the late file (the `403` is exercised with a bearer API key scoped to `attachment:*` and `repair:read`).
  - **Web:** `AttachmentsPanel` `canDelete` (default `canWrite`) and `dropNote`; the drawer passes
    `canWrite = attachment:write && (open || repair:manage)`, `canDelete = attachment:write && open`, and the note
    "Files added now are kept with the closed repair; they cannot be removed." Mock API mirrors both rules.
  - **Results:** API e2e 1048/1048 (95 files, after the rebase on `main` `b91b07d`) direct and 1048/1048 through PgBouncer, `assert-no-skips` 0 skipped in
    both (own compose project `atrepfile`, ports 58101-58109, `-p` and `--env-file` each time, `down -v` after; the
    two new cases in `repairs.e2e.test.ts`); API unit 942; web unit 1243 (drawer and panel cases); mock e2e
    1037/1037 (export rebuilt; new case in `custody-decisions.spec.ts`); app unit 435; `pnpm turbo run lint typecheck
    test build` 24/24; `format:check` clean; gitleaks clean; no migration.
  - **Not verified:** the drawer by eye 👤; location scope: the `repair:manage` check of the upload looks at the
    caller's permissions, not at the scope of that permission (the attachment's own scope check still applies).

### B.66 External bug report of 2026-12-04, security group - 2026-12-07 (unreleased, in 0.5.1)

- **Scope:** the tester's AT-008, AT-009, AT-010, AT-011, AT-012, AT-015, AT-018, AT-023, AT-028, AT-030, AT-031 and
  every item of the report's SECURITY.md (headers, throttle, scopes, filenames, password policy, sessions, deployment
  notes, `pnpm audit`), found on `94505e9`, re-checked on `main` `1e7332b`; branch `worktree-agent-a8429c252cf28f3a7`;
  decision ED-68; [triage](acceptance/bug-report-2026-12-04-triage.md) (security group table). The report stays
  outside git.
- **Method:** each finding reproduced on current `main` first: a failing e2e test against an own compose project
  (`atbugs2`, ports 59400-59490, own env file; Postgres, PgBouncer, MinIO, ClamAV, Mailpit; removed with `down -v`),
  or the code and an existing test when the behaviour is a documented rule; then fixed only where the fix is cheap and
  changes no product rule.
- **Results:** **fixed** AT-008 API part (`ff85cf3`: `Content-Security-Policy: default-src 'none'; frame-ancestors
  'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` on every answer without its own; HSTS left to the
  edge), AT-011 (`a3c06e6`: the name stored and answered sanitised by the download rule; contract description only),
  AT-031 (`e00d341`: **Sign out all other devices** with a confirmation, on the existing `DELETE /v1/auth/sessions`);
  **already fixed** AT-008 web part (SR-11 `e18c0e3`, SR-09 `60e6cd0`); **by design** AT-015 (length and breached list,
  ASVS 2.1.9), AT-018 (the demo `admin@` is an Asset manager; the read-only notice now names the role, `e00d341`),
  AT-023 (every role reads imports, `import:run` gates starting one, both already tested); **planned** AT-012
  (M5-AUD-01), AT-030 (M5-API-01); **founder decisions** AT-009 (lockout: recommended sliding count plus a lock per
  account and address with a higher account-wide cap), AT-010 (recommended: refuse new company grants until company
  scoping ships), AT-028 (recommended: keep the Technician's `asset:update`), AT-015 option (a repetition/sequence
  check). SECURITY.md: the deployment notes are already enforced or tracked (SR-17); the four moderate audit findings
  are Jest and ESLint tooling only (`pnpm why --prod` finds none in the API, web or app).
- **Tests:** each fix has a test that failed before it (the two API e2e tests run against the code of `1e7332b`: no CSP; `../../etc/passwd.csv` stored on all three storage/scanner variants; the web cases need the new button). API unit 839; API e2e 1003/1003 direct and 1003/1003 through PgBouncer, no skips (`assert-no-skips`); web unit 1122; web mock e2e 957 (956 + one loaner-desk case that failed once under the parallel load and passed alone, file unchanged); mobile 409; `turbo lint typecheck test build` 24/24 (a first run had one imports unit case time out under load, file unchanged, green alone and on the rerun); `format:check` clean; migration classifier OK (no migration); gitleaks 8.30.1 over the branch diff: no leaks; contract regenerated (`gen.mjs`, API.md, api-client).
- **Not covered:** the Cloud edge's headers (SR-11 founder/infra step, M4-CLD-01); the look of the new button and
  dialog by eye 👤 (axe light and dark only).
- **Note 2026-12-07, founder decisions on the security group** ("go with your recommendations"; ED-68 amendment;
  commits `b3e10fa`, `19566cd`, `947fbb2`, branch `worktree-agent-a8af5c50159fcd427` from `main` `7aa1104`, rebased on `45ad5cc`; counts after
  the rebase):
  - **AT-009 fixed (B + C):** sliding counts in `identity.auth_throttle` (one-second slots, no migration); a lock ends
    15 minutes after the last failure; the sign-in locks per account **and** address (5), with an account-wide cap
    from every address (`LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES`, 50) and the per-address 30 kept; the same
    answers. Operator sign-in left as it is (already sliding from its audit log; reasons in ED-68).
  - **AT-010 fixed (B):** a new company-scoped grant is `422` `company-scope-not-supported` at `.../scope_type`; an
    existing one keeps working; the web never offered one (it now grants a changed role of such a grant
    organisation-wide). Company scoping (C) waits for a customer.
  - **AT-015 fixed:** passwords made of a short repeated block or plain runs (code points, keyboard rows) refused with
    `repetitive`, after the length and breached checks; table of 16 refused and 11 accepted examples.
  - **AT-028 kept (A):** the role matrix is in guide 07 ("What each role can do").
  - **Tests:** each new case checks a behaviour the old code had the other way (the existing lock test asserted the
    owner at another address got `429`; a company grant was answered `201`; `Aa1!Aa1!Aa1!` passed the old unit
    policy). API unit 886;
    API e2e 1021/1021 direct and 1021/1021 through PgBouncer, no skips (`assert-no-skips`), on
    compose project `atdec2` (ports 59701-59711, own env file; removed with `down -v`), including the auth security
    suite (3 new lockout cases), `role-assignments` (1 new) and the mobile sign-in lockout case (now per address); one
    earlier pooled run before the rebase had `license-import` compare two signed URLs made a second apart (unrelated,
    green alone and on the full reruns); web unit 1166; web mock e2e
    986/986 (out-mock rebuilt first); `turbo lint typecheck test build` 24/24 (mobile 428); `format:check`
    clean; gitleaks 8.30.1 over the changed files: no leaks; contract regenerated (`gen.mjs`, API.md, api-client); no
    migration. Mobile: no change to what the phone sees (same answers), so `test:live` not run; `test --ci` ran in turbo.

### B.67 External bug report of 2026-12-04, web screens - 2026-12-07 (unreleased, in 0.5.1)

- **Scope:** the web group of the tester's report on `94505e9` (kept outside the repository): AT-004 global search,
  AT-005 stale asset page after Edit, AT-019 sort and page not in the URL, AT-020 empty tag prefix, AT-024 columns and
  density lost, AT-027 low-stock banner, AT-032 "API unreachable" on a hard reload, AT-043 stray comma, AT-044
  breadcrumb "Asset", AT-046 no favicon. Branch from `main` `e1f25fa`, rebased on `79670e9` (counts after the rebase);
  [triage table](acceptance/bug-report-2026-12-04-triage.md#web-screens); behaviour changes ED-69.
- **Method:** each finding reproduced first by a test that failed on `main` (checked by running it against the
  unchanged file): unit tests for the asset form (AT-005, AT-020), the shell (AT-044, AT-004), the loaners overdue table
  (AT-043), the stock banner (AT-027), the assets table and list state (AT-019, AT-024), the auth bootstrap and the
  static server's proxy with a real dropped connection (AT-032); mock e2e for each screen; then fixed. Against the real
  API (compose project `atbugs3`, own env file, ports 59500-59508, removed with `down -v` and its images): the
  production export behind `serve-static.mjs --proxy`, `e2e-real/bug-report-web.spec.ts` (the palette with the API's own
  search answers; ten hard reloads of a sorted second page) 2/2. AT-004 needed no API change: `GET /v1/search` already
  searched people and locations (API e2e `people.e2e.test.ts`); the mock's search answered differently from the API
  (tag and name in one label) and now matches it.
- **Results:** 10 fixed (AT-032 as hardening: the 502 text is the local static server's proxy, the tester's setup;
  not reproduced in ten hard reloads on our stack before or after the fix, the failure path reproduced by the proxy
  test). No founder decision needed; two choices noted in the triage (where the list layout is kept; accessories and
  consumables through their lists rather than the search endpoint). Web unit 1152 (104 files), mock e2e 963/963
  (out-mock rebuilt first), turbo lint, typecheck, test and build 24/24, `format:check` clean. No API, contract or
  migration change, so no API e2e run.
- **Docs:** VERSION "Unreleased (in 0.5.1)" Fixed; ED-69; guide 07 (Switch organisation forgets the list's columns);
  m2-walkthrough step text for the banner.

### B.68 External bug report of 2026-12-04, layout on phones and tablets - 2026-12-07 (unreleased, in 0.5.1)

- **Scope:** the responsive group of the tester's report on `94505e9` (kept outside the repository): AT-007 long
  asset name, AT-037 cramped assets list, AT-038 row actions off-screen, AT-039 table header over the top bar, AT-040
  stocktake tabs, AT-041 tablet sidebar, AT-042 notifications drawer, AT-045 dialog clipped at the top, AT-047
  breadcrumbs, AT-048 loaner desk hint; plus RESPONSIVE.md's "not covered" list. Branch from `main` `e1f25fa`, rebased
  on `7aa1104` (counts after the rebase); [triage table](acceptance/bug-report-2026-12-04-triage.md#layout-on-phones-and-tablets);
  layout rules ED-70.
- **Method:** the tester used browser zoom (about 427 px, "860 px" for the drawer); we measured true CSS viewports
  with Playwright on the mock export: 360 x 740, 390 x 844, 640 x 360, 768 x 1024, 820 x 1180, 1024 x 768, 1100 x 800,
  1280 x 720, 15 screens each, plus the notifications drawer, the new accessory dialog, the repairs table scrolled
  under the top bar and the stocktake tabs (screenshots before and after, kept outside the repository). Findings
  then written as mock e2e checks in `apps/web/e2e/responsive.spec.ts` and run against the unchanged `main` build:
  all failed except "several notifications fit" at 390 x 844 (portrait phones already fitted 4-5; the report's
  window was short, covered by the 740 x 360 test, which failed). AT-039 needs a short window (640 x 360) to show;
  AT-041's real threshold is 1024 px, not 860. Found beyond the report: the asset page's title with a 200-character
  name widened the page to 1,609 px at every width; tabs wrapped even at 1100 px.
- **Results:** 10 fixed, in shared components (DataTable, Tabs, Dialog, the app shell's sidebar and breadcrumb,
  `globals.css`) and the assets list's filter fold, notifications drawer density and page title wrapping. Every
  screen at 360, 390, 768 and 1024 px has no sideways page scroll, with the long name (one test per width); axe light
  and dark at 390 px on the assets list with the filters open, the stock list and the new accessory dialog; existing
  axe suites unchanged and green. Founder choices with defaults taken: the phone assets list stays a table (cards an
  option), the rail for tablets, the theme in the user menu on phones. Web unit 1152 (104 files), mock e2e 983/983 (out-mock
  rebuilt first), turbo lint, typecheck, test and build 24/24, `format:check` clean. No API, contract or migration
  change. One flaky test outside the group fixed on the way: `auth.spec.ts` "signs out every other device at once"
  (B.66) matched its toast text loosely and failed 2 in 5 when the toast's live region repeated it; now exact (10/10).
- **Docs:** VERSION "Unreleased (in 0.5.1)" Fixed; ED-70; the triage's "Layout on phones and tablets" section.

### B.69 Snipe-IT importer - 2026-12-08 (unreleased, in 0.5.2)

- **Scope:** M5-SNIPE-01..05 (ED-71). Branch `worktree-agent-a11543c31de596e65`, rebased on `main` `20e97c3` (after the
  reports work, B.70; counts after that rebase). Migration 0360 (`integration_connection`, `snipeit_run`,
  `snipeit_record`, `external_ref`; `import_job.source` widened); new modules `apps/api/src/outbound` (SSRF-safe HTTP)
  and `apps/api/src/integrations`; contract tag Integrations (14 operations, permission `integration:manage`, problem
  code `integration-connection-missing`) through `gen.mjs`, `openapi.yaml`, `API.md` and the api-client regenerated
  (Redocly valid, `gen-api-md --check` and `generate:check` clean); web wizard and MSW mock.
- **AGPL:** no Snipe-IT code was read or copied. The client and the test fixtures were written from Snipe-IT's public
  REST API reference (snipe-it.readme.io, API 8.x) only. Fields that reference does not show (user rows, seat rows,
  activity rows, file rows) are read defensively (several spellings) and are **not verified against a live
  instance**.
- **Method:** a fake Snipe-IT HTTP server (`apps/api/test/support/fake-snipeit.ts`, the recorded fixture set: `{ total,
  rows }` paging with `limit`/`offset` capped at 500, `{ id, name }` references, `{ date | datetime, formatted }`
  dates, locale-formatted costs, `custom_fields`, `assigned_to { id, name, type }`, `product_key`, 401 on a bad token,
  200 `{ status: "error" }` for a missing object, optional 429 with `Retry-After`, optional 500s, HTML for a non-API
  address, PDF and EXE files). Unit: the client against it (paging, Bearer token, pacing at the rate, every error
  kind), the SSRF policy (`outbound.test.ts`: loopback, RFC 1918, CGNAT, 169.254.169.254, `::1`, `fd00:ec2::254`,
  IPv4-mapped forms, NAT64, a name resolving to loopback; allow-list by host, host:port and CIDR), values (costs in
  both decimal conventions, dates, custom field keys and types, dependencies, the estimate). E2E
  (`test/integrations/snipeit.e2e.test.ts`, direct and pooled): connections (token encrypted, never in an answer or
  the audit log, a new address needs a new token, tenant B gets 404), the test endpoint's plain answers and refusals
  (127.0.0.1 on an unlisted port, 169.254.169.254, 10.1.2.3, `localhost`, `[::1]`, ftp), a run against a refused
  address, a full import of 300 assets with every object type, history and files (a simulated crash during the read
  and during the commit; nothing written by the dry run; counts per kind; ChromeOS custom fields; checked-out assets;
  `2.297,10` read as 2297.10; warranty from months; the licence key encrypted, revealed equal, absent from the staged
  JSON and the import rows; the `.exe` refused; the one-off connection and the staging deleted; the token nowhere in the
  database; tenant B blind), a re-run with a 429 every 7th request (0 created, the renamed asset updated, no
  duplicate licence, history not imported twice), a failure on `/users` then resume from the checkpoint, cancel.
  Harnesses: route-replay (14 routes; fixture rows for the 4 tables), scope-replay (403 for a location
  Administrator), job payloads (`snipeit.step` producer; `snipeit.sweep` scheduled), retention (the 4 tables purged
  with the organisation), data export (3 tables not exported, `external_ref` exported), schema lint and role audit
  clean, migration classifier OK (0360: 12 expand), `db:pull` without drift, gitleaks clean on the branch.
- **Performance** (`test/perf/snipeit-perf.e2e.test.ts`; 5,000 assets, 1,000 users, 3,332 history events with
  `PERF=1`, 300 assets by default; fake source unthrottled at 6,000 requests a minute, worker played by the test on a
  loaded workstation): reading 1.4 to 2.1 s with 36 requests; dry run 24 to 41 s; commit 67 to 120 s. At hosted
  Snipe-IT's 120 a minute the same source reads in about 1 minute (28 list requests) plus about 1 minute of history
  (8 activity-report requests) against about 42 minutes for one history request per asset; files would take about 50
  minutes (one listing per asset plus downloads).
- **Dockerised Snipe-IT in CI (M5-SNIPE-01/-04): evaluated, not built; founder decides.** The official `snipe/snipe-it`
  image is roughly 250 to 300 MB compressed plus a MySQL/MariaDB service; a run needs an `APP_KEY`, the database
  migrated, an admin user and a personal API token created inside the container (no documented one-step CLI for the
  token), and the default 120 requests a minute makes seeding 5,000 assets through its API about 42 minutes unless
  `API_THROTTLE_PER_MINUTE` is raised. Estimated 10 to 20 minutes per run with the throttle raised, plus maintenance
  when Snipe-IT changes its setup. Recommendation: an optional nightly workflow (not on every pull request) seeded with
  a few hundred objects, after the founder's run against a real instance shows which fields differ from the
  fixtures. Nothing of it is in the repository yet.
- **Results:** all green. API unit 942 (73 files), API e2e 1046/1046 (95 files) direct and 1046/1046 pooled with no skipped test
  (`assert-no-skips`), web unit 1239 (113 files), mock e2e 1036/1036 (`out-mock` rebuilt first), turbo lint, typecheck,
  test and build 24/24, `format:check` clean. While running the whole suite in parallel the retention test "partitions
  past retention" failed twice on "could not obtain lock on relation app.asset" (its partition creation waits 200 ms
  for a lock while other files write assets; the Snipe-IT files add sustained asset writes): it now tries again, as the
  scheduler does, and the default perf size is 300 assets.
- **Not verified:** a real Snipe-IT (founder, M5 checklist section 0.5.2); google2snipe's real field names; Snipe-IT
  versions before 8 (older field spellings are read where known); TLS failures against a real certificate (the
  classification is unit-level); a live ClamAV verdict on imported files (the scan job is queued as for uploads).
- **Docs:** ED-71; VERSION "Unreleased (in 0.5.2) - Snipe-IT importer"; FEATURES; STATUS (M5 row, section 3c, section
  4); backlog E5.1; guide 15; M5 checklist section 0.5.2; developer guide (calling a customer URL); `.env.example` and
  `docker-compose.yml` (`OUTBOUND_PRIVATE_ALLOWLIST`).
- **Note 2026-12-08 (founder answers to the four open questions, ED-71 amendment):** the google2snipe org unit path now
  names the asset's department (`orgUnitDepartment` in `convert.ts`: the field found by name or db column, segments
  joined by " / ", created when missing); `snipeit.e2e.test.ts` checks the ChromeOS asset lands in "Students / Grade
  5". The nightly dockerised bench waits for the founder's real run; the shared `snipeit` source and the
  Administrator-only single run are kept. The partition-rotation test in `schema-lint.e2e.test.ts` failed once pooled
  on the same lock timeout as the retention test (B.70 note) and now tries again the same way. Snipe-IT and importer
  e2e 74/74 and schema lint 25/25, direct and pooled, on the own `atovw` stack; API unit and typecheck green.
### B.70 Reports and dashboard (M5-RPT-01..04) - 2026-12-08 (unreleased, in 0.5.3)

- **Scope:** the report engine and eleven reports (ten standard and depreciation), report export to CSV and XLSX
  through the export job, the dashboard widgets, straight-line depreciation; decision ED-72; migrations 0380 (two
  nullable asset columns, one model column, the export job's widened resource and format and its `columns`, the
  `security_invoker` views `v_open_custody` and `v_asset_depreciation`, `report:read` and the Auditor's `export:run`,
  `provision_tenant` from the 0300 definition) and 0381 (`assignment_checked_out_idx`, `CONCURRENTLY`); contract via
  `gen.mjs` (194 paths, 270 operations), API.md and api-client regenerated. Branch `worktree-agent-a2e85091cf474fa03`
  rebased on `main` `2745b7b` (v0.5.1), then on `2b908e9` (a web drawer fix; API and mock e2e counts are from before that rebase); the phone app is not in scope.
- **Checks on the database:** migration classifier OK (0380: one reviewed `compatible:` DO block that only appends
  permissions; 0381 no transaction); migrations applied twice (second a no-op); `db:pull` reproduces the committed
  `schema.prisma`; `schema:lint` 0 violations and role audit OK. New schema-lint test: the two report views exist, are
  `security_invoker=true`, are granted SELECT to `app_user` only (nothing to `app_retention`, `app_identity`,
  `app_operator`), and are empty for the runtime role without a tenant.
- **API tests:** unit **908** (+22: the XLSX writer read back by the importer's reader, the catalogue, sorting and
  cursor rules, permission checks, money cells, export columns). E2E on the own compose project `atrpt` (ports
  59901-59909, `-p` and `--env-file` every time, `down -v` after): **1039/1039 direct and 1039/1039 through
  PgBouncer, no skipped test** (`assert-no-skips`). New `test/reports/reports.e2e.test.ts` (15): the catalogue per
  role (Viewer and Technician 403 on every report), every report for the Administrator and the Auditor, filters (a
  place with the rooms below, status type, search, bands, windows, open/late, stocktake result, kind), sorting with
  empty values last, exact cursor paging, an unknown filter, a bad value, an unsortable column and a foreign cursor
  refused, cost summary rows per currency with per-currency totals (USD and EUR never added), depreciation from the
  endpoint and the report agreeing with the formula (25 of 36 months, 10 % residual: 375.00 of 1,000.00; a 0-month
  period gives the residual), residual-value validation, a site-limited Asset manager's reports, widgets and export
  limited to the site, another organisation seeing none of the rows, ids or names, CSV and XLSX exports (labels,
  chosen columns, the currency next to the money, numbers and real dates, no formula; the workbook opened with the
  importer's reader and the cells checked), audit of a report export, 422 for unknown filters and columns, the
  dashboard widgets for a Viewer and a Technician. Route replay and the scoped replay cover the eight new routes (the
  scoped replay found that a scoped user's own unknown scanned codes come back in the stocktake report, like the item
  list; the replay leaves them out the same way); job payload lint with a report export; role seed, exports and
  registry contract tests updated (the Auditor exports; XLSX is a format; the depreciation endpoint walked).
- **Performance** (`test/perf/reports-perf.e2e.test.ts`, `PERF=1`, a fresh database, 50,000 assets in 125 places,
  10,000 open check-outs half overdue, 20,000 returned, 5,000 repairs in two currencies, 500 licences, a stocktake of
  one site, next to a second organisation of 50,000; 30 samples; ms p95): inventory 193, with total 227, sorted by
  purchase date 160, one site 130; by location 66; by assignee 93; age 198; warranty 58; licence 18; check-out
  history 104, late only 97; stocktake differences 59, one count 60; cost summary 107, by location 108; loaners and
  overdue 50; depreciation 209, with total 233; dashboard counts 32, expiring 18, overdue 63, activity 29, low stock
  14. Budget 500. Found on the way: under RLS the planner estimated a few hundred rows for 50,000 and ran nested loops
  per asset (depreciation 650 ms, inventory 375 ms); report statements now run with `enable_nestloop` off and the
  depreciation view is the asset row itself (no self-join), the cost summary groups by the foreign key and names the
  groups afterwards.
- **Web:** unit **1208** (110 files); mock export rebuilt, full mock e2e **1001/1001** (Chrome, own port 4791) with
  axe light and dark on the reports page (with totals and the column chooser open) and the dashboard widgets; lint
  and typecheck clean.
- **Repository:** `pnpm turbo run lint typecheck test build` 24/24 after rebasing on `main` `2b908e9` (a first run had one web unit timeout in `imports.test.tsx`, outside this work, on a loaded machine; the file and the whole web suite passed on rerun, 1208/1208); `format:check` clean; no secrets added
  (fixtures and dev credentials only).
- **Not verified:** the screens by hand in a browser against the real API (mock e2e and API e2e only); Excel itself
  opening the XLSX (the workbook is checked with our reader and by its XML); the phone (not in scope).
- **Docs:** ED-72; VERSION "Unreleased (in 0.5.3) - Reports and dashboard"; FEATURES (depreciation, standard reports,
  full dashboard); STATUS M5; backlog M5-RPT-01..04 ticked; guide [16](guides/16-reports.md); m5-checklist "0.5.3
  checklist: reports and dashboard".
- **Note 2026-12-08: the Reports overview and the founder's decisions** (founder request and decisions of
  2026-12-08, ED-72 amendment). Branch `worktree-agent-a77cf88061814d578` on `main` `b91b07d` (after the Snipe-IT
  importer); our own design and code (the idea of a reports landing page only).
  - **Scope:** `GET /v1/reports/overview` (six cards, eleven series in four charts, UTC buckets per day, week or month,
    the previous period moved onto the same buckets, a permission and a location scope per card and series); `/reports`
    is the overview, the runner moved to `/reports/run` (old links forwarded); the dashboard keeps one overdue list
    (the **Overdue check-outs** panel now reads `/v1/dashboard/overdue`; the **Overdue returns** widget removed); the
    two other decisions (no reports for Technicians and Viewers; the Auditor exports) needed no change. No migration,
    no new index, no new dependency (charts are hand-made SVG; palette: the design system's chart tokens 1, 3, 4, 2,
    adjacent pairs checked with the dataviz palette validator in light and dark). Contract via `gen.mjs` (205 paths,
    285 operations with the Snipe-IT importer's), API.md and api-client regenerated after the rebase.
  - **API tests:** unit **950** (+8: periods, buckets on Mondays and month starts, a leap day, 12 months by day
    allowed and more than 400 buckets refused, the query, the permission of every card and series). E2E on the own
    compose project `atovw` (ports 58201-58207, `-p` and `--env-file` every time, `down -v` after): **1057/1057
    direct** and **1056/1057 through PgBouncer** (the one failure a lock timeout on `app.asset` in the
    partition-rotation test while other files held the table; the file then passed 25/25 twice on its own), no skipped test (`assert-no-skips`). New
    `test/reports/overview.e2e.test.ts` (8): `403` for the Viewer and the Technician, the Auditor's cards and charts, a
    custom role with `report:read` and `asset:read` only (two cards, three series); the default period; bucket
    boundaries (the first instant of the period in its first bucket, the last instant of the previous period in the
    last bucket of the dashed line, the first instant after the period nowhere, 03:00 at UTC+5 counted on the UTC day
    before); weeks and months cut to the period; 12 months by day; `400` for a period after today, reversed, too long,
    too many buckets, an unknown interval or a bad date; the point-in-time cards at the end and the start (overdue 1/1,
    warranties 1/1, open repairs 1/2, licences full 1/0, expiring 1/0, stocktake missing 1/1; the overdue card equals
    the dashboard's overdue count; a past period counted at its end); a site-limited Asset manager's cards and series
    (its site only; licence cards organisation-wide; seat series by holder); the other organisation sees zero. Route
    replay and the scoped replay cover the new route.
  - **Performance** (`test/perf/reports-perf.e2e.test.ts`, `PERF=1`, the B.70 data plus a year of activity: 15,000
    seats given (a third freed), 20,000 stock movements, 3,000 people (500 archived), 6,000 accessory hand-outs, the
    repairs spread over the year; 30 samples, ms p95): overview 30 days by day 141, 90 days by week 146, 12 months by
    month 165, **12 months by day 175**, 12 months by day for a one-site user 304 (budget 500; no index needed). The
    earlier reports and widgets in the same run: at most 337 (asset age).
  - **Web:** unit **1252** (115 files; new: the overview state, change wording, links, groups, ticks and CSV; the
    screen with axe, the period in the address, a custom period, the legacy link, table, keyboard readout and CSV,
    permissions and the empty chart, the error); mock export rebuilt, full mock e2e **1049/1049** (Chrome, own port
    58211; one route-guard test of `auth.spec.ts` timed out on a loaded machine and passed alone) with the new
    `reports-overview.spec.ts` (13: cards, charts, period, custom dates, card and report links, old links, the chart
    readout, table and CSV download, a site-limited user, a Viewer refused, axe light and dark also with a table and a
    readout open, no sideways scroll with wrapping cards and fitting charts at 360, 390 and 768 px); the dashboard
    tests updated for the one overdue list.
  - **Repository:** turbo **24/24** (`--concurrency=2`); `format:check` clean; gitleaks **no leaks** (run on main after the merge).
  - **Not verified:** the overview by hand in a browser against the real API (API e2e and mock e2e only); numbers on
    a real organisation's history (the mock draws a deterministic pattern, the API tests plant their own history);
    the fourth chart colour (sky) sits close to the first (teal) for normal vision when both are in one chart
    (adjacent pairs pass; the legend with totals, the readout and the table carry the identity as well); screen
    readers other than the axe checks.

### B.71 The audit log screen and audit retention (M5-AUD-01/02) - 2026-12-08 (unreleased, in 0.5.4)

- **Scope:** `GET /v1/audit-log` served for the first time (keyset paging bound to the filters, the filters of the
  first contract plus `actor_type`, `actor_name` and `entity_name` looked up for the page, the diff redacted again on
  read), `GET /v1/audit-log/facets` (loose index scans), `GET` / `PUT /v1/settings/audit-log` (the organisation's
  retention in `tenant.settings`), the export resource `audit_log` (CSV and XLSX), the per-organisation purge
  `purgeExpiredAuditEntries` in the daily partition job and `retention:run`, the web page Settings > **Audit log**;
  decision ED-73; migration 0400 (the export job's resource widened, `audit_log_action_idx`, INSERT on the audit log
  for `app_retention`); contract via `gen.mjs` (207 paths, 288 operations), API.md and api-client regenerated. Branch
  `worktree-agent-a1fa09b891d52c4be` on `main` `1b9f76e` (v0.5.3); built in parallel with the webhooks (B.72).
- **Checks on the database:** migration classifier OK (0400: three expand statements; the index is built in place,
  see ED-73); migrations applied on a fresh database; `schema.prisma` gains the new index; the role audit expects the
  new grant and still reports any other INSERT of `app_retention` (the retention test now plants INSERT on
  `asset_history` to prove it); `app_user` DELETE on the audit log `42501` (tested again, with a tenant context).
- **Two organisations and the purge** (`test/audit-log/audit-log.e2e.test.ts`): organisation A keeps 1 month, B the
  default; an entry of each from three months ago; after `purgeExpiredAuditEntries` as `app_retention` A's old entry is
  gone, B's is still there, A's entries of this month stay; A's log has `audit_log.purged` (system, the number, the
  cutoff, the months) and the control plane `operator.retention.audit_purged`; B has none; a second run removes and
  records nothing. Partitions are shared by every organisation, so the per-organisation purge deletes rows under the
  organisation's own RLS context instead of dropping partitions (ED-73); the retention role cannot insert a row of
  another organisation (RLS `WITH CHECK`, tested).
- **API tests:** unit **957** (+7: the stored and effective retention, the purge's transactions, context, cutoff,
  entry and control-plane row on a fake connection, a rollback on error; the new redaction fragments; the role matrix
  of the three new operations). E2E on the own compose project `ataud` (ports 58301-58309, `-p` and `--env-file`
  every time, `down -v` after): **1067/1067 direct** and **1067/1067 through PgBouncer**, no skipped test
  (`assert-no-skips`). New `test/audit-log/audit-log.e2e.test.ts` (10): newest first with names (a record that no
  longer exists has none), filters by actor, kind of actor, action and dates, exact cursor paging and a cursor refused
  under other filters, bad values `400`; no secret in a list of an entry written with raw secrets (`key_secret`,
  `license_key`, `password_hash`, a nested token); facets of the organisation only; another organisation sees none
  of the entries; the Technician and the Viewer `403`; the retention setting (default, `428` without `If-Match`, `412`
  stale, `422` above the maximum or 0, `403` for the Auditor and the Asset manager, audited); CSV and XLSX export
  (header, filters, no secret, `sensitive_read` on request and download, `422 unknown-filter`, a bad date, `403`
  without `export:run`); the purge above. Route replay and the scoped replay cover the four new routes (a scoped
  Administrator gets `403`, also for an `audit_log` export). Found on the way: the route replay's tenant B sees its own
  export request in its own log, so an export filtered by A's id would show A's id (typed by B, not a leak); the
  replay case uses B's own filter.
- **Web:** unit **1274** (118 files; new: the address state, the diff rows and the redaction, the "licence" spelling,
  the mock handlers, the screen); mock export rebuilt, full mock e2e **1062/1063** (Chrome, own port 58311; the one
  failure the route-guard test of `auth.spec.ts` that times out on a loaded machine, as in B.70: the file passed 22/22
  alone; `audit-log.spec.ts` 13/13 again after the last change) with the new `audit-log.spec.ts` (13: the table,
  filters in the address, paging, the drawer with **Hidden** and no secret text on the page, the drill-through,
  **Show all changes to this record**, CSV export requested, retention change with the confirmation for the
  Administrator and read-only for the Asset manager, no access for the Viewer, axe light and dark with the drawer open,
  no sideways scroll at 390 px). Screenshots light and dark at 1280, light at 390, the drawer with a diff.
- **Repository:** turbo **24/24** (`--concurrency=2`); `format:check` clean.
- **Not verified:** the screen by hand in a browser against the real API (API e2e and mock e2e only); the purge on a
  large organisation (one transaction per organisation; at the beta's size, seconds); the index build time on a large
  audit log (built in place, writes wait).
- **Docs:** ED-73 (with the founder question on the default and the M6 tiers); VERSION "Unreleased (in 0.5.4)";
  FEATURES (audit log screen, audit retention); STATUS M5 and 3c; backlog M5-AUD-01/02 ticked; guide
  [17](guides/17-audit-log.md); m5-checklist "0.5.4 checklist: the audit log".
- **Note 2026-12-08: review fixes** (coordinator review of the screenshots). Below 768 px each entry is a card (the
  action in words in bold, the record, then "who · when"; no raw code; a tap opens the drawer) and the table is used
  from 768 px up with "When and who" as one column, so every column fits at 768 and 1024 px (measured inside the
  table box in the e2e); "Licence" in every label (list, drawer, filter menus; codes unchanged); the longest retention
  reads "36 months (the longest)" and no option wraps (measured at 1280 and 390 px); an archived record keeps its name
  and link (the API never filtered archived rows out; the mock now points its `asset.archived` entry at an archived
  asset and has a separate deleted saved view for "No longer exists"). New API e2e assertion: an archived asset is
  named "<tag> - <name>", an archived person by name. **Tests:** API unit 957/957; `audit-log`, route replay and
  scoped replay **23/23 direct and 23/23 through PgBouncer** (own project `ataud`, `down -v` after; the shared API
  code was not touched, so the full suite was not rerun); web unit **1275** (118 files); mock export rebuilt, full
  mock e2e **1069/1069** (`audit-log.spec.ts` 19: cards at 390 px light and dark with axe, the table at 768 px light
  and dark with axe and no overflow at 768 and 1024, the spelling, the gone record, the retention select);
  turbo lint and typecheck 17/17; `format:check` clean.
### B.72 Webhooks (M5-HOOK-01..03) - 2026-12-08 (unreleased, in 0.5.4)

- **Scope:** endpoints with an event filter and an envelope-encrypted signing secret shown once, the fan-out from the
  outbox relay, signed deliveries with backoff, dead and auto-pause (with a notification to the Administrators), the
  partitioned delivery log with replay, secret rotation with an overlap, the Settings > Webhooks screens; decision
  ED-74; migration 0420 (two tables; `webhook_delivery` partitioned monthly, parent-only grants, partitions through
  `ensure_partitions`, dropped by the retention job past WEBHOOK_DELIVERY_RETENTION_MONTHS); new permission
  `webhook:manage` (org-only); new outbox event `asset.status_changed`; jobs `webhook.deliver`, `webhook.sweep`.
  Contract via `gen.mjs` (215 paths, 298 operations: tag Webhooks, 13), API.md and api-client regenerated (`--check`
  and `generate:check` clean). Branch `worktree-agent-a6b841fe8e914fc62` on `main` `1b9f76e` (v0.5.3); built in
  parallel with the audit log screen (B.71), so migration numbers 0420-0439 and this section number are reserved.
- **Checks on the database:** migration classifier OK (0420: 8 statements, all expand); migrations applied to a fresh
  database; `db:pull` reproduces the committed `schema.prisma`; `schema:lint` and the role audit OK after widening the
  `app_retention` ownership rule to `webhook_delivery`'s monthly partitions (they are handed over by
  `ensure_partitions` like the other two tables'); the partition-rotation tests now expect three partitioned tables.
- **API tests:** unit **971** (+21: signatures and the overlap's two values, verification refusing a changed body or
  timestamp or an old timestamp, the backoff schedule (1 min ... 7 h, 23.6 h in total for 8 attempts) and its
  jitter, the event catalogue, the `context` allow-list, the outbound client's POST and truncating read, a redirect to
  the metadata service not followed, names resolving to loopback / metadata / IPv4-mapped / public + private refused
  at connect time with nothing sent, DNS rebinding (public on the first lookup, loopback on the connect lookup)
  refused, literal mapped, decimal, hex and ULA metadata addresses refused). E2E on the own compose project `athook`
  (ports 58401-58409, receivers on 58410, `-p` and `--env-file` every time, `down -v` after): **1080/1080 direct and 1080/1080 through PgBouncer, no skipped
  test** (`assert-no-skips`). A first full run had 4 failures, all from this work and fixed: the partition-rotation
  tests expected two partitioned tables (now three), the job payload lint had no producer for `webhook.deliver`, the
  data export did not list the two new tables, and the served contract bundle was stale.
  New `test/webhooks/webhooks.e2e.test.ts` (22, real outbox relay, a local receiver answering 200, 500, a 302 to
  169.254.169.254 or too slowly): the secret only in the create answer, encrypted at rest, never in an audit row, an
  `Idempotency-Key` refused; ten hostile addresses refused at save with their field codes; the signed envelope
  (`data` equal to `GET /v1/assets/{id}`, no tenant id in the body, the signature verifies); an event not subscribed
  to sends nothing; `asset.status_changed` with `context.previous_status_id`; DNS rebinding end to end (the save-time
  lookup public, the send-time lookup loopback: refused, nothing reaches the receiver); the redirect recorded as a
  failure with 302; the 10 s limit (1 s in the test); retries to dead, auto-pause, the `webhook_endpoint.paused`
  notification in the Administrator's bell, no deliveries while paused, replay refused while paused, then after a
  fix and a resume a new delivery with the same event id and body; the 50-in-a-row rule and the cancelled retry;
  rotation (two signatures, both verify, the new one first; overlap 0: one); a ping to a paused endpoint, sent once;
  log filters; delete cancelling waiting deliveries; another organisation sees nothing and a job of its own cannot
  touch a foreign delivery; the delivery log's partitions FORCE RLS, no grant to `app_user`, a direct read refused
  (42501), monthly ones owned by `app_retention`. `test/webhooks/webhooks-latency.e2e.test.ts` (1): the production
  wiring (relay at its default 2 s, pg-boss worker polling every second), 20 events: first attempt after the API's
  answer **p50 2.3 s, p95 2.9 s, max 3.0 s** (pooled; budget 30 s). Route replay (13 routes, A's endpoint and
  delivery seeded), the scoped replay (all 13 `403` for a location administrator), the job payload lint
  (`webhook.deliver` from a test event, `webhook.sweep` from the scheduler), the data export catalogue (both tables
  in `NOT_EXPORTED`) and the retention partition test cover the new pieces.
- **Signature samples:** the Node, Python and PowerShell samples of guide 18 were run against a signature made like
  the API's: each verifies it and refuses a changed body.
- **Web:** Settings > Webhooks (list, add/edit dialog with the event checkboxes and the secret shown once with Copy),
  the endpoint page `/settings/webhooks/view?id=` (test event, pause/resume, rotate with the overlap choice, edit,
  delete, health, the delivery log with filters, Load more, a delivery's headers, body, answer and attempts, Send
  again), mock handlers with seeded deliveries (a dead one with 8 attempts and its successful replay). Unit **1275**
  (+18); full mock e2e **1076/1077** (the one failure an ambiguous locator in the new spec, fixed; the two webhook
  specs then passed 27/27 twice; the full suite was not run again after that fix and the 1280 px table change) with the new `webhooks.spec.ts` (5) and `a11y-webhooks.spec.ts` (22: axe light and
  dark on the list, the dialog with the secret and the endpoint page with a delivery open; no sideways scroll at 390
  px; the log table fits at 1280 px); lint, typecheck and prettier clean.
- **Repository:** `pnpm turbo run lint typecheck test build --concurrency=2` **24/24**; `format:check` clean.
- **Not verified:** the screens by hand against the real API (API e2e and mock e2e only); delivery to a receiver on
  the internet (the founder checklist does it with webhook.site); the full 24-hour retry schedule in real time (the
  tests set the first step to 0 s and check the schedule as numbers); IPv6 connectivity to a real receiver.
- **Note 2026-12-08: rebased on the audit log screen and the review fixes.** Rebased on `main` `aaa6ddc` (B.71's
  audit log screen and the CI sharding): both contract blocks kept and regenerated (217 paths, 301 operations), the
  retention role audit keeps both the audit log's INSERT grant and the `webhook_delivery` partition ownership, one
  "Unreleased (in 0.5.4)" section; the guide is now [18](guides/18-webhooks.md) (the audit log took 17). Review fixes:
  below `md` the endpoint list and the delivery log are cards (the 390 px list cut off the Status column); from `md`
  up fixed-layout tables whose boxes never scroll sideways (checked at 768 and 1024 px next to the settings sub-nav);
  the log's times in the app's usual format ("Dec 8, 2026, 3:35 PM"); the time taken moved into the drawer. Results
  on the rebased branch: migrations applied to a fresh database twice (second a no-op), `db:pull` unchanged,
  classifier OK; API unit **978**; API e2e **1091/1091 direct and 1091/1091 through PgBouncer**, no skipped test; web
  unit **1293/1293** in three full runs (the two import / asset-table timeouts of an earlier loaded run did not come
  back; no shared state with the webhook tests was found: files run isolated and the webhook mock resets after each
  test); full mock e2e **1106/1106** with `a11y-webhooks.spec.ts` (32: no sideways scroll of the page or a table box
  at 390, 768 and 1024 px, light and dark, axe); turbo **24/24**; `format:check` clean.

### B.73 API keys and rate limits (M5-API-01, M5-API-02, M5-API-06) - 2026-12-08 (unreleased, in 0.5.5)

- **Scope:** API keys that act for their owner (status, missing scopes, owner, last use and address, a single read,
  a status filter; no wildcards, never `apikey:manage`, at most 50 in use, create refuses an `Idempotency-Key`), the
  audit log naming keys, Settings > API keys, the per-organisation rate limit (`RateLimit-*`, `429` + `Retry-After`,
  a per-organisation override with `cli tenant:api-limit`) and the isolation suite extended to API keys; decision
  ED-75; migration 0440 (two identity tables: the UNLOGGED counter `api_request_window` and `tenant_api_limit`; no
  change to `app.api_key`). Contract block `[M5-API-KEYS]` in `gen.mjs` (217 paths, 302 operations: `GET
  /v1/api-keys/{id}` new), API.md, api-client, the developer docs (errors, Postman) regenerated (`--check` clean);
  `docs/developers/authentication.md` "Status and expiry" and "Rate limits" now describe the built behaviour. Built in
  parallel with the complete API (B.74) and rebased on it (`bb53805`): both contract blocks kept (`[M5-API-KEYS]`
  before `[M5-API-DOCS]`, so the new operations get examples), the UI-API parity manifest rewritten (275 actions, 0
  problems).
- **Checks on the database:** migration classifier OK (0440: 9 statements, all expand); migrations applied; `db:pull`
  reproduces the committed `schema.prisma`; `schema:lint` and the role audit OK after adding the two tables to the
  `app_identity` allow-list (counter SIUD, override SELECT) and to the retention allow-list and the tenant purge.
- **API tests:** unit **989** (+5 in `rate-limit.test.ts`: the window state and headers, the 429 problem with
  `Retry-After`, the CLI's `--per-minute` parser, the key status order; the shipped-migrations count now reads
  `create unlogged table`). E2E on the own compose project `atkeys` (ports 57501-57509: 58501-58509 lie in a Windows
  excluded port range on this machine; `-p` and `--env-file` every time, `down -v` after): **1136/1136 direct and
  1136/1136 through PgBouncer, no skipped test** (`assert-no-skips`), after the rebase, with B.74's conformance suite
  (it walks the new operations too, no exemption added). A first full run before the rebase had one failure, the served
  contract bundle not regenerated (fixed). New:
  - `test/auth/api-keys.e2e.test.ts` (7): the secret once (not in the single read, the list, the audit entry; a
    64-hex hash in the lookup), `no-store`; `Idempotency-Key`, wildcard, `apikey:manage`, a past expiry and an Asset
    manager refused; the owner moved to Asset manager -> `webhook:manage` answers `403` and shows in
    `missing_scopes`; the owner disabled -> `401` and `disabled`, reactivated -> works; last use written once a minute
    (a second request from another address within the minute writes nothing); revoke and expiry -> `401`, the
    status filters; a key's change audited as `api_key` with the key's name; the 50-key limit (`409`).
  - `test/auth/rate-limit.e2e.test.ts` (6): two api instances, one organisation, limit 5: `Remaining` 4..0 across
    both, then `429` problem documents with `Retry-After` = `RateLimit-Reset` (a route the key may not use also
    `429`, not `403`); the organisation's people, health and another organisation unaffected; a wrong key never
    counted; an override (7) and `unlimited` (no headers, no counter row), recorded in the operator audit, `default`
    removes it; **40 requests at once through two instances to a limit of 30: exactly 30 `200` with `Remaining`
    29..0 and 10 `429`**; `RATE_LIMIT_SESSIONS=true` counts people, `0` limits nobody; the cost, **p50 0.81 ms / p95
    1.22 ms direct, p50 1.06 ms / p95 2.46 ms pooled** (300 calls).
  - `test/isolation/m5-isolation.e2e.test.ts` (17): a key of A against B's asset, key, webhook and user (`404`;
    `403` for the key route), lists without B's rows; a tenant in headers or the query ignored; a key of B against A's
    asset (read and write `404`); eleven webhook SSRF addresses sent with a key (metadata v4 and v6, mapped, loopback
    with a port, RFC 1918, CGNAT, decimal, hex, localhost) all `422` at `/url`; every view of schema `app`
    `security_invoker`, nothing without a tenant, only the tenant's rows (the depreciation view 3 and 3); the
    Snipe-IT run, staging, crosswalk and connection tables isolated, a write for B `42501`, staging pointed at B's run
    `23503`, an update across `0` rows; the webhook delivery partitions FORCE RLS without a grant, a direct read
    `42501`, the parent isolates, a cross-tenant insert `42501`, update `0` rows, delete `42501`; the rate limit tables
    `42501` for the runtime role and an insert by the sign-in role `42501`.
  - The route replay gains a third pass with B's API key (every permission but `apikey:manage`; 403 also accepted,
    at least 90 % of answers exactly the cookie's) and `GET /v1/api-keys/{id}`; A's rate limit rows are fixtures of
    the catalogue probe; the exports case accepts `409` on a later pass (five exports waiting). The location-scope
    replay gains a pass with a key owned by the location administrator, planted in the database with every
    permission: the owner's scope holds on every route. The default `startApp` limit is 1,000,000, so the limiter
    runs in every suite without getting in the way.
- **Web:** Settings > API keys (list as a table from `md` and cards below, the status filter in the address, the
  create dialog with the permission picker grouped by area and the two quick choices, the key shown once with Copy and
  a curl example, revoke with a confirmation), the audit log's "<name> (API key)", mock handlers enforcing the
  server's rules. Unit **1303/1303** after the rebase (+7 for the screen); full mock e2e **1125/1125** (`--workers=3`) with the new
  `api-keys.spec.ts` (19: 403 for an Asset manager and a Viewer, axe light and dark on the list, the dialog and the
  key, no sideways scroll at 390, 768 and 1024 px). Before the rebase 1125/1125 with `--workers=3`; a run with the
  default worker count on this machine crashed its browsers ("Target crashed", exit 0xC0000142) under load, not a
  test failure. Screenshots (list, create dialog, key shown once; light and dark at 1280, light at 390) were taken
  from the mock build.
- **Repository:** `pnpm turbo run lint typecheck test build --concurrency=2` **24/24**; `format:check` clean.
- **Not verified:** the screens against the real API by hand (API e2e and mock e2e only); the rate limit under real
  production traffic (the cost was measured on the dev machine); a Redis-backed limiter (not built, ED-75 question 1).

### B.74 The complete API (M5-API-03..05) - 2026-12-08 (unreleased, in 0.5.5)

- **Scope:** the UI-API parity gate (`scripts/ci/ui-api-parity.mjs`, manifest `apps/web/src/lib/ui-actions.ts`
  derived from the web's typed-client calls and downloads, CI `check` job); examples, curl samples and problem fixes
  for every operation (`[M5-API-DOCS]` block of `gen.mjs`); developer docs `docs/developers/` and guide 20; the
  generated error catalogue and Postman collection (`gen-dev-docs.mjs`, `--check` in CI); the HTML reference
  (`build-api-reference.mjs`, Redocly CLI 2.79.0 through `npx`, CI artifact, not published); `packages/api-client`
  publish-ready with an `apiKey` option (not published); the conformance suite `apps/api/test/conformance`; decision
  ED-76. No migration. Contract via `gen.mjs` (217 paths, 301 operations, unchanged; 1.1 MB -> 1.5 MB with the
  examples), API.md and api-client regenerated (`--check` and `generate:check` clean). Built in parallel with API keys
  and rate limits (ED-75, B.73).
- **Contract checks:** Redocly lint (recommended rules, which validate every example against its schema): valid, no
  warning (a first run flagged a hand-written check-in example with a field the schema does not have; fixed).
  `apps/api/src/openapi/examples.test.ts` (5): a curl sample on all 301 operations, a schema-valid example on all 119
  JSON request bodies (declared, writable fields only) and all 262 JSON success answers, a fix for all 62 problem codes,
  no key- or secret-shaped value.
- **UI-API parity:** 271 web actions over 301 operations, **no action without an operation**; the 30 operations no
  screen calls are API-only (mobile sign-in, API keys, probes, a few API-only reads and bulk calls; `--report`).
- **Conformance suite** (13 tests, every operation): 284 unauthenticated `401` problems, 183 Viewer `403 forbidden`,
  154 unknown-id `404`s, 98 `422` with `errors[]` at the broken field, 98 broken-JSON `400`s, 25 creates from the
  contract's own examples (24 with the Idempotency-Key replay and reuse), 18 missing-key `400`s, 48 lists paged (26
  over several pages), 29 ETag GETs and 48 If-Match `428`/`412` checks, 6 bulk operations, 93 writes with their audit
  row, 57 creates with their outbox event, and no undocumented status. Exemptions: 1 (ETag of a Snipe-IT run) plus 5
  creates without an outbox event of their own (by design, ED-76). **About 26 s direct, 22 s pooled** in the full run.
- **Found and fixed:** the import rows list pages by 1-500 (default 100), the contract said 1-200 (50): the contract
  now says what the API does. The typed client could not send an API key (`apiKey` added, unit test). CI did not check
  that `openapi.yaml` and API.md match their generators (added). The suite's own first runs also showed examples that
  could not work live (accessory and consumable categories of the wrong kind, a stocktake without a scope, a custom
  field key change, an import template without columns): fixed through `EXAMPLE_OVERRIDES`.
- **Tests:** API unit **983**; API e2e on the own compose project `atapi` (ports 61601-61609: the requested
  58601-58609 lie in a Windows excluded port range, 58540-58639; `-p` and `--env-file` every time, `down -v` after):
  **1104/1104 direct and 1104/1104 through PgBouncer, no skipped test** (`assert-no-skips`); web unit **1296**;
  api-client 16; turbo `lint typecheck test build` 24/24; `pnpm format:check` clean; mock web e2e **1106/1106**.

### B.75 M5 checklist automated run - 2026-12-09 (no version)

- **Scope:** `main` `fb610b6` (0.5.5); every section of the [M5 checklist](acceptance/m5-checklist.md) (0.5.1
  licences with the phone section, 0.5.2 Snipe-IT, 0.5.3 reports, 0.5.4 audit log and webhooks, 0.5.5 developer docs
  and API keys), by the method of B.60 and B.64; [run file](acceptance/m5-checklist-run-2026-12-09.md). No API, web or
  app code changed.
- **Method:** compose project `atm5full` (ports 61700-61791, own env file, ClamAV on, a new demo stack); the production
  web export behind `serve-static.mjs --proxy`, Playwright with Chrome, the owner's TOTP from the setup key; CLI steps
  as written with `-p` and `--env-file`; Mailpit's API. Snipe-IT: **the repository's fake** (`fake-snipeit.ts`, 1,200
  assets) as a standalone server, allow-listed; no real Snipe-IT. Webhooks: a local Node receiver, signatures checked
  with guide 18's Node sample. Developer docs: the reference built and opened offline, the Postman collection parsed
  and run with `newman@6.2.1`. The phone steps through the API the phone uses (mobile sign-in with PKCE, bearer
  tokens). Snipe-IT and reports ran in parallel on the same stack. Removed afterwards (`down -v --rmi local`).
- **Results:** **133 OK, 5 Not OK, 12 not runnable here** (the nine phone steps, their API behaviour OK; Snipe-IT S1;
  webhooks 16, optional; developer docs 12, the founder's decision). The 0.5.1 run's bug (the licence key on Match
  columns, B.64) is fixed.
- **Found (reported, not fixed):** (1) Snipe-IT **Test connection** never works for a new address ("This operation
  returns secrets and does not accept an Idempotency-Key."): the typed client adds an `Idempotency-Key` to every POST,
  `POST /v1/integrations/snipeit/test` is `@NoIdempotencyKey()`, and `apps/web/src/lib/snipeit/api.ts` `test()` does
  not use `withoutIdempotencyKey` (S3-S5); (2) a Snipe-IT custom field whose key already exists in another category
  is dropped (every laptop's MAC Address; `runner.ts` matches by key only, the asset handler takes only the category's
  or organisation-wide fields) (S13); (3) report cells with raw codes (`checkout`, `person`, `3_to_5`) in Loaners and
  overdue, Assets by assignee, Asset age (reports 9); (4) minor: "Entries are kept for 1 months." Observations: the
  demo webhook endpoints (addresses that do not exist) get every event, so the Snipe-IT import paused two and mailed
  the owners; the Snipe-IT dry run and import disagree on seat problems and updates; screen-reader names like
  "Overdue check-outs5"; machine-like audit action names.
- **Checklist text corrected:** Snipe-IT S6; reports 16, 22, 23; audit 1, 7, 15; webhooks 1, 4, 7; developer docs 4, 7;
  API keys 4, 8.
- **Not verifiable here:** Expo Go on a phone 👤, a real Snipe-IT 👤, the look in light and dark by eye 👤, the
  founder's ED-76 decisions 👤.
- **Fixes, 2026-12-09 (unreleased, in 0.5.6), commit `60cda04`:** the four bugs, each with a test that fails
  without the fix. (1) Snipe-IT Test connection: `snipeApi.test` goes without the `Idempotency-Key` (one shared
  `withoutIdempotencyKey`, also for API key create and webhook create and rotate, the only other no-key operations
  outside `/v1/auth/`); the web mock refuses the key on these routes like the API's guard
  (`mocks/no-idempotency-key.ts`), which the old mock did not (why the web tests missed it); a web test compares that
  list with the `@NoIdempotencyKey()` routes of the API's controllers and checks each web call goes without the
  header. (2) Snipe-IT custom field of another category: the field is added to the assets' category with the same
  definition (ED-71, amendment 2026-12-09); API e2e with the fake Snipe-IT and the demo's situation (`mac_address`
  of Network equipment): dry run reasons, nothing written, then every laptop keeps its MAC address and the field of
  Network equipment is unchanged; the build reasons (`custom-value-dropped` and the others) are kept in the run
  report (they were cleared). (3) Report codes: report columns carry `labels` (contract `ReportColumn.labels`), the
  web shows them, the CSV and XLSX exports write them; API unit (every code column has words for every code) and
  e2e (catalogue, CSV and XLSX), web unit and mock e2e. (4) Plurals: `audit.retention.*` and six other count texts
  use `_one`/`_other`. Verified on compose project `atfix`: API unit, full API e2e direct and through PgBouncer with
  no skips, web unit, the full mock Playwright suite, `turbo lint typecheck test build`, `format:check`, the contract
  checks. After the rebase onto `34214ec`: API unit 993, API e2e 1138 direct and 1138 pooled with no skips, web unit
  1309, mock Playwright 1126, turbo 24 of 24 tasks.

### B.76 M5 performance pass (M5-QA-01) - 2026-12-09 (unreleased, in 0.5.6)

- **Scope:** the nightly budgets re-run on the full M5 data model and extended to every M5 operation; EXPLAIN
  (ANALYZE, BUFFERS) of everything near its budget and of the audit and delivery log edge cases; fixes with before and
  after numbers. Branch `worktree-agent-a1cd82b26e0fafad3` on `main` `fb610b6` (v0.5.5 + the CI timeout fix).
- **Machine (not the CI runner):** a shared Windows Server 2022 workstation (28 logical CPUs, Docker Desktop with
  28 CPUs and 31 GB for its VM), own compose project `atperf` (ports 61800-61891, `-p` and `--env-file` every time,
  `down -v` at the end; another agent ran the M5 checklist on 61700-61799 at the same time). PostgreSQL 18.7 with the
  compose configuration the nightly uses (`max_connections=300`, everything else default: `shared_buffers` 128 MB,
  `work_mem` 4 MB, `effective_cache_size` 4 GB, `max_parallel_workers_per_gather` 2) and, after the fix below,
  `shm_size: 512mb`. API, worker and scheduler from the runtime image of this branch; a second API container
  (`api-direct`, port 61801) with the same image straight to Postgres. Numbers are this machine's; the CI runner has
  4 vCPUs (see the CPU-capped run below).
- **Data (2 x 50,000 assets):** `scripts/ci/perf-seed.sh` (now with `PERF_M5=1`, new `scripts/ci/perf-seed-m5.sql`)
  on the demo organisations Acme and Globex, each: 50,210 assets (50,000 PERF in their 18 places, 1,515 archived),
  3,016 people (500 archived), 30,124 check-outs (10,123 open, half overdue; 20,000 returned over the year), 5,012
  repairs (two currencies, reported over the year), **5,013 licences with 55,196 seats** (40,000 on people, 10,145 on
  assets, 5,000 freed; 1,000 licences over-assigned), **200,335 asset history rows** and **300,001 audit log entries**
  over 12 monthly partitions (85 % people, 10 % system, 5 % API keys; 45 actions over 19 kinds of record), and in Acme
  one webhook endpoint with **100,024 deliveries** over 90 days (5 % dead, 1 % cancelled). Database 951 MB; the past
  months' partitions created by `ensure_partitions` as the owner (the demo seed's back-dated rows moved out of the
  default partitions first). `VACUUM ANALYZE` after the seed.
- **Method:** `scripts/ci/perf-check.mjs` (extended: principals, M5 placeholders, `PERF_ONLY`, per-endpoint
  `connections`) over 51 endpoints, 10 s each after 20 warm-up requests: **pooled** = the production path (API ->
  PgBouncer transaction pooling -> Postgres) and **direct** (`api-direct`), both at 10 connections; **serial** = 1
  connection, 5 s (comparable to the in-process numbers of ED-72); **cold** = Postgres restarted before each endpoint
  (empty shared buffers; the Docker VM's page cache stays warm, not dropped because the VM is shared), first request
  timed. Principals: Viewer (registry), the demo Asset manager (licences, reports, overview, dashboard, audit log), the
  demo Owner with TOTP (delivery log, API key) and an API key of the Owner (scopes `asset:read license:read
  report:read`, `RATE_LIMIT_PER_MINUTE=1000000` so the limiter counts every request without refusing). The worker and
  scheduler ran during the "before" runs; they had stopped after the Postgres re-creation during the "after" runs
  (noticed and restarted before the export runs; an idle worker polls a few statements a second). The in-process
  suites ran with `PERF=1` against the same stack (as the nightly does). Export jobs: request to `succeeded` through the
  worker, 3 runs each. Snipe-IT staging tables: not measured (not cheap: needs a Snipe-IT or a large staged run).

**Results after the fixes** (ms; p50 / p95 / p99; the reports and the overview at 10 connections here, the nightly
measures them at 2, see Budgets):

| Area / operation | Pooled, 10 conn. | Direct, 10 conn. | Serial p50 / p95 | Cold 1st | Budget p95 | Verdict |
| --- | --- | --- | --- | ---: | ---: | --- |
| health | 6 / 9 / 13 | 6 / 10 / 14 | 4 / 7 | 4 | 100 | pass |
| **Registry:** asset list | 65 / 81 / 98 | 68 / 85 / 100 | 11 / 18 | 26 | 500 | pass |
| asset search (`q=`) | 49 / 75 / 104 | 49 / 63 / 69 | 33 / 38 | 80 | 200 | pass |
| model stock | 42 / 57 / 72 | 40 / 57 / 69 | 17 / 23 | 39 | 300 | pass |
| tag lookup | 41 / 54 / 65 | 41 / 49 / 57 | 9 / 17 | 15 | 150 | pass |
| scan resolve | 50 / 64 / 75 | 47 / 58 / 80 | 11 / 19 | 23 | 150 | pass |
| global search | 52 / 69 / 80 | 51 / 70 / 87 | 39 / 43 | 47 | 200 | pass |
| **Licences:** list + total | 49 / 64 / 72 | 51 / 69 / 78 | 12 / 22 | 25 | 300 | pass |
| list by expiry | 49 / 68 / 85 | 47 / 58 / 71 | 9 / 14 | 15 | 300 | pass |
| over-assigned + total | 67 / 87 / 105 | 63 / 79 / 91 | 19 / 27 | 32 | 500 | pass |
| free seats | 121 / 155 / 183 | 115 / 143 / 168 | 26 / 32 | 41 | 500 | pass |
| search | 48 / 65 / 78 | 48 / 65 / 82 | 14 / 25 | 22 | 300 | pass |
| seats of a licence / of a person / of an asset | 39 / 57 / 75 | 39 / 48 / 57 | 10 / 19 | 17-31 | 200 | pass |
| **Reports (first page):** inventory | 180 / 299 / 333 | 175 / 308 / 330 | 164 / 179 | 185 | 500 | pass |
| assets by location | 76 / 144 / 161 | 70 / 135 / 149 | 49 / 58 | 49 | 500 | pass |
| assets by assignee | 105 / 170 / 180 | 107 / 175 / 200 | 79 / 94 | 98 | 500 | pass |
| asset age | 215 / 244 / 265 | 214 / 244 / 259 | 187 / 190 | 187 | 500 | pass |
| warranty expiry | 69 / 99 / 111 | 69 / 97 / 108 | 56 / 65 | 53 | 500 | pass |
| licence expiry | 45 / 56 / 70 | 42 / 54 / 67 | 17 / 28 | 23 | 500 | pass |
| check-out history | 139 / 264 / 301 | 127 / 269 / 286 | 122 / 134 | 119 | 500 | pass |
| stocktake differences | 39 / 49 / 58 | 41 / 54 / 68 | 12 / 21 | 18 | 500 | pass |
| cost summary | 118 / 148 / 173 | 114 / 147 / 162 | 102 / 119 | 126 | 500 | pass |
| loaners and overdue | 77 / 132 / 152 | 71 / 118 / 128 | 46 / 54 | 48 | 500 | pass |
| depreciation | 228 / 398 / 436 | 214 / 336 / 411 | 180 / 200 | 128 | 500 | pass |
| inventory + total | 218 / 297 / 370 | 218 / 310 / 383 | 210 / 227 | 222 | 500 | pass |
| depreciation + total | 259 / **428** / 454 | 261 / 423 / 500 | 216 / 232 | 157 | 500 | pass (86 % at 10 conn.) |
| **Reports overview:** 7 days | 161 / 196 / 210 | 164 / 207 / 226 | 141 / 148 | 174 | 500 | pass |
| 30 days (default) | 165 / 221 / 259 | 171 / 214 / 231 | 148 / 157 | 176 | 500 | pass |
| 90 days by week | 176 / 222 / 239 | 190 / 253 / 279 | 172 / 183 | 195 | 500 | pass |
| 12 months by month | 197 / 247 / 259 | 217 / 277 / 297 | 194 / 211 | 206 | 500 | pass |
| 12 months by day | 221 / 275 / 294 | 221 / 282 / 301 | 201 / 218 | 222 | 500 | pass |
| **Dashboard:** counts | 45 / 58 / 78 | 45 / 54 / 69 | 23 / 30 | 60 | 500 | pass |
| expiring | 39 / 54 / 67 | 37 / 46 / 54 | 13 / 22 | 37 | 500 | pass |
| overdue | 74 / 96 / 120 | 73 / 89 / 98 | 61 / 70 | 73 | 500 | pass |
| activity | 46 / 59 / 69 | 47 / 64 / 76 | 23 / 30 | 71 | 500 | pass |
| low stock | 37 / 47 / 57 | 41 / 56 / 71 | 8 / 17 | 25 | 500 | pass |
| **Audit log** (2 x 300,000): first page | 57 / 72 / 85 | 59 / 79 / 91 | 12 / 21 | 53 | 300 | pass |
| `entity_type=license` | 45 / 61 / 78 | 48 / 71 / 89 | 12 / 21 | 49 | 500 | pass |
| `action=person.archived` | 46 / 64 / 79 | 48 / 61 / 71 | 12 / 22 | 46 | 500 | pass |
| `actor_type=api_key` (5 %) | 59 / 73 / 89 | 64 / 83 / 94 | 24 / 30 | 82 | 500 | pass |
| one record (the drawer) | 37 / 47 / 56 | 39 / 59 / 77 | 11 / 20 | 18 | 500 | pass |
| `action` + `from` (30 days) | 45 / 56 / 66 | 42 / 56 / 64 | 12 / 22 | 27 | 500 | pass |
| facets | 40 / 53 / 62 | 41 / 51 / 57 | 18 / 24 | 33 | 500 | pass |
| **Delivery log** (100,000): first page | 41 / 55 / 74 | 47 / 64 / 79 | 12 / 21 | 23 | 300 | pass |
| `status=dead` | 45 / 55 / 65 | 42 / 57 / 69 | 15 / 28 | 80 | 300 | pass |
| `event_type=asset.checked_in` | 43 / 54 / 65 | 44 / 54 / 60 | 15 / 25 | 66 | 300 | pass |
| **API key:** tag lookup | 47 / 68 / 95 | 44 / 59 / 79 | 9 / 18 | 15 | 150 | pass |
| asset list | 65 / 81 / 98 | 64 / 78 / 90 | 11 / 20 | 20 | 500 | pass |
| inventory report | 194 / 324 / 349 | 179 / 310 / 332 | 161 / 181 | 178 | 500 | pass |

- **Worst p95 per area (pooled, 10 connections):** registry 81 (list; tag lookup 54 of 150), licences 155 (free-seat
  filter, of 500), reports 428 (depreciation with totals, of 500; 299 for the inventory), overview 275 (12 months by
  day), dashboard 96 (overdue), audit log 73, delivery log 55, API key tag lookup 68 (of 150). Compared with the
  records: list 81 (M1: 61), search 75 (89), tag lookup 54 (56); serial report pages 179-232 (ED-72: at most 233);
  overview 12 months by day 218 serial (B.70: 175 in process).
- **API key and rate limiter cost** (the same request with a key instead of a session; the key path adds the key
  lookup on the sign-in pool, the organisation's counter upsert and a last-use touch at most once a minute): serial
  through PgBouncer **+1.9 ms p50 / +3.8 ms p95** (tag lookup), direct +0.2 / +1.0 ms; at 10 connections through
  PgBouncer +6.0 / +14.4 ms (tag lookup; the counter row is one row per organisation and minute, so ten clients of
  one organisation queue on it), direct +3.9 / +10.1 ms; on the heavier list and report reads within noise. B.73
  measured the limiter alone at 1.06 / 2.46 ms pooled.
- **In-process suites (`PERF=1`, the same stack, direct):** `reports-perf`, `licenses-perf`, `registry-perf`,
  `model-stock-perf` all green (17/17, 4 files in parallel as the nightly does, 453 s). `reports-perf` alone (its seed:
  50,000 assets and a year of activity, 30 samples): inventory 146, asset age 183, depreciation 201, depreciation with
  totals 246, overview 12 months by day 204, **12 months by day for a site-limited Asset manager 312** (B.70: 304),
  every widget at most 44. In the parallel run the scoped overview read 494 (max 519) next to the three other suites
  seeding 50,000-asset organisations: contention, not a regression (alone 312). Licences (5,000 / 50,000 seats): list
  18, by expiry 15, over-assigned 124, free seats 82, search 20, seats 17, assign 42. Registry (2 x 50,000): list 17,
  lookup 20, scan 19-20, check-out 53, search 61-74, the heaviest sort 155 (location + assigned), mixed load of 8
  clients 79. Model stock first page 29.5.
- **Cold:** the first request after a Postgres restart costs at most a few tens of milliseconds more (search 80 vs
  35, the delivery log filters 66-80 vs 17-20, the audit log first page 53 vs 22); every first request is inside its
  budget (worst 222: inventory with totals and the overview 12 months by day).
- **Export jobs** (request to `succeeded`, median of 3, after the fix): inventory CSV 48,682 rows **4.0 s** (was 13.3),
  asset age 2.1 s (10.5), depreciation 46,121 rows 5.6 s (11.5), check-out history 30,113 rows 1.3 s (5.8), assets by
  assignee 0.75 s (2.2), the others under 0.6 s; XLSX inventory 5.5 s (15.1), depreciation 6.5 s (14.0); the audit log
  of the last 30 days (25,000 rows) 1.9 s; the whole audit log (300,000) refused as designed after 5.6 s ("more than
  100,000 rows. Narrow the filters"). No budget exists for export jobs (asynchronous).

**Found and fixed**

1. **Reports answered HTTP 500 under concurrent load** (a regression of the full data model; the nightly would have
   gone red). At 10 connections 32-95 % of the requests of six reports failed, pooled and direct alike: inventory
   1,361 of 1,446, inventory with totals 1,396 of 1,471, check-out history 1,228 of 1,470, assets by assignee 1,141 of
   1,449, warranty 596 of 1,560, loaners 444 of 1,369, the inventory through an API key 1,270 of 1,332. Postgres:
   `could not resize shared memory segment "/PostgreSQL.…" to 4194304 bytes: No space left on device`: parallel hash
   joins share memory through `/dev/shm`, which Docker limits to 64 MB, and ten report statements with two workers
   each ran out of it. **Fix:** `shm_size: 512mb` on the `postgres` service of `docker-compose.yml` (a limit, not a
   reservation). **After:** 0 errors in 51 x 2 runs; inventory p95 299 ms pooled. Managed Postgres in the Cloud is not
   affected (no Docker `/dev/shm`); the compose stacks of the nightly, of development and of a future self-hosted
   install are.
2. **The real error was hidden** behind `25P02 current transaction is aborted`: `withHashJoins` (ED-72) put
   `enable_nestloop` back in a `finally`, so after a failed report statement it sent one more statement into the
   aborted transaction, and the log and the problem document showed that one. **Fix:** put back only after success
   (a failed transaction rolls back and the `SET LOCAL` with it). Unit tests: the setting around the statements, the
   original error passed through and nothing sent after it.
3. **Report exports re-ran the whole report once per 500 rows**: each keyset page evaluates the report over the
   organisation (the cursor is on a computed key), so 48,682 rows were 98 statements. **Fix:**
   `REPORT_EXPORT_PAGE_ROWS = 5000` for the export job (10 statements); the web's pages are unchanged. Before / after
   in the export list above (inventory 13.3 -> 4.0 s, XLSX 15.1 -> 5.5 s). Same rows, same order (the report e2e
   exports pass).

**EXPLAIN findings (no index added)**

- **Reports** (auto_explain with ANALYZE and BUFFERS on the API's own statements): every report reads the organisation
  through a tenant-leading index (bitmap on `tenant_id`), hash joins the reference tables and sorts with a top-N
  heapsort; all buffers were hits (2,803 for the depreciation page). The depreciation page computes the view for
  46,121 assets (~45 ms) and joins them (~57 ms) before keeping 51: CPU-bound and linear in the organisation's size,
  the same shape ED-72 chose (nested loops off). An index-ordered first page would need nested loops (or a merge
  join) under RLS; not done (no regression, 40 % headroom serial), recorded as the lever if reports approach the
  budget on larger organisations.
- **Throughput limit:** one inventory page costs about 0.3 CPU-seconds with its parallel workers. With Postgres capped
  at 4 CPUs (`docker update --cpus 4`, the size of a GitHub runner), 10 connections gave inventory p50 / p95 **723 /
  1,193 ms** (13 requests/s), depreciation 783 / 1,206, asset age 511 / 708, check-out history 494 / 875, overview 12
  months by day 691 / 822; at 2 connections on the same cap 159 / 170, 168 / 197, 182 / 203, 119 / 131, 200 / 218, and
  at 1 connection the same as uncapped. Every other endpoint stayed inside its budget at 10 connections on 4 CPUs
  (worst: dashboard overdue 250, of 500). Capacity note for Cloud sizing: about 13 inventory pages a second per 4
  database cores at 50,000 assets.
- **Audit log** (as `app_user` under RLS, Acme): newest page 0.9 ms (index on `(tenant_id, at, id)` per partition);
  `action` absent 0.4 ms and the actor filter 0.7 ms (their indexes); an entity type with no entries 0.3 ms; a one-day
  window 300 days back 0.09 ms; facets 4.6 ms (loose index scan, index-only). `request_id` (no index) is a sequential
  scan of every partition: **35 ms** for one entry, 33 ms for none; `actor_type=integration` (none) 32 ms;
  `actor_type=api_key` 23 ms (index walk filtering). Linear in the whole log (both organisations' 600,000 rows are
  read): fine today, about 0.5 s at 10 million rows. Not indexed: the write cost lands on every audited request
  and the filter is a support tool; revisit if the log passes a few million rows per partition set.
- **Delivery log:** first pages from `webhook_delivery_endpoint_idx`; a status with no rows 0.5 ms (it stops at the
  partitions' ends), an event type with none 25.6 ms (filters all 100,000 rows of the endpoint).
- **Overview series:** the time columns of check-ins, seats given and freed, stock movements and people have no
  tenant-leading time index; each series reads the organisation's rows by `tenant_id` and filters (7-15 ms; new
  assets 36 ms). The overview stays at 201-218 ms serial, so no index (each would cost writes on hot tables).
- **Sequential scans on big tables:** none by the measured endpoints except `assignment` in the reports' open-custody
  join (`Parallel Seq Scan ... tenant_id = …`): with 2-6 organisations the planner's estimate for "this tenant" is 1/n
  of the table, so a scan looks cheaper than the partial index `assignment_one_open_per_asset_uq`; it reads every
  organisation's assignments (132,000 here, about 10 ms). The estimate falls as organisations are added, so the
  planner moves to the index on its own; watch it in the Cloud (`pg_stat_user_tables.seq_tup_read` on `assignment`).
  `identity.session` is read by a sequential scan per request only because it held 63 rows (unique index on
  `token_hash` present).
- **RLS predicates:** the tenant condition (`tenant_id = (InitPlan).col1`, the policy's `current_setting`) was an index
  condition on a tenant-leading index in every plan except the `assignment` scan above, where it is a filter; no
  function or cast in a predicate kept an index from being used.

**Budgets**

- Unchanged values: list 500, search 200, tag lookup 150, model stock 300, health 100 (M1); scan resolve 150 and
  global search 200 (backlog) are now also measured over HTTP; licences 300 / 500 / 200 (ED-66); reports, overview and
  widgets 500 (ED-72).
- **New, proposed by this pass:** audit log first page 300 ms, its filters and facets 500 ms; webhook delivery log and
  its filters 300 ms; API-key reads carry the session read's budget (the key path must fit inside it).
- **Changed load, not value:** the 11 reports, the two with totals, the overview and the API key's inventory report are
  measured with **2 connections** in the nightly (`connections: 2` in `perf-budgets.json`; everything else keeps 10).
  Reason: ED-72's budget is a per-request server-side time, and each of these statements reads the whole
  organisation; on the 4-vCPU runner 10 at once measure CPU saturation (p95 0.8-1.2 s above), not a regression of a
  report. Two concurrent report readers per organisation is the realistic load of the beta; the throughput limit is
  recorded above for capacity planning.

**Changes to the tooling:** `perf-seed.sh` seeds the M5 data model by default (`PERF_M5`, `PERF_LICENSES`,
`PERF_AUDIT`, `PERF_HISTORY`, `PERF_DELIVERIES`; about 1.5 minutes), `perf-check.mjs` signs in as the principal each
entry names (the Owner with the demo TOTP secret), creates and revokes the API key, fills the M5 placeholders,
takes `connections` and `PERF_ONLY`; `perf-budgets.json` 5 -> 51 entries; `perf.yml` starts the stack with
`RATE_LIMIT_PER_MINUTE=1000000`, 75 minutes; `perf-summary.mjs` adds the reports and licence suites;
`docs/engineering/ci.md` section 4.

- **Tests:** API unit **992** (+3: the nested-loop switch around the statements, the original error passed through
  with nothing sent after it, the export page size); migration classifier OK (no new migration); API e2e on a fresh
  small database in the same project (`down -v` of the perf data first; a first run started before the database was
  migrated and was discarded): **1136/1136 direct and 1136/1136 through PgBouncer**, no skipped test
  (`assert-no-skips`); turbo `lint typecheck test build` **24/24** (`--concurrency=2`); `format:check` clean;
  no secrets added (demo credentials and the public demo TOTP secret only, already in the repository).
- **Not measured:** the Snipe-IT staging tables; a true cold start of the operating system's page cache (the Docker
  VM is shared with other stacks); the phone; the web (server-side numbers only); 100 or more organisations in one
  database (6 at most here); organisations larger than 50,000 assets; the nightly itself on GitHub (this machine only,
  with a 4-CPU cap as the runner's stand-in).

### B.77 Plans and entitlements (M6-BILL-02, M6-BILL-04, M6-BILL-05) - 2026-12-09 (unreleased, in 0.6.1)

- **Scope:** ED-77. The plan table in code, `identity.tenant_plan` (migration 0510), the entitlement source, the
  active-asset meter and its enforcement on every write that adds, the module flags, the plan's API rate,
  Settings > Plan and billing and the banner, the operator's Plan action, the daily contract job, the fake payment
  provider. Branch `worktree-agent-a3dd5c4da6b3bb9f9` on `main` `c3b32e5` (v0.5.6).
- **Machine:** the shared Windows Server 2022 workstation, own compose project `atm6` (ports 62000-62099, `-p` and
  `--env-file` every time, `down -v` at the end); PostgreSQL 18 and PgBouncer 1.26 of the compose file.
- **How it was verified:**
  - **Unit** (`src/control-plane/entitlements.test.ts`, `src/billing/billing.test.ts`): the plan table against the plan
    docs (limits, unlimited users, every module on every plan, site limits from Starter, SAML), Free without a row (no exemption), no price set (F-23), the
    **parity matrix** (Free, Starter, Pro, Enterprise each reached by a card plan, an invoiced plan and a plain row give
    identical modules, features, limits and API rate), overrides and add-ons (an add-on the plan does not take is
    ignored), the contract (in force through the end day, the grace, then Free with the overrides dropped; the
    organisation's own grace), the problem texts, the 90 % and at-limit warnings, `contract_ending` / `in_grace` /
    `lapsed`, the contract job's decisions (once per reminder day and end date; a late start sends one mail; the lapse
    once), and the settings (sign-up and the fake provider on outside production, off in it; `PAYMENT_PROVIDER=fake`
    refused when `NODE_ENV=production`). `route-rules.test.ts`: every route's `@PlanModule` equals the contract's
    `x-plan-module` (75 operations). The role-matrix and route-rules expectations list the new public, signed-in and
    operator operations.
  - **E2E** `test/billing/plans.e2e.test.ts` (direct and through PgBouncer): Free without a row (250 active assets,
    25 licences, the placeholder checkout, every module); the **parity matrix** on the live API: Starter by the fake card checkout and
    Starter invoiced by the operator answer the same 17 checks at 500 active assets (create below and to the limit,
    clone of two refused at one place left, the over-limit create refused with the exact sentence and extension
    members, usage and `assets_at_limit`, reads, check-out and check-in, an export, retiring frees a place, out of
    Retired refused at the limit, archiving frees a place, restoring refused at the limit) plus location scoping
    allowed; Free set by the operator: the same table at 250, licences stopped at 25, location scoping refused
    (`403 plan-feature`); the 90 % warning at 225 of 250; checkout to Pro, the same plan `409`, down to Starter with 501
    assets `409`, the `plan.changed` audit entry; an invoiced plan has no checkout (`checkout-unavailable`) and its
    override and SAML add-on apply; the Plan action's validation (an add-on Starter does not take, an end before the
    start, `card` with Enterprise), the operator audit with before and after (failed attempts too), the list's plan
    fields, 404 for an unknown organisation; a lapsed contract gives the Free limits at once (data untouched: 260
    assets still listed) and a contract that ended yesterday is in its grace; the contract job reminds every active
    operator once (twice-run the same day sends nothing new), records the lapse once, and a new end date resets the
    reminders; a module switched off answers `403 plan-feature` on its routes (reports, stocktakes) while the dashboard
    and assets work and other organisations are untouched; an API key of a Free organisation gets
    `RateLimit-Limit: 60`.
  - **Isolation:** the route replay registers `GET /v1/plan` (B's own plan, none of A's markers) and the checkout
    (refused), gives A a plan row, a completed sign-up and its funnel event (the auto-discovered tenant-table probe now
    covers `tenant_plan`, `signup_request`, `signup_funnel`), and exempts the five new operator routes with the reason;
    the scope replay checks a site-limited principal reads the plan (no counts) and cannot check out (`403`);
    `m5-isolation` proves the runtime role reads only the plan columns (`note`, `signup_email`, `provider_ref`, `*` are
    `42501`), cannot update or insert a plan row, and has no access to the sign-up tables; the sign-in role cannot read
    the funnel or approve a second Free organisation. The role audit (run by every `migrate`) checks the exact grants of
    `app_user`, `app_identity`, `app_operator` and `app_retention` on the new tables.
  - **Conformance suite** (M5-API-05): the new operations walked generically with no new exemption.
  - **Web:** unit tests of the billing page, the banner (with and without the counts), the limit sentence of every
    screen, the module flags and the operator's Plan dialog; the mock e2e `e2e/plans.spec.ts`; screenshots (light and
    dark at 1280, light at 390) of the billing page, the limit message and the Plan dialog.
- **Results:** API unit 1,007 of 1,007 (80 files); API e2e direct 1,158 of 1,158 (105 files), through PgBouncer 1,158 of 1,158, no skips
  (`scripts/ci/assert-no-skips.mjs`); web unit 1,331 of 1,331 (127 files); mock e2e 1,132 passed, 0 failed, 0 skipped (`--workers=3`); `turbo lint typecheck test build`
  24 of 24 tasks; `format:check`, the migration classifier (0510 and 0520: expand only), `openapi.yaml`, `API.md`, the
  developer docs and the UI-API parity checks clean.
- **Findings fixed during the work:** the sign-in role may only append to the funnel, so Prisma's `create` (which reads
  the row back) failed with `42501`: the funnel is written with a plain `INSERT`. The contract job counted "6 days" for a
  contract ending in 5 (it measured to the end of the end day): days are now counted to the end date. The dashboard is
  never gated by the reports module (the home page must always open).
- **Review of 2026-12-09 and founder decision of the same day:** (1) no invented prices: every plan's `price` is
  `null` until F-23 and the screens show none (unit tests on the table and the billing page); (2) the plan mock is
  consistent (Free 232 of 250, the 90 % warning at 225; the refusal names the plan's limit, never the count in use);
  (3) the asset form shows one message about the limit (the banner steps aside while a plan refusal is on the page;
  mock e2e); (4) **no Beta exemption**: the plan `beta` is gone, an organisation without a plan row is on **Free**,
  operator-created ones too; the demo seed gives Acme and Globex **Pro** (seeded: 190 active assets and 13 licences
  each, within Free, but the demo shows site limits and the real-stack browser tests create location-scoped roles and
  keep adding assets); the e2e fixtures (`createTenant`) give their organisations an explicit Enterprise plan with an
  active-asset override through the plan table (`setTestPlan`), the plan suites set the plan they test (no row, Free,
  card, invoiced); the nightly perf seed gives its organisations Enterprise with an override; Enterprise's API rate is
  by agreement (the organisation's own limit, else `RATE_LIMIT_PER_MINUTE`). Every suite re-run afterwards (results
  above).
- **Open:** the payment provider (F-17) and with it the soft limit on paid plans, proration, dunning and tax
  (M6-BILL-01, M6-BILL-03); audit retention by plan (ED-77 question 4); the Pro trial.

### B.78 Self-service sign-up (M6-TOPS-01, M6-TOPS-03 organisation limits) - 2026-12-09 (unreleased, in 0.6.1)

- **Amended 2026-12-10 (founder):** a second Free organisation must be paid; `POST /v1/signup/approval-request` and
  `POST /v1/auth/new-organisation/approval-request` are removed (they answer `404`); the console's approvals stay for
  requests made before and special cases. The text below describes the 0.6.1 state.
- **Scope:** ED-78. Public `/v1/signup` (status and form token, sign up, resend, verify, approval request, checkout),
  `identity.signup_request` and `identity.signup_funnel` (migration 0520), one Free organisation per person with the
  operator's approvals (`identity.free_org_approval`), the daily limits, the control-plane mailer, the operator's
  Sign-ups page and funnel; the web's `/signup` and `/signup/verify`. Same branch and machine as B.77.
- **How it was verified:**
  - **E2E** `test/signup/signup.e2e.test.ts` (direct and through PgBouncer; the mail transport captured): sign-up is
    open in tests and gives an `ft.` form token; a sign-up answers `202` and creates only the request (the password an
    argon2id hash, the link a hash), one mail with the link; verifying creates the organisation on Free with the person
    signed in (`/v1/auth/me`), the plan `free`, the set-up guide `open`, the request completed with both hashes cleared,
    and the same link a second time is `404`; robots (a filled honeypot, a fresh form sent back at once, a forged
    token) get the same `202` and no mail, each in the security log with its reason, and a form older than a day is a
    field error; the password policy (`422` at `/password`); a resend replaces the link (the old one `404`), a resend
    for nobody sends nothing; an expired link `410`; **one Free organisation per person**: the second verify is
    `403 second-free-organisation` with its extension members, the approval request shows on the console's list with the
    first organisation, the operator's approval mails a fresh link (the old one stops), the second Free organisation is
    created and the approval used up, audited; a third by the fake checkout on Starter (card); the fourth organisation
    of the day refused (`429`, `Retry-After`, a `throttled` security event); an invitation of the same email into
    another organisation works; the sixth mail of the day for one email refused and logged; the funnel counts; and with
    `SIGNUP_ENABLED=false` and no payment provider every step answers `403 signup-disabled` and the plan page has no
    checkout (`403 checkout-unavailable`).
  - **Isolation:** the six public sign-up routes and the operator's approvals and funnel are exempt in the route and
    scope replays with the reason (no tenant credential or id); `m5-isolation` covers the tables (see B.77).
  - **Web:** unit tests of the sign-up form (fields, honeypot, the form token, errors, the "Check your email" state and
    Send again), the verify page (success, second Free organisation with both ways, expired and invalid links) and the
    operator's Sign-ups page; mock e2e of sign-up to "Check your email" and of the second-Free screen; screenshots of
    the sign-up page, "Check your email" and "You already have a Free organisation".
- **Results:** in the B.77 runs.
- **Open:** a CAPTCHA (ED-78 question 1; not built), disposable-domain blocking, a mail to the operators when an
  approval waits, organisation-type templates, a link to sign-up in the phone app.
- **Amendment of 2026-12-09 (founder; ED-78 amendment, migration 0540): sign-up in two steps and Create an
  organisation for signed-in people.** The sign-up takes only the person; the link answers the second step (`200`,
  nothing created) and keeps opening it for 7 days; `POST /v1/signup/organisation` creates, `POST /v1/signup/join`
  joins an invitation of the email; signed in, `/v1/auth/new-organisation` (step, create, join, approval request)
  copies the current login's password hash and switches the session (ED-59). Verified by:
  - **E2E** `test/signup/signup.e2e.test.ts` (13 tests, direct and through PgBouncer): the first step stores no
    organisation name and refuses one (`422`); the link answers the step (finish-by about 7 days; opened again, the
    same step and one `email_verified`); a blank name is `422`; creating signs the owner in on Free with the set-up
    guide, the request completed with both hashes cleared and the name kept, the link then `404`; Send again after
    verification and signing up again resume ONE request (old links `404`), the new name shown; an expired link `410`;
    **invitations**: an unrelated email's step lists none, the invited email's step lists the organisation and role, an
    unknown id is `404`, Join signs in to that organisation (the user active, no plan row, no organisation created,
    the request completed without a plan); decision 30 with the name kept on the refusal, the approval request without
    a name, the console's `source: public`, the approval's fresh link opening the step with the name, the paid
    checkout with a name, the fourth organisation of the day `429` and logged; **in the app**: the step (email, no
    invitations, `finish_by` null), create switches the session (new cookie, the old session `401`, the same password
    signs in to both: `tenant_selection_required` with two), the `in_app` request recorded with no hash and the plan
    row's sign-up email, `switched_out` / `invitation.accepted` / `switched_in` and no `auth.login.succeeded` in the
    new organisation; a second Free one `403`, the approval request, the console's `source: in_app`, the approval's mail
    without a link, the creation using the approval (the request settled), a Pro one by the fake checkout; join an
    invitation into another organisation and switch there (it leaves the step; a second join `404`); no CSRF `403`, an
    API key `403`; `SIGNUP_ENABLED=false` refuses the app's step and create with `403 signup-disabled`.
  - **Isolation and conformance:** the new public routes and the four `/v1/auth/new-organisation` routes are exempt
    in the route and scope replays with their reasons (the link's or the caller's own email; a new organisation); the
    conformance suite's generic create skips `createNewOrganisation` (it ends the suite's session; test/signup covers
    it). The role matrix lists the two new public operations.
  - **Migration 0540** passes the classifier (expand-only; the wider password check marked `compatible`); `db pull`
    reproduces the committed `schema.prisma`.
  - **Web:** unit tests of the two-step form (no organisation field; Finish creating your organisation), the sign-in
    footer ("Don't have an account? Sign up", hidden when closed), the step (create, an invitation first and Join, the
    second Free organisation with both ways, expired and invalid links) and the user menu's dialog (shown only while
    sign-up is open; create switches; the second refused and approval asked; join switches); mock e2e of each; axe on
    each screen. Screenshots: the sign-in page, the sign-up form, Check your email, Create your organisation with an
    invitation, the user menu item and its dialog (light and dark at 1280, light at 390).
- **Amendment of 2026-12-09 (founder; ED-78 amendment "signing in finishes a sign-up", unreleased, in 0.6.2; no
  migration).** `POST /v1/auth/login` resumes a waiting sign-up only when no login matches: `signup_verification_required`
  (the link of the current password not opened) or `signup_organisation_required` with the step and a 30-minute,
  secret-box-encrypted `rs.` token taken by every route of the step; the phone's sign-in answers
  `403 signup-unfinished`; the sign-in page shows **Confirm your email** or **Create your organisation** in place;
  **Finish creating your organisation** and `/signup/resume` removed (no API operation was resume-only, nothing
  deprecated). Verified by:
  - **E2E** `test/signup/signup.e2e.test.ts`, describe "signing in finishes a sign-up (2026-12-09)" (7 tests, direct
    and through PgBouncer) and the switched-off test: an unconfirmed sign-up answers `signup_verification_required`
    with no cookie, `/v1/auth/me` `401`, `verified_at` and `link_opened_at` still empty (signing in never verifies),
    Send again replaces the link; a confirmed one answers the step (no invitations, name null) and a token ending in
    about 30 minutes, no cookie, `/v1/auth/me` `401` with and without the token as a bearer, `/verify` with the token
    gives the same step, creating with it signs in, the token then `404 token-invalid`, and the same email and password
    are now `authenticated`; an invited person joins with the token; **no enumeration**: an unknown email, a login's
    wrong password, a sign-up's wrong password, a sign-up with another account's password, a workspace named
    (`tenant_slug`) and an expired sign-up give the same status, code, title, detail, body keys and `WWW-Authenticate`;
    **lockout**: five wrong passwords against a sign-up from one address lock it there (`429 account-locked` even with
    the right password; five `login_failed` events) while another address still gets the step; **the token's binding**:
    two sign-ups get different tokens and each step shows only its own email, a tampered or forged token is
    `404 token-invalid`, Send again ends the token (and the sign-in asks to confirm the email again), signing up again
    ends it and the old password, a token past its 30 minutes is `410 token-expired`; **the phone**: unconfirmed and
    confirmed both `403 signup-unfinished`, a wrong password `401`; with `SIGNUP_ENABLED=false` the sign-in answers
    `401 invalid-credentials` for a sign-up's right password.
  - **Web:** unit tests of the sign-in page (Confirm your email with Send again and Use a different email, focus and
    axe; Create your organisation in place, creating signs the owner in; a timed-out token sends back to sign in; a
    sign-up's wrong password is the same message; no Finish creating your organisation link); mock e2e of both states
    (axe); screenshots of the sign-in page, Confirm your email and Create your organisation (light and dark at 1280,
    light at 390).
  - **Contract:** `LoginResponse` (two statuses, `signup`), schema `LoginSignup`, problem code `signup-unfinished`
    with its fix, the step routes' `token` up to 1000 characters; the generated docs, the client and the UI-API parity
    manifest regenerated and checked.
  - **Results** (own compose project, Postgres 18 and PgBouncer): API unit 1,007 passed; API e2e 1,169 passed direct
    and 1,169 through PgBouncer (105 files each, no skips: `assert-no-skips`), including the isolation harnesses and
    the conformance suite; web unit 1,346 passed; mock e2e 1,157 passed (3 workers); the real-stack smoke (sign in with
    password and TOTP) 12 passed; `turbo run lint typecheck test build` 24 of 24; Prettier, the contract, API.md, the
    developer docs, the client and the UI-API parity checks clean; the API reference lint and build pass.
- **Amendment of 2026-12-09 (security; ED-78 amendment "the password of a waiting sign-up is the mailbox owner's",
  migration 0550, unreleased, in 0.6.2).** Signing up again with the email of a waiting sign-up replaced its password,
  so whoever did so got the login of the organisation the mailbox owner then created from the link. Now signing up
  again only sends a new link (password and name kept), and the request's password is used only once the holder of the
  link confirmed it (`POST /v1/signup/password`) or set a new one (`POST /v1/signup/password/new`); create, join and
  checkout answer `403 signup-password-required` until then, and the sign-in resumes only a confirmed request. The
  in-app "Create an organisation" (the live login's own hash) and the operator's approval link (the hash untouched)
  were checked: no other route writes a request's password. Verified by:
  - **E2E** `test/signup/signup.e2e.test.ts` (23 tests, direct and through PgBouncer), new describe "the password of a
    waiting sign-up is the mailbox owner's": the takeover in the reported order fails (the second sign-up answers
    exactly like the first, the name and password stay, the attacker's password is `422 incorrect` at the link, the
    organisation's login takes the owner's password and refuses the attacker's); the attacker first: the link opened
    but unconfirmed gives the attacker's sign-in no step and creating `403 signup-password-required`, the owner's own
    password is refused (it is not the request's), a weak new one `422`, "Set a new one" confirms, the attacker's
    password then `401`, a sign-in's `rs.` token cannot set a password (`403`), the organisation takes the new
    password; five wrong guesses at the link then `429` with five `login_failed` events, and "Set a new one" still
    works. The earlier tests now confirm the password before creating or joining (and prove `403` before), the
    signing-up-again test keeps the first name, and the sign-in tests show that Send again and signing up again no
    longer end a confirmed sign-up's token while a new password from the link does. The isolation replays list the two
    new public routes with their reasons; the role matrix lists the two new operations.
  - **Migration 0550** passes the classifier (expand-only, a nullable column); `schema.prisma` gains the column.
  - **Web:** unit tests of the link's password step (a wrong password says so, the right one opens the step; Forgot
    the password you chose? Set a new one, with the policy, then create; axe); mock e2e of both; screenshots of
    Enter your password and Set a new password (light and dark at 1280, light at 390).
  - **Results:** API unit 1,007 passed; API e2e 1,172 passed direct and 1,172 through PgBouncer (no skips); web unit
    1,348 passed; mock e2e 1,159 passed (3 workers); `turbo run lint typecheck test build`, Prettier and every
    generator check clean.

### B.79 Razorpay payments (M6-BILL-01, M6-BILL-03 card parts) - 2026-12-10 (unreleased, in 0.6.3)

- **Scope:** ED-79. Razorpay behind the `PaymentProvider` seam: the configured plans and their prices, the checkout and
  its server-side confirmation, the public webhook, the state mapping onto the plan row (dunning with 7 days of grace,
  recovery, cancel at the period end, change plan as a new subscription without proration), invoices, the soft limit
  of paid card plans (ED-77 question 3), pay first on sign-up and Create an organisation (`202`), the operator's
  read-only subscription view, both audit logs, the `plan.payment_failed` notification; migration 0560
  (`identity.billing_subscription`, `identity.billing_event`); the CLI `billing:razorpay-sync-plans`; the web's billing
  page, Razorpay Checkout and the edge headers. Branch `worktree-agent-a9a263c3158d8832a` on `main` (v0.6.2).
- **Security review:**
  - **Signatures:** the checkout's `razorpay_signature` (HMAC-SHA256 of `payment_id|subscription_id` under the key
    secret, with the subscription id this server stored, never the one sent back) and the webhook's
    `X-Razorpay-Signature` (HMAC-SHA256 of the raw body under the separate webhook secret, checked before the body is
    read) are compared in constant time on fixed-length hex; anything malformed is a mismatch. Refusals are
    `400 payment-verification-failed` and go to the security log.
  - **Replay:** every webhook event id (`X-Razorpay-Event-Id`, else the body's SHA-256) is recorded once; a second
    delivery answers `200` and changes nothing; a second confirmation of a verified payment changes nothing. Events of
    one subscription are serialised by a row lock; out-of-order events are harmless because the subscription's state is
    fetched from Razorpay each time.
  - **No secret in logs, errors or audit:** the log redaction lists `keySecret`, `key_secret`, `webhookSecret`,
    `razorpay_signature` and the `X-Razorpay-Signature` header; problems never echo Razorpay's answers; webhook payloads
    are not stored (they can carry the payer's email and phone); an e2e test proves the webhook secret reaches neither
    an answer nor the event table. The secrets are read through `readSecret` (`_FILE` forms).
  - **Tenant binding:** a subscription is only found by its id in our own table, which names the organisation (or the
    sign-up) it was created for; another organisation's subscription id is refused like a bad signature (no
    enumeration); the notes of a payment are checked against our record, never used to pick the organisation.
  - **Amount and plan:** the plan id recorded when the subscription was created must equal the one Razorpay reports;
    a configured plan is sold only when its fetched period, interval and currency (INR) match the setting. No price is
    in the code (F-23).
  - **Roles:** no tenant role has any grant on the two new tables; `app_identity` writes them and appends to the
    operator audit, `app_operator` reads, `app_retention` deletes with the organisation; the role audit checks the
    exact sets.
- **How it was verified:**
  - **Unit:** the signature checks (good, other subscription, flipped character, malformed), the state decisions
    (activate, recover, grace for `pending` / `halted`, the paid period's end for `cancelled` / `completed`, invoiced
    plans untouched, a replaced subscription ignored), the configured plan's check, the sync CLI's amounts (refused
    without an amount and for anything but whole paise), the settings (all three Razorpay values required, `https` in
    production), the soft limit.
  - **E2E** `test/billing/razorpay.e2e.test.ts` (14 tests, direct and through PgBouncer) against the fake Razorpay
    server (`test/support/fake-razorpay.ts`, built from Razorpay's documented and recorded answer and webhook shapes):
    prices from the configured plans and "Prices are not set yet" without one; the checkout changes nothing until
    verified; a bad signature, another organisation's subscription and a mismatched plan refused and logged; the
    confirmation activates the plan and writes both audit logs, a second changes nothing; the webhook refuses a bad
    signature and acts on each event id once, a subscription not ours is ignored; a failed renewal keeps the plan for
    the grace, notifies the Administrators once and recovers when paid; halted past the grace gives the Free limits and
    the contract job records the lapse once; Cancel subscription at the period end, then grace and Free; Change plan
    replaces the subscription and cancels the old one; Razorpay unreachable answers `502` with nothing recorded and the
    redelivery works; the soft limit (30 days, up to 20 % over, then refused); sign-up and in-app creation on a paid
    plan (`202`, then created on the paid plan); the webhook secret never leaked.
  - **Isolation:** the route replay exempts `POST /v1/billing/razorpay/webhook` with its reason (public; the signature
    is the credential; the subscription is looked up in this server's records, never by the payload's notes), gives A a
    subscription and a webhook event (the control-plane probe covers both tables) and checks B's confirmation of A's
    subscription is refused; the scope replay checks a site-limited principal cannot check out or confirm.
  - **Conformance suite** (M5-API-05) over the new operations; the generated contract, API.md, client, Postman
    collection, error catalogue and UI-API parity manifest regenerated and checked.
  - **Live check** (opt-in, never in CI): `apps/api/scripts/razorpay-live-test.mjs` against the founder's Razorpay
    test account on 2026-12-10: 17 of 17 checks passed; it refuses a key that is not a test key and prints no secret.
  - **Web:** unit tests of Settings > Plan and billing (prices per interval, "Prices are not set yet", Razorpay
    Checkout opened and confirmed, dismissing it changes nothing, the card subscription section, Update the payment
    method after a failure, Cancel subscription, invoices, the soft-limit warning), the pay-first step of sign-up and
    Create an organisation, the operator's subscription view; mock e2e of each; the edge headers
    (`Permissions-Policy payment=(self "https://api.razorpay.com")`, COOP `same-origin-allow-popups`).
- **Results:** the full suites pass: API unit, API e2e direct and through PgBouncer (no skips), web unit and mock e2e,
  `turbo run lint typecheck test build`, Prettier, the migration classifier (0560: expand only) and every generator
  check (counts in STATUS).
- **Open:** live keys and the live webhook URL, prices (F-23) and the live plans from the sync CLI, Razorpay's GST
  settings, proration (ED-79 question 2), a sweep of paid but unfinished sign-ups (question 5), the CSP script and frame
  policy (SR-16) with Razorpay's origins.

### B.80 Segment-prefetch 404s on the static export - 2026-12-10 (unreleased, in 0.6.4)

- **Scope:** the founder's browser showed a failed request for every visible link
  (`GET /settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt?_rsc=...` -> 404 `text/plain`). Found, reproduced
  per serving path and fixed in the web build tooling; no app code, API or migration change. Branch
  `worktree-agent-a460ecc62e8efef34` on `main` (`43bd71c`).
- **Findings:** the client asks for the flat name, the Windows build of Next 16.4.6 (Turbopack) writes the segment files
  nested after the first segment (`__next.!KGFwcCk/settings/$d$section/__PAGE__.txt`); the Linux build (CI, Docker; the
  release build) writes the flat name (verified with `docker build --target build` and a `docker cp` of `out/`).
  `next dev` makes no such request (0 seen with Playwright on `/settings/plan`). The founder's `:3001` is the production
  export behind `serve-static.mjs` (docs/getting-started.md), which looked for the flat name only. Next has no
  configuration to flatten the files or to turn per-segment prefetch off for an export.
- **Fix:** `serve-static.mjs` maps the flat name to the nested file when the flat one is missing
  (`scripts/lib/segment-prefetch.mjs`); the root-escape check compares `absRoot + path.sep`; the ADR-0002 Caddyfile has the
  same rule guarded by `not file` (verified with `caddy:2-alpine` on a nested and a flat export); CloudFront needs no function
  for a Linux build and the ADR records the one to use for a Windows build; `pnpm build` notes a nested `out/`.
  ADR-0002 amendment "Segment prefetch files".
- **Tests:** `src/lib/segment-prefetch.test.ts` (12: mapping incl. `$d$section`, `!KGFwcCk`, parentheses, `@slot`,
  query string, percent-encoding and traversal refusals; layout detection; the server on a nested tree, a flat tree, a
  missing file) and `e2e/segment-prefetch.spec.ts` (every `__next.*.txt` answered 200 on `/settings/plan`, a prefetched
  link is a soft navigation; fails against the old server, skipped for `next dev`).
- **Results:** web typecheck and lint clean; web unit 1390/1390 (129 files); mock e2e 1163 passed with `--workers=3` on a
  fresh `build-mock` export, 1 timing failure in `plans.spec.ts` "Upgrade pays through the checkout" that passes alone
  (26/26 of the file on a second run); Prettier clean.

### B.81 Delete my account (M6-MOBL-02, store readiness row 2) - 2026-12-10 (unreleased, in 0.6.5)

- **Scope:** ED-80. "Delete my account" for the signed-in person (web and phone) and an Administrator's Delete
  account: the switch-off at once (user and email lookup disabled, every browser session, phone sign-in and API key
  revoked), the erasure of ED-62 after `ACCOUNT_DELETION_GRACE_DAYS` (7) by the scheduler's hourly
  `account.deletion-erase` job as the retention role, the mailed cancel link, "all my logins" by a confirmation link per
  other organisation, the last-Administrator refusal (`409 last-administrator`), the Administrators' notification
  (`user.account_deleted`), both audit trails; migration 0580 (`identity.account_deletion`); the web's Account > Delete
  account, the public pages `/delete-account`, `/account-deleted`, `/account-deletion/confirm` and `/cancel`, Settings >
  Users > Delete account; the phone's Me > Delete my account. Branch `worktree-agent-a85a876435f4be976` on `main`
  (`8efb9f9`, v0.6.4 plus the Expo patch updates).
- **Security review:**
  - **Re-authentication:** the person's request needs the password and, with an active TOTP factor, a current code (the
    time step is spent: replay protection); wrong values are `403 reauth-failed` and count on the sign-in lockout
    (`account-locked` after the usual failures); never an API key (self-service), never a limited session. No
    `Idempotency-Key` (the password is in the body, never stored for a replay).
  - **Cross-organisation:** other logins are found only through the caller's own verified email with ED-59's reach rules
    (active, taken up, not locked, organisation active; nothing on an organisation's own hostname); each gets a
    single-use link to the same mailbox and nothing changes there until it is used, with that login's own factor
    (throttled like the sign-in, `mfa_failed` logged); a login that is the only Administrator there gets no link. The
    requesting organisation's audit row names no other organisation (test: neither slug, id nor name), the other's row
    names none either; the control-plane security log links them by `group_id`.
  - **Links:** 256-bit random tokens, stored as SHA-256 only, single-use (the confirm token is replaced by the cancel
    token, the cancel token cleared on use), expiring (72 hours to confirm; the cancel link at the erasure time); an
    unknown token is `404 token-invalid`, an expired one `410 token-expired`.
  - **Roles:** the new control-plane table holds ids only; `app_identity` reads and writes it, `app_retention` selects and
    deletes (the erasure deletes the login's rows in its own transaction; the purge deletes the organisation's); no
    tenant role and not the operator console (isolation test: `42501` for `app_user` and `app_operator`). The api never
    erases: the erasure runs only in the scheduler with the retention credentials (ED-62).
  - **Administrator path:** `user:manage`, never one's own account, never a user with permissions the caller lacks,
    never an unaccepted invitation, the same last-Administrator rule; a deletion the person asked for can be cancelled
    only by them; `PATCH /v1/users/{id}` cannot switch a login being deleted back on behind the person's back.
  - **Personal data:** the audit entries carry ids and counts, never a name or address; the mails go to the login's own
    address; the Administrators' notification names the person (ED-80 founder question 4).
- **Tests:**
  - API e2e `test/auth/account-deletion.e2e.test.ts` (11, direct and through PgBouncer): the preview (items checked out,
    other organisations, last Administrator); the last Administrator refused and unchanged; the full self deletion
    (wrong password `403`, `202` with the cookie cleared, the browser session, phone access and refresh tokens and the
    sign-in refused, the API key refused when the role may create one, the row, the mail and its cancel link, audit
    without the address, the outbox event, the security event, the Administrator's view, `PATCH` status refused, an
    Administrator cannot cancel a person's own deletion, the cancel link once); MFA (`422` at `/totp_code`, `403`, then
    `202`); the phone (no cookie, the token dead); an API key refused; "all my logins" (confirmation sent, nothing
    changed in B, neither audit log naming the other, the link asks B's own code, `422` on a wrong one, then switched
    off, single use); the other organisation's only Administrator (no link, no row); an Administrator's deletion
    (`403` for a Viewer, `409` for oneself and twice, no cancel link, no notification, cancel by `DELETE`); the erasure
    job (only the due login erased, the person "Erased person", the open custody kept, the row deleted, the operator
    audit `via: account_deletion`, the audit request kept); isolation of the new table.
  - The route-replay and scoped-replay harnesses register the seven routes (tenant B against A's user ids: `404`; a
    location administrator: `403`); the new table has a fixture row of A and its foreign key is checked across
    tenants; the role audit and the schema lint cover the grants; the conformance suite covers every new operation;
    the role matrix lists the two new public operations.
  - API unit: mail templates (both new ones, the Administrator's variant without a link).
  - Web unit: `delete-account-screen.test.tsx` (6: explanation, items, wrong password, the typed email, the last
    Administrator, the TOTP field, "all my logins" and the count of links, the address afterwards),
    `account-deletion-pages.test.tsx` (6: the public page, the page after the deletion, the confirm link with a code,
    expired and last-Administrator links, the cancel link once, no token), `users-screen.test.tsx` (2: Delete account
    and Cancel account deletion, none on one's own row); axe on each.
  - Web e2e `e2e/account-deletion.spec.ts` (4: Security to Delete account to the public "being deleted" page and signed
    out; the last Administrator; the sign-in link to `/delete-account`; the cancel link), with axe.
  - Phone `delete-account.test.tsx` (7: the Me row and the About link, the explanation, the password required, "all my
    logins", Done signs out, the code of a sign-in with MFA, a wrong password on the field, the last Administrator, the
    queue blocks it, the no-connection sentence).
- **Results:** API e2e 1197/1197 directly (107 files) and 1196/1197 through PgBouncer, the one failure the
  partition-rotation lock timing test of `schema-lint.e2e.test.ts` under the load of the parallel web build (`could not
  obtain lock on relation "app.asset"`; 25/25 of the file on a rerun through PgBouncer); 0 skipped in both reports
  (`assert-no-skips.mjs` lists only that failure). API unit 1022/1022 (81 files); web unit 1404/1404 (131 files); mock
  e2e 1168/1168 with `--workers=3` on a fresh `build-mock` export (13.8 min); phone 444/444 (44 suites), typecheck and
  lint clean, `expo export` for Android and iOS; `turbo lint typecheck test build --concurrency=2` 24/24; Prettier
  clean; migration classifier OK (0580: 6 expand); Prisma schema regenerated with `db:pull`; contract, API.md,
  api-client, developer docs and the UI-API parity manifest (304 actions over 332 operations, 0 problems) regenerated.
  Own compose project `atdel` (ports 632xx), removed afterwards. Screenshots of the web (light, 1280 and 390): the
  Security section, the delete form (with and without the code), "being deleted", the last-Administrator refusal, the
  Administrator's dialog, the sign-in link and the public page; the phone screens are covered by the test renderer only
  (no web preview of the app: it has no react-native-web).

### B.82 Plan limits (M6-TOPS-03 quotas, M6-BILL-03) - 2026-12-10 (unreleased, in 0.6.6)

- **Scope:** ED-81. Stored files per plan (`app.plan_usage.storage_bytes`, a trigger on `app.attachment`, the daily
  recount, `403 storage-limit-reached` on `POST /v1/attachments`), the audit retention the plan allows (the
  organisation's setting capped, the 30-day notice before a shorter one, the purge's plan maximum), import and export
  quotas per organisation and rows per import per plan, the operator's storage and retention overrides, the sweep of
  paid but unfinished sign-ups (cancel and refund through Razorpay, an operator's task otherwise), the redesign of
  Settings > Plan and billing from the founder's review; migration 0600. Branch `worktree-agent-ae2c1b81f8886f1b4` on
  `main` (`bbf0a6f`, v0.6.5).
- **Security review:**
  - **Isolation:** the new tenant table has FORCE RLS and the standard policy (`apply_tenant_conventions`); the counter
    trigger is SECURITY INVOKER with a fixed `search_path` and writes only the row of the attachment's own organisation
    (RLS `WITH CHECK`); the recount and the storage check read under the caller's RLS context only. The operator console
    reads an organisation's counter as the system in one tenant transaction (no new grant on schema `app` for
    `app_operator`). The role audit checks the exact new grants (`app_user` on the table and the two plan columns,
    `app_retention` two columns of the counter, `app_operator` three columns of `billing_subscription`); schema lint
    and role audit clean.
  - **Never locked out:** storage refuses only a new upload; downloads, deletes, exports, the full data export and every
    read are never checked. A smaller plan never deletes audit entries without 30 days' notice; the purge uses the
    larger of the applied maximum and the plan now, so an upgrade never waits for a job.
  - **Races:** the storage check locks the organisation's counter row before comparing (the trigger takes that lock
    anyway), the recount locks it before summing; the import and export quotas take an organisation-wide transaction
    lock; the sweep claims a subscription before calling Razorpay (a second scheduler skips it, a later sign-up cannot
    reuse it), gives the claim back after a failed cancel and never refunds twice.
  - **Payments:** refunds only of a payment id recorded by our own verified checkout, for a subscription in our own
    table; the fake Razorpay in every committed test; no payer email in the operator list (the mail goes to the
    sign-up's verified address).
- **Tests:**
  - API unit `src/plan-limits/plan-limits.test.ts` (9): the quotas of the plan table and that they grow with the plan,
    the operator's overrides and the Free quotas after a lapse, `formatBytes` and the storage problem, the storage and
    audit warnings, `decideAuditRetention` (the notice for an organisation from before 0600, nothing at once when nothing
    would be deleted, a bigger plan at once and the end of a notice, a new notice on a further change),
    `purgeMaximum`, the screens' view; `reader.test.ts` the plan's row limit message; the purge's meta (`set_by`).
  - API e2e `test/billing/plan-limits.e2e.test.ts` (9, direct and through PgBouncer): `GET /v1/plan` quotas, usage
    and retention; an upload over an operator's 5 MiB override refused with the problem's members and nothing created,
    the 90 % warning, delete never refused and the purged file no longer counted, the recount equal to the counter,
    the operator's view and audit; an organisation without a counter row recounted at its first upload; the audit
    retention choices ("available on Starter / Pro") and `422 plan-maximum`; the notice (warning, `pending`, the audit
    entry and the outbox event, the purge keeping the entry, a replayed check changing nothing), the apply after the
    notice and the purge (`set_by: plan`); a bigger plan ending a notice and keeping the entry, a new organisation at once;
    the export quota on Free (`429 export-quota-exceeded`, `Retry-After`); the sweep against the fake Razorpay (the due
    one cancelled and refunded, the recent one untouched, the one without a payment id an operator's task, the mail, the
    operator audit, a replay without a second cancel or refund, the console list with **Mark refunded**, `409` twice,
    `404` unknown) and a failed cancel giving the claim back. `test/importer/flows.e2e.test.ts`: one import at a time on
    Free (`429` naming the plan, the second after the first finished). Existing suites updated: the plan parity matrix
    (storage in the limits), the audit log settings, the route and scoped replays (the two operator routes exempt with
    their reason), the role matrix and route rules (16 operator operations).
  - Web unit: the plan screen (summary card, usage card with the storage bar, invoices in the card, prices without
    ".00", the current plan highlighted, invoiced plans), the plan banner (storage and audit warnings), the audit
    retention panel (the plan's maximum, greyed choices, the pending notice), the operator's Plan dialog (overrides,
    usage) and the unfinished sign-ups (Mark refunded); axe on each. Mock e2e `plans.spec.ts` (one content width for the
    summary, usage and plan cards, ₹3,499 without ".00", the storage refusal on an upload, the retention choices) and
    `audit-log.spec.ts`. Screenshots before and after of Settings > Plan and billing at 1280 (light and dark) and 390,
    the storage refusal, the audit retention panel with the plan's maximum, the operator's Plan dialog and the unfinished
    sign-ups (scratchpad `atlim`).
- **Results:** API e2e 1207/1207 directly and 1207/1207 through PgBouncer (both reports: 0 skipped, 0 todo,
  `assert-no-skips.mjs` clean); the first full run found the two operator routes missing from the replay harnesses and
  an import cycle (retention to the control plane) that crashed two files' app start-up, both fixed and those files
  rerun in both modes (53/53). API unit 1032/1032 (82 files); web unit 1411/1411; mock e2e 1172/1172 with `--workers=3`
  on a fresh `build-mock` export; `turbo lint typecheck test build --concurrency=2` 24/24; Prettier clean; migration
  classifier OK (0600: 15 expand); schema lint and role audit clean; Prisma schema regenerated with `db:pull`; contract,
  API.md, api-client, developer docs (74 problem codes, 334 requests) and the UI-API parity manifest (306 actions over
  334 operations, 0 problems) regenerated. Own compose project `atlim` (ports 633xx), removed afterwards.
- **Note 2026-12-10: storage over the plan** (ED-81 amendment; founder "do what you recommend"; migration 0640,
  expand only): the day an organisation went over its storage is recorded and cleared when it is back under; the
  Administrators get `plan.storage_over_limit` at most once a month (in-app and email, the notification preferences
  apply); the banner and the storage meter say since when, with links to Data export and Plan and billing. The removal
  of files after 12 months over is decided and recorded (backlog M6-TOPS-05, Terms of Service under F-11) but not
  built (it will ship behind `STORAGE_CLEANUP_ENABLED`, off by default). Tests: 5 plan-limits unit cases, 1 notification subscription case, 2 e2e
  cases in `plan-limits.e2e.test.ts`, 3 in `plan.test.tsx`, 1 in `plan-screen.test.tsx`, 1 mock e2e in `plans.spec.ts`.
  Results after the rebase on main `dc33f26` (with the support console): API e2e 1233/1233 directly and 1233/1233
  through PgBouncer, 0 skipped (`assert-no-skips.mjs`); mock e2e 1175/1175 with `--workers=3` on a fresh `build-mock`
  export (port 63511); `turbo lint typecheck test build --concurrency=2` 24/24; migrate applied and a second run a
  no-op; schema lint, role audit and migration classifier OK; contract regenerated from `gen.mjs` (342 operations, 314
  UI actions, 0 parity problems); Prettier clean. Own compose project `atstore` (ports 635xx), removed afterwards.

### B.83 The support console (M6-TOPS-04) - 2026-12-10 (unreleased, in 0.6.6)

- **Scope:** ED-82. Support access granted by an organisation's Administrator (Settings > Support access: 1 hour,
  24 hours or 7 days; read-only by default or "allow changes"; a note; revoke; expiry), support sessions started from
  the operator console (the authenticator code again and a reason; at most `SUPPORT_SESSION_MINUTES`, 60, never past
  the grant) in their own cookie `__Host-at_support`, the support principal (`auth.method` / `actor_type: support`,
  acting for the granting Administrator), the read-only refusal (`403 support-read-only`) and the deny-list
  (`403 support-not-allowed`), the end of a session (banner, console, revoke, replace, expiry, the operator's sign-out
  or disabling), both audit trails (`support.*` in the organisation, `operator.support.*` in the operator log, a
  `support.request` entry for every request), the Administrators' notification (`support.session_started`), the
  per-organisation `support.expiry` job; migration 0620 (`app.support_grant`, `app.support_session`,
  `identity.support_grant_lookup`, `identity.support_session_lookup`, `actor_type` `support` in the audit log and the
  asset history); the web's Settings > Support access, the operator console's Support access column, start dialog and
  Support sessions list, the support banner and "The support session ended" page, the audit log's Support badge and
  filter. Branch `worktree-agent-a99db1424e0f64230` on `main` (`bbf0a6f`, v0.6.5).
- **Security review:**
  - **Consent and no standing access:** an operator route that reaches tenant data exists only through a support
    session, and a session starts only while the organisation's grant is in force (`403 support-access-not-granted`);
    every request re-checks the session, the grant (revoked, replaced, expired), the organisation and the granting
    Administrator (still active, still `organisation:manage` organisation-wide), so revoking ends every session on its
    next request. The grant is written only by the organisation's own Administrator; a support session can never reach
    Settings > Support access (`organisation:manage` is on the deny-list).
  - **Staff authentication:** the operator's TOTP code is asked again at every start (time step spent once, a wrong or
    replayed code `422 mfa-invalid-code`, failures counted with the operator sign-in's per-account limit, `429`), on top
    of the console's own sign-in with password and code (ED-58). No SSO yet (no vendor): recorded as Later in ED-82.
  - **The credential:** 256-bit random token, SHA-256 only in `identity.support_session_lookup`, `__Host-` cookie,
    HttpOnly, Secure, `SameSite=Strict`, `Max-Age` to the session's end; its own CSRF derivation, required on every
    mutation; a phone token or API key is never a support credential; the cookie is cleared by the `401
    support-session-ended` answer, by End session and by the console's End.
  - **The ceiling:** the granting Administrator's role grants intersected with the support scope list (the
    catalogue minus the deny-list), through the API keys' `keyScopes` path (ED-75): a support session never sees more
    than an Administrator and never a licence key, an API key, a webhook secret, the audit log, an export, users,
    roles, plan or billing; every self-service route is refused.
  - **Isolation:** the session belongs to one organisation (the tenant comes from the lookup row, never from the
    request); a support session of organisation A gets `404` / `401` for every record and route of organisation B; the
    new tenant tables follow the conventions (FORCE RLS, the policy, the probe); `app_user` has nothing in schema
    `identity`, `app_operator` nothing in schema `app` (role audit both ways).
  - **Audit:** every request, reads included, writes `support.request` (method, path with ids and no query, status,
    the refusal's code) as the operator marked support, and `operator.support.request` in the operator log; changes of an
    `allow_changes` session carry `actor_type: support`; starts and ends in both logs; the Administrators are notified at
    every start.
- **Tests:**
  - API e2e `test/support-access/support-access.e2e.test.ts` (19 tests, direct and through PgBouncer): grant
    (defaults, validation, replace ends the sessions), revoke (`404` without a grant, every session ended at once),
    expiry (the job records grant and session, the request refused at the exact time), start (no grant `403`, a wrong
    code `422`, no reason `422`, no CSRF `403`, a tenant session refused `401`, the cookie's attributes and its length),
    the support principal (`GET /v1/auth/me`, the deny-list, read-only refusals, CSRF required, the cookie winning over a
    tenant session), end (banner logout, the console's End, the operator's sign-out, the granting Administrator
    disabled), both audit logs, the notification and mail, the activity list and the audit log's support filter, the
    asset history naming the operator; only an organisation-wide Administrator manages support access.
  - API e2e `test/isolation/support-isolation.e2e.test.ts` (5 tests): a session of organisation A never reaches
    organisation B (records, routes, activity); no session without a grant; **read-only enforced on every write
    operation of the contract**, data-driven from `openapi.yaml` like the conformance suite (each answers
    `403 support-read-only` and changes nothing but its own `support.request` entry); the deny-list on every denied
    operation (`403 support-not-allowed`, also with "allow changes").
  - API unit `src/auth/support-policy.test.ts` (3 tests: the verdict for every rule kind, method and level,
    the scope list equals the catalogue minus the deny-list) and the role matrix additions in
    `src/auth/role-matrix.test.ts` (the support subject against every operation of the contract).
  - The route-replay harness replays the four tenant routes as tenant B against A's grant and session (the activity of
    A's session is a 404); the scoped replay refuses them to a location-scoped Administrator; the four operator routes
    are exempt with a reason; the conformance suite covers the tenant operations (`grantSupportAccess` exempt from the
    outbox check, `listSupportSessionActivity` from paging, both with reasons); the role audit and the schema lint cover
    the grants.
  - Web unit: `support-access-screen.test.tsx` (6), `app/operator/support.test.tsx` (4: the console's column and
    dialog, the support-mode shell), `mocks/support-handlers.test.ts` (4); web e2e `e2e/support-access.spec.ts` (2:
    grant, activity and revoke; start, banner, read-only refusal and End session), with axe.
- **Results:** API e2e 1231/1231 directly and 1231/1231 through PgBouncer (110 files each), 0 skipped (`assert-no-skips.mjs`); API
  unit 1041 (83 files); web unit 1425 (134 files); mock e2e 1174 passed, 0 failed, 0 skipped with `--workers=3` on a
  fresh `build-mock` export (port 63451); `turbo lint typecheck test build --concurrency=2` 24/24; Prettier clean; migration classifier OK (0620: 22
  expand); Prisma schema regenerated with `db:pull`; contract, API.md, api-client, developer docs and the UI-API parity
  manifest (314 actions over 342 operations, 0 problems) regenerated. Own compose project `atsup` (ports 634xx),
  removed afterwards. Screenshots of the web (light, 1280 and 390): Settings > Support access with a grant and a
  session's activity, the operator's start dialog, the support banner, a read-only refusal.

### B.84 The public website (M6-GTM-01, first part) - 2026-12-11 (unreleased, in 0.6.7)

- **Scope:** founder decision 2026-12-11: build the marketing website now, with the brand facts as settings. New
  workspace app `apps/site` (`@assettracker/site`, Next.js 16.4.6 static export, Tailwind 4 and
  `@assettracker/ui-tokens`; one new dependency, `marked` 18.2.1, released 2026-11-16, for the guides). Pages: home,
  features, pricing, security and privacy, help index and 23 guide pages, contact, privacy and terms drafts, delete
  your account, 404, `sitemap.xml`, `robots.txt`. Settings in `apps/site/site.config.ts` (`NEXT_PUBLIC_SITE_*`
  overrides). Turbo tasks `@assettracker/site#build|typecheck|test` with inputs outside the package (`docs/guides`,
  `docs/02_product_plan.md`, the API plan table, the web app's delete-account texts); CI job `site-e2e` (optional).
  Branch `worktree-agent-a20a8e90be5af8869` on `main` (`e1c39c6`).
- **Facts, not claims:** plan limits are compared with `apps/api/src/control-plane/plans.ts` (`PLANS`) by a unit test;
  the prices with plan decision 34 in `docs/02_product_plan.md`; the delete-account text with the web app's
  `deleteAccountInfo`. Feature and security text only from `docs/FEATURES.md`; hosting, backups and the penetration test
  are marked "Being prepared"; the security page says no certification is held. Privacy policy and terms carry a
  "DRAFT FOR THE LAWYER" banner and [bracket] placeholders. The Expo Go test guide (10) is not published.
- **Security:** a static site with no forms, no cookies, no analytics and no third-party requests (fonts bundled).
  The guides' HTML comes from the repository at build time only (`marked`, trusted input); links to repository
  documents that are not public render as text.
- **Accessibility:** skip link, landmarks, one h1 per page, `aria-current` in the navigation, `aria-pressed` theme and
  billing-period toggles, native `<details>` for the phone menu and the questions, focus ring from the tokens, wide
  guide tables scroll in a focusable box.
- **Verification (2026-12-11, Windows, local):**
  - `pnpm install`: the lockfile gains the `apps/site` importer and `marked` only.
  - `pnpm turbo run lint typecheck test build --concurrency=2`: 28/28 tasks successful (site 6 files / 48 tests, web
    134 / 1,432, api 83 / 1,048, ui-tokens 22, schemas 16, api-client 16, mobile green). The first run had one api
    unit test time out under load (`audit-retention.test.ts`, 15 s); it passed on the rerun, unrelated to this change.
  - `pnpm --filter @assettracker/site test:e2e` (Chrome channel): 40 passed: every page in light and dark at 1280 px with
    axe (WCAG 2.2 A/AA, contrast included) and the canonical and Open Graph tags; every page at 390 px without
    horizontal scroll; the phone menu with axe; Start free / Sign in to `${appUrl}/signup` and `/login`; the theme
    toggle kept after a reload; pricing monthly and yearly; help index (23 guides), screenshots load, guide links;
    draft banners; 404 status and page; sitemap and robots on the configured domain; skip link.
  - A second build with `NEXT_PUBLIC_SITE_PRODUCT_NAME=Trackrova` shows "Trackrova" in the title, header, text and
    guides (also a unit test); `pnpm format:check` clean.
- **Open:** name, domain, company and logo (F-25, F-15); the lawyer's privacy policy and terms (F-11, F-31); hosting
  and the site's own security headers at the edge; a changelog page, comparison pages, the developer docs on the site.
### B.85 Help and support (M6-TOPS-06) - 2026-12-11 (unreleased, in 0.6.7)

- **Scope:** ED-83. Help and support in the web's user menu and command palette (`/help`) and on the phone's Me tab;
  Contact support (`POST /v1/support/requests`, `createSupportRequest`, tag Support, contract block `[M6-TOPS-06]`, 343
  operations); migration 0660 (`app.support_request`); the outbox subscriber's two emails (templates `support.request`
  to `SUPPORT_EMAIL`, `support.request-received` to the person); settings `SUPPORT_EMAIL`, `SUPPORT_REQUESTS_PER_HOUR`;
  one support address and one request schema in `packages/schemas/src/support.ts` (the public delete-account page reads
  the address from there now). Branch `worktree-agent-ab11f332667a9ffae` on `main` (`e1c39c6`).
- **Security review:**
  - **Who may write:** self-service (`@SelfService`): a browser session or the phone's token; an API key is `403
    forbidden`, a support session `403 support-not-allowed` (also in the role matrix for every role and both support
    levels); no credential `401`; CSRF on the browser like every mutation.
  - **Abuse:** at most 5 messages per person per rolling hour, counted from the stored rows under a transaction-scoped
    advisory lock per person (two tabs cannot both pass), `429` with `Retry-After`; the message is bounded (10-5000
    after trimming) by one schema shared by the API, the web and the phone; unknown fields `422`.
  - **No secrets in mail or queue:** the outbox payload and the `mail.send` job carry ids only; the stored mail is
    encrypted (the mail port); the support email names the organisation, the person, roles, plan, versions and user
    agent, never a session, token, key or IP address (asserted on the rendered text); the message is escaped in the HTML
    part; the audit entry holds the reference, category and length, never the text.
  - **Isolation:** FORCE RLS and the standard policy (`app_user` SELECT, INSERT only); B never sees A's messages (e2e
    under B's context), the owner without a tenant context sees none; the route-replay harness has a row of A and
    replays the create as B; the scoped replay sends as a location administrator; the catalogue probe covers the table.
- **Tests:**
  - API e2e `test/help-support/support-requests.e2e.test.ts` (6 tests, direct and through PgBouncer): stored, audited,
    announced; the relay sends both emails (data, rendered subjects and text, no secrets, a redelivery sends nothing
    more); `422` with pointers and nothing stored; `Idempotency-Key` replays once; five per hour then `429` with
    `Retry-After`, an hour later one more, another person unaffected; the phone works, an API key `403`, a support
    session `403 support-not-allowed`, no credential `401`; two organisations kept apart. Plus the conformance suite
    (create, replay, reuse, 401, validation, audit and outbox automatically), route replay, scope replay, the data export
    classification (exported as `support_requests`).
  - API unit: `src/support/reference.test.ts` (2), the two templates in `src/mail/templates.test.ts`, the role matrix
    (every role, session and phone allowed, API key and support refused), route rules (self-service, the one Support
    operation); `packages/schemas/src/support.test.ts` (3).
  - Web unit: `app/(app)/help/help-screen.test.tsx` (5, with axe), `mocks/help-handlers.test.ts` (3), the user menu item
    in `app-shell.test.tsx` and its absence in support mode in `app/operator/support.test.tsx`; mock e2e
    `e2e/help.spec.ts` (2: the menu item, validation, the reference, the Administrator's link, a Viewer; axe).
  - Phone: `src/screens/help-screen.test.tsx` (6: the address and mail link, a short message refused unsent, the
    reference and the exact request, `429`, back, the Me row).
- **Results:** API e2e 1211/1211 directly and 1211/1211 through PgBouncer (111 files each), 0 skipped
  (`assert-no-skips.mjs`); API unit 1053 (84 files); web unit 1440 (136 files); mobile 450 (45 suites); mock e2e 1178
  passed, 0 failed with `--workers=3` on a fresh `build-mock` export (port 63551); `turbo lint typecheck test build
  --concurrency=2` 24/24; migration classifier OK (0660: 2 expand); schema lint OK (0 violations), role audit OK; Prisma
  schema regenerated with `db:pull`; contract, API.md, api-client, developer docs and the UI-API parity manifest (315
  actions over 343 operations, 0 problems) regenerated. Own compose project `athelp` (ports 641xx), removed afterwards.
  Screenshots (web, light and dark, 1280 and 390; the user menu).
### B.86 No operator approval of a second Free organisation - 2026-12-11 (unreleased, in 0.6.7)

- **Scope:** founder decision 2026-12-11 (plan decisions 30 and 31 amended, ED-78 amendment of 2026-12-11). Removed:
  the operator operations `listOperatorSignupApprovals` (`GET /v1/operator/signup-approvals`) and
  `approveOperatorSecondFreeOrganisation` (`POST /v1/operator/signup-approvals`), their four schemas, controller routes
  and service code (the waiting list, the approval, its mail and fresh link), the operator module's dependency on the
  sign-up module; the Free check no longer reads `identity.free_org_approval`; the operator console's waiting list,
  **Approve second Free organisation**, **Approve an email in advance**, their toasts and i18n keys, the operator API
  calls, the MSW handlers and seed; the web's "We were asked to approve ..." banner. Deprecated (public API, kept):
  `approval_requested` of `403 second-free-organisation` and of `CreateOrganisationStep`, always `false`, removal not
  before 2027-06-11. No migration (ED-64): the table, its grants and the statuses stay until a later contract step.
  Branch `worktree-agent-a35ca838984552fb8` on `main` (`e1c39c6`).
- **Security review:** the change only narrows what is allowed. The Free rule is now one count of
  `tenant_plan` rows by `signup_email` (no other way through); an old approval row is ignored (tested). The two
  operator routes are gone (`404`), so their exemptions in the route-replay and scope-replay harnesses and the role
  matrix are removed. The grants of `app_operator` (SELECT, INSERT) and `app_identity` (SELECT, UPDATE) on the unused
  table stay as the role audit expects; they are revoked with the table's drop. Operator-created organisations were
  never counted by the rule (`signup_email` is set only by sign-up); the special case goes through the audited
  Create organisation (ED-58).
- **Tests:** API e2e `test/signup/signup.e2e.test.ts`: a second Free organisation is refused `403
  second-free-organisation` with `approval_requested: false`, also with an approval row inserted as before 0.6.7; both
  operator routes answer `404`; the operator's Create organisation invites the same email as owner, the waiting
  sign-up step lists the invitation and joining it signs the person in there; paid creations are never refused by the
  Free rule and the daily organisation limit still applies; in the app a pre-0.6.2 `approval_requested` request shows
  `approval_requested: false` and a second Free one is still refused. API unit: role matrix and route rules (18 operator
  operations). Web unit `plan-and-signups.test.tsx` (the Sign-ups page shows the funnel and the paid but unfinished
  sign-ups, no approve button, axe); mock e2e `plans.spec.ts` (the console's Sign-ups page without approval).
- **Flake fixed on the way:** `test/retention/retention.e2e.test.ts` "partitions past retention" failed in two
  consecutive full runs on a reused database (`could not obtain lock on relation "app.asset"`): the drop takes its
  locks with `NOWAIT` while other files write assets. The test now retries the drop on a lock conflict, as it already
  did for `ensurePartitions`; the product code is unchanged (the scheduler tries again on its next run).
- **Results:** API e2e 1205/1205 directly and 1205/1205 through PgBouncer (110 files each), 0 skipped
  (`assert-no-skips.mjs`); API unit 1048 (83 files); web unit 1431 (134 files); mobile 444; mock e2e 1176 passed,
  0 failed, 0 skipped with `--workers=3` on a fresh `build-mock` export (port 63541);
  `turbo lint typecheck test build --concurrency=2` 24/24; Prettier clean; Redocly lint valid; no migration (so no
  classifier run); `migrate` twice (second a no-op), schema lint 0 violations, role audit OK; contract, API.md,
  api-client, developer docs and the UI-API parity manifest (312 actions over 340 operations, 0 problems) regenerated.
  Own compose project `atnoappr` (ports 64001-64006, infrastructure only), removed afterwards.

### B.87 The operator audit log made useful - 2026-12-11 (unreleased, in 0.6.7)

- **Scope:** founder request 2026-12-11 (Operator console > Audit log as useful as Settings > Audit log), ED-58
  amendment of 2026-12-11. API: `OPERATOR_ACTIONS` (`apps/api/src/operator/operator-actions.ts`, 22 actions) is the
  contract's `OperatorAuditEvent.action` enum; `GET /v1/operator/audit-events` gains the filters `operator_id`,
  `action`, `outcome`, `from`, `to`, `support_session_id` (bound to the cursor) and `group=support_session` (the
  requests of a support session as one entry with `group`: count, refused, first and last time; aggregated over every
  matching request, merged in `(at, id)` order, so pages are exact), and every entry answers `user_agent`,
  `request_id`, `group`; the detail is redacted on read (`redactSensitive` by key, token-like path segments). New
  operations `exportOperatorAuditEvents` (`GET /v1/operator/audit-events/export`, CSV) and `listOperators`
  (`GET /v1/operator/operators`); contract block `[OPS-AUDIT]`, 343 operations. Migration 0680 (expand-only: two
  indexes on `identity.operator_audit`). Web: the audit screen rebuilt (filters in the address, grouped support
  sessions that open to their requests, the details drawer, Export CSV), labels for every action
  (`lib/operator/audit-labels.ts`), `Select` with optional group headings; MSW handlers and a seed with sign-ins, a plan
  change, a suspension, a scheduler entry and a support session of 20 requests. The organisations screen is untouched
  (its **Audit log** link `?organisation=` still opens the log filtered).
- **Security review:** operator-only routes like the rest of `/v1/operator/*` (`@OperatorOnly`, no CSRF on a GET),
  added to the route-replay and scope-replay exemptions and the role matrix (every tenant principal refused). The
  role `app_operator` reads only `identity.operator_audit`, `operator_account` (id, email, name, last sign-in in the
  answer; never the password hash or TOTP secret) and `tenant_overview`: no new grant. The CSV goes through the
  exports' writer (RFC 4180, formula guard) and the same redaction as the list; both refuse a secret under a secret's
  key and blank out a token-like path segment even in old entries. The web hides a value under a secret's name again
  ("Hidden"). The export is capped at 100,000 lines and streamed in pages of 1000.
- **Tests:** API e2e `test/operator/operator-audit.e2e.test.ts` (7): every planted entry with user agent, request id and
  redacted detail (a secret and a token path never appear); each filter and their combination; grouping across page
  sizes 1, 2, 3 and 25 (each session exactly once, in time order, count / refused / first / last), a group following
  the outcome filter, a group expanded by `support_session_id`; the cursor bound to the filters and `400` for bad
  filters; the CSV (header, one line per entry, a quote and comma quoted, the formula guard, the support request's
  columns, no secret); the operator accounts; `401` for anonymous and tenant sessions on the three routes and a `401`
  for an operator session on a tenant route. API unit `operator-actions.test.ts` (the contract enum equals
  `OPERATOR_ACTIONS`; every `'operator.*'` action written in `apps/api/src` is listed; redaction; CSV cells), role matrix
  and route rules (20 operator operations). Web unit `operator-audit-labels.test.ts` (every action of the contract's
  enum in `openapi.yaml` has words and a filter group; support request wording), `audit-screen.test.tsx` (8, axe on
  the list, the expanded session and both drawers: grouping, expanding, plan change before / after, a hidden secret,
  Show this support session, filters in the address, grouped action choices, `?organisation=`, CSV export),
  `operator-handlers.test.ts` (the mock filters, groups and lists operators like the API). Mock e2e
  `operator-audit.spec.ts` (2 flows and axe on 4 screens light and dark) and `operator.spec.ts` updated to the new
  words.
- **Results:** API e2e 1171/1171 directly and 1171/1171 through PgBouncer (112 files each; the S3 and ClamAV variants
  not generated without `S3_ENDPOINT` / `CLAMD_HOST`), 0 skipped (`assert-no-skips.mjs`); API unit 1057 (85 files);
  web unit 1450 (137 files); mock e2e 1188 passed, 0 failed, 0 skipped with `--workers=3` on a fresh `build-mock`
  export (port 63571); `turbo lint typecheck test build --concurrency=2` 28/28; Prettier clean; Redocly lint valid;
  migration classifier OK (0680: 2 expand), `migrate` applied 0680, schema lint 0 violations, role audit OK, `db:pull`
  reproduces the committed `schema.prisma`; contract, API.md, api-client, developer docs and the UI-API parity manifest
  (315 actions over 343 operations, 0 problems) regenerated and their `--check` runs clean. Own compose project
  `atopaudit` (ports 64201-64204, infrastructure only), removed afterwards.

### B.88 Operator console: find an organisation - 2026-12-11 (unreleased, in 0.6.7)

- **Scope:** founder request 2026-12-11 (Operator console > Organisations had only a name or slug search).
  `GET /v1/operator/organisations` (`listOperatorOrganisations`, operator-only) takes the additive query parameters
  `status`, `plan`, `lapsed`, `payment`, `owner` (`pending` / `joined`), `setup_guide`, `support` (`granted` /
  `none`), `created_from`, `created_to`, `sort` (`created_at`, `name`, `active_assets`, `users`, `-` descending),
  `cursor`, `limit` and `include_total`; `q` also matches the first owner's email; the answer gains `page` (keyset
  cursor bound to the sort and filters; before, at most 500 rows at once). Filtering, sorting and paging are one SQL
  query on the operator pool over `identity.tenant_directory`, `tenant_overview`, `tenant_plan` and
  `support_grant_lookup` (the lapse computed as the entitlements do: contract end + 1 day + grace, UTC). Web: a filter
  bar on `/operator` (search, seven filters, the count, **Clear filters**), sortable headers with `aria-sort`, pages
  of 50, and the filters and sort in the address (push per change, replace while typing; unknown values ignored;
  `/operator` unchanged). Contract block of `listOperatorOrganisations` only (gen.mjs); no migration (one row per
  organisation: no index needed). The mock API filters the same way over three more seeded organisations. Branch
  `worktree-agent-acd3f06f294dc00fe` on `main` (`1278d49`).
- **Security review:** no new grant and no tenant table: every column filtered, sorted or searched is one the console
  already read (the role audit is unchanged and clean). All values are bound parameters (`Prisma.sql`); the sort
  column and direction come from an allow-list, never from the input; the search uses `strpos` (no pattern
  characters). A bad value is `400 bad-request` with `query:<name>` (the API's rule for query parameters; the
  founder's note said 422); a cursor of another sort or filter is `400 invalid-cursor`. Operator session required
  (`401` without one, with a tenant session or a tenant token in the operator cookie). "Support access: Granted"
  means an active organisation with a grant in force, as the column shows it.
- **Tests:** API e2e `test/operator/organisation-filters.e2e.test.ts` (14 tests): every filter alone and combined,
  the owner's email (any case), slug and name, the four sorts both ways with the id tiebreaker, pages with filters
  and the total, cursor reuse refused, sixteen bad values, operator only. Web unit `organisation-filters.test.tsx`
  (address parsing and writing, the API query, a link opening filtered, filters pushed and cleared, dates and owner
  email, sort headers, pages, axe) and `operator-handlers.test.ts` (the mock filters as the API). Mock e2e
  `operator-filters.spec.ts` (filters, Back / Forward, Clear filters, search, sort headers, a bookmarked address,
  axe light and dark).
- **Results:** API e2e 1260/1260 directly and 1260/1260 through PgBouncer (113 files each), 0 skipped (`assert-no-skips.mjs`);
  API unit 1057 (85 files); web unit 1463 (138 files); mock e2e 1192 passed, 0 failed, 0 skipped with `--workers=3` on a fresh
  `build-mock` export (port 63591); `turbo lint typecheck test build --concurrency=2` 28/28; Prettier clean; contract,
  API.md, api-client, developer docs and the UI-API parity manifest (315 actions over 343 operations, 0 problems)
  regenerated and checked. Own compose project `atorgflt` (ports 64301-64307, infrastructure only, no image built),
  removed afterwards.

### B.89 Help and support follow-ups: SAML "coming soon", the guides linked, the operator's Support requests - 2026-12-11 (unreleased, in 0.6.8)

- **Scope:** three founder-approved follow-ups of 2026-12-11 (ED-77, ED-83 and ED-58 amendments). (1) SAML single
  sign-on is not built (M6-SSO): the plan lines of the API catalogue (`includes`) and of the app's plan cards say
  "(coming soon)"; the public site's pricing lines are now the API's word for word (its test no longer strips a
  suffix); the operator's SAML add-on checkbox keeps its label and gains the hint "Not built yet: the add-on is
  recorded for the contract." (2) The web Help page links every customer guide (24, the list `GUIDES` of
  `@assettracker/schemas`) to `${NEXT_PUBLIC_SITE_URL}/help/<slug>/` in a new tab ("(opens in a new tab)" for screen
  readers; 24 px targets), with "All guides on the website"; new web build setting `NEXT_PUBLIC_SITE_URL` (default
  `http://localhost:3005`; `.env.example`, compose web profile, developer guide, README); the phone's Help and support
  gains a Guides row (`CLOUD_SITE_URL`, `EXPO_PUBLIC_SITE_URL`); the site's Contact and Help pages link
  `${appUrl}/help` (`appLinks.help`). (3) Operator console > **Support requests** (`/operator/support-requests`, nav
  between Sign-ups and Audit log): filters (organisation, subject, received from / to) in the address, newest first,
  25 a page with Load more, a drawer with the whole message, Reply by email and Only this organisation;
  `GET /v1/operator/support-requests` (`listOperatorSupportRequests`, contract block `[OPS-SUPPORT-REQUESTS]`, 344
  operations); **migration 0700** `identity.support_request_lookup`, written by the api with each message on the
  sign-in pool, last inside the tenant transaction, and backfilled per organisation under its RLS context. Found and
  fixed on the way: the outbox subscriber that mails a Contact support message read the slug on the sign-in pool,
  which only the api role has, so in the worker every message's emails failed until dead-lettered; it reads the
  directory with the runtime role now.
- **Security review:** the operator role still has no USAGE on schema `app`; its new privilege is SELECT on the copy
  only (role audit both ways: `app_operator` SELECT, `app_identity` INSERT only, `app_retention` SELECT and DELETE,
  `app_user` nothing; the e2e suite proves each refusal with `42501`, including a forged insert by the runtime role).
  The copy holds what the support mailbox already receives (no session, token, key or IP); it is deleted with the
  organisation (the purge's table list) and a person's copies at their erasure (DSAR, "Delete my account"). Every
  filter is a bound parameter; the cursor is bound to the filters (`400 invalid-cursor`); a bad value is `400` with
  `query:<name>`; an operator session is required (`401` without one, with a tenant session). Operator reads are not
  audited anywhere in the console, so this list is not either (ED-58 amendment). Guide links open with
  `rel="noopener noreferrer"`. The migration is expand-only (classifier: one reviewed DO block, `compatible:`).
- **Tests:** API e2e `test/operator/support-requests.e2e.test.ts` (10 tests: the copy written with the message and
  listed; a refused message leaves none and a technician's roles; filters by organisation, category and days with
  pages; seven bad values and a cursor of other filters; no credential and a tenant session `401`; the four database
  roles; the migration's backfill run again restores a deleted copy and adds nothing on a second run; the subscriber
  mails without a sign-in pool; an erased person's copies deleted); the route-replay and scope-replay exemptions, the
  role matrix and route rules (21 operator operations). API unit: the identity table count (31). Web unit:
  `support-requests-screen.test.tsx` (list, Load more, the drawer, Only this organisation, filters from the address,
  view helpers, no session), `help-screen.test.tsx` (links, new tab, every guide but 10, the setting),
  `plan-screen.test.tsx` and `plan-and-signups.test.tsx` (coming soon, the checkbox hint). Schemas unit
  `guides.test.ts` (every guide file has an entry, titles = headings, URLs). Site unit `plans.test.ts` (the API's lines
  word for word) and `config.test.ts` (`appLinks.help`); site e2e (Contact and Help link the app's Help). Mobile jest
  (the Guides row, `configuredSiteUrl`). Mock e2e `operator-support-requests.spec.ts` (nav, list, Load more, drawer,
  filters, the organisation link, axe light and dark), `help.spec.ts` (guide links), `plans.spec.ts`.
- **Results:** API e2e 1270/1270 directly and 1270/1270 through PgBouncer (114 files each), 0 skipped
  (`assert-no-skips.mjs`); API unit 1057 (85 files); web unit 1469 (139 files); schemas unit 23; site unit 48 and site
  e2e 41 (after a build; the help-index count now follows docs/guides: it said 23 and failed since guide 25); mobile
  jest 452 (45 suites); mock e2e 1196 passed, 0 failed with `--workers=3` on a fresh `build-mock` export (port 63611);
  `turbo lint typecheck test build --concurrency=2` 28/28 (a first run had three web unit timeouts under load, two in
  imports, none on a rerun); migration classifier, schema lint and role audit clean; Prisma schema regenerated with
  `db:pull`; Prettier clean; contract, API.md, api-client, developer docs and the UI-API parity manifest (316 actions
  over 344 operations, 0 problems) regenerated and checked; gitleaks on a clean export: no leaks. Own compose project
  `atfollow` (ports 64401-64407, infrastructure only, no image built), removed afterwards. Screenshots (1280 px, light
  and dark): the plan cards, the Help page's guide links, the Support requests list and drawer.

### B.90 An erased person's Contact support messages lose their content - 2026-12-11 (unreleased, in 0.6.9)

- **Scope:** founder decision of 2026-12-11 (ED-62, ED-80 and ED-83 amendments). Erasing a person (`person:erase`,
  ED-62) and the erasure 7 days after Delete my account (ED-80, the same `eraseTarget` code) now update the login's
  rows of `app.support_request`: `message` becomes the fixed marker `[Message erased]` (16 characters: the NOT NULL
  column and its 10-5000 check are unchanged, so expand-only) and `user_agent` becomes NULL; the row keeps its id,
  reference, category, app version, time, organisation and `user_id` (the erased login, "Erased person", like custody
  and history). Only rows not yet cleared are updated, so a second run changes nothing. The control-plane copies in
  `identity.support_request_lookup` are still deleted (0700). The result and the operator audit row
  `operator.person.erased` gain `cleared` (`{"app.support_request": n}`, counts only). **Migration 0720**: `grant
  update (message, user_agent) on app.support_request to app_retention`; `RETENTION_COLUMNS` of the role audit lists
  the two columns. The data export's `support_requests` description mentions the marker. Guides 23 and 25, the web's
  Delete account texts and the website's `/delete-account` page say the message text is erased. Docs: decisions
  (ED-62, ED-80, ED-83 rows and sections), database-roles, data_model, FEATURES, STATUS, VERSION.
- **Security review:** the retention role gains UPDATE on exactly two columns of one tenant table, still bound by
  FORCE RLS and the tenant policy (the erasure runs under the organisation's context); no new INSERT, no UPDATE of the
  audit log or history, no new table. The marker and the counts carry no personal data; the operator audit never
  holds the text. The runtime role's grants on the table are unchanged (`select, insert`: the app never changes a
  message). Migration classifier: 1 statement, expand.
- **Tests:** API e2e `test/retention/support-request-erasure.e2e.test.ts` (3 tests: a technician with two messages and
  the Administrator with one; erasure clears the two rows to the marker with no user agent and every other column
  equal, the login reads "Erased person", the Administrator's row and copy untouched, the technician's two copies
  deleted, `detail.cleared` counted without the text; a second run clears nothing and changes nothing; a full data
  export afterwards succeeds and its CSV and JSON show the marker and an empty user agent, the other row's text kept);
  `test/auth/account-deletion.e2e.test.ts` (the Delete my account path: the due login's message cleared, its
  reference and `user_id` kept, `detail.cleared`). The operator suite's existing erasure test still passes.
- **Results:** API e2e 1273/1273 directly and 1273/1273 through PgBouncer (115 files each; a first pooled run had one
  transaction timeout under load in `test/perf/import-perf.e2e.test.ts`, unrelated, green on the full rerun); 0 skipped (`assert-no-skips.mjs`); `turbo lint typecheck test
  build --concurrency=2` 28/28 (the first run had one web unit timeout under load in `imports.test.tsx`, unrelated,
  green on the rerun; API unit 1057, web unit 1469); migrate twice (the second applies nothing); migration classifier
  OK; schema lint and role audit OK; Prettier clean; gitleaks on a clean export: no leaks. Own compose project
  `aterase` (ports 64601-64607, infrastructure only, no image built), removed afterwards.

### B.91 Time zones: the organisation's day, mails at 08:00 local, a person's own zone - 2026-12-11 (unreleased, in 0.6.9)

- **Scope:** founder decision of 2026-12-11 (the recommendation approved; ED-84, ED-21 amended; backlog M6-TOPS-07).
  Until now the tenant day was UTC: in India (UTC+05:30) a loan became overdue and "due today" moved at 05:30, the
  daily mails went out at a UTC hour and report days ended at 05:30. (1) **The organisation's time zone**
  `app.tenant.time_zone` (IANA; **migration 0740**, expand-only, default `Asia/Kolkata` for every existing
  organisation): Settings > Organisation and the set-up guide's first step (a searchable list, "(UTC+05:30)
  Asia/Kolkata"), `GET`/`PUT /v1/settings/organisation` (optional in the `PUT`), audited as `tenant.updated`; a new
  organisation (sign-up, Create an organisation, the operator's Create organisation) takes the creating browser's zone,
  else `Asia/Kolkata`. One list of 419 zones, `TIME_ZONES` of `@assettracker/schemas`, shared by the API, the web and
  the phone (current IANA names; older names such as `Asia/Calcutta` and another letter case are stored under the
  current name, anything else is `422`). (2) **The organisation's day:** `app.tenant_today()` and
  `app.tenant_time_zone()` read the zone of the transaction's organisation through the tenant row's RLS policy (null
  outside a tenant: fail closed) and replace `(now() at time zone 'UTC')::date` as once-per-statement sub-selects:
  overdue and due today of custody and loans, the loaner dashboard, the asset list's `overdue` filter, the Home counts
  and trend, due-date checks and defaults, licence `expired`, warranty and licence expiry alerts, stocktake rows, the
  standard reports, the dashboard widgets, the depreciation view (re-created with the same columns), the Reports
  overview (days, weeks, months; `time_zone` is now the zone, a string) and the report date filters (`from`/`to` are
  the organisation's days). Dates without a time never shift. (3) **Daily mails at about 08:00 local:** the
  producers of loan alerts, expiry alerts, the digest and the plan limits check run hourly; each run works only once
  per organisation and local day, from 08:00 there, through the ledger `app.daily_job_run` (unique per organisation,
  job and local date, written in the job's own transaction: a failed run is retried the next hour, a retry or a
  second scheduler never sends twice). (4) **A person's own zone** (`user_account.timezone`, null = the
  organisation's): Account > Security on the web, Me on the phone, `PATCH /v1/auth/me` (`updateMe`, a browser session
  or the phone only, audited); `GET /v1/auth/me` returns `tenant.time_zone` and `effective_time_zone`; the web and the
  phone show every time in the effective zone and compute "today" as the organisation's day. (5) **Mails** write
  times in the recipient's effective zone with the zone named ("11 Dec 2026, 23:30 (Asia/Kolkata)"). (6)
  **Exports:** CSV instants with the organisation's offset, XLSX in its wall clock, the file name's date its day; the
  full data export keeps UTC.
- **Security review:** the zone is read only through the RLS-protected tenant row of the transaction (no caller can
  pass another organisation's zone); `app.daily_job_run` is a FORCE RLS tenant table (`select, insert` for the
  runtime role, in the data export's not-exported list); every zone reaching SQL is a bound parameter or comes from
  the validated list; `PATCH /v1/auth/me` refuses API keys and support sessions and needs the CSRF token. The test
  helper creates test organisations on `UTC` unless a test gives a zone, so the suites that compute a UTC day stay
  right at any hour; the time zone suite sets its zones explicitly.
- **Tests:** API e2e `test/time-zones/time-zones.e2e.test.ts` (11 tests: Postgres knows every zone of the list; the
  setting with an old name, the audit entry and a client without `time_zone`; `422` at `/time_zone`; `/v1/auth/me`
  zones and `PATCH` set, audit, `422` and clear; an invitation mail in the invitee's own zone and in the
  organisation's; a new organisation's zone from the browser, an old name, an unknown one and none; overdue and due
  today flipping with the zone; the India day boundary (due 2026-12-11: due today at 18:00Z, overdue at 20:00Z); the
  Reports overview's buckets at the boundary; a daily job once per local day from 08:00 in India and New York; a
  failed run leaves no ledger row). Schemas unit `time-zones.test.ts` (list, normalising, the browser default, day,
  hour, offsets across DST, the start of a local day). Web unit: the formatters in the effective zone, the Settings
  and Account selects (axe), the set-up guide. Mock e2e `time-zone.spec.ts`. Mobile jest: the formatter, the India
  boundary, the Time zone sheet.
- **Verification:**
  - API e2e direct: 1284/1284 passed, 0 skipped (115 files; `assert-no-skips` OK).
  - API e2e through PgBouncer: 1284/1284 passed, 0 skipped.
  - API e2e with a non-UTC host (`TZ=America/New_York`): the time zone, loaner, reports, lifecycle, licences,
    registry, stocktake, plan-limits, exports and onboarding files, 370/370 passed (29 files).
  - API unit: 1057 passed (85 files); `pnpm turbo run lint typecheck test build --concurrency=2` 28/28.
  - Web unit: 1479 passed (141 files).
  - Mock e2e (`E2E_PORT=63621 npx playwright test --workers=3`): 1198 passed, 0 failed. The first full run had one
    failure in `suspended-organisation.spec.ts`: the `alerts()` helper also matched Next.js's route announcer once it
    announced "Sign in · Asset Tracker"; the helper now leaves the announcer out (the spec passed 25 of 25 repeats).
  - Screenshots (1280 px, light and dark): Settings > Organisation's Time zone list, Account > Security's Time zone,
    an asset's history in the person's own zone (America/New_York).
  - Mobile jest: 461 passed (47 suites).
  - Migrations applied twice (the second applies nothing), migration classifier OK, schema lint and role audit OK,
    Prisma schema without drift; the contract files regenerated and checked (`gen-api-md --check`,
    `gen-dev-docs --check`, api-client `generate:check`, UI-API parity 0 problems over 345 operations); Prettier
    clean. Own compose project `attz` (ports 64501-64507, infrastructure only, no image built), removed afterwards.

### B.92 The nightly Performance run green again: bisect and fixes - 2026-12-14 (unreleased, in 0.6.9)

- **Scope:** `.github/workflows/perf.yml` failed every night from 2026-12-08 (`bac92b6`) to 2026-12-13 (`ac5568f`);
  last green 2026-12-07 (`e1f25fa`). The job annotations (public check-run API) per night: 12-08 import-perf 9,198
  rows/min (gate 10,000) and stocktake complete 3,410 ms (3,000); 12-09 and 12-10 the scoped overview 507 / 514 ms
  (500), import-corpus-scale 3,085 rows/min and `Transaction API error ... expired transaction ... 30000 ms` at
  `importer/handlers/asset.ts:441`; 12-11 "Measure budgets" (perf-check.mjs) failed, the vitest step skipped (which
  endpoint is only in the run log, which needs a sign-in: not identified; locally every perf-check failure seen was
  transient on the shared machine and passed on a rerun); 12-12 the scoped overview 635 ms, depreciation + total 718 ms,
  the transaction timeouts, "Fastify has already been closed"; 12-13 the registry sorts' plan check (`sort=location`:
  a bitmap heap scan instead of the index-only scan), the timeouts, "Fastify has already been closed".
- **Bisect (culprit per failure):**
  - Import transaction timeouts and import throughput: **`f124c86`** (2026-12-09, plans and entitlements) made
    `AssetsFacade.createInTx` call `PlanEnforcement.assertAssetCapacity(trx, tenant, 1)` for every created asset,
    which counts the organisation's active assets (`count(*)` joined to the status labels: 146 ms at 50,000 assets).
    **`7303bb8`** (same day) put the e2e and perf tenants on Enterprise with an asset override (10,000,000) instead of
    the unlimited Beta, so the count ran for every imported row: a commit became quadratic (local, 10,000 rows: steps
    of 5.6 s growing to 11 s, 7,116 rows/min; at 50,000+ assets a 1,000-row step passed the 30 s transaction of the
    test harness). Production paid the same on every plan with a limit (the worker's step transaction is 3 minutes).
  - The scoped overview ("12 months by day, one site"): **`5750d5d`** (2026-12-08, the Reports overview) joined the
    asset table for the location scope in each series; under the reports' hash joins (nested loops off) every scoped
    statement read every asset of the table (30-45 ms each, 6 of them). It crossed 500 ms on the runner once
    **`34214ec`** (2026-12-09, the M5 perf pass) seeded the bigger M5 data model next to it.
  - Depreciation + total: **`d3b4d48`** (2026-12-08, reports): with `include_total` the report evaluated the
    depreciation view over the organisation three times (page, count, totals); borderline (466 ms locally, 718 ms on
    the runner under the parallel import load).
  - The registry plan check: no code change (the location sort is unchanged since `6272026`, 2026-11-24). `VACUUM`
    cannot mark pages all-visible while older transactions are open, and the import steps of the other perf files
    now held 30-second transactions: the planner then (rightly) chose a bitmap heap scan. A knock-on of `f124c86`.
  - "Fastify has already been closed": a test bug in `import-perf.e2e.test.ts` since its sampler was written: the
    background list sampler kept calling the app after a failed step had ended the test and `afterAll` had closed it.
    A knock-on of the timeouts.
  - 12-08 import-perf 9,198 rows/min and stocktake 3,410 ms (before the plans): the nightly started running
    `reports-perf` and `snipeit-perf` (`d3b4d48`, `43623a1`) four files at a time next to the two 100,000-row
    imports; the import gate (10,000 rows/min) and the stocktake budget assume the machine to themselves.
- **Fixes:**
  - `PlanEnforcement.clearedAssetCapacity(trx, tenant, n)`: one count for a batch; all `n` cleared when the plan has
    no limit or the organisation stays more than `NEAR_LIMIT` (25) below it with all of them (exactly where
    `assertAssetCapacity` passes without its lock), else none. `createInTx` takes `options.capacity` and skips the
    per-asset check while the allowance lasts; otherwise every asset checks itself as before (near the limit under the
    advisory lock, the soft limit, `plan-limit` per row). The importer's asset handler clears the batch's creates in
    `begin` (again after a fast-path rollback); receipts and clone pass the count they already asserted. The commit's
    up-front check of `plan_create` is unchanged: what an import creates, refuses or reports is identical.
  - `assetIdInScopeSql` (tenancy): "the referenced asset is inside the scope" as a semi-join reading the scope's
    assets through the new index; the overview's check-out, return, repair, open-repair and seat statements use it
    instead of a join (same rows). **Migration 0760** (expand-only, `create index concurrently if not exists`):
    `asset_scope_location_idx on app.asset (tenant_id, location_id) include (id)`, archived assets included (the
    partial `asset_location_idx` leaves them out). One statement: 53 ms -> 12 ms (Bergen campus, 16,735 assets).
  - `ReportDefinition.countColumn`: a first page with `include_total` takes the total from the totals it reads anyway
    (the depreciation report: `assets`; its `select` and `totals` share the WHERE and the category join never drops an
    asset). The page, the count and the totals answer as before.
  - `perf.yml`: the vitest step runs `test/perf` without the two import suites; a second step runs
    `import-perf` and `import-corpus-scale` one at a time (`E2E_MAX_WORKERS=1`, `if: !cancelled()`); job timeout 75 ->
    90 minutes. Budgets unchanged (numbers below: import-perf 9,628 rows/min next to the corpus import, 17,612 alone;
    the stocktake 3,071 ms next to the imports, 1,203-1,255 ms without them).
  - Tests: the import sampler stops in a `finally`; the registry sorts vacuum `app.asset` again (up to 30 times, 2 s
    apart) until `relallvisible / relpages >= 0.95` before the plan check, which stays as strict.
- **Before / after** (local reproduction with the workflow's seed and commands, Postgres 18 of an own compose stack on
  a shared 28-core machine; before = `ac5568f`, after = this branch rebased on `e97f1f0`):

  | Item | Budget | Before | After |
  | --- | --- | --- | --- |
  | import commit, 10,000 rows (alone) | 10,000 rows/min | 7,116 (steps 5.6 -> 11 s) | 17,612 (steps 3.2-3.7 s, flat) |
  | import-perf 100,000 rows | 10,000 rows/min | did not finish in 45 min (CI: 30 s timeouts) | 17,258 (dry run 39,924 rows/min) |
  | import-corpus-scale 100,000 rows | 10,000 rows/min | CI 3,085 | 19,268 |
  | overview 12 months by day, one site (p95) | 500 ms | 664 ms (522 alone) | 180 ms |
  | report depreciation + total (p95) | 500 ms | 466 ms (CI 718) | 185 ms |
  | registry sort=location plan check | index-only scan | passed locally, failed on CI 12-13 | passed |
  | stocktake complete | 3,000 ms | 1,255 ms (3,071 next to the imports) | 1,203 ms |
  | perf-check.mjs (51 endpoints) | each budget | 6 transient failures on a loaded machine, all green on rerun | all green (`OK`) |
- **Results** (after the rebase on `e97f1f0`; own compose project `atperf`, ports 64700-64708, own api image,
  stack, volumes and image removed afterwards): the workflow's steps on its own seed (`perf-seed.sh`, 2 x 50,000 + M5)
  - `perf-check.mjs`: all 51 endpoints within budget (`OK`); the vitest step without the imports 8 files, 22/22 tests
  (registry sorts plan check passed, custody p95 25-33 ms); the import step one file at a time 2 files, 3/3 tests; no
  "Fastify has already been closed". API e2e 1284/1284 directly and 1284/1284 through PgBouncer (116 files each), 0
  skipped (`assert-no-skips.mjs`); `turbo lint typecheck test build --concurrency=2` 28/28 (API unit 1057, web unit
  1479, mobile 461); migrate twice on a fresh database (the second applies nothing); migration classifier OK (0760: 1
  statement, expand, no transaction); schema lint and role audit OK; Prettier clean; gitleaks on a clean export: no
  leaks.

### B.93 Several payment providers, our own subscriptions, renewals and GST invoices - 2026-12-14 (unreleased, in 0.7.0)

- **Scope:** founder decision 2026-12-14 (plan decision 36, ED-85): providers managed by the operator (keys encrypted,
  authenticator code again, routing rules), providers only receive payments, our subscriptions renewed on a saved
  payment method within RBI's e-mandate rules, our GST invoices and credit notes, Razorpay reworked from Subscriptions
  to recurring payments. Migrations 0780, 0790.
- **Security review:** (1) provider secrets: EnvelopeSecretBox ciphertext bound to the provider id, never answered,
  logged or audited (only the last 4 characters); tests read the table and every answer for the secrets. (2) adding
  or changing keys needs the operator's authenticator code again; wrong codes are throttled like failed sign-ins.
  (3) a payment is accepted only from the provider's signature over OUR order id plus the payment fetched from the
  provider (our amount, captured), or from a signed webhook whose payment is fetched again; another organisation's
  checkout id is refused like a bad signature (route replay). (4) webhook events de-duplicated per provider; no
  payload stored. (5) the runtime role reads but never writes providers and routes; the operator role reads no tenant
  table; the retention role never deletes invoices. (6) gitleaks: test secrets are generated at run time.
- **Correctness:** invoice numbers are taken in the payment's transaction (row lock on the series): no gap, no
  duplicate under 8 concurrent payments (e2e); GST split checked intra-state, inter-state and export; renewal timing
  with an injected clock (48 h ahead, 7 days ahead for approvals, retries, grace, lapse), idempotent per period.
- **Found while building:** Razorpay refuses a card e-mandate order without the customer's contact number ("The
  contact field is required for recurring links"; the opt-in live check against test mode, 2026-12-14): a mobile
  number in the billing details and the checkouts (migration 0790); without it UPI AutoPay only. The live check: 10 of
  10. A dashboard widget test depended on the calendar (the mock's 30-day activity): made date-proof.
- **Tests:** e2e `test/billing/payments.e2e.test.ts` (16) and `test/billing/razorpay.e2e.test.ts` (12), direct and
  through PgBouncer; unit tests of the Razorpay adapter on recorded fixtures, GST, numbering and timing; isolation
  harness registrations; web unit and mock e2e (operator Payment providers, Plan and billing).
- **Open (founder):** ED-85 questions 1-8 (supplier details and SAC, LUT for exports, signed PDF, price changes, an
  operator refund action).

### B.94 Cashfree: Subscriptions with an ON_DEMAND plan, our charges - 2026-12-14 (unreleased, in 0.7.1)

- **Scope:** ED-85 phase 2: the Cashfree adapter (`billing/adapters/cashfree.ts`, `billing/cashfree/`), the operator
  console's Cashfree fields (Account, App id, Secret key), the web checkout through cashfree.js in a new tab, the edge's
  `form-action` for Cashfree's checkout hosts, an opt-in sandbox live check. No migration; the contract gains two
  optional `ProviderCheckout` members.
- **Flow chosen:** Cashfree's recurring payments exist only as its Subscriptions product; of its plan types PERIODIC
  makes Cashfree run the schedule and its retries, ON_DEMAND only holds the mandate up to `plan_max_amount`. ON_DEMAND
  with an inline plan, the authorisation amount kept as the first payment (`authorization_amount_refund: false`), cards
  and UPI AutoPay; every renewal is a `CHARGE` our scheduler raises (payments.md section 9).
- **Security review:** (1) the checkout result: Cashfree's subscription checkout gives the page no signature, so the
  server fetches OUR subscription and its authorisation payment from Cashfree with the secret key and requires SUCCESS,
  our amount and currency, not refunded; the page's word is only compared (another subscription refused). (2) webhooks:
  base64 HMAC-SHA256 of timestamp + raw body under the secret key, constant time, the timestamp within 5 minutes
  (replays refused), the payment's state fetched again. (3) the secret key: encrypted like every provider secret, never
  answered or audited (e2e reads the answers, the table and the audit rows). (4) a charge is never retried blindly: an
  idempotency key, a lost answer polled. (5) the client's errors carry Cashfree's 4xx message only, never the raw answer
  or a header. (6) the CSP widens only `form-action`, to Cashfree's two checkout hosts. (7) gitleaks: test keys made at
  run time.
- **Found while building:** Cashfree requires the payer's mobile number; the in-app checkout takes it from the billing
  details, approving a renewal now falls back to the number of the first checkout (the e2e found the approval refused
  without it). The paid sign-up pages do not ask for a number yet (open item).
- **Tests:** unit `billing/cashfree/cashfree.test.ts` (17 tests: recorded fixtures for checkout, verification good and
  bad, amount and currency mismatch, renewal charge pending / failed / refused / lost, fetch, webhooks good / forged /
  stale, refund, cancel, connection; the HTTP client against a local stand-in); e2e `test/billing/cashfree.e2e.test.ts`
  (13 tests, against `test/support/fake-cashfree.ts`) direct and through PgBouncer; web unit (checkout dialog, operator
  Add provider) and the mock Playwright Payment providers spec.
- **Not verified (no sandbox keys yet):** Cashfree's real answers (payments.md section 9 lists them); the live check is
  ready for the keys.

### B.95 Card or UPI AutoPay chosen before the checkout - 2026-12-14 (unreleased, in 0.7.1)

- **Finding (founder, Razorpay test mode on 0.7.0):** with the provider's "First payment by: Card or UPI" (setting
  `method` null) the recurring order was created without `method` and Razorpay Checkout offered **cards only**; with
  "UPI only" (`method: upi`) UPI AutoPay showed. A recurring order carries one method, so it must be chosen before the
  order exists.
- **Fix:** the adapter interface gains `CheckoutRequest.method` and the optional `mandateMethods()` (generic, so the
  Cashfree and PayU adapters can implement it; Razorpay and the fake do). The engine checks the choice before recording
  anything (`checkMandateMethod`: a method the provider does not take is `422` at `/method`; `card` without the payer's
  mobile number `422` at `/phone`). The contract gains `method` on the four checkout-starting requests (plan checkout,
  approve-renewal with a new optional body, paid sign-up, Create an organisation) and `payment_methods` on the plan,
  the card subscription and the sign-up step (additive only). The web asks **Pay by card** / **UPI AutoPay** where two
  methods are possible (card greyed out without a mobile number in Billing details; the sign-up asks for the number
  when card is chosen); the mock does the same checks.
- **Security review:** no new data stored (the method only goes to the provider's order; the saved mandate's method
  was already recorded); the validation runs on the server before any row or provider call; the mobile number follows
  the 0.7.0 rules (billing details or the request).
- **Tests:** unit (the order carries the chosen method; a restricted provider's method; old clients unchanged; the
  validation); e2e `razorpay.e2e.test.ts` (13: card and UPI orders on the fake Razorpay, 422 without a phone, a
  provider restricted to UPI AutoPay refuses card, the approval by UPI) and `payments.e2e.test.ts` (17: the fake
  provider's UPI mandate), plans and sign-up e2e, direct and through PgBouncer; web unit and mock Playwright (the
  choice in light and dark, no mobile number, a restricted provider, the approval, the sign-up with a mobile number).
  The opt-in live check (`scripts/razorpay-live-test.mjs`) now also creates a recurring order with `method: card` and
  one with `method: upi`.

### B.96 PayU India: hosted checkout, standing instructions, our pre-debit notification - 2026-12-14 (unreleased, in 0.7.1)

- **Scope:** ED-85 phase 2: the PayU adapter (`adapters/payu.ts`, `payu/`), the browser's way back from PayU's hosted
  page (`POST /v1/billing/checkout-return/{checkoutId}`, `303` to Settings > Plan and billing or
  `/signup/payment-return/`), `ProviderCheckout.form`, PayU's form webhooks, the operator console's PayU (merchant
  key, salt, mode), the web's hosted checkout (`lib/plan/hosted-checkout.ts`, a `sessionStorage` note of what to send
  again for a paid creation). No migration. Flow chosen: PayU's own hosted checkout with `si_details` (cards and UPI
  AutoPay on PayU's page, the first payment taken at once) rather than PayU's newer Subscriptions REST API, because
  plans, invoices and renewal dates stay ours (ED-85) and the postservice API needs only the key and the salt.
- **Security review:** (1) the salt never leaves the server: every request hash is computed by the API; tests check
  the checkout answer and the console's answers carry no salt. (2) the way back is public (a cross-site form POST has
  no cookie): the reverse SHA-512 hash (constant time) over OUR txnid and amount, then `verify_payment` asked of PayU
  (success, our amount, the same payment id) before anything changes; a "paid" in the web address proves nothing (the
  page's confirmation is refused unless the payment is already paid); the redirect target is fixed to
  `WEB_BASE_URL` (no open redirect). (3) payment webhooks verified by the same reverse hash, mandate webhooks by
  theirs; refund notifications carry no hash and are only noted. (4) a renewal debit is keyed by its unique txnid and
  `verify_payment` is asked first, so a re-run never debits twice. (5) web CSP `form-action 'self' https://*.payu.in`
  (only PayU's hosts). (6) gitleaks: the fake PayU's key and salt are generated at run time.
- **RBI pre-debit notification:** PayU does NOT send it on its own; the merchant must call `pre_debit_SI` at least
  48 hours before the debit (PayU then notifies the customer). Built: the adapter declares `preDebitNoticeHours()` =
  48 and the scheduler asks a PayU renewal `BILLING_DEBIT_LEAD_HOURS` + 48 = 96 hours ahead (`renewalSchedule`,
  unit-tested with the injected clock); the request sends the notification, the hourly polling makes the debit
  (`si_transaction`) once 48 hours have passed (UPI outside NPCI's peak hours), about 48 hours before the renewal
  date. Card or UPI AutoPay (AUDIT B.95) applies to PayU too: `mandateMethods()` honours the console's setting and the
  customer's choice goes into `enforce_paymethod`.
- **Verified against PayU's test environment** (`apps/api/scripts/payu-live-test.mjs`, with PayU's public test
  merchant, 2026-12-14): 9 of 9: the SI checkout form's request hash accepted by test.payu.in (a redirect to its
  payment page), a flipped hash refused, the connection test, the reverse hash both ways, `verify_payment` of our
  txnid, and `pre_debit_SI`, `cancel_refund_transaction`, `mandate_revoke` hashes accepted (PayU's own refusals for
  unknown ids). Not verified without the founder's account and a payment by hand: the answer posted back after a real
  payment, a real mandate and debit, the webhooks.
- **Tests:** unit `payu/payu.test.ts` (13: hashes, checkout form, verify good/bad hash/amount/txnid/pending/failure,
  renewal pre-debit then debit captured/failed/in progress/refused, UPI peak hours, webhooks, refund, cancel,
  connection test) against `test/support/fake-payu.ts` (recorded answer shapes, its own hashes); e2e
  `test/billing/payu.e2e.test.ts` (10), direct and through PgBouncer; web unit (hosted checkout, Plan and billing's
  way back, the paid creation's return page, operator Add provider) and mock e2e (Plan and billing with PayU, Add
  provider PayU).
- **Fixed after the release (0.7.2):** the API e2e job failed on `main` (`fad9663`, direct and pooled): the
  conformance reader (`test/conformance/spec.ts`) took every operation's first 2xx as its success, and this one has
  only `303`; it now takes the first 3xx for a redirect-only operation (`redirect: true`), and the conformance suite
  checks every operation has a success status. The contract was right; the endpoint is unchanged.

### B.97 Payment follow-ups: the mobile number on paid sign-ups, the operator's Refund, routing warnings - 2026-12-15 (unreleased, in 0.7.2)

- **Scope:** ED-85 phase 2 follow-ups. (1) The paid sign-up and Create an organisation ask for the payer's mobile
  number whenever the routed provider needs it: adapters declare `requiresPhone(method)` (Cashfree and PayU always,
  Razorpay for a card, or always when restricted to cards); the engine refuses a checkout without it (`422
  phone-required` at `/phone`, before anything is recorded; it also covers "Approve your renewal" with the number of
  the first checkout); the step and `GET /v1/plan` answer `phone_required`. (2) **Payments...** in the operator
  console's organisation row with **Refund...** (full or partial, a reason, the authenticator code again) through the
  provider that took the payment, a GST credit note each, states `requested` / `pending` / `processed` / `failed`
  that the providers' signed refund webhooks update. (3) Warnings on the routing rules (a rule never used, a disabled
  provider, a currency without prices, INR not or only partly covered), inline, Save still works. Migration **0795**
  (`identity.billing_refund`, expand-only). Contract +1 operation (362), all additive.
- **Decisions:** (a) **A refund does not change the subscription**: the plan stays until its period ends; cancelling
  (the customer's Cancel subscription, or the operator's Plan...) is a separate action. (b) The mobile number given at a
  paid sign-up is NOT written into a billing profile: Billing details need a legal name and an address for the GST
  invoice that the sign-up does not ask, and a profile with an invented address would print on invoices. It is kept on
  the organisation's subscription (`customer_phone`, already there) and used wherever the billing details hold none
  (new checkouts, renewals, approvals: `BillingEngine.payerPhone`, paid subscriptions only), and `GET
  /v1/plan/billing-details` shows it until the details are saved with their own. (c) The credit note is issued when the
  provider accepts the refund (pending or processed); a refund the provider later reports failed keeps its credit note
  (GST documents are never deleted) and is shown failed so the operator refunds by hand. (d) A provider that cannot be
  reached leaves the refund `requested` with its amount reserved: nothing is sent again by us; the provider's webhook
  (which names our reference) settles it.
- **Security review:** (1) the refund asks for the operator's authenticator code again (TOTP replay-protected; wrong
  codes count with the provider-key actions towards `account-locked`) and is operator-only (role matrix, route and
  scope registries). (2) Never twice: the console's `idempotency_key` is unique in `billing_refund`; a repeat answers
  the first refund without a new code, a provider call or a second audit entry; the provider gets OUR reference
  (`atr` + 20 hex: Cashfree's `refund_id` and idempotency key, PayU's token, Razorpay's notes). (3) Never more than
  was paid: the amount is reserved on the locked payment row (`refunded_amount`, checked `<= amount_total` by the
  table) before the provider is asked; a refusal releases it. (4) The payment must belong to the organisation in the
  path (`404` otherwise). (5) Refund webhooks: only signed events (Razorpay, Cashfree, the fake) change a refund;
  PayU's unsigned refund notices are still only noted. (6) The audit entry has the amount, the reason, the provider and
  the credit note, never a key; gitleaks clean (test secrets generated at run time).
- **Tests:** unit `engine.test.ts` (phone required per adapter and method; refund amount, full/partial/too much/not
  paid; our reference), web `routing-warnings.test.ts` (6), `payments-dialog.test.tsx`, `paid-creation.test.tsx` (2
  new); e2e `payments.e2e.test.ts` (3 new: `phone_required` and the number kept; partial then full refund,
  idempotent, never above what is left, proportional IGST on the credit notes, audit, the plan unchanged; refused,
  pending -> processed by webhook, a lost answer settled by webhook), `payu.e2e.test.ts` (PayU asks the number with
  UPI too; the sign-up step says `phone_required` and the number is kept); mock Playwright (routing warnings, Refund...,
  the sign-up's mobile number), screenshots light and dark.

### B.98 The phone's texts in message files (i18n) - 2026-12-15 (unreleased, in 0.8.0)

- **Scope:** plan decision 37, INTERNATIONAL-PLAN step 1 part D. An i18n system for `apps/mobile` with the web's
  design (`src/i18n`: translator, plural rules, languages, locale choice, `useI18n()` / `t()`), every text of the app
  moved into 17 area files (about 1,175 English texts; 861 literals the new check found in 45 files before the move,
  plus texts in `src/lib` the check cannot see: error mappings, retry-queue notices, option labels). No API or
  contract change.
- **Decisions:** the translator core is a copy of the web's, not a shared package (the web's i18n changed in the same
  release; Hermes has no `Intl.PluralRules`, so the phone carries the CLDR rules of the six planned languages, tested
  against `Intl.PluralRules`). No new package: the device locale comes from the engine's default locale;
  `expo-localization` arrives with step 2 (per-language store texts). The `Me` adapter (`readMeLocale`) takes
  `unknown` and feature-detects `effective_language` / `effective_locale`, so it needs no change when the contract
  gains them. Texts outside React are read when needed (getters or functions, never frozen at import). Times stay
  24-hour; dates and numbers follow the locale (a US-English phone now reads `Dec 18, 2026`, Indian grouping
  `12,34,567` on Home; English (India) dates unchanged).
- **English only on purpose:** the native permission texts in `app.json` (camera, photo library) and the app name
  (step 2, `expo-localization` `locales`); texts the server sends (`detail`, names); texts saved in a retry-queue
  entry keep the language they were saved in; a stocktake's unexpected-asset sheet still shows the due date as
  `YYYY-MM-DD` (pinned by its tests; to be formatted when that sheet is next changed); internal `Error` messages
  never shown; one history note sent to the server (`'Undone on the phone'`, `// i18n-ignore`).
- **Fixed on the way:** "1 assets in your scope" on Home for a single asset; the "sign-in took too long" detection
  matched the English message, now the error code.
- **Check (CI):** `scripts/check-i18n.mjs` in the mobile `lint`: unknown keys and run-time key prefixes; words in
  JSX, in visible props (`label`, `title`, `placeholder`, `accessibilityLabel`, `...Label`, `...Text` ...), in object
  properties of those names and in `Alert.alert`; allowlist file and `// i18n-ignore`. Its test runs it on a failing
  fixture (8 expected findings) and on the app (none).
- **Tests:** mobile jest 461 -> 485 (50 suites): translator (lookup, placeholders, English fallback, plural forms
  including Arabic's six, formatting by locale and zone, a calendar day never shifted), the phone's plural rules
  against `Intl.PluralRules` for en/hi/es/fr/de/ar, the locale choice and the `Me` adapter with and without the new
  fields, `useI18n()` re-rendering on `applyMe`, the catalogue (no empty text, every plural with `_other`), the check.
  Existing screen tests unchanged except one `formatCount` expectation (`12,34,567` under the pinned `en-IN`). Jest
  pins the device locale to `en-IN`. No screenshots: the English screens are unchanged.

### B.99 Prices per currency in the operator console, the customer chooses the payment provider - 2026-12-15 (unreleased, in 0.8.0)

- **Scope:** plan decision 37 (founder 2026-12-15), [INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md) step 1 part C, ED-88
  (amends ED-85's routing). (1) **The price list** moves from `catalogue.ts` into `identity.plan_price` (migration
  **0798**, expand-only, seeded with the INR prices of decision 34): per plan, billing period and ISO 4217 currency,
  minor units before tax; the console's **Prices** page edits it with the authenticator code again; an increase reaches
  existing subscriptions only for renewals 30 days after a notice e-mail, a decrease at the next renewal. (2) **The
  currency of the paying country** (`billing_profile.country`, else `BILLING_DEFAULT_COUNTRY`): the operator's
  exception (`identity.billing_currency_rule`), else IN INR, the euro countries EUR, GB GBP, else USD; INR while that
  currency has no price at all; a plan without a price in it is "not available in your currency". (3) **The
  availability list**: the routing rules offer every enabled matching provider in order (the first preselected = the
  provider 0.7.x routed to); `payment_providers` on the plan, the subscription and the sign-up step; `provider_id` on
  the four checkout-starting operations (`422 provider-unavailable` at `/provider_id`). Card or UPI and the mobile
  number follow the chosen provider. Contract +3 operator operations (365), two audit actions, all additive
  (`[PRICES-CHOICE]`).
- **Decisions:** (a) The routing rows are kept and read as an ordered offer (no data migration): what customers see
  preselected is what they were routed to. (b) **INR fallback** while a currency has no price at all (ours, not the
  founder's: existing customers abroad keep paying as before; the shared e2e database stays independent of other
  suites); FOUNDER-TODO asks whether to keep it. (c) An increase is measured against what existing subscriptions pay
  now (`previous_amount` during a notice), so repeated edits never shorten a running notice; a subscription bought
  after the notice pays the new price; a removed price renews at the price bought. (d) Notices are mailed after the
  change committed, by the payments engine, to the payer of every live subscription in that plan, period and currency
  that is not cancelled at its period end; a failed delivery is logged and counted (`notices[].mailed`). (e) Customers
  see the providers' public names (`PROVIDER_NAMES`), never the operator's labels; no logos yet. (f) "Approve your
  renewal" and "Pay now" offer the subscription's own provider first, then the others; paying through another one moves
  the subscription and its mandate there (the old mandate is cancelled at its own provider); an abandoned approval goes
  back to the subscription's provider at the next renewal run. (g) Found by the e2e test: a mandate covers at most the
  first payment's amount, so after an increase the first renewal waits for the customer's approval once.
- **Security review:** (1) changing prices asks for the authenticator code again (TOTP replay-protected; wrong codes
  count with the provider-key and refund actions towards `account-locked`) and is audited before and after; the
  country exceptions are audited (no code: no amount changes). (2) The new operations are operator-only (role matrix,
  route-rules count 35, route and scope replay registries). (3) `provider_id` is checked against the providers offered
  for this checkout's currency and country before anything is recorded: a customer cannot pick a disabled provider,
  another country's or a removed one. (4) Grants: `app_identity` SELECT only on the new tables; `app_operator` SELECT,
  INSERT, UPDATE, DELETE; no tenant role; the role audit checks the exact sets. (5) Amounts are integers within
  1 to 100,000,000,000 minor units (schema and table checks). (6) No secrets in tests or contract examples.
- **Tests:** unit `prices.test.ts` (currency defaults incl. Bulgaria, exceptions and the INR fallback; increase,
  decrease, a second change during a notice, unchanged saves, the clock injected; the provider chosen and the 422),
  `engine.test.ts`, migrations table count, role matrix, route rules; e2e `prices.e2e.test.ts` (5: the list seeded,
  the code, audit, a currency added and removed; the paying country's currency, "not available" refused before
  anything is recorded, an export invoice in XTS; an increase mailed, the renewal inside the notice at the old price,
  the one after it at the new price through an approval, a decrease charged automatically; the choice in order,
  `provider_id` checked, an approval through another provider moving the subscription and cancelling the old mandate
  at its provider; Create an organisation with `provider_id`), the existing payments, Razorpay, Cashfree and PayU
  suites unchanged; web unit tests, mock Playwright and screenshots light and dark of the Prices page, the
  availability list and the checkout's provider choice.
- **Price proposal for the founder** (not set; researched 2026-12-15; before tax; FOUNDER-TODO asks):

| Plan and period | INR today (decision 34) | USD | EUR | GBP |
| --- | --- | --- | --- | --- |
| Starter, monthly | 3,499 | 39 | 39 | 33 |
| Starter, yearly | 34,990 | 390 | 390 | 330 |
| Pro, monthly | 10,999 | 119 | 119 | 99 |
| Pro, yearly | 1,09,990 | 1,190 | 1,190 | 990 |

  - The INR prices are about USD 40 (Starter) and USD 125 (Pro) a month at about INR 85-90 to the dollar: the proposal
    keeps that level instead of a lower purchasing-power price, since customers abroad pay more for software than India.
  - It sits inside the market for similar limits: Sortly Advanced USD 49 list (500 items, 2 users), Ultra USD 149 list
    (2,000 items, 5 users) ([Sortly](https://www.sortly.com/pricing/)); Reftab Starter USD 31.25 a month billed yearly (250 assets)
    ([Reftab](https://www.reftab.com/pricing)); Snipe-IT hosted USD 39.99 and 99.99 a month ([Snipe-IT](https://snipeitapp.com/pricing)); itemit Starter GBP 33,
    Pro GBP 133 a month (up to 1,000 assets) ([itemit](https://www.itemit.com/pricing)); EZOfficeInventory from USD 81.41 a month
    ([EZO](https://ezo.io/ezofficeinventory/pricing/)). Our plans have unlimited users, which most of these charge for.
  - The same number in USD and EUR (EUR prices before VAT; the Merchant of Record adds the local VAT), GBP a little
    lower (Paddle's own examples set per-currency overrides rather than converting:
    [Paddle, localized pricing](https://developer.paddle.com/build/products/offer-localized-pricing/)).
  - Yearly = 10 times monthly (two months free), as in INR.
  - Set in the console as minor units: USD and EUR 3900 / 39000 / 11900 / 119000; GBP 3300 / 33000 / 9900 / 99000.

### B.100 The organisation's country, week and financial year; billing details for any country - 2026-12-15 (unreleased, in 0.8.0)

- **Scope:** plan decision 37, step 1 part A ([INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md) 2.6; ED-86). (1) The
  organisation's **country**, **first day of the week** and **financial year start** (`app.tenant`), in Settings >
  Organisation, the set-up guide's first step, `GET/PUT /v1/settings/organisation` and `Me.tenant`; a new organisation
  starts in the creating browser's country (else `Accept-Language`, else IN) with its CLDR week, its usual financial
  year and its currency. (2) What they change: the weekly buckets of the Reports overview; **Depreciated this financial
  year** on an asset and as an optional column of the Depreciation report (with its total); **This / Last financial
  year** periods. (3) **Billing details for any country**: `region`, a tax ID with its kind (12 kinds), the address in
  the country's shape (region lists for US, CA, AU, BR, MX, JP; postal code formats for 24 countries); India unchanged.
  (4) The operator console's country and paying-country column and filters. (5) The phone shows the country on Me.
  Migration **0815** (expand-only; one DO block, marked compatible, fills the new columns of organisations whose billing
  country is not India). Contract: no operation added (365 with ED-88), all changes additive; the shared data and checks in
  `@assettracker/schemas` (`countries.ts`, `billing-address.ts`).
- **Decisions:** (a) the organisation's country and the paying country are **separate** (who works vs who pays); the
  country only suggests defaults, the API never changes one setting because another changed. (b) Existing
  organisations keep **Monday** weeks (their reports do not move) and get their country's financial year (nothing used
  one before). (c) No hint at all gives **India**, like the default time zone (founder question in ED-86). (d) A payer
  outside India now needs the state and postal code where the country has them (a tightening of
  `PUT /v1/plan/billing-details` for non-India payers only). (e) Tax ID checks: format only, checksums for the GSTIN
  (as before) and the ABN; registry checks are the Merchant of Record's (0.9.0). (f) The old `state_code` and `gstin`
  members stay (India's own), not deprecated; `region` / `tax_id` mirror them.
- **Security review:** (1) The operator role gets a **column** grant only (`tenant_id`, `country` of
  `identity.billing_profile`), listed in the schema lint's expected privileges (`OPERATOR_PRIVILEGES.columns`); the
  paying-country filter is a parameterised `exists` on that column; the organisation's country reaches the console
  through the system's count (`tenant_overview.country`), never by an operator query of tenant data. (2) Every new
  value is checked server side (ISO 3166-1 list, 1-7, 1-12, ISO 3166-2 lists, formats, tax ID kinds per country), with
  `422` naming the member; the country hint of a creation is never refused and never stored unchecked. (3) The audit
  entries: `tenant.updated` carries the changed members; `plan.billing_details_updated` the country, region and tax ID
  kind, the tax ID itself only as `set`. (4) No secret or realistic key in tests or examples (example tax IDs are the
  authorities' published samples or obviously fake).
- **Tests:** unit `packages/schemas` `countries.test.ts` (7: 249 codes with names, CLDR week for every country against
  ICU, financial years, currencies all known to ICU, `Accept-Language`, defaults) and `billing-address.test.ts` (5:
  India unchanged, formats and examples, region lists, tax ID kinds, normalisation of every kind); API
  `billing-details.test.ts` (7: India exactly ED-85, the new members for India, US, DE, any script, the shared GST data
  equals the API's, the migration's financial-year CASE equals the shared table), `overview.test.ts` (weeks on the
  organisation's day); web `organisation-country.test.tsx` (7: fields and defaults, a new country proposes its week,
  year and currency, saving, read-only, the set-up guide step, billing details for US and DE), operator filters (the
  column and both filters, the address), overview presets, operator mock filters; mobile `organisation-country.test.tsx`;
  API e2e `onboarding/organisation-country.e2e.test.ts` (11: settings, audit, 422s, defaults of new organisations,
  migration ranges, weeks starting Sunday then Monday, the year's depreciation of an asset and the report total,
  billing details for IN, US, DE and AE with the export kept), `signup.e2e.test.ts` (2: the browser's country and
  `Accept-Language`; a bad hint ignored), `organisation-filters.e2e.test.ts` (country and paying-country filters, bad
  values); mock Playwright `organisation-country.spec.ts` (6, light and dark at 1280: Settings > Organisation, the
  set-up guide's first step, Billing details for IN, US, DE; axe clean; screenshots).

### B.101 Language and regional format, web i18n plumbing, mails and PDFs by language, import and export formats - 2026-12-15 (unreleased, in 0.8.0)

- **Scope:** international step 1 part B (plan decision 37, ED-87). The organisation's language and regional format
  and each person's own (settings, `Me` with `effective_language` / `effective_locale`, `PATCH /v1/auth/me`, audit),
  new organisations from the body or `Accept-Language`; the operator's language switches (`identity.platform_language`,
  public `GET /v1/languages`, console page, operator audit); the web's on-demand catalogues with English fallback,
  `<html lang dir>`, pickers (Settings > Organisation, the set-up guide, Account > Security, every page before
  sign-in); every mailer and the GST invoice / credit note PDF through a recipient language lookup with dates and
  amounts in the recipient's format; imports defaulted from the organisation's format with a preview by the shared
  parsers; CSV exports in the regional format or ISO; the translation CI check. Migration **0830** (expand-only).
  Contract +3 operations (365), additive.
- **Decisions:** (a) the API's export default stays `iso` (scripts see no change), the web defaults to `regional`;
  (b) regional CSV numbers have no thousands separator and Latin digits, and use `;` where the decimal sign is a comma,
  so every spreadsheet and our importer read them back; text cells (serials, tags) are never reformatted; (c) a
  language switched off is never used, but people's choices are kept; (d) the API's catalogues are registered in code
  (one line per language), the web's are files only; (e) rupee prices keep Indian grouping in every format (ED-81).
- **Security review:** the new public endpoint returns static product data only (no tenant data, cached); the
  operator endpoints are operator-only (role matrix, route and scope registries) and audited; `identity.platform_language`
  grants are exact (role audit: `app_user` SELECT, `app_operator` SELECT + column UPDATE); `Accept-Language` is parsed
  defensively (at most 20 tags, 200 characters, a strict tag pattern) and never refuses a creation; translations are
  data only (placeholders filled by code, mails HTML-escape every value as before); gitleaks clean.
- **Tests:** unit: schemas `languages.test.ts` (9), `import-values.test.ts` (4: each date order, ambiguity never
  guessed, decimal comma and point, regional export read back); API unit suites unchanged in behaviour (route rules,
  role matrix, operator actions updated); web: `translator-languages.test.ts` (5: fallback per key, Arabic six plural
  forms, language vs locale), `i18n-check.test.ts` (6, fixtures in `scripts/ci/fixtures/i18n`), `formats.test.ts` (3),
  `personal-language.test.tsx` (3), `organisation-language.test.tsx` (2), `language-switcher.test.tsx` (2),
  `languages-screen.test.tsx` (1), an import mapping test (regional defaults and preview); e2e:
  `test/languages/languages.e2e.test.ts` (8), a regional CSV export in `exports.e2e.test.ts`, onboarding and loaner
  expectations (the due date in the organisation's en-IN format); mock Playwright `languages.spec.ts` (5) with light
  and dark screenshots.

### B.102 The website in five languages, Devanagari in invoice PDFs - 2026-12-15 (unreleased, in 0.8.1)

- **Scope:** international step 2, shared groundwork (plan decision 37). (1) `apps/site`: one root layout per language
  (`app/(en)` without prefix, `app/[lang]` for hi, es, fr, de with `generateStaticParams`, `dynamicParams = false`),
  views in `src/views` shared by both, texts in `src/i18n/messages/en.ts` and `src/i18n/locales/<code>.json` (the web
  app's conventions: nested keys, `{placeholder}`, `_one`/`_other` plurals; lists are keyed objects), `hreflang` and
  `x-default` alternates on every page and in `sitemap.xml`, `<html lang>`, the language menu and links (plain links,
  so a language change loads a new document), a beta note on machine translations (`BETA_LANGUAGES`), the 404 as
  `app/global-not-found.tsx` (Next.js experimental `globalNotFound`, needed with several root layouts). The i18n CI
  check has a set `site` (also in the site's `lint`). The hosting country is a code (`hostingCountry: 'IN'`) named by
  `Intl.DisplayNames` in each language; the tagline moved from `site.config.ts` into the catalogue. (2) API: invoice
  and credit-note PDFs embed Noto Sans and Noto Sans Devanagari (`apps/api/assets/fonts`, SIL OFL 1.1, shipped by
  `files` of the package and `pnpm deploy`); `billing/pdf-fonts.ts` cuts each text into script runs and writes them
  on the Latin baseline. (3) Operator Languages page: unchanged; `PATCH /v1/operator/languages/{hi|es|fr|de}` switches
  any of them on as beta (covered by `languages.e2e.test.ts`).
- **Decisions:** (a) the site keeps its own rupee prices (`PRICES_INR`) in every language: it does not read the
  operator's price list, so no currency logic was added (a later step can read the public price list at build time);
  (b) the help guides stay English only (plan 2.1: translated after the app), their pages have no other `hreflang`,
  and a language switch from a guide leads to that language's guide list; (c) plan names Free, Starter, Pro and
  Enterprise are not translated; (d) the PDF's text layer is in glyph order, so copying Hindi out of a PDF reorders the
  left vowel sign (ि) and the reph (र्); the printed page is correct.
- **Devanagari shaping in pdfkit:** pdfkit 0.20.2 lays text out with fontkit 2.0.4, whose Indic shaper handles
  Devanagari. Checked by rendering the same lines (invoice texts plus a conjunct test line: कि र्क र्व र्मि क्ष त्र ज्ञ
  श्र द्ध द्व ह्म ट्ट ड्ड स्त्र न्त्र) with pdfkit and with Chrome (HarfBuzz) in the same font and comparing the bitmaps
  side by side: the same glyphs and positions. So Hindi invoices use the full Hindi template, not the English one.
  Arabic is not built: it needs Noto Sans Arabic and bidi reordering of the runs (fontkit joins Arabic letters but
  nothing reorders right-to-left runs in pdfkit).
- **Security review:** the site stays static (no runtime, no new request to the API); translations are plain text
  rendered by React (escaped), a sentence with a link uses placeholders replaced by elements, never HTML from the
  catalogue. The fonts are data files under an open licence; no new npm package. gitleaks clean.
- **Tests:** site unit `site-languages.test.tsx` (every page in every language renders its own heading with no left
  placeholder or key, canonical and `hreflang` per page and language, `<html lang>`, the language menu, the beta note,
  the draft banners, the sitemap's alternates, language paths, plurals, number formats), `pricing-table.test.tsx` (+1,
  German), `config.test.ts` updated; site Playwright (+19: each language's home and pricing with axe, the language menu,
  phone width for 14 pages); API unit `invoice-pdf-fonts.test.ts` (7: a Hindi invoice embeds both Noto fonts and no
  standard font, its Devanagari words, Latin names and amounts extract as text, an English invoice and a German credit
  note with umlauts, script runs, `?` for missing glyphs); `node scripts/ci/i18n-check.mjs`: site hi, es, fr, de 0
  problems. Screenshots of the home and pricing pages in each language and page 1 of a Hindi invoice reviewed.

### B.103 Payments security review fixes and the GST rule of a payment - 2026-12-15 (unreleased, in 0.8.1)

- **Source:** independent payments security review 2026-12-15 (ED-85, ED-88 code at `bfb1cb4d`), its proof-of-concept
  e2e scenarios turned into regression tests; the founder's GST decision of the same day. Migration **0840**
  (expand-only: `plan_subscription.claimed_at`, `billing_payment.earlier_orders` and `payer_international`,
  `payment_mandate.international`). Contract additive: `subscription.renewal_debit`, `429` on the public payment URLs.
  Every new regression test below FAILED on the code before the fix (17 e2e tests: 13 in the new suite, 4 Razorpay)
  and passes after; the one exception is noted.
- **1 CRITICAL - a refunded, abandoned paid checkout still created a paid organisation.** `confirm()` returned the
  subscription of any `paid` payment, so after the sweep of unfinished sign-ups had abandoned and refunded a paid
  in-app creation (or public sign-up), sending the old `checkout_id` created an organisation on Pro forever. **Fix:**
  `confirm()` and the hosted return refuse a paid payment whose creation is abandoned or refunded
  (`payment-verification-failed`, security log reason `abandoned`); the creation CLAIMS the subscription before
  anything is created (`claimForCreation`: one UPDATE, only without an organisation, not abandoned, nothing refunded,
  not claimed in the last hour) and the sweep skips claimed rows, so the two exclude each other; a failed creation
  releases the claim; `attach()` requires `abandoned_at is null` and fails the creation's transaction when no row is
  updated. A public sign-up link extended past the sweep (resend, reopen) is harmless: the claim refuses the old
  payment, a new checkout pays again. **Tests:** `payments-review.e2e.test.ts` "1: an in-app paid creation ..." (the
  PoC: 201 with Pro before, 400 after, no plan row, security log), "1: the public sign-up ..." (the same through
  `POST /v1/signup/checkout`; the link then still works for a new paid sign-up), "1: the claim and the sweep exclude
  each other; attach refuses an abandoned subscription".
- **2 MEDIUM - unsigned PayU webhook bodies were stored without limit.** **Fix:** an unsigned notice (`signed:
  false`) is answered `200` and never written, except a PayU refund notice naming a refund we issued (our `atr...`
  reference), which is noted once against that refund's payment and changes nothing; the public
  `/v1/billing/webhooks/*` and `/v1/billing/checkout-return/*` (and the deprecated Razorpay URL) are limited per address
  through the shared throttle table: `BILLING_PUBLIC_MAX_PER_IP` (3,000) requests in `AUTH_THROTTLE_WINDOW_MINUTES`
  (15), `429` with `Retry-After` (more than three a second all day: never a real provider). **Tests:** "2: unsigned PayU
  bodies ..." (5 bodies, 0 rows; 30 rows before), "2: the public billing routes are limited per address"; unit
  `payu.test.ts` (unsigned marked, our reference picked up).
- **3 LOW - cancel inside the debit window still charged.** **Fix:** Cancel subscription marks a renewal debit already
  asked for in the same transaction, then stops it at the provider where it can (`cancelCharge`: Cashfree
  `payments/{id}/manage CANCEL`, PayU before our `si_transaction`, the fake) and marks it cancelled; where it cannot
  (Razorpay's recurring payment exists at once) the debit completes but never starts a new period: it is recorded,
  invoiced and refunded in full with a credit note (`RefundService.refundAutomatically`, in the console's payments).
  The plan page says which (`subscription.renewal_debit`: `stopped`, `refund_when_debited`, `refunded`), and the
  cancel dialog says it before. Refunding was chosen over keeping the money for one more period: the customer
  cancelled and was told "nothing more is charged". **Tests:** "3: cancel ... stops a debit ...", "3: a debit that can
  no longer be stopped is refunded ...", Razorpay "review 3: ... the debit Razorpay cannot stop is refunded with a
  credit note"; web `plan-screen.test.tsx` (the dialog and the text).
- **4 LOW - a payment through the first provider was lost after a switch.** **Fix:** every order we replace (approval
  through another provider, the renewal job moving it back, a checkout opened again, a new charge) is kept in
  `billing_payment.earlier_orders`; the webhook matches an earlier order too and records the payment as made there
  (its current order joins the list); the same payment paid a second time through another order is refunded in full
  through the provider that took it (`outcome: refunded`, operator audit `payment_refunded` with `cause: paid_twice`).
  **Test:** "4: the order of a superseded attempt is still matched; a second payment of the same renewal is refunded".
- **5 LOW - a late `token.confirmed` revived a cancelled mandate.** **Fix:** a mandate event is checked against the
  provider where the adapter can ask (`fetchMandate`: Razorpay's token), and a cancelled mandate never becomes active
  again from a webhook (`mandate_stays_cancelled`). **Test:** Razorpay "review 5: a late token.confirmed never revives a
  cancelled mandate" (fails before: the mandate became active). The fake-provider variant "5: ..." also passes before
  (the fake did not map `mandate.confirmed`); it guards the rule now that it does.
- **6 LOW - a Cashfree/PayU mode change needed no authenticator code.** **Fix:** a change of `mode` is a key change:
  the code is asked, the last connection test is reset, the provider is disabled until tested and enabled again;
  audited with the mode and status before and after. **Test:** "6: changing a provider's mode ...".
- **7 LOW - unpaid checkouts never expired.** **Fix:** an unpaid first checkout expires after
  `BILLING_CHECKOUT_EXPIRY_HOURS` (24): the hourly renewals job marks it (`cancelled`, `checkout expired`, the
  subscription `abandoned`) and stops it at the provider where it can (Cashfree: the subscription is cancelled; its
  `subscription_expiry_time` stays the mandate's lifetime, since it is not a checkout expiry); a payment arriving later
  (webhook, return, confirm, also before the job ran) is recorded and refunded in full, activates nothing, and the
  confirmation is refused. **Test:** "7: an unpaid checkout expires ...".
- **8 LOW - Razorpay `refunded` and `authorized` counted as paid.** **Fix:** paid only when `captured` (our orders
  capture automatically, so `authorized` is pending until the capture or Razorpay's automatic refund); `refunded`
  before confirmation is failed. **Tests:** Razorpay "review 8: ..." (e2e), unit `razorpay.test.ts`.
- **9 INFO.** A "paid" report without an amount (or the provider's payment id) is a verification failure
  (`amount_mismatch` / `unverified`); provider error messages never reach customers (`providerProblem` answers a
  generic text and logs the provider's message for the operators; a renewal charge that threw mails a generic reason).
  Operator-facing refund errors keep the provider's message. **Tests:** "9: a "paid" report without an amount ...",
  unit `engine.test.ts`.
- **GST (founder decision 2026-12-15; the review's finding "billing country outside India removes GST").** The typed
  billing country no longer decides an export. A payment is an export only when the provider reports the payer's card
  or account as issued outside India (Razorpay `international`, Cashfree `card_country`, PayU `cardCategory`;
  nothing reported: domestic), or when it is not in INR (India's providers take other currencies from foreign cards
  only). An Indian card or UPI always pays GST: CGST + SGST when the billing details' GST state is the supplier's,
  else IGST (a billing address outside India has no GST state: IGST, place of supply India). The tax must be known
  before the charge and none of the three providers says the card's country before the payment, so a first payment
  in INR is charged as domestic; when the verified payment shows a foreign card, its invoice is issued as an export of
  the whole amount charged and the GST part is refunded at once with a credit note (net: the price without GST).
  Renewals follow the card of the mandate recorded at the first payment. **Tests:** "GST: a typed US billing country
  with an Indian card pays GST (IGST)" (the PoC 3: tax 0 before), "GST: a foreign card is an export ..." (with the
  renewal), Razorpay "review GST: ...", unit `engine.test.ts` (`supplyForPayment`), `cashfree.test.ts`; the payments
  suite's expectations of the old rule were updated (an `XU` billing address now pays IGST).
- **Security review:** the claim is a single conditional UPDATE (no read-then-write gap); unsigned input is never
  stored or acted on; automatic refunds go through the same idempotent path as an operator's (one key per cause and
  payment) and are in the operator audit log; nothing in the new fields is secret; gitleaks clean.
- **Open:** none of the review's findings; a non-INR payment that a provider reported domestic would be invoiced as
  charged (no GST collected): India's providers do not take one; logged for the founder if a provider ever does.

### B.104 Intermittent API e2e failures (Idempotency-Key, refund, TOTP replay): causes and fixes - 2026-12-15 (unreleased, in 0.8.1)

- **Scope:** three e2e tests that each failed once and passed on a rerun (several full runs by different agents, and
  CI), and two timing tests that failed once each in the repetitions. Each was reproduced or its window measured on
  an own stack (Postgres 18, PgBouncer 1.26.1 with the repo's config, compose project `atflaky`), the cause found,
  and the test fixed. **No product defect**: all five were in the tests.
- **1. Idempotency-Key concurrency (`api-conventions.e2e.test.ts`).** The app ran with a 500 ms lock wait
  (`IDEMPOTENCY_LOCK_TIMEOUT_MS`) so that the "a duplicate that outlives the wait gets 409" test (a 1.5 s handler)
  could outlive it. The same app ran "concurrent duplicates", whose seven duplicates wait on the first request's
  claim for its whole run, and must not reach that 500 ms. Measured with `log_lock_waits` over 100 repetitions: waits
  of 183 ms (median) to 230 ms on a 28-core workstation, the eight requests taking up to 550 ms: almost half the
  margin used without a loaded runner. The failure itself did not come back here (150 repetitions in one process,
  during a full-suite run; 60 of the 409 test): a 4-vCPU CI runner with four test files, Postgres and PgBouncer on it
  is where the rest of the margin can go (409 instead of 201). The 409 test had a second window: a 200 ms sleep "to
  let the first claim the key", after which the duplicate could still claim it first. **Fix:** the
  409 test holds the first request with a gate (`holdGate()` in `test/support/demo-module.ts`: the handler marks
  the gate entered, so the key is claimed, and waits until the test releases it), so it no longer needs a short lock
  wait nor a sleep, and the suite runs with the production lock wait (3 s).
- **2. Payments refund (`payments.e2e.test.ts`, "a refund's state follows the provider").** Found by running the
  billing files repeatedly: the refund test routed its checkouts by the test country **XR**, and so did the Razorpay
  suite. When both ran at once the first matching rule was Razorpay's, the refund test's checkout went to Razorpay
  with the payments suite's settings and failed (502 "Authentication failed"). The same runs showed three more
  collisions on the one routing table the suites share: (a) rules added as `max(position) + 1` by two suites at once
  took the same position (`payment_route_position_key`, a suite's `beforeAll` failed; PayU's suite retried around
  it); (b) the routing test reads the whole list, PUTs it with its own rules in front and later PUTs the read list
  back: a rule another suite added or removed in between was lost or brought back; (c) the Cashfree, PayU and Razorpay
  suites deleted their rule before disabling their provider, and with no rule at all every enabled provider is
  offered, so another suite's checkout could go to it. **Fix:** `test/billing/support.ts` lists every routing country
  of the suites once (`ROUTING_COUNTRY`, checked unique when loaded; the refund test now uses XS), adds rules
  (`addRoute`) and retires a suite's provider (`retireProvider`: disabled first, then its rules) under one advisory
  lock, and the routing test holds that lock (`withRoutingLock`) from its read to its restore, disabling its provider
  before it restores the list. The PayU retry is gone.
- **3. TOTP replay (`auth/auth-security.e2e.test.ts`, "rejects a replayed or wrong TOTP code...", expected 401, got
  200).** The test called `codeAt(secret, 1)` again for "the same code" on a fresh challenge. When a 30 s step
  boundary passed after the accepted code, that call returned the NEXT step's code: a code never used, which the
  server rightly accepted. Shown both ways by forcing a boundary before the second request: the recomputed code got
  200, the very code used got 401. It does not use `awayFromStepEnd()`, and needs no wait: **fix:** the test computes
  the code once and replays that string (and checks the 401 is `mfa-invalid-code`). **Not a security bug:**
  `MfaService.verifyTotp` matches a code to the step it was made for (`matchTotp`, the previous, current and next
  step) and accepts it only when that step is after the factor's `last_used_step`, claimed atomically
  (`updateMany ... where last_used_step < step`); a replayed code keeps its step at any later time. New unit test in
  `src/auth/totp.test.ts`: a code checked one and two steps later still maps to its own step.
- **4. Found on the way (`auth/auth-security.e2e.test.ts`, "password reset requests answer the same for known and
  unknown emails, in similar time", 459 ms apart against at most 250, once in 30 runs).** One pair of requests: the
  route's first request (cold) against one that ran beside the first one's background work (the reset mail is issued
  after the answer). **Fix:** a warm-up request, the background work drained after each request, and the medians of
  three pairs compared (the throttle allows three per email). The answer path is the same for both by construction
  (the throttle and the lookup, the tokens issued in the background).
- **5. Also found on the way (same file, "spends the same time on an unknown email as on a wrong password", ratio
  2.34 against at most 2.0, once in 30 pooled runs).** The test compared the median of ten unknown-email sign-ins
  with the median of ten known ones, unpaired, so load that came and went during the twenty requests could land on
  more of one side. **Fix:** the ratio of each back-to-back pair, then the median of the ten ratios (same band,
  0.5-2.0); the samples are printed when it fails.
- **Verification:** before the fixes the billing directory alone failed 3 of 9 runs without other load (the Cashfree
  suite's `beforeAll`, the refund test's 502, the Razorpay suite). After: `api-conventions`, `auth-security`
  and the five routing billing files (145 tests), 30 runs in a row DIRECT: 30/30 green; 30 THROUGH PgBouncer: the
  billing and conventions files 30/30, one run failing in item 5, fixed afterwards; then `auth-security` and
  `api-conventions` in their final form (85 tests) 30/30 direct and 30/30 pooled with 16 CPU-burning threads
  alongside. Full API e2e suite as CI runs it, on a fresh database (migrate twice, schema lint): direct 122 files,
  1352/1352; pooled 122 files, 1352/1352; `assert-no-skips` clean. `pnpm turbo run lint typecheck test build
  --concurrency=2` and `pnpm format:check` green; gitleaks clean on a `git archive HEAD` export.
- **Seen, not changed:** the audit retention purge (`purgeExpiredAuditEntries`) visits every organisation of the
  database, so its two e2e tests (`audit-log`, `plan-limits`) slow down as a database collects organisations: on a
  workstation database with about 2,800 of them from repeated runs, under load, they passed their 60 s and 30 s
  limits; on a fresh database (as in CI) they pass well inside.

### B.105 The website shows the prices the app charges, in the visitor's currency - 2026-12-15 (unreleased, in 0.8.1)

- **Found by the founder:** the web app charged ₹3,491 a month for Starter (the console's price list, ED-88) while the
  public website said ₹3,499 (its own `PRICES_INR`, plan decision 34). The website never read the price list.
- **Scope:** (1) API: `GET /v1/public/prices` (`billing/public-prices.controller.ts`, tag Billing, `getPublicPrices`,
  public, read-only, no private data): every priced currency (INR first) with Starter and Pro, monthly and yearly, in
  minor units before tax, `tax` `gst` (INR) or `local`, and the currency of `?country=` (default
  `BILLING_DEFAULT_COUNTRY`) by `resolveCurrency` over the same rows and exceptions as a checkout (`PriceList.rows()`,
  `exceptions()`; nothing duplicated, the INR fallback included). `Cache-Control: public, max-age=300` and a weak
  ETag over the answer (`If-None-Match`: `304`, documented); `Vary: Origin` and `Access-Control-Allow-Origin` only for
  the origins of the new setting `SITE_URL` (comma list, default `http://localhost:3005`, the site's dev server); a
  per-address limit through the shared throttle table (`BILLING_PUBLIC_MAX_PER_IP`, its own bucket
  `public-prices:ip:`). Contract: `[PUBLIC-PRICES]` block of gen.mjs, 369 operations; registered as public in the role
  matrix, the route and scope replay registries; the web does not call it (no UI action). (2) Website: `apiUrl`
  (`NEXT_PUBLIC_SITE_API_URL`, default the app's URL where the edge serves `/v1`); `src/lib/live-prices.ts` (the
  country from `navigator.languages`, the fetch with a 5-second timeout and a shape check, the choice of currency, the
  stored choice in `localStorage` behind try/catch, `Intl` formatting in the page language) and
  `src/components/live-prices.tsx` (`<LivePrices>` context, `PlanPrice`, `TaxNote`, `CurrencySwitcher`) on the
  pricing page and the home page's plans. The static HTML carries the `PRICES_INR` fallback, swapped in place when the
  answer arrives (same elements, the switcher always present: disabled with one currency), so a price is never empty
  and nothing moves. New texts (`prices.*`, `pricing.taxNoteLocal`) and changed ones (per-period words without
  "+ GST", the pricing lead and meta description, the FAQ on tax) in en, hi, es, fr and de (आप, usted, vous with
  non-breaking spaces, Sie).
- **Decisions:** (a) the visitor's country is the region of the browser language, sent to the API, which applies the
  checkout's rule; no IP geolocation (no third party, no personal data); (b) the visitor may switch to any priced
  currency (shown only, the checkout still charges the billing country's currency); (c) "+ GST" only after INR prices;
  other currencies say "Prices before tax; local taxes are added at checkout" (no promise about the Merchant of
  Record); (d) no build-time fetch: the fallback stays the reviewed `PRICES_INR` and the live list is at most 5
  minutes old; (e) the site's edge has no Content-Security-Policy with `connect-src` today (neither the web app's
  `EDGE_CSP` nor the Caddyfile copy in ADR 0002 restricts connections), so nothing blocks the call; a future policy
  for the site must allow `apiUrl` (said in `site.config.ts`); (f) the legal draft of the terms still says "Indian
  rupees, plus GST": left for the lawyer (international terms are step 5).
- **Security review:** the answer holds only the supplier's list prices and the currency rules' outcome for the asked
  country (no organisation data, no provider details); the query is validated (two letters, else `400`); CORS is an
  allow-list (no wildcard, no credentials); the browser call sends no cookies (`credentials: 'omit'`); the answer is
  shape-checked before use and rendered as text by React; per-address limiting protects the identity pool from a
  flood (each answer is two small selects). gitleaks clean.
- **Tests:** API unit `public-prices.test.ts` (3: the list, INR first with GST, nulls; the country's currency by the
  default, the exception and the INR fallback; `SITE_URL` origins); API e2e `public-prices.e2e.test.ts` (5, direct and
  through PgBouncer: the prices equal the operator's rows, the currency of an exception country and of an unpriced one
  equals `PriceList.forCountry`, `400` on a bad country, cache headers, ETag and `304`, CORS for the site's origins
  only, the limit with `Retry-After` and the CORS header on the `429`); site unit `live-prices.test.ts` (6) and
  `pricing-table.test.tsx` (7: fallback while the API is down, the swap to the console's ₹3,491, the country's
  currency without GST, the switcher remembered, a remembered choice, no storage, German); site Playwright
  `prices.spec.ts` (6, mocked API: INR + GST with axe, the switcher kept after a reload and followed by the home page,
  API down and `429` keep the fallback, German euros with axe, dollars at phone width); `site.spec.ts` blocks the API
  so its fallback checks stay deterministic. Screenshots of the pricing page in INR (en), EUR (de) and USD (en-US)
  reviewed.

### B.106 Right-to-left groundwork for Arabic: web, website, phone and invoice PDFs - 2026-12-15 (unreleased, in 0.8.2)

- **Scope:** step 3 of plan decision 37, before the Arabic translation (no Arabic texts are added; no language is
  offered that was not before). (1) **Web app:** 230 physical Tailwind utilities rewritten to logical ones across 65
  files (`pl-`/`pr-` 101, `text-left`/`text-right` 69, `left-`/`right-` 31, `ml-`/`mr-` 22, `border-`/`rounded-`
  sides 7) plus one style object (`paddingInlineStart` of the location tree); the centring of dialogs and the command
  palette (`left-1/2 -translate-x-1/2`) is the same both ways and marked `rtl-ignore`. Radix's `DirectionProvider`
  (`@radix-ui/react-direction` 1.2.0, already in the lockfile through Radix, now a direct dependency) in
  `SessionI18n`; the icon rail's tooltips open towards the page (`useDirection`); the toasts' swipe follows
  `<html dir>` (`useDocumentDirection`); `DrawerContent side` is `start`/`end`; the slide-in keyframes are
  `at-slide-in-start`/`-end`, signed by `--at-inline-sign`; one CSS rule mirrors 26 directional Lucide icons by class;
  a rotating disclosure chevron gets `rtl:-rotate-90`; codes, `mailto:`/`tel:` links and e-mail, phone, URL and numeric
  inputs stay left to right (isolated, aligned to the start side); the activity chart's SVG is pinned `direction="ltr"`
  (time axis left to right, decision in translations.md). The translator isolates text values of a sentence in a
  right-to-left language (U+2068/U+2069), as the phone does. The operator console's navigation now wraps on a phone
  (it ran off the page in both directions). (2) **Website:** 8 utilities and 4 CSS properties made logical; `<html
  dir>` from `languageDirection()` (`RTL_LANGUAGES = ['ar']`, kept equal to the product's languages by a test).
  (3) **Phone:** `src/i18n/direction.ts` (`allowRTL`/`forceRTL` and one `reloadAppAsync` of `expo`, a 10-minute loop
  guard in the secure store), 46 style keys made logical (12 scan-frame keys over the camera kept physical with
  `rtl-ignore`), mirrored directional Feather icons in `Icon`, `ltrIsolate()` for e-mails and the server address, the
  tab bar mirrors as a row; `scripts/check-rtl.mjs` in its lint. (4) **Invoice PDFs:** Noto Sans Arabic 2.013 (OFL),
  run class `arab`, bidi reordering with `bidi-js` 1.1.0 (published 2026-09-06, its one dependency already locked; no
  `minimumReleaseAgeExclude`), a mirrored page for a right-to-left document; the left-to-right path unchanged (36
  en/hi/de/fr/es documents byte-for-byte identical before and after). (5) **CI:** `scripts/ci/rtl-check.mjs` (CI step
  "Layouts use logical directions", and the web's and the site's `lint`), with `--fix`.
- **What deliberately does not mirror:** numbers and dates (written left to right in Arabic too), asset tags and other
  codes, e-mail addresses, phone numbers, web addresses, numeric fields, the charts' time axis (oldest on the left in
  every language: the same picture in a report, a screenshot or print; the readout and data table mirror), the
  circular dashboard gauges (like a clock), checks, clocks, the camera, search, scan and QR shapes, media icons, the
  logo, the camera picture and the scan frame over it, centred overlays.
- **Verification:** mock Playwright `rtl.spec.ts` (5 tests: `ar` offered in the mock only with the English catalogue as
  stand-in; dashboard and assets list with the sidebar and the first column on the right, an asset page and the
  check-out dialog with its close button on the left, Settings > Organisation, Plan and billing, the sign-in page and
  the operator console, each with axe and `lang="ar" dir="rtl"`); 16 screenshots (8 screens at 1280 and 375 wide,
  light) reviewed by eye: everything mirrored; found and fixed on review: comma-separated day lists in numeric fields
  read backwards (numeric inputs now left to right), the operator navigation running off a phone screen. Known stand-in
  artefacts, not bugs: an English sentence in a right-to-left paragraph puts its final full stop on the left and moves
  a trailing number ("days late 43"); Arabic text resolves these. The whole mock suite passes, the existing specs unchanged left to
  right (1,249 tests, 8.3 min, 4 workers). Unit: web `rtl-check.test.ts` (4) and the translator's isolation (1); site (2: the same
  right-to-left languages as the product, `<html dir="rtl">`); phone 14 (direction sync: reload once, no reload when
  matching, back to left to right, no loop, one retry after 10 minutes, concurrent syncs, failing store, pseudo
  right-to-left catalogue; icons; the check on its fixture); API 5 (Arabic runs and fallbacks, visual order of
  `المبلغ: ₹3,499.00 (AT/2026-27/42)` and what pdfkit receives, Arabic in an English line with Arabic-Indic digits, a
  mirrored right-to-left invoice with no `?`, an English invoice with an Arabic customer). PDF: a sample Arabic invoice
  rendered to PNG (pdf.js) next to Chrome rendering the same lines in the same font with `dir=rtl`: the same word order
  (colons, the Arabic comma, brackets around Latin and Arabic, invoice number, GSTIN, e-mail, dates, the wrapped
  description), the same joining and lam-alef ligatures; only line spacing differs. Totals: API 1144, web 1583, site
  172, mobile 516, schemas 56, ui-tokens 22, api-client 16.
- **Limits and follow-ups:** the phone's reload and mirrored screens are only covered by jest (fake `I18nManager`):
  try them on a real Android and iPhone before Arabic is switched on; text copied out of an Arabic PDF is in glyph
  order; `CGST بنسبة 9%` shows `%9` (as in Chrome), so the translation should write `٪`; native `date` inputs follow
  the browser.

### B.107 What the translators found after 0.8.1: amounts with a decimal comma, English in notifications, texts that cannot be translated - 2026-12-15 (unreleased, in 0.8.2)

- **Found by:** the Hindi, Spanish, French and German translators reviewing the 0.8.1 drafts: one real bug and a list
  of English texts that could not be translated well.
- **The bug (high):** `parseMoney` (web) deleted every comma, so "289,00" typed by a German user was saved as 28,900;
  the asset form's `toMinorUnits` turned only the first comma into a dot (`1,234.50` was refused) and assumed two
  decimals; the refund dialog and the storage override had their own dot-only parsers. **Fix:**
  `apps/web/src/lib/number-input.ts` (`readNumber`, `parseDecimal`, `numberInputValue`, `numberExample`,
  `numberProblemText`) reads a typed number in the person's `effective_locale`: the separators from
  `Intl.NumberFormat(locale).formatToParts(12345.6)` (every kind of space normalised; a de-CH apostrophe read as a
  space), Indian (`12,34,567`) or western groups (validated: 3-digit groups, or 2-digit then a last 3), the locale's
  decimal separator, a plain dot as the decimal where it cannot be a group (not exactly three digits after it), a
  single separator with three digits after it as the locale says (`1.234` = 1234 in de-DE, three decimals in en-US),
  and **refused rather than guessed**: both separators against the locale (`1,234.50` in de-DE, `1.234,5` in en-US), a
  comma decimal in en-US (`289,00`), a dot with three digits in fr-FR (neither its group nor its decimal), more
  decimals than the currency has; integers of the smallest unit (no floating point); native digits read as ASCII. The
  messages say why with an example in the locale (`numberInput.*`: "This can be read in two ways. Write it like
  1.234,50.", "Amounts in JPY have no decimals."). `lib/money.ts`: `parseMoney(input, currency, locale)` (the locale is
  required, so the compiler found every caller), `moneyReading`, `moneyErrorText`, `moneyExample`,
  `moneyInputValue(money, locale)` (edited amounts without grouping: "1250,50"). Routed through it: the asset form's
  purchase cost and residual value, the licence cost, received stock's cost, the three repair dialogs, the operator's
  price list, refund amount and storage override (GB, two decimals), a model's residual percent, custom number fields
  (`toRaw` / `toApiValue` / `validateRaw` take the locale; negative numbers allowed there; the input is now a text
  field with `inputMode="decimal"`, because `type="number"` follows the browser's language) and the field builder's
  minimum and maximum. Placeholders show `moneyExample` (no more fixed `0.00`); the six fallback texts with an English
  example ("Enter an amount such as 64.00.") are removed in every language. The phone parses one amount, the repair
  cost: `apps/mobile/src/lib/amount.ts` with the same rules (a `format()` fallback where Hermes lacks
  `formatToParts`), its messages in `repairs.validation.*`, the placeholder in the locale.
- **English in notifications:** `notifications/subscriptions.ts` filled `{when}`, `{seats}`, `{due}`, `{detail}`,
  `{escalation}`, `{months_text}` with English phrases built in code. It now passes raw values (`days_left`,
  `seats_used`, `seats_total`, `due_on`, `quantity`, `minimum`, `days_overdue`, `months`) and `templates.ts` writes the
  phrases per recipient from new catalogue keys with plural forms (`notification.when.*`,
  `notification.license.expiring.seats_*`, `notification.*.low_stock.detail_*`, `notification.asset.checked_out.due`,
  `notification.loan.overdue.escalation.*`, `notification.plan.audit_retention_reduced.months_*`), numbers and days in
  the recipient's regional format; a string passed by an older caller is kept. The MFA mail's `{when}` (an English
  fragment glued onto "account") is now `auth.mfa-enabled.intro.at` with `{occurredAt}`, or `intro` without a time.
- **Texts:** whole sentences instead of pieces glued in code (dashboard holder and stock level, the palette's theme
  entries, the Plan page's audit log line, the stock form's link sentence `{link}`, the operator price field label,
  the phone's `auth.signIn.toServer` "Signing in to {server}" and `stocktakes.queue.startUnnamed`); plural forms where
  a count was given (`locations.archiveInUse*`, `loanerPools.inherited_*`, `webhooks.log.kept_*`,
  `plan.retention.kept_*`, the phone's stocktake results, decisions, waiting and lost texts, `starting_one` with
  `{count}`); values instead of numbers in texts (`{rate}` GST, `{limit}` auto-debit, `{count}` webhook months,
  `{max}` GB, `{example}` amounts; the GST rate, the INR auto-debit limit and the webhook retention are shared defaults
  in `packages/schemas/src/server-defaults.ts` that the API's settings default to); India-only billing hints shown only
  for India; sizes through `Intl` units (`lib/bytes.ts`); "email" as the one spelling (web, phone, API catalogues,
  guides, the screenshot tool's selectors); the duplicate "View saved" / "View renamed"; straight apostrophes;
  `{amount}` in `plan.invoices.igst`; the unused `stocktakes.items.marked` removed. Every change in all four
  translations, following each glossary; the phone's unexpected-asset sheet shows the due date with `dayText`.
- **Verification:** on the branch merged with main (the right-to-left groundwork, B.106): `node scripts/ci/i18n-check.mjs`
  0 problems in every set (web, api-mail, api-notifications, api-invoices, site), the phone's `check-i18n` (1,186
  English texts) and `check-rtl` clean, `rtl-check` 495 files clean; `pnpm turbo run lint typecheck test build` 28/28
  tasks: API 1152 unit tests, web 1620, site 172, mobile 526, schemas 56, ui-tokens 22, api-client 16. New tests: web
  `number-input.test.ts` (separators of six locales, 24 readings across en-US, en-IN, hi-IN, de-DE, es-ES, fr-FR,
  negative numbers, field and example texts), `money.test.ts` (per locale, the "289,00" regression, the messages),
  the asset form's cost, residual value and number fields in de-DE, custom fields in de-DE, the refund amount in
  en-IN and de-DE; phone `amount.test.ts` (8) and repair cases in de-DE, fr-FR and en-IN; API notifications in en,
  de, hi and es with plurals and number formats (7) and the MFA mail with and without a time (1). API e2e on an own
  stack (Postgres 18, PgBouncer, Mailpit, MinIO, ClamAV): direct 1375/1375 and through PgBouncer 1375/1375,
  `assert-no-skips` 0 skipped, its own pg-boss schema. Mock Playwright, the whole suite: 1,249 passed (7.8 min).
  `pnpm format:check` clean; the API client is up to date with the contract (no contract text changed); gitleaks on a
  clean `git archive HEAD` export: no leaks.
- **Limits and follow-ups:** the operator can override the GST rate, the auto-debit limit and the webhook retention
  by environment; the texts show the shared defaults (the Cloud's values), so an override needs the value in the API's
  answers. Notification bodies still say "day(s)", "label(s)", "item(s)"; the support session's level, `ends_at` and
  a few fallbacks in `subscriptions.ts` and the API's `sizeText` are still English; `plan.retention.pending`,
  `plan.offer.auditRetention` and `operatorPlan.usage` insert the `plan.months` text as a value; `uiErrorText`'s plan
  sizes format in English. The new translations are drafts for the native review like the rest.

### B.108 Arabic as a beta draft everywhere, and the last English leftovers of B.107 - 2026-12-15 (unreleased, in 0.8.2)

- **Scope:** step 3 of plan decision 37, part 2 (after the right-to-left groundwork of B.106). (1) **English leftovers
  of B.107**, fixed in English and in Hindi, Spanish, French and German: notification titles and bodies with a number
  have plural forms picked by the named variable (`PLURAL_BY` of `notifications/templates.ts`: labels ready, days
  overdue, items still checked out, export rows, data export days, failed webhook attempts, the digest's title and
  "...and N more"); the support session's `{level}` and `{ends_at}` (`access` and `ends_at_iso` raw, written per
  recipient: "read-only" / "changes allowed", the day and time in UTC in the recipient's format); the data export's
  `{size}` and the storage notice's `{used}` / `{limit}` from raw bytes (`fileSizeText` decimal like the web's files
  screens, "150 kB"; `storageText` binary like the plan pages), replacing the API's English `sizeText`; the English
  fallbacks of `subscriptions.ts` ("unknown", "a file", "a virus", "your organisation", "an unexpected error.", "the end
  of the grace period", "the end of the notice period") are catalogue texts (`notification.fallback.*`) filled only when
  the value is missing; a missing plan name is left out (the sentence reads "the plan"). Web: `plan.retention.pending`,
  `plan.offer.auditRetention`, `plan.warnings.audit_retention_reducing`, `operatorPlan.usage`, `usageUnlimited`,
  `usagePending` and `retentionMonthsHint` are whole sentences with plural forms (`plan.months` removed in every
  language); `uiErrorText`'s plan refusals write the size and the limit in the reader's format (`t` carries its
  `locale` since 0.8.2, so the 86 callers are unchanged); `dashboard.stockPanel.inStock` has plural forms. (2)
  **Arabic** (glossary [translations/glossary-ar.md](translations/glossary-ar.md), 115 entries with conventions, the six plural forms and
  points for the reviewer): Modern Standard Arabic, masculine singular address, verbal-noun buttons, `٪`, Western
  digits, Latin product, plan, tax and file-format names. Files and texts: web `locales/ar.json` 6,465 (5,817 English
  keys; 162 plural texts in six forms), e-mails 108, notifications 135 (79 English keys, 14 plural texts), invoices 27,
  phone `messages/ar.ts` 1,338 (1,186; 38 plural texts) with `ar.test.ts`, the phone's iOS texts `locales/ar.json` (one `locales` and one `infoPlist` key in
  `app.json`, checked with a JSON parser and a key count), website `locales/ar.json` 403 (399). Registered: the three
  API catalogue maps, `languages.ts` of the phone (`available: true`, `catalogue: ar`, `dir: 'rtl'`), the website's
  `SITE_LANGUAGES`, `LANGUAGE_NAMES`, `CATALOGUES`, `OG_LOCALES`, `BETA_LANGUAGES` and `NUMBER_LOCALES` (`ar-AE`:
  Western digits). Translated by 13 parallel drafts over chunks of the English sources, each validated with the
  repository's checks plus no Latin `%` after a number and no Arabic-Indic digits; one term for the phone's "Me" tab
  everywhere (`حسابي`).
- **Looked at** (24 PNGs: the dashboard, the assets list, an asset page, the check-out dialog, Settings >
  Organisation, Account > Preferences, Plan and billing, sign-in and the operator console at 1280 and 375 wide, light,
  from the mock Playwright `rtl.spec.ts` now in the real Arabic catalogue; the website's home and pricing in Arabic at
  1280 and 375; an Arabic invoice rendered with pdf.js), and **fixed**: (a) a cut-off English value in an Arabic row lost
  its beginning ("…king station", "…ary > Main building > Storage"): `:where([dir='rtl'] .truncate)` gets
  `unicode-bidi: plaintext` and stays right-aligned (zero specificity, so `text-center`/`text-end` still win); checked in
  Chromium first, then on the dashboard; (b) amounts in US dollars read "$US 289.00" (`Intl`'s Arabic pattern writes
  `289.00 US$` and the bidi algorithm moved the `$`): `formatCurrencyText` (packages/schemas) isolates a currency symbol
  with letters left to right for a right-to-left locale, used by the translator's `formatCurrency` and `formatPrice`;
  `currencyText` on the website; (c) on the invoice an English address line put its house number at the end ("Park
  Street, Kolkata 700016 1"): `paragraphDirection` keeps a line without Arabic letters left to right, still aligned
  right; (d) texts: "API: 600 طلب في الدقيقة" (a Latin word, colon and number make one left-to-right run) now "طلبات
  API في الدقيقة: 600" (app and website), and "66 من 143 أصول" (plural noun only right for 3-10) now "66 من أصل 143 من
  الأصول القابلة للاستخدام". Seen and correct: mirrored sidebar, tables, dialogs, chevrons; plural forms ("خلال 3
  أيام", "تأخر 43 يومًا", "اثنان في المخزون"); `٪` in GST lines; codes, e-mails and URLs in order; no horizontal
  overflow on the website at 375. Not translated by design: organisation data (status names, models, locations) and the
  operator console's dates and country names, which follow the operator's English regional format.
- **Verification:** `node scripts/ci/i18n-check.mjs` 0 problems in every set, each with `ar` (web, api-mail,
  api-notifications, api-invoices, site); the phone's `check-i18n` (1,186 English texts) and `check-rtl` clean;
  `rtl-check` clean (495 files); `pnpm turbo run lint typecheck test build --concurrency=2` 28/28 tasks: API 1157 unit
  tests, web 1621, site 192, mobile 532, schemas 57, ui-tokens 22, api-client 16. New tests: API notifications (plural
  bodies in en/fr/de/es, the support level and end in en/de, sizes in fr/de, fallbacks), `fileSizeText` /
  `storageText`, the Arabic invoice catalogue and `paragraphDirection`; web plan refusals in de-DE, the Arabic catalogue
  loading and the sign-in page in Arabic; schemas `formatCurrencyText`; website Arabic pages, hreflang with `ar`, an
  Arabic USD price; phone `ar.test.ts` (keys, six plural forms, placeholders, no Arabic-Indic digits or Latin `%`,
  0/1/2/3/11/100 rendered) and Arabic resolving right to left from the server only. `app.json`: one `locales` and one
  `infoPlist` key, valid JSON. Mock Playwright, the whole suite: 1,250 passed (10.0 min; `rtl.spec.ts` 6 in Arabic).
  API e2e on an own stack (compose `-p atar`, ports 53041-53047, Postgres 18, PgBouncer, Mailpit, MinIO, ClamAV,
  `down -v` after): direct 1375/1375 and through PgBouncer 1375/1375, `assert-no-skips` 0 skipped. `pnpm format:check`
  clean; gitleaks on a clean `git archive HEAD` export: no leaks.
- **Limits and follow-ups:** the phone's restart into right to left and its mirrored screens are covered only by jest
  (fake `I18nManager`): try them on a real Android and iPhone before Arabic is switched on (FOUNDER-TODO). Texts whose
  English has a bare number without plural forms (`{days}` in deletion notices, `{seconds}` of undo, "{n} rows" in a
  few headers) read correctly only for some numbers in Arabic; the translators listed them; they need plural keys in
  English. A sentence that starts with a Latin product word and a number can still form one left-to-right run; the
  reviewer should watch for it. The Arabic texts are a draft for the native review.

### B.109 Independent security review 2026-12-16: data input and output - 2026-12-16 (unreleased, in 0.8.2)

Credit: **independent security review 2026-12-16: data input and output** (outbound HTTP, the Snipe-IT importer,
uploads and the virus scan, presigned URLs, the data export). The reviewer's throwaway scripts (`drip.mts`,
`jsonbomb.mjs`, `clambypass.mjs`, `reput.mjs`, `ifnonematch.mjs`) were turned into regression tests; none is in the
repository as is. Each test below **failed before its fix** (run against the code of `main` `783884fd` with the test
in place) and passes after. Summary table: [security-review-2026-12.md](engineering/security-review-2026-12.md)
section 6b (DIO-01..07).

- **DIO-01 (Medium) outbound HTTP had no total deadline** (`a3d60457`). `timeout` of `http.request` was the socket's
  idle timeout, so a receiver dripping a byte every few seconds held a webhook attempt inside the job's tenant
  transaction until the 30 s transaction timeout rolled it back (attempt count, failures and auto-pause never moved; the
  sweep re-queued it). Fix: `outboundRequest` arms a timer at the start that destroys the request at `timeoutMs`
  (connect, headers and body; "No complete answer within N s."), used by webhooks (10 s) and the Snipe-IT client
  (30 s, `OUTBOUND_TIMEOUT_MS`, now documented as total). `webhook.deliver` is an `ownTransactions` queue (new in the
  job catalogue; `registerTenantSteps`, the worker passes `ctx.withTx` instead of an open transaction): (1) claim in a
  short transaction (row `for update skip locked`, due check, endpoint and secrets; `next_attempt_at` moved past the
  deadline + 60 s so the sweep and a duplicate job leave it alone), (2) the POST with no transaction open, (3) record in
  a second transaction only `where attempt_count = <claimed>` (so it is recorded once), queue the next attempt, the
  endpoint's health and auto-pause from the endpoint row as it is then. A crash between 2 and 3 lets the claim expire
  and the sweep re-queue (at least once). Tests: `outbound.test.ts` "a server that drips its answer cannot hold a
  request past the total deadline" (failed before: 15 s test timeout) and "a server that accepts the connection and
  never answers"; `webhooks.e2e.test.ts` "a receiver dripping its answer is cut off at the total deadline: a failed
  attempt, counted, retried" (failed before: `succeeded` after 8 s) and "the POST is sent with no transaction open: the
  delivery row is not locked while the receiver works" (failed before: `55P03`), "two jobs of the same attempt at once:
  one sends ... recorded once"; `jobs.test.ts` (an `ownTransactions` queue takes `registerTenantSteps` only).
- **DIO-02 (Medium) the Snipe-IT importer staged unlimited data** (`145a379a`, web `810e712c`). Fix: `page()` cuts the
  rows to the page size; `JSON_MAX_BYTES` 64 MiB -> 8 MiB; `storeRecords` counts new records (`xmax = 0`) and the bytes
  written into the run's checkpoint (`staging`); per step the run may hold at most the plan's import rows per kind of
  object (history ten times that), `SNIPEIT_MAX_STAGED_RECORDS` (1,000,000) and, with the organisation's other
  unfinished runs, its plan's file storage or `SNIPEIT_MAX_STAGED_BYTES` (512 MiB); past a limit the run fails with a
  plain sentence and a `staging-limit` reason (the web shows `snipeit.done.stagingLimit` in en, hi, es, fr, de, ar); a
  full page that brings nothing new ends that kind with a `source-not-advancing` reason; `forget()` clears the counter.
  Tests: `client.test.ts` "a source answering more rows than asked for is cut to the page size" and "an answer larger
  than 8 MiB of JSON is refused" (both failed before); `snipeit.e2e.test.ts` (the fake Snipe-IT gains `flood` and
  `stuck` modes) "a source that answers more rows than asked for, forever: rows cut to the page, the run fails at the
  plan limit" (failed before: "run did not settle" after 20 steps), "the bytes staged by the organisation are capped"
  and "a source that ignores the offset: reading stops when a full page brings nothing new" (failed before); web
  `snipeit.test.tsx` with the mock's `DEMO-SNIPE-FLOOD` token (failed before: the English server text).
- **DIO-03 (Medium) ClamAV answered OK past its limits; OOXML/ODF accepted a plain zip** (`c531aa12`, web `f21f00ab`).
  Fix: `CLAMD_CONF_AlertExceedsMax: 'yes'` and `CLAMD_CONF_AlertEncryptedArchive: 'yes'` in `docker-compose.yml` and CI
  (CI's clamd also gets the compose stream and size limits); `AlertEncryptedDoc` stays off (password-protected PDFs are
  common); the deployment settings in the developer guide's environment table and ADR 0006's amendment. `clamd.ts`
  treats every `FOUND` (so `Heuristics.Limits.Exceeded.*`, `Heuristics.Encrypted.*`) as infected; the web says "could
  not be checked to the end" for those instead of naming a virus (`files.scanUncheckable`, six languages).
  `sniffContent` reads the zip's central directory through the stored object (`readZipDirectory`: end record, at most
  4 MiB of directory, no ZIP64, nothing extracted): OOXML needs `[Content_Types].xml` and its part folder (`word/`,
  `xl/`, `ppt/`), ODF `mimetype` and `META-INF/manifest.xml` (and `file-type` must say ODF), and no entry may carry the
  zip encryption flag. Tests: `attachments.e2e.test.ts` in the ClamAV variants (local and S3) "EICAR 21 zips deep
  inside a docx is rejected" and "EICAR after 10,050 entries of a docx is rejected" (EICAR assembled from parts at run
  time; failed before against a clamd without the alerts: `clean`), "complete sniffs the bytes" with a plain zip as
  `.docx` and `.odt` (failed before: 200); `content.test.ts` (failed before), `clamd.test.ts` (the heuristic answers).
- **DIO-04 (Low) a presigned upload URL could replace a file after its scan; the export shipped it** (`db59e7dd`). Fix:
  `presignUpload` signs `IfNoneMatch: '*'` and lists `if-none-match: *` in the upload headers (AWS S3 conditional
  writes and Cloudflare R2 evaluate it atomically, 412 on an existing key; MinIO the same, confirmed by the reviewer and
  the test; without the header the signature fails); the web and the phone send the listed headers as they are; the
  phone takes a 412 of a replayed PUT to such a URL as "already stored" (like the local driver's 409); the bucket's
  CORS must allow `if-none-match` (developer guide). `buildArchive` HEADs each file and leaves out one whose ETag
  differs from the row's (`manifest.json` `files.changed`, the README says so, the audit row counts it). Tests:
  `attachments.e2e.test.ts` "the upload URL creates the object once" (every driver; failed before on S3), phone
  `custody-api.test.ts` (412 with and without the header), `data-export.e2e.test.ts` "a stored file that changed after
  its scan is left out of the archive and listed in the manifest" (failed before: `count: 2`).
- **DIO-05 (Info) IPv4-embedded IPv6** (`a3d60457`): `::/96` and `::ffff:0:0:0/96` added to the refused ranges.
  Tests: `outbound.test.ts` (`::7f00:1`, `::127.0.0.1`, `::a9fe:a9fe`, `::ffff:0:7f00:1`, `::ffff:0:a9fe:a9fe`, the full
  form, and the literal URLs; failed before).
- **DIO-06 (Info) photo originals kept EXIF and GPS** (`6856291c`): `strip_exif_original` defaults to true (the
  original is re-encoded with the orientation applied and every metadata field dropped); an organisation that saved
  `false` keeps the camera's original; the website's security page says so in six languages. Tests: `settings.test.ts`,
  `attachments.e2e.test.ts` "EXIF and GPS never reach a derivative, and by default not the stored original either"
  (failed before: EXIF present) and "an organisation that turns strip_exif_original off keeps the camera original".
- **DIO-07 (Info) `pnpm audit --prod`:** 5 moderate advisories, all in the phone's build tooling (minimatch via
  `@expo/fingerprint`, css-what via `react-native-svg` > `css-select`); both fixes are majors outside the parents'
  ranges (css-what 8.1.0 is from 2026-12-02); not reachable (build-time globs over our own files; only bundled SVGs);
  not changed, no `minimumReleaseAgeExclude` added; reasons in the review's section 6b.
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 28/28 (API 1170 unit tests, web 1624,
  mobile 533, site 192, schemas 57, ui-tokens 22, api-client 16; one earlier run had two web import tests time out at
  15 s under load, both pass alone and on the rerun); `i18n-check` 0 problems in every set with `ar`; `rtl-check` clean.
  API e2e on an own stack (compose `-p atfilefix`, ports 59025-59091, Postgres 18, PgBouncer, Mailpit, MinIO, ClamAV
  with the new settings; `down -v` after): direct 1389/1389 in 124 files and through PgBouncer 1389/1389,
  `assert-no-skips` 0 skipped. Mock Playwright (attachments, asset photo, custody photos, Snipe-IT, its a11y): 66/66.
  `pnpm format:check` clean; gitleaks (v8.30.1, the repository's config) on a clean `git archive HEAD` export and over
  the commits of this entry: no leaks.
- **Limits and follow-ups:** the Cloud server's clamd must get the two alerts (FOUNDER-TODO / M4-CLD-01) and the R2
  bucket's CORS the `if-none-match` header before uploads go live there; a URL issued before this release stays
  reusable until it expires (10 minutes). `OUTBOUND_TIMEOUT_MS` is now the whole Snipe-IT file download: a slow source
  with large files may need it raised (at most 300 s). The Snipe-IT run's own steps still wait on the network inside
  their 5-minute transaction (bounded now by the deadline); moving them out like webhooks is a follow-up. An
  organisation that had saved its file settings before keeps `strip_exif_original: false` (an explicit choice cannot
  be told from the old default). The data export README is English only, as before.

### B.110 Independent security review 2026-12-16: authentication and sessions - 2026-12-16 (unreleased, in 0.8.2)

- **Source:** independent security review 2026-12-16: authentication (scripts run against a stack of 0.8.1/0.8.2;
  scenarios turned into regression tests, the scripts themselves not committed), plus one finding of the
  tenant-isolation review of the same day (the MFA policy "admins"). Summary table in
  [engineering/security-review-2026-12.md](engineering/security-review-2026-12.md) section 6b; design notes in
  [engineering/auth-security.md](engineering/auth-security.md) section 4; decision amendments ED-68 (and ED-58).
  Every test below FAILED against the code before the fix (run with the fixed tests on main's sources: 13 of 13 new
  API e2e cases and both static-server tests red) and passes after it.
- **H1 (High) MFA bypass after enrolment.** A browser session or phone token family opened with the password alone
  (limited while the organisation required MFA) became full once the real person enrolled; the phone refreshed for up
  to 90 days; the same after an Administrator's MFA reset and a new enrolment. Fix: `AuthenticationService.endUnverified`
  refuses and revokes a sign-in whose second factor was never verified while the login has one (`401 session-expired`,
  phone `401 device-signed-out`), the phone's refresh refuses such a family; `POST /v1/auth/mfa/enrol/confirm` revokes
  every other session and token family of the person first (`sessions_revoked` in `auth.mfa.enabled`). Tests:
  `test/auth/auth-review-2026-12-16.e2e.test.ts` "the sign-ins an attacker opened with the password (browser and
  phone) end when the person enrols" (also an authorization code redeemed after the enrolment) and "after an
  Administrator resets the factor, a password-only sign-in ends when the person enrols again".
- **MFA policy "admins" missed location-scoped Administrators (tenant-isolation review).** `mfaRequired` read the
  EFFECTIVE permissions, where a location grant's `*` is expanded without the org-only permissions, so neither marker
  was present. Now it reads the roles as stored (`mfaRequired(policy, grants)`), whatever the scope. Test:
  `mfa-policy.e2e.test.ts` "admins covers an Administrator at a location too". Contract text: the policy's `scope`
  description; the `scope_type` org-only list now names `organisation:manage` (documentation only).
- **M1 (Medium) check-then-count throttles.** New `ThrottleService.attempt(limits)`: per-bucket
  `pg_advisory_xact_lock(hashtextextended('throttle:' || bucket, 0))` in a fixed order, sliding check and count in one
  transaction, `refund()` on success. `LoginThrottle.begin()` replaces `assertNotLocked` + `recordFailure` (the read-only
  probe stays). Used by the sign-in, the sign-in's second factor, re-authentication (disable MFA, recovery codes,
  account deletion), MFA enrolment, the switch of organisation (plus a per-source-sign-in cap of 5), the deletion
  confirmation link, password-reset requests, the sign-up password confirmation, the operator sign-in and the
  operator's code at a support start. Tests: "100 parallel wrong passwords from one address: at most 5 checked, then
  even the right one is refused" (before: 100 checked), "parallel second-factor guesses at a switch of organisation"
  (before: 40 of 40 checked), operator "wrong codes after the RIGHT password ... counted one by one" (before: 12 of 12),
  `login-throttle.test.ts` "an attempt counts before it is settled".
- **M2 (Medium) the cancel link re-activated a disabled login.** An Administrator's disable of a login being deleted
  sets the deletion's `previous_status = 'disabled'` (audited `user.updated`, `during_deletion`); the person's cancel
  publishes `user.account_deletion_cancelled`, a new notification to the users who manage users (in-app and email;
  en, hi, es, fr, de, ar). Test: "M2: the person's cancel link brings back a login an Administrator disabled
  meanwhile as DISABLED, and the Administrators are told".
- **M3 (Medium) operators locked out by anyone.** The operator sign-in counts like the tenant sign-in (per email AND
  address 5, per email 50, per address 30) plus a lock fed only by wrong codes after the right password (5, any
  address, checked read-only on every attempt so its answer never depends on the password); counters in
  `identity.auth_throttle` (`operator-login:*`, hashed email); the audit log records every attempt as before. Tenants
  no longer see the operator's email: `support.operator_email` of `GET /v1/auth/me` is deprecated and always
  `SUPPORT_EMAIL`, and a support session's `user.email` too. Tests: operator-console "a stranger who only knows the
  email locks only their own address", support-access "is described by the start and by /auth/me" (no operator email
  anywhere in `/me`).
- **M4 (Medium) the one-Free rule and the per-email daily limit could be raced.** `ThrottleService.lease` (an exclusive
  lease under the same lock, 2 minutes at most) makes the check and the creation run one at a time per email for the
  sign-up's Create organisation, its checkout and the in-app creation (a waiter waits up to 30 s, then `429`). A
  partial unique index was checked and not added (the operator can put a paid sign-up's organisation on Free and keeps
  its `signup_email`; ED-68 amendment). **INFO 4:** the one-Free rule compares `freeRuleEmail` (plus-addressing removed,
  also in SQL over the stored emails); sign-in unchanged. Tests: signup "parallel Create organisation calls of one
  person make ONE Free organisation" (before: 4 of 4 created), "plus-addressing is one mailbox for the one-Free rule".
- **L1 (Low) invalid credentials.** `InvalidCredentialLimiter` (in memory, per api instance): per address and minute,
  `429 too-many-requests` over `AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE` (new, 120); one security-log row per kind
  per address and minute, the rest summed into one `aggregated` row. Tests: "L1: invalid credentials are throttled per
  address and logged once a minute" (60 bad keys at a limit of 20: before 60 rows and 60 x 401), `invalid-credentials.test.ts`.
- **L2 (Low) enrolment without re-authentication.** `POST /v1/auth/mfa/enrol` takes an optional `{ password }`,
  REQUIRED on a limited session (`422` without, `403 reauth-failed` wrong, counted like a failed sign-in); the web's
  required setup asks for it first (new texts in all six languages). The "MFA enabled" mail now says what to do if it
  was not you (en, hi, es, fr, de, ar). Residual risk documented (a password holder can still enrol first; follow-up:
  a mailbox step). Tests: "L2: setting up the factor on a limited session asks for the password again", web
  `enrol-screen.test.tsx`, `auth-api.test.ts`, `limited-session.test.tsx`, Playwright `auth.spec.ts`.
- **INFO 1** open redirect in `apps/web/scripts/serve-static.mjs --redirect-slash`: `Location` from the encoded path, a
  path decoding to `//` or `/\` is `400`; test `src/lib/serve-static-redirect.test.ts`. **INFO 3** the website's static
  server sends the app's header set (`apps/site/scripts/lib/security-headers.mjs`, HSTS behind HTTPS), documented for
  the production edge in ADR 0002; test `apps/site/src/lib/serve-static.test.ts`. **INFO 5 and 6** documented, not
  changed: a password reset keeps the API keys (guide 07, auth-security.md); an idle operator console does not end a
  support session (operator-console.md).
- **Contract (additive):** `MfaEnrolStartRequest` (optional body), `SupportPrincipal.operator_email` deprecated,
  descriptions (login, enrol, enrol/confirm, the MFA policy scope, `scope_type`, an "Invalid credentials" section);
  openapi.yaml, API.md, developer docs, api-client and the parity manifest regenerated.
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 28/28 tasks (API 1160 unit tests, web 1624,
  site 194, schemas 57, ui-tokens 22, api-client 16). API e2e on an own stack (compose `-p atauthfix`, ports
  57061-57067, Postgres 18, PgBouncer, Mailpit, MinIO, ClamAV; `down -v` after): direct 1387/1387 and through
  PgBouncer 1387/1387, `assert-no-skips` 0 skipped. Mock Playwright for the touched specs (`auth`, `a11y-auth`,
  `limited-session`): 83 passed. `i18n-check` 0 problems in every set with ar; `rtl-check` clean (495 files);
  `pnpm format:check` clean; contract checks (`gen-api-md --check`, `gen-dev-docs --check`, api-client
  `generate:check`, `ui-api-parity`, openapi.yaml regenerated identical); gitleaks on a clean archive of HEAD and
  over the branch commits: no leaks.

### B.111 Security review: tenant isolation and authorisation (location administrators, support access, operator reset) - 2026-12-15 (unreleased, in 0.8.2)

- **Source:** the independent security review of 2026-12-16, tenant isolation (credit: "independent security review
  2026-12-16: tenant isolation"), on `main` at `783884fd`; each finding confirmed by the reviewer with a throwaway test
  on a live stack. Its authentication findings and its file, webhook and import findings are fixed separately. Summary
  table: [security-review-2026-12.md](engineering/security-review-2026-12.md) section 6b (TI-1 to TI-4).
- **TI-1 (Medium) a location administrator received organisation-only notifications.** `usersWithPermission`
  (`notifications/recipients.ts`) matched the role's raw permission list, so the Administrator role (`*`) assigned to
  one site "held" `webhook:manage`, `organisation:manage` and `user:manage`; `keepInScope` filtered only assets,
  accessories, consumables, models and licences. Confirmed: a location administrator got `webhook_endpoint.paused`
  with the endpoint's full URL and its token, `user.account_deleted`, the plan notices and `support.session_started`,
  in the bell and by e-mail. **Fix:** holders are resolved with `grantPermissions` and `permits`, the functions of
  authorisation (a location-scoped grant never confers an `ORG_ONLY_PERMISSIONS` entry); `keepInScope` treats every
  subject other than an asset, accessory or consumable (and a notification without a subject) as organisation-wide:
  only org-wide users are told, plus the users the entry addresses PERSONALLY (resolvers built with `payloadUser` and
  `loginOfPerson` are marked `personal`: the requester of their own export, the uploader of their own file); a type an
  administrator re-addressed to roles is never personal. The `webhook_endpoint.paused` texts carry the host only
  (`webhookHost`; the URL is also replaced by its host inside the last delivery error). **Tests:**
  `test/isolation/notification-scope.e2e.test.ts`, the notification scope replay: a location administrator (`*` at
  "In") and an org-wide Administrator (the witness); every entry of `NOTIFICATION_SUBSCRIPTIONS` has a case (the suite
  fails for a new subscription without one): 8 organisation-only entries (webhook paused, the three plan notices,
  account deleted, support session, model stock, licence expiry) and 4 about records at "Out" (consumable, accessory,
  warranty, overdue loan) are published from real fixtures and relayed; the witness receives each, the location
  administrator none (a consumable at "In" does reach them, the control); 9 personal entries are checked to be marked
  `personal`; no mail of the run contains the webhook URL's token (made at run time); a type re-addressed to the
  Administrator role reaches org-wide holders only. Before the fix 3 of its 5 tests failed (6 org-only types leaked,
  the URL with its token in the title and body); after, 5/5. Unit (`notifications.test.ts`): holders of every
  org-only permission exclude a location-scoped `*`; a site-boundable permission includes it; an organisation-wide
  subject reaches a location-scoped user only when personal and never when re-addressed (failed before);
  `webhookHost`.
- **TI-2 (Low) an API key could grant and revoke support access.** Confirmed: a key with `organisation:manage` granted
  `allow_changes` for 7 days (`201`) and revoked (`204`). **Fix:** `SupportAccessService.grant` and `revoke` refuse every
  credential but a browser session (`refuseOtherCredentials`: API key, the phone app's sign-in, a support session) with
  `403 forbidden`, like the data export (SR-02, ED-63). Contract (additive): the `403` problem documented on
  `POST`/`DELETE /v1/settings/support-access` in `gen.mjs`, `openapi.yaml`, the api-client and the Postman collection
  regenerated; parity 0 problems. Guide 24 says so. **Test:** `support-access.e2e.test.ts` "an API key or the phone app
  never grants nor revokes support access" (before: the key's grant answered `201`; after: `403` for both credentials
  and both methods, the web app's grant untouched).
- **TI-3 (Low) `operator:reset` did not end the operator's live support sessions, and support authentication never
  checked the operator account.** **Fix:** `resetOperatorAccount` ends the operator's open
  `identity.support_session_lookup` rows in its transaction (as `disableOperatorAccount` does);
  `SupportSessionService.lookup` joins `identity.operator_account` with `status = 'active'` (an unknown session for
  the authentication: `401 support-session-ended`). Migration **0850** (expand: one grant): `app_identity` gets SELECT
  of the columns `id` and `status` of `identity.operator_account`, nothing else; the role audit
  (`IDENTITY_ROLE_PRIVILEGES.columns`) and `identity-role.e2e.test.ts` (id and status readable; password hash, TOTP
  secret, email, name refused; no UPDATE) check it. **Test:** `support-access.e2e.test.ts` "operator:reset ends the
  operator support sessions; a session of an operator no longer active is refused": before, the reset operator's
  session still answered `200`; with only the reset fix, a session of an operator disabled directly in the table still
  answered `200`; after both, `401`.
- **TI-4 (Info) `app_user`'s grants on `identity.tenant_directory` (SELECT of every row, INSERT) and the plan columns of
  `identity.tenant_plan`.** Every use was traced: pre-tenant resolution of a request, slug or job
  (`ControlPlaneService`), the scheduler's and worker's fan-out over active organisations, `app.provision_tenant`
  (security invoker), and the entitlements read by id outside a tenant transaction (rate limit, plan-limits check). A
  narrower grant or a view limited to `app.tenant_id` would break them; no change, reasons in
  [database-roles.md](engineering/database-roles.md).
- **Not changed (founder decision):** a separate origin for the operator console; listed in section C with SR-16.
- **Verification:** API e2e on an own stack (compose `-p atisofix`, ports 60025-60090, Postgres 18, PgBouncer, Mailpit,
  MinIO, ClamAV): direct 1382/1382 (125 files); through PgBouncer 1382/1382 (595 s). API unit 1161/1161; `turbo lint
  typecheck test build`: every task green but one web test that timed out under load (`imports.test.tsx`, passes alone;
  no web change). Contract `--check`s, parity, i18n-check (with `ar`, 0 problems; no new translatable text), rtl-check,
  migration classifier, `schema:lint` and role audit clean; gitleaks over the commits: no leaks.

### B.112 Payers outside India: the currency and why, the tax sentence by currency, UPI AutoPay only in INR, providers by Currencies accepted - 2026-12-16 (unreleased, in 0.8.2)

- **Found by the founder** (test with the billing country United States and USD prices set in the console): the plan
  page showed "$100 a month" correctly, but also (1) the fixed "Prices are before GST; 18% GST is added for
  organisations in India.", (2) "Pay by card / UPI AutoPay" with UPI preselectable for a USD payment, and (3) in Billing
  details "Outside India no GST is charged: our invoice is an export of services", which contradicts the GST rule of
  2026-12-15 (B.103: an Indian card or UPI always pays GST; only a card from abroad is an export).
- **Built** (ED-88 amendment 2026-12-16, [payments.md section 2b](engineering/payments.md)): (1) **why this currency**
  (founder approved): `GET /v1/plan` answers `currency_reason` (`billing_country`, `default_country`, `fallback`),
  `paying_country`, `wanted_currency`; the page says it above the plans. (2) **The tax sentence by situation**
  (`tax_note`): the GST sentence only for INR prices (rate from `GST_RATE_BP`), with the GST refund of a card from
  abroad for a payer outside India; "Prices are before tax." in another currency, with the rule as built (a payment in
  another currency is taken from a card issued outside India, without GST; an Indian card or UPI pays in rupees); a
  renewal in another currency no longer says "incl. GST"; the website's non-INR notes no longer say "local taxes are
  added". (3) **UPI AutoPay only for INR**: `mandateMethodsOf(adapter, currency)`, `checkMandateMethod(..., currency)`
  (`422` at `/method` for `upi` outside INR, a card when no method is sent, `phone_required` where the card needs the
  number), for the checkout, the sign-up step, Create an organisation and the renewal approval. (4) **Providers by
  currency**: `supportedCurrencies()` on every adapter (`PROVIDER_CURRENCY_SUPPORT`: Razorpay any, by card once
  International payments is activated; Cashfree INR; PayU INR; the fake any; sources cited in payments.md), the
  operator's **Currencies accepted** (`settings.currencies`, INR by default, checked against the kind, `PATCH` keeps the
  settings it does not name, audited before and after), `ProviderRegistry.eligible` skipping a provider that does not
  take the currency (or only UPI outside it), `no_payment_option` and "There is no way to pay in USD online yet" (the
  prices still shown), warnings on the availability list and its preview. Renewals of existing subscriptions are
  unchanged. (5) Billing details: "GST is added when you pay with a card or UPI from India. If you pay with a card
  issued outside India, the invoice is an export of services without GST."; guide 21 says the same. Contract block
  `[PLAN-CURRENCY]` (additive; `method: upi` outside INR now refused). Every new or changed text in hi, es, fr, de and
  ar (web 28 keys, website 3).
- **Not built (founder question, FOUNDER-TODO):** GST on a payment in another currency by an Indian card: the engine
  treats every non-INR payment as an export (`supplyForPayment`), since the amount is fixed before the payment and
  India's providers take other currencies from foreign cards; the page tells an Indian payer to pay in rupees.
- **Consequence:** a provider added before 0.8.2 is offered for INR only until its Currencies accepted are set; the
  founder's Razorpay needs USD ticked (after activating International payments) for USD payers to pay online.
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 28/28 (API 1182 unit tests, web 1635, site 194, mobile 533, schemas 57, ui-tokens 22, api-client 16); new tests: API unit (methods by currency, `upi` refused outside INR, the card default and its mobile number, `takesCurrency`, `acceptedCurrencies`), API e2e `plan-currency.e2e.test.ts` (5: the default country, the INR fallback with `wanted_currency` USD, a payer in XBC with card only and `upi` refused at `/method` before anything is recorded, an INR-only provider skipped for XBC then offered once XBC is accepted (audited, PayU refused with `currency-unsupported`), no payment option on a console-only server), the prices, payments and Cashfree suites updated (a USD rule offers nothing until USD is accepted); web unit (the plan page in INR, USD, the fallback, without billing details and with no payment option; Currencies accepted in the dialog; the routing warnings and preview by currency); mock Playwright `plan-currency.spec.ts` (3, with review screenshots of INR, USD, the fallback and no payment option at 1280, light, looked at). API e2e on an own stack (compose `-p atcur`, ports 61025-61090, Postgres 18, PgBouncer, Mailpit, MinIO, ClamAV; `down -v` after): direct 1413/1413, through PgBouncer 1413/1413 (a first pooled run failed once in `retention.e2e.test.ts`, a foreign-key race of the offboarding purge, unrelated; it passed alone and in the full rerun), `assert-no-skips` 0 skipped. Mock Playwright, the whole suite: 1252 passed and 1 timing failure in `loaners.spec.ts` (passed 9/9 on rerun). `i18n-check` 0 problems in every set, `rtl-check` clean, `pnpm format:check` clean, `gen.mjs`, `gen-api-md --check`, `gen-dev-docs --check`, `generate:check` and the UI-API parity current; gitleaks `dir` on a clean `git archive HEAD` export: no leaks.

### B.113 The documentation site (apps/docs): guides, developer docs, API reference, changelog, search - 2026-12-16 (unreleased, in 0.8.3)

- **Asked by the founder** (2026-12-16; ED-76 published the developer docs at launch; M6-GTM-01): a public docs site at
  `docs.<domain>` (domain open: a setting) with the user guides, the developer docs, the API reference, a changelog
  and search; the website, the web app and the phone link it. Decision ADR 0013.
- **Built:** `apps/docs` (Next.js 16 static export like `apps/site`, the tokens of `packages/ui-tokens`): a content
  loader over `docs/guides` and `docs/developers` (no copies; repository links rewritten to site links, unpublished
  documents shown as text, `docs-site:hide` blocks for repository notes, product name from the settings), the
  sidebar by topic (`src/lib/nav.ts`), "On this page", heading anchors, copy buttons, previous / next; the API
  reference with Redoc 2.5.4's standalone bundle themed from the tokens in light and dark, and `/api/operations/` (a
  static list of the 332 public operations); the public contract and Postman collection leave the operator console
  (37 operations) out; Pagefind 1.6.0 search (`/`, Ctrl K; 261 pages indexed, one index per language); six languages
  for the chrome (`i18n-check --set docs`), Arabic right to left, the English pages marked `lang="en" dir="ltr"`
  with a note and canonical on the English page; sitemap, robots, Open Graph, `global-not-found` 404. New developer
  page `docs/developers/rate-limits.md`; the customer changelog `docs/guides/changelog.md` (release step 8 of
  contributing.md). Links: `NEXT_PUBLIC_SITE_DOCS_URL` (website header and footer "Docs", features / contact / 404
  links, `/help/` and `/help/<slug>/` forward with `<meta http-equiv="refresh">`, noindex, out of the sitemap),
  `NEXT_PUBLIC_DOCS_URL` (web Help page), `EXPO_PUBLIC_DOCS_URL` / `CLOUD_DOCS_URL` (phone Help and support), via
  `helpGuidesIndexUrl` / `helpGuideUrl` of `@assettracker/schemas`; all empty by default, so every app keeps the
  website's `/help/`. The API's problem `type` URLs are identifiers, not docs links: unchanged.
- **Found by the new link checker:** `21-plans-and-billing.md` links `#choose-the-payment-company`, an anchor written
  as inline HTML (`<a id>`); the checker now counts HTML ids as anchors (no broken link in the guides or developer
  docs). Stale rate-limit text ("120 for now") in `authentication.md` and guide 19 replaced by the plan rates of the
  contract (Free 60, Starter 120, Pro 600).
- **Accessibility of the reference:** Redoc's fixed colours failed axe in dark mode (method badges, response tabs,
  the dropdowns, the pattern and constraint labels) and its scrollable samples were not focusable; fixed with the
  theme, `globals.css` overrides (three by styled-component id, stable for the pinned 2.5.4) and `tabindex="0"` on
  its `<pre>` elements. Axe clean in light and dark at 1280 and 375 px.
- **Dependencies (all at least two weeks old, licences checked):** `pagefind` 1.6.0 (MIT, with its platform
  binaries), `redoc` 2.5.4 (MIT; peers mobx, styled-components, core-js installed, only the standalone bundle ships;
  `core-js` build script not allowed) and their dependencies (MIT, ISC, BSD, `dompurify` MPL-2.0 OR Apache-2.0);
  `openapi-sampler` pinned to 1.7.11 by a pnpm override (1.7.12 was two days old). No `minimumReleaseAgeExclude`.
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 32/32 (docs 12 unit tests: every guide
  and developer page renders, every sidebar entry exists and every page has one, no broken internal link or anchor,
  every image exists, link rewriting, headings, copy buttons, tables, the public operations; site 197 (+3: the docs
  links, the forwarding `/help/` page, the sitemap without `/help/`), schemas 59 (+2), web 1638 (+1), mobile 534
  (+1), API 1182, ui-tokens 22, api-client 16). Docs Playwright (`docs.spec.ts`, 38 tests on the static export): home,
  guide list, a guide, a developer page, the operations list, the changelog and the API reference in light and dark
  at 1280 and 375 px (status, h1, title, canonical, Open Graph, no horizontal scroll, axe WCAG 2.2 AA clean), search
  with `/`, Ctrl K and Escape, the search dialog on a phone in dark (axe), sidebar / "On this page" / anchors /
  previous-next, a copy button, the theme toggle remembered, the reference with curl samples and no "Try it", Arabic
  right to left with the English-only note (axe), the downloads without operator requests, sitemap / robots / 404;
  screenshots of every page looked at and polished (bidi of English text on Arabic pages, search headings without
  the anchor sign, readable operation excerpts). Website Playwright 66/66 (default settings); a website export with
  `NEXT_PUBLIC_SITE_DOCS_URL` checked by hand (`/help/03-...` and `/de/help/` forward to the docs' guides, the
  header links the docs, no `/help/` in the sitemap). `i18n-check` 0 problems in every set (docs added), `rtl-check`
  clean (538 files, docs added), `pnpm format:check` clean; gitleaks `dir` on a clean `git archive HEAD` export:
  no leaks (32.9 MB scanned, gitleaks 8.30.1).

### B.114 The customer's location from evidence: an Indian card pays in rupees with GST, a non-INR payment from India refused and refunded - 2026-12-16 (unreleased, in 0.8.3)

- **Decided by the founder** (2026-12-16): the typed billing country is not enough evidence of where the customer is.
  Under 0.8.2 a customer who typed United States could pay in USD with an Indian card, and every non-INR payment was an
  export without GST (`supplyForPayment`); a non-INR payment reported Indian was only logged (B.112's open founder
  question).
- **Built** (ED-88 amendment 0.8.3, [payments.md section 6b](engineering/payments.md)): (1) **evidence per payment**:
  the billing details' country when the payment is created, the client IP address's country when the checkout or
  approval starts (the trusted-proxy address in an offline DB-IP "IP to Country Lite" file, CC BY 4.0, `IP_COUNTRY_DB`,
  loaded once at start, `billing/ip-country.ts`; `scripts/ops/ip-country-update.mjs` downloads and checks the month's
  file), the card's country after the payment (Cashfree `card_country` via `cardCountryOf`, Razorpay `international`,
  PayU `cardCategory`, UPI Indian). (2) **The rule** `decideLocation` (`billing/location.ts`, pure): an Indian card or
  UPI is India (INR: GST; another currency: refused, `card_issued_in_india`); a card from abroad is an export (INR: the
  GST refunded with a credit note as in B.103); no card country: INR India as before, another currency India and
  refused when the billing or IP country is India (`located_in_india`), else an export. Evidence that disagrees, and
  every refusal, is a mismatch (logged, stored, counted). (3) **A refusal** is decided in `markPaid` before any invoice:
  refunded in full through the provider (`refundAutomatically`, no invoice so no credit note), the payment `failed`
  with the reason, a first payment's subscription `abandoned` and nothing activated; `409 payment-location-mismatch`
  (members `reason`, `currency`) on the checkout, its confirmation, the renewal approval, the paid sign-up and Create an
  organisation; `GET /v1/plan` `location_refusal` for 7 days unless a plan was paid since; the operator audit
  `payment_refunded` with `cause: location_mismatch`, `refusal` and `evidence`; a late report of the same payment
  changes nothing. (4) **Renewals**: a saved Indian card on a non-INR subscription is never charged (an approval, the
  mail's new reason `billing.approve.why.location` in six languages, `subscription.location_action`); a renewal or
  approval paid with an Indian card in another currency is refused like a first payment and its mandate marked Indian.
  (5) **Storage**: migration 0860 (expand-only): `billing_payment.billing_country`, `ip_country`, `card_country`,
  `location`, `location_basis`, `location_mismatch` (partial index), `billing_invoice.location_evidence` (kept with the
  invoice for the statutory period). (6) **Operator**: `payments[]` of an organisation's plan lists refused payments
  (`status: refused`) and each payment's `location`; `GET /v1/operator/funnel` answers `location_mismatches` (`total`,
  `refused`). (7) The README's third-party notices carry DB-IP's attribution.
- **Sources** (payments.md 6b): IGST Act 2017 s.2(6); CBIC circulars 161/17/2021-GST and 202/14/2023-GST; Council
  Implementing Regulation (EU) No 282/2011 art. 24b and 24f as amended by 1042/2013 (two non-contradictory pieces of
  evidence); the practice of Stripe Tax, Paddle and Intuit.
- **Files:** `apps/api/src/billing/location.ts`, `ip-country.ts`, `engine.service.ts`, `refunds.ts`,
  `plan.service.ts`, `billing.controller.ts`, `adapters/*.ts`, `apps/api/src/signup/signup.service.ts`,
  `apps/api/src/operator/operator-plans.service.ts`, `apps/api/src/platform/problem.ts`, `apps/api/src/config/env.ts`,
  the mail catalogues, `apps/api/migrations/0860_payment_location_evidence.sql`, `scripts/ops/ip-country-update.mjs`;
  the contract (`gen.mjs`, `openapi.yaml`, `API.md`, the generated client, `errors.md`, the Postman collection).
- **Tests:** unit `location.test.ts` (the decision table over every combination of currency, card, billing and IP
  country; country codes; the stored evidence; `IpCountryTable` over IPv4, IPv6 and IPv4-mapped addresses),
  `cashfree.test.ts` (`cardCountryOf`); e2e `payment-location.e2e.test.ts` (9, with the fixture
  `ip-country.fixture.csv`: Indian card outside INR refused and refunded with the audit, the operator's view and the
  funnel count, then paid in INR after India is set; no card country with an Indian address refused; foreign card an
  export with the evidence on the invoice; billing and address abroad an export; INR Indian card GST; INR foreign card
  GST refunded; UPI Indian; INR with disagreeing billing and address India with the mismatch; a saved Indian card's
  renewal an approval, its approval with the same card refused); `plan-currency.e2e.test.ts` updated (its provider
  reports no card country).
- **For the founder (FOUNDER-TODO):** the chartered accountant to confirm the rule; the monthly DB-IP download and
  `IP_COUNTRY_DB` on the servers; the console's location mismatches monthly.
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 28/28; API unit 1219 (37 of them
  new: the decision table, the IP table); API e2e on a fresh Postgres 18, direct 1422/1422 and through PgBouncer
  1422/1422, `assert-no-skips` clean (the pooled `razorpay.e2e` paid sign-up test failed once under load and passed
  on the rerun of its chunk and alone); mock Playwright 1255 passed; `gen.mjs` (openapi current, additive only),
  `gen-api-md --check`, `gen-dev-docs --check`, api-client `--check`, UI-API parity 0 problems, Redocly build,
  migration classifier OK (0860: 10 expand), Prisma `db:pull` reproduces `schema.prisma`; `i18n-check` 0 problems,
  `rtl-check` clean, `format:check` clean; gitleaks 8.30.1 on a clean `git archive HEAD` export: no leaks.

### B.115 The billing e2e suites take each other's rows: the 8-day sweep, a shared test country, the country currencies, fixed addresses - 2026-12-16 (unreleased, in 0.8.3)

- **Found by CI** on `main` (`1f33614d`, Postgres 18, through PgBouncer only): `prices.e2e.test.ts:501`, "Create an
  organisation offers the same choice ... and takes provider_id", got `400 payment-verification-failed` instead of
  `201`. The B.114 agent also saw `razorpay.e2e`'s paid sign-up fail once under load through PgBouncer.
- **Cause:** a race between suites; the product is not wrong. `payments-review.e2e` (B.102 regression tests) ran
  `UnfinishedSignupsSweep.run(now + 8 days)` with no scope. With the clock 8 days ahead, every paid creation in the
  shared database without an organisation and not yet claimed counts as "unfinished": the sweep abandons and refunds
  it. An in-app creation (and a public paid sign-up) on the fake provider is paid, then claimed
  (`claimForCreation`, B.102). When the sweep ran in that gap, the claim found the row abandoned and refused it as
  `abandoned`, which the API answers as `payment-verification-failed`.
  - The other hypotheses were ruled out. Providers: the test's two providers are its own (routed for XH only), and the
    error is not `provider-unavailable`. Currencies: a provider without INR is never offered. `fakeProviderControl`: a
    module global per vitest worker, and each suite sets it in `beforeEach`.
  - Evidence 1: temporary logging of every `refused(reason)` and every row the sweep took, while the billing folder
    ran repeatedly. Every 8-day sweep took all unclaimed paid rows of the database, other suites' rows and `signup`
    rows included.
  - Evidence 2: a controlled reproduction. A temporary delay before the claim, and the same unscoped 8-day sweep
    during it, gave exactly the CI error through PgBouncer, with the log line
    `REFUSED abandoned at BillingEngine.claimForCreation`. This happened for the in-app creation and for the public
    paid sign-up (`razorpay.e2e`'s path, reproduced with the fake provider). With the sweep scoped to other rows, both answered `201`.
  - Production is not affected: the scheduler runs the sweep with the real clock, so it only takes rows paid 7 days
    ago or earlier, and a creation claims its row within the same request.
- **Fix:**
  - `UnfinishedSignupsSweep.run(now, { only })` takes subscription row ids, like `runRenewals` and
    `expireCheckouts`. The scheduler calls it unchanged.
  - payments-review sweeps only its own row (`sweepOnly`). payments.e2e passes `only` too.
  - New regression test in payments-review: a scoped 8-day sweep takes its row and leaves another fresh paid creation
    claimable.
- **Found while repeating the billing folder, and fixed:**
  - `public-prices.e2e` used `XJ`, which is plan-currency's paying country. Its `XJ -> XBB` rule, and the delete in
    its `afterAll`, removed plan-currency's `XJ -> XBC`, and plan-currency failed 3 tests (`wanted_currency` USD,
    fallback INR). public-prices now uses its own codes from the registry: `XE` and `XF`. `XU` was also
    payments.e2e's routing country.
  - prices.e2e's `setException` reads the country currencies and puts the whole list back (`PUT` replaces it). This
    could undo another suite's rule. New `withCurrencyRulesLock` and `setCurrencyRules` in `test/billing/support.ts`
    use an advisory lock, like the routing lock of B.104. The read and replace holds the lock, and so does every
    fixture insert or delete of a currency rule (plan-currency, public-prices, payment-location, prices' `afterAll`).
  - The ETag test of `GET /v1/public/prices` failed when another suite priced or removed XTS or XBC between its two
    requests, because the answer lists every currency. It now asks again when the tag changed, and still fails on an
    unchanged tag answered `200`.
  - payments-review's unsigned-PayU test sent from fixed addresses (`203.0.113.70-75`). The suite's limit of 6 public
    billing requests per address counts in the shared throttle table, so the seventh run within one window got `429`.
    The test now uses fresh addresses.
- **Verification** on an own stack (compose `-p atflake2`, ports 65010-65090: Postgres 18, PgBouncer 1.26.1 with the
  repo's configuration, Mailpit, MinIO, ClamAV; `down -v` after):
  - Before the fix: the first 9 runs of the billing folder through PgBouncer failed 5 times (plan-currency in 3 runs,
    the PayU `429` in 4, the ETag in 1). The prices race itself did not show in them: its gap is a few milliseconds,
    so it was reproduced with the controlled delay above.
  - After the fix, rebased on `main` with B.114 (117 billing tests): the billing folder 30 times in a row through
    PgBouncer, 30/30, and 30 times direct, 30/30.
  - The whole API e2e as `ci.yml` runs it, on a fresh database each time, `assert-no-skips` with 0 skipped:
    - Postgres 18: direct 1423/1423, through PgBouncer 1423/1423.
    - Postgres 16: direct 1423/1423, through PgBouncer 1423/1423.
  - `tsc`, ESLint and Prettier are clean on the changed files.
  - A harness note, not a product issue: a direct loop started right after 30 pooled runs failed with "remaining
    connection slots are reserved". PgBouncer kept its idle server connections (up to 16 per database user, for 600
    s), against Postgres' 100. One failed `beforeAll` then left enabled providers routed and polluted the next runs.
    CI runs direct first, on a fresh service, so it never meets this. The direct loop was run again on a fresh
    database.

### B.116 Paddle (Paddle Billing) as the Merchant of Record for customers outside India, built without a Paddle account - 2026-12-16 (unreleased, in 0.8.4)

- **Decided** (plan decision 37, INTERNATIONAL-PLAN step 4): outside India a Merchant of Record sells, charges and files
  the local tax and invoices; Paddle first. The client cannot open a Paddle account yet, so it is built from Paddle
  Billing's current API reference (developer.paddle.com, read 2026-12-16, API version 1), a fake Paddle server and an
  opt-in sandbox check.
- **Built** (ED-89, [payments.md section 11](engineering/payments.md)): (1) the provider kind `paddle` (client-side
  token public, API key and notification secret encrypted, the mode from the token; Test connection `GET /event-types`
  and the Starter and Pro products prepared once, `settings.product_ids`; tax category `saas` by default); Paddle's
  currencies without INR (USD, EUR, GBP when not set), offered first for a paying country outside India, never in
  India. (2) Checkout: a Paddle transaction with a non-catalog price at our price list's price (`tax_mode: external`,
  the plan's product, our references in `custom_data`), opened with Paddle.js's overlay; verified by fetching the
  transaction (paid or completed, currency, subtotal). (3) The subscription `billed_externally` (migration 0870): never
  charged by our renewal job, 24 hours' margin for Paddle's renewal before our grace, no GST invoice of ours; Paddle's
  subscription is the mandate token; the payment keeps Paddle's invoice number, total with tax and collected country.
  (4) Webhooks (`Paddle-Signature` `ts:body` HMAC-SHA256 hex in constant time, any `h1`, 5 minutes, event ids once,
  the state fetched): a renewal recorded from `transaction.completed` for Paddle's billing period; `subscription.past_due`
  starts the grace; canceled, paused or a scheduled cancellation end ours at the period end (undone when Paddle undoes
  it); the lapse cancels Paddle's subscription. (5) Cancel at Paddle first (`next_billing_period`, `502` and nothing
  changed when it fails); Change plan `PATCH` of the same subscription with `prorated_next_billing_period`;
  "Approve your renewal" refused, Paddle's update-payment-method link instead. (6) Operator refunds as adjustments
  (full, or partial with its tax in proportion; pending until `adjustment.updated`; Paddle's credit note). (7) Paddle's
  invoices in `GET /v1/plan/invoices` (`issuer: paddle`) and their PDF fetched through our API. (8) India: refused
  before anything is recorded when the billing country, the IP country or the last card says India (`409
  payment-location-mismatch`, nothing charged); a Paddle-collected address in India refuses the payment after it
  (refunded in full through Paddle, Paddle's subscription cancelled at once). (9) Web: the overlay checkout, the
  plan page's Paddle lines, "Issued by Paddle", the operator's Paddle fields; Billing details' last sentence for a payer
  outside India now says Paddle adds the local tax (six languages); the edge's `payment=` permission allows Paddle's
  checkout frames.
- **Files:** `apps/api/src/billing/adapters/paddle.ts`, `billing/paddle/paddle-api.ts`, `signatures.ts`,
  `adapters/adapter.ts`, `adapters/phase2.ts`, `providers.service.ts`, `engine.service.ts`, `plan.service.ts`,
  `operator/operator-payments.service.ts`, `operator.schemas.ts`, `outbound/outbound.ts` (PATCH), `config/env.ts`
  (`PADDLE_API_BASE_URL`, tests only), `migrations/0870_paddle_merchant_of_record.sql`, `scripts/paddle-live-test.mjs`,
  `test/support/fake-paddle.ts`; web `lib/plan/paddle-checkout.ts`, `settings/plan-screen.tsx`, the operator's provider
  dialogs, the mocks, six catalogues; the contract (`gen.mjs` block `[PADDLE]`, `openapi.yaml`, the client, the
  Postman collection).
- **Tests:** unit `billing/paddle/paddle.test.ts` (23: the signature with rotation and malformed headers, every
  webhook type reduced, transactions and subscriptions as facts, each adapter call's body on Paddle-shaped fixtures,
  refunds full and partial, cancel rules, plan change, the connection test's products, the HTTP client's headers,
  errors and retries); e2e `test/billing/paddle.e2e.test.ts` (12, direct and pooled: the console and the products;
  checkout to `transaction.completed` to an active plan with Paddle's invoice and PDF and no invoice of ours; the
  page's confirmation before Paddle linked the subscription; a renewal by webhook while our scheduler charges nothing;
  past due, grace, Paddle's cancellation, lapse, Free; cancel from our page (Paddle down: 502, nothing changed); a
  cancellation made and undone at Paddle; plan change; operator refunds as adjustments settled by webhook; signature
  wrong, stale, tampered, missing, replayed; India refused before and after); web unit (Paddle checkout helper, plan
  page, provider dialog, headers) and mock Playwright (payment providers, plan currency).
- **Not verified** (no Paddle account; FOUNDER-TODO): the real sandbox's acceptance of the non-catalog price with a
  product id and `tax_mode: external` and its renewals at that price; `custom_data` copied from an API-created
  transaction; `subscription_id` on `transaction.completed`; `payments[].method_details`; the partial adjustment's
  amount basis; Paddle.js's hosts for a future script policy; the overlay inside our page (the mock stands in).
  `scripts/paddle-live-test.mjs` was only run for its skip and its refusal of live keys.
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 32/32; API unit 1242, web unit 1654;
  API e2e on a fresh Postgres 18 (Postgres 16 not run locally), direct 1435/1435 and through PgBouncer 1435/1435,
  `assert-no-skips` clean; the billing folder also 128/128 pooled before the merge of main; mock Playwright 59
  (payment-providers, plan-currency, plans, prices); `gen.mjs` (openapi current, additive), `gen-api-md --check`,
  `gen-dev-docs --check`, api-client `generate:check`, UI-API parity 0 problems, Redocly build; migration classifier
  OK (0870: 18 expand); Prisma `db:pull` reproduces `schema.prisma`; schema lint and role audit OK; `i18n-check` 0
  problems, `rtl-check` clean, `format:check` clean; gitleaks 8.30.1 on a clean `git archive HEAD` export: no leaks.
- **Review follow-ups (before the merge):** Name and settings no longer offers the card/UPI restriction for a Paddle
  provider; the checkout load-failure text also names `cdn.paddle.com` and `buy.paddle.com`; the invoice card's
  subtitle no longer says "Our GST tax invoices" (Paddle's invoices are in the list too). Six languages each.

### B.117 Backups with a timed restore drill, monitoring ready to switch on - 2026-12-17 (released in 0.8.5)

- **Decided:** pgBackRest (not WAL-G, not a plain nightly `pg_dump`) for PostgreSQL on one server: continuous WAL
  archiving plus a nightly full backup to an S3-compatible bucket, encryption before upload, retention by time,
  `verify`, parallel restore and delta restore in one packaged tool; a nightly encrypted `pg_dump` as a second line.
  The reasoning is in [backup-and-restore.md](engineering/runbooks/backup-and-restore.md) section 1. Error tracking
  through a small Sentry-protocol reporter of our own instead of the Sentry SDKs (they would bring a second
  OpenTelemetry set-up into the api, a native module the Expo Go check refuses, and new packages younger than the
  release-age rule allows for some); [monitoring.md](engineering/monitoring.md).
- **Built (M6-MON-03):** `docker/backup/` (an image on `postgres:18` pinned by digest with `pgbackrest=2.60.1-1.pgdg13+1`,
  published 2026-11-17; scripts `at-backup`, `at-restore`, `at-dump`, `at-backup-metrics`, `at-s3`,
  `at-stanza-init`, `at-dev-certs`), the overlay `docker/backup/compose.backup.yml` (WAL archived asynchronously with
  `archive_timeout=60`, `aes-256-cbc` repository encryption, 35 days of retention, a MinIO over HTTPS standing in for
  R2, the restore and side-server services), `scripts/backup/restore-drill.sh`. Two findings fixed on the way and
  written into the runbook: the database container needs `init: true` (without it the asynchronous archiver's
  orphaned child is reaped by the postmaster as PID 1, which treats it as a crashed backend and restarts in a loop),
  and a recovering server needs `max_connections` at least the primary's (300).
- **Built (single organisation, M6-TOPS-02 part):** `tenant:export --slug <slug> --out <file.zip>` in the api CLI
  (`apps/api/src/data-export/tenant-archive.ts`): the Settings > Data export archive of one organisation built under
  its row-level security from any database (a side server restored to a point in time), nothing written to it.
- **Built (M6-MON-01/02):** error reporting for api, worker, scheduler, web and phone (`packages/schemas`
  `error-reporting.ts` for the scrubbing, the envelope and the DSN; `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`,
  `EXPO_PUBLIC_SENTRY_DSN`, off when empty; no user, IP, body, header, cookie or query string; emails, bearer tokens,
  keys and long hex or base64 runs replaced in every text; 5xx in the problem filter, failed jobs in the worker, crashes,
  the web's new error page, the phone's root); `DependencyStatusService` and `/status` on the internal ops port
  (database through PgBouncer or direct, sign-in database, jobs per queue with the oldest ready age and failures in
  the last hour, the worker's last completed job, storage, mail `verify()`, connections, size, WAL archiving; cached
  30 s, 5 s per check) with eight new gauges; the public `/readyz` and `/v1/health` answer `"error": "unavailable"`
  for a failed dependency and log the message; `docs/engineering/monitoring/alert-rules.yml` (26 rules: availability
  and error budget burn, p95, queue age and failures, worker heartbeat, outbox dead letters, payment webhooks, mail,
  connections and pool waits, disk, WAL archiving, backup age, missing backup metrics, failed backups and dumps) with promtool unit tests; eight runbooks
  in `docs/engineering/runbooks/`.
- **Tests:** unit `packages/schemas/src/error-reporting.test.ts` (10), `apps/api/src/observability/error-reporting.test.ts`
  (3), `apps/api/src/health/dependency-status.test.ts` (2), `health.controller.test.ts` (no error text leaks), web
  `lib/error-reporting.test.ts` (3), mobile `lib/error-reporting.test.ts` (3); e2e
  `test/data-export/tenant-archive.e2e.test.ts` (two organisations: the archive holds the first one's asset and file
  and nothing of the second; an unknown slug refused; no export row written); promtool `test rules` (backup too old,
  WAL archiving stalled, queue backed up, error budget fast burn; firing and quiet cases).
- **The drill (2026-12-17, PASS):** 119 MB, 119 tables; latest restore and point in time T1 each into a fresh volume
  with every table's row count and checksum equal and 390 lines of roles, memberships, RLS flags, policies and grants
  equal; migrations clean; the api ready on the restored database, the demo viewer signed in, 6,016 assets listed;
  Acme at T1 from a side server, 5,710 asset rows and no Globex id in the archive; the logical dump restored with every
  table equal; every bucket object checked encrypted; `pgbackrest verify` clean. Timings: last commit to the bucket
  48.5 s (RPO 15 min), disaster to the first signed-in request 34.0 s (RTO 4 h), point in time 21.4 s, one
  organisation 33.6 s; the table is in the runbook section 7.
- **Not verified:** the real R2 bucket (its TLS, speed and object lock), a production-sized database, Postgres 16
  with pgBackRest (the image is 18), GlitchTip receiving an event (the envelope format is tested against the protocol
  description, not against a server), the web error page in a browser, the phone reporter on a device, the alert
  rules in Grafana Cloud. Cancel, the retention window and the scheduled purge of M6-TOPS-02 are not built (the
  plan is in [STATUS.md](STATUS.md) section 3d).
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 32/32 (unit: api 1247, web 1657, mobile 537, schemas 69); API e2e on a fresh Postgres 18 with PgBouncer (own compose project), direct 1356/1356 in 130 files with no skips (the S3 and ClamAV variants not generated: no MinIO or clamd in this run), the affected folders (data-export, health, api-conventions, retention) through PgBouncer 81/81; the drill above; promtool 3.16.0 `check rules` (26 rules) and `test rules` SUCCESS; `i18n-check` 0 problems, `rtl-check` clean, `format:check` clean; gitleaks 8.30.1 on a clean `git archive HEAD` export: no leaks. Not run: the whole e2e suite through PgBouncer, Postgres 16, Playwright.

### B.118 Load test and capacity model of one server (M6-MON-04) - 2026-12-17 (released in 0.8.5)

- **Built:** `loadtest/`: k6 1.3.0 in Docker (pinned by digest, released more than two weeks ago); an imitated Cloud
  server (`loadtest/compose.loadtest.yml`: PostgreSQL 18, PgBouncer 1.26 in transaction mode, the production api,
  worker, scheduler and ClamAV pinned to the same 4 CPUs with memory limits adding up to about 8 GB; own compose
  project `atload` and ports 42000-42099); a seed of 402 organisations and 1,809,420 assets (4.5 GB) through the demo
  seed's code path, with tiers of 400,000, 25,000, 2,500 and about 200 assets; the realistic request mix (scan, detail,
  list, search, filter, dashboard, check-out/check-in, reports, CSV export, public prices, sign-ins) at a fixed arrival
  rate; sign-in bursts and wrong-password floods from one and from 5,000 addresses; an argon2 CPU benchmark; a sampler
  of CPU, memory, database connections, PgBouncer and the api's pool; a summary generator
  (`loadtest/results/summary.md`); the on-demand CI smoke (`.github/workflows/loadtest.yml`, `loadtest/smoke.sh`).
  The load password is generated per run, never stored in a file of the repository.
- **Measured** ([capacity.md](engineering/capacity.md)): one 4 vCPU / 8 GB server serves **about 50 requests a second**
  of the mix well (p95 177 ms, no errors, 214% of 400% CPU, 5 minutes); from **60-80 a second** a queue builds every
  minute or two (p95 2-10 s); at 100 a second 16% of the requests failed. **CPU breaks first**, shared by PostgreSQL
  (whole-organisation counts and reports of the 400,000-asset organisations: assets summary about 119 ms, inventory
  report 458 ms, global search 42-91 ms) and the api's one Node process. argon2id: 18 ms of CPU per check alone,
  24-33 ms when several run at once (about 40 a second per core); 30 correct sign-ins a second leave the other tenants
  served normally (their scan p95 44 ms), 60 a second take more than 2 CPUs and everyone waits (p95 2.6 s). Wrong
  passwords: one address at 20 a second is cut off after 30 (then `429` in 5.5 ms, no argon2 work); 5,000 addresses at
  40 a second cost 212% api CPU but the others' scan p95 stayed 141 ms.
- **Fixed:** (1) `DB_POOL_MAX` default 10 to **20** (`apps/api/src/config/env.ts`): with 10 the api queued at
  80 requests a second while PostgreSQL had CPU left (p95 4.1 s; with 20 and a PgBouncer pool of 24, 308 ms). (2) A
  request that cannot get a database connection within the transaction start timeout now answers **`503`
  `unavailable` with `Retry-After: 5`** instead of a `500` (`problem.filter.ts`, unit tests; the `unavailable` code
  was already in the contract, so the contract is unchanged). (3) The load stack's PgBouncer pool is 24 (to copy into
  the Cloud's PgBouncer).
- **Recommended** (open items below): cache or pre-compute the whole-organisation counts of the dashboard and assets
  summary for large organisations; a trigram index for global search; a second api process only with more CPUs (on 4
  CPUs it made things worse: 37% errors at 80 a second); the pilot on 4 vCPU / 8 GB (up to about 250 organisations or
  1 million assets), the launch on 8 vCPU / 16 GB plus the standby.
- **Not verified:** a real VPS (the imitation shares a development host with other workloads, so results are noisy); 8
  vCPU (estimated, not run); the 100 requests a second target on any size; webhooks deliveries under load (they are
  paused in the seed); imports, label PDFs and mobile sync under load; Coolify's proxy and TLS; disk of a VPS
  (DataFileRead and WAL waits were seen); memory over hours (runs were 3-5 minutes); sign-in floods from far more
  addresses (the edge's job, M6-SEC-03).
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2`: 31/32 at once, the 32nd (web unit,
  `imports.test.tsx`, a 15 s timeout on a loaded machine; not touched here) 58/58 on its own; API unit 95 files; API e2e
  through PgBouncer on the load stack: `api-conventions`, `health`, `platform-services` 77/77 and `test/auth` 136/136
  (the full suite and Postgres 16 not run); `format:check` clean; ESLint on `loadtest/` clean.

### B.119 An enforcing Content Security Policy, hardened containers, a nightly DAST and the ASVS L2 re-walk - 2026-12-17 (released in 0.8.5)

- **Asked** (M6-SEC-03, security review SR-16; everything that needs no outside account): a strict CSP for the web
  app, the website and the docs; non-root, read-only containers without capabilities; OWASP ZAP against a local
  production-like stack with every finding triaged; the ASVS L2 table walked again.
- **Built** (ED-92, ADR 0002 amendment 2026-12-17):
  1. **CSP.** `pnpm build` of each app writes a meta CSP with `script-src 'self'` and the SHA-256 hashes of the page's
     inline scripts into every HTML file (web: 76 pages, 304 inline scripts; website 84 pages; docs 261 pages); the
     static servers send `default-src 'none'` and every other directive and merge the page's directives into the
     header. Web app: providers' script hosts (`checkout.razorpay.com`, `sdk.cashfree.com`, `cdn.paddle.com`),
     frames (`api.razorpay.com`, `buy.paddle.com`, `sandbox-buy.paddle.com`), PayU and Cashfree form posts, the
     files and API origins from configuration, `'wasm-unsafe-eval'` for the ZXing scanner; `style-src 'unsafe-inline'`
     kept (web, docs). Website: `style-src 'self'`, `connect-src` the API origin. Docs: Pagefind's WebAssembly and
     worker, Redoc's logo. Zod's `Function` probe switched off (`validateWithoutEval`), so no `'unsafe-eval'`.
  2. **Headers.** CORP `same-origin`, `X-Permitted-Cross-Domain-Policies: none` (sites and API),
     `Origin-Agent-Cluster`, more denied features in `Permissions-Policy` (`browsing-topics` left out: Chrome reports
     it unknown); HSTS and `upgrade-insecure-requests` only behind HTTPS, also on proxied `/v1` answers; COEP not sent
     (would block the providers), COOP stays `same-origin-allow-popups`.
  3. **Static servers** (web, site, docs): 405 for anything but GET and HEAD (a POST to a page used to get the page),
     HEAD without a body, error answers with the security headers and `Cache-Control: no-store`, a 502 that no longer
     shows the upstream's error text, `report-uri /__csp-report` with `--csp-report=<file>`.
  4. **Production web image** (`apps/web/Dockerfile` target `runtime`; compose `web-static`, profile `static`). The
     web Dockerfile's build stage now copies `scripts/` (the web unit tests import `scripts/ci`; the image build was
     broken before this change).
  5. **Containers.** `x-locked-down` / `x-hardened` anchors in `docker-compose.yml`: `read_only`, `cap_drop: [ALL]`,
     `no-new-privileges`, a 256 MB `/tmp` tmpfs (worker: a `workertmp` volume); `API_READ_ONLY=false` switches the
     read-only root off. `compose-smoke.sh` step 7 asserts it.
  6. **DAST.** `scripts/ci/dast.sh`, `scripts/ci/dast-api-key.mjs` (the demo Owner with the demo TOTP, a key with the
     49 permissions a key may hold), `docker/zap/baseline.conf` and `api.conf` (the triage), `.github/workflows/dast.yml`
     (nightly 02:15 UTC and manual, no secrets). ZAP 2.17.1 pinned by digest (image of 2026-11-29).
  7. **Tests that fail on a violation.** Web mock and real e2e, website and docs e2e: a console watcher per test and
     the server's report log checked by a global teardown; `e2e/csp.spec.ts` (6: the policy, Razorpay, Paddle,
     Cashfree's popup and PayU's form post from stand-ins on the providers' real hosts, and an injected inline script
     and foreign script blocked). axe is injected with `page.evaluate` (an injected `<script>` is now blocked).
- **ZAP findings and triage** (2026-12-17, against the hardened stack):
  - Baseline (web image): 64 rules passed, 4 reported, all triaged in `baseline.conf`: 10049 cacheable content (by
    design; the real gap, error answers without `Cache-Control`, fixed with tests), 10055 `style-src 'unsafe-inline'`
    (accepted, ED-92), 10109 modern web app (informational), 90004 COEP/COOP (deliberate, the providers). Rerun after
    the fix: 0 warnings.
  - API scan: 120 rules, 349 operations imported (826 URLs). The first full run (with the rate limit lifted) found
    two **real server errors**, both fixed with tests: `POST /v1/integrations/snipeit/test` answered 500 for a
    token with a line break (ZAP 30002 format string and 100000; Node refuses it as a header value): the token is now
    trimmed and must be visible ASCII; `PUT /v1/plan/billing-details` answered 500 for a NUL character (PostgreSQL
    `22021`): `ZodValidationPipe` now refuses any input with U+0000 as 422 (body) or 400 (query, path) for every
    route. Rerun on a fresh stack: 0 warnings, 0 failures. Informational only (documented in `api.conf`): client
    errors for made-up ids and attacks (400 282, 404 571, 401 45, 403 39, 422 31, 429 15 from the sign-in throttles,
    409 3), the sign-in operations, ids in filter parameters, `no-store` answers. The API stayed ready after every scan.
  - Fixed on the way: the key script signed in as the Asset Manager (`admin@`; the Administrator is the Owner, with
    two-step verification), and the demo organisation's plan limit (it wins over `RATE_LIMIT_PER_MINUTE=0`) answered
    429 to most of the first API scan: `dast.sh` now lifts it with `cli tenant:api-limit --per-minute unlimited`.
- **ASVS L2 re-walk** (security-review-2026-12.md section 4): 1.2.1, 9.1.1, 11.1.2 (met since 0.5.5), 14.2.2,
  14.2.3 (partly, accepted: the providers' scripts cannot carry SRI), 14.4.3 (met), 14.4.5, 14.4.7 and a DAST row
  updated; the remaining gaps listed with owners. SR-16 fixed.
- **Not verified:** the real checkouts of Razorpay, Cashfree, Paddle and PayU under the policy (stand-ins from their
  hosts only; FOUNDER-TODO); the policy on a real domain over HTTPS and at Coolify's proxy; the GitHub workflow itself
  (not run on GitHub); ZAP's active tests of operations with an `{id}` (made-up ids stop at 400/404); Caddy and
  CloudFront variants of the header (documented, not run).
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2` 32/32 (api unit 1244, web unit 1669,
  site 199, docs 12, schemas 59); web mock Playwright 1264/1264 with no CSP report (only the two the enforcement test
  provokes on purpose); web real-stack e2e on the hardened compose stack 103 passed, 1 skipped, 1 failed
  (`loaner-desk` "takes the three devices back", a timing race in the desk's feedback; 3/3 on rerun), no CSP report;
  the real-stack subset against the production web image (`web-static`) 30/30 and a tour of ten screens signed in
  with 0 CSP console messages; website e2e 66/66; docs e2e 38/38 twice (the two search tests now press the shortcut
  until the page is hydrated: they failed now and then on a busy machine); API e2e `api-conventions` and
  `integrations` 60/60 (direct); `compose-smoke.sh` PASS with the hardening step (`CapEff` 0, `/app` read-only,
  `/tmp` writable); the ZAP runs above; `format:check` clean; `i18n-check` 0 problems, `rtl-check` clean (no UI
  text changed); gitleaks 8.30.1 on a clean `git archive` export of the committed tree: no leaks.

- **Merge follow-up (B.117 with B.119):** the enforcing policy's `connect-src` would have blocked the web app's error
  reports to GlitchTip (B.117), so the policy lists the error tracker's origin when error reporting is on
  (`webCsp({ errorOrigins })`; the static server's `--error-origin` / `WEB_ERROR_ORIGIN`, by default the origin of
  `NEXT_PUBLIC_SENTRY_DSN`), with a unit test; unset, nothing is added.

### B.120 The lawyer's pack: personal data inventory, subprocessors, security page, incident response, support process - 2026-12-16 (released in 0.8.5)

- **Asked** (founder): give the lawyer a precise factual basis and our own operational drafts for the Privacy policy,
  Terms and DPA (India DPDP Act, GDPR, UK GDPR); no final legal texts, no legal advice. Stories M4-CLD-03, M6-SEC-04,
  M6-GTM-02 (drafts ready; no checkbox ticked).
- **Written** (`docs/legal/`, each marked "DRAFT FOR THE LAWYER"): `lawyer-brief.md`, `data-inventory.md`,
  `subprocessors.md`, `security-page-draft.md`, `incident-response.md`, `support-process.md`. FOUNDER-TODO's lawyer
  items point to the brief.
- **Method:** every statement checked against the code at `a35c96ff` (0.8.4), not against earlier docs: the migrations
  and `prisma/schema.prisma` (every table holding personal data), `config/env.ts` (every retention and timeout default),
  `retention/person-erasure.ts` and `tenant-purge.ts` (what erasure and the purge delete, anonymise and keep), the job
  catalogue (what expires by itself), the billing adapters (what goes to each payment provider), `logging/logger.ts`
  (what request logs contain), the web, site and docs sources (every cookie and `localStorage`/`sessionStorage` key by
  name, third-party scripts), `apps/mobile/app.json`, `package.json` and `src/lib/storage.ts` (permissions, SDKs, what
  the phone stores and sends). Provider DPA links only where certain (Cloudflare, AWS); the rest "to confirm".
- **Findings recorded, not fixed** (they need the lawyer's or the founder's decision first; [lawyer-brief.md](legal/lawyer-brief.md)
  section 6): 17 discrepancies between the website's privacy, terms and security drafts and the code (D-1..D-17, for
  example: four payment providers and Paddle as seller where the draft names Razorpay only; card network, last 4 digits
  and issuing country are stored; R2 cannot be limited to India; no automatic organisation deletion and no timing;
  non-payment leads to grace and Free, never suspension; the phone sign-in lasts up to 90 days); 10 product gaps
  (F-1..F-10): no time-based deletion of expired session rows, security events, the operator audit, notifications and
  support messages; ended sign-ups cleared only when about 1 in 100 later sign-ups triggers the sweep; the sign-up
  email kept in `tenant_plan` after erasure; erasure keeps audit diffs, IPs and free-text notes; no Terms/Privacy
  acceptance at sign-up and no links in the web app; the `auth.new-login` mail template is never sent; no in-app
  erasure of a person without a login; no log retention; backups not built. The website's legal page texts were left
  unchanged on purpose.
- **Verification:** documentation only (no code, no migration); `pnpm format:check` clean (`/docs` is outside
  Prettier's scope); every relative link in the six files resolves.

### B.121 Privacy fixes from the lawyer's pack: retention periods, Terms acceptance, erasure from the web app, the New sign-in email - 2026-12-17 (released in 0.8.5)

- **Asked** (founder): fix the product gaps F-1, F-2, F-3, F-6, F-7, F-8 and F-9 of
  [lawyer-brief.md](legal/lawyer-brief.md), each claim checked in the code first; periods as proposals for the lawyer.
- **Checked before changing:** every F-item held at `647f585b`: no expiry for `identity.session`, `security_event`,
  `operator_session`, `operator_audit`, `app.notification`, `app.support_request`; the sign-up sweep was the 1 % inline
  call in `SignupService.signUp`; `person-erasure.ts` never touched `tenant_plan.signup_email`; `auth.new-login` had a
  template and no caller; no Administrator route to erase a person; `POST /v1/signup` had no acceptance field. No
  legal hold exists in the code; invoices and credit notes are never deleted (unchanged).
- **Built** (ED-93, migration 0880, expand-only, FORCE RLS on the new tenant table `app.person_erasure`):
  `retention/record-retention.ts` (daily in the partition job and `cli retention:run`, as `app_retention`, batched,
  each batch audited as `operator.retention.records_purged`, idempotent; the operator audit's purge, erasure and
  billing rows kept); the scheduled sign-up sweep (secrets cleared a day after expiry, rows after 30 days; the inline
  sweep removed); `accept_terms` on sign-up (422 without it; time and `LEGAL_TERMS_VERSION` on the sign-up and the
  login; in the data export); the web sign-up checkbox and the Terms/Privacy links (sign-in page, Help, account menu);
  `POST /v1/people/{id}/erase` and the person page's Erase dialog (Administrators; the scheduler's
  `person.erasure-requested` job and the hourly run erase with the `person:erase` code; refused for a login, an API
  key, the operator-only cases); erasure clears `tenant_plan.signup_email`, `tenant_overview.owner_email`, the
  sign-ups and organisation-less security events of the address; the New sign-in email (`new-device.service.ts`:
  device cookie `__Host-at_device` or the phone's device id, hashed; 90 days; not the first sign-in or support
  sessions; 3 an hour; mail texts in six languages). Request logs: [runbook](engineering/runbooks/request-log-retention.md).
- **Also fixed:** `test/operator/support-requests.e2e.test.ts` replayed migration 0700's backfill over every
  organisation of the shared database, re-copying the console copies of a person `support-request-erasure.e2e.test.ts`
  had just erased (a race between files, 2 of 3 full runs here); the replay now covers its own organisation only.
- **Verification** (fresh PostgreSQL 18, PgBouncer 1.26, Mailpit; compose project `atgaps`):
  - migrations twice (second a no-op); `schema:lint` OK (0 violations, role audit OK); migration classifier OK (0880
    expand, one index without CONCURRENTLY marked compatible); `db:pull` reproduces `schema.prisma`;
  - contract: `gen.mjs`, `gen-api-md`, the api-client and `gen-dev-docs` in `--check` mode up to date (370
    operations), `ui-api-parity` 338 actions, 0 problems; `i18n-check` 0 problems in every set; `rtl-check` clean;
  - `pnpm turbo run lint typecheck test build --concurrency=2`: 32 of 32 tasks (api 1264 unit tests, web 1677, site
    199); `pnpm format:check` clean;
  - API e2e on a fresh database, direct: 131 files, 1362 of 1362 passed; through PgBouncer: 1362 of 1362 passed;
    `assert-no-skips`: none skipped in either; the new `test/retention/privacy-gaps.e2e.test.ts` proves the periods (two batches of
    two, kept actions, idempotent second run), the erase endpoint (403 API key and Viewer, 409 login, 404 other
    organisation, 202 twice, the run, 409 after), that no text or JSON column of `app` or `identity` holds the erased
    address outside the audit log and the billing tables, and the New sign-in email (none at the first sign-in or the
    same browser, mailed for a new browser and a phone, the fourth in an hour not);
  - web mock Playwright: 244 tests of the sign-up, sign-in, people, help, shell, accessibility, CSP, languages and RTL
    specs passed (port 44090).
- **Not verified:** the real Cloud log rotation (no server yet); the scheduler's job end to end in a running stack
  (the job handler calls the same function the e2e test calls); a real phone (the mobile path is covered by the e2e
  test through the API); the retention run's duration at scale (about 7 ms per organisation here: about 70 s a day at
  10,000 organisations).
- **Follow-up** (2026-12-17, merge of B.123 and B.124): the retention test's "a second run deletes nothing" asserted
  the second run's GLOBAL counts, which fail when `test/operator/support-requests.e2e.test.ts` plants backdated support
  messages at the same time. It now snapshots the test's own rows (its organisation's sessions, notifications,
  deliveries and support messages, its security events, operator audit rows and sign-ups) before the second run and
  asserts none of them changed or disappeared and none of them is past its period.

### B.122 Cancelling an organisation (purge after a window, legal hold, tombstone) and the storage clean-up after 12 months over the plan, off by default - 2026-12-17 (released in 0.8.5)

- **Asked** (M6-TOPS-02, M6-TOPS-05): a cancelled state with a purge after a window, undo, legal hold, a tombstone and
  mails to the Administrators; the storage clean-up of ED-81 built exactly to the backlog and switched off.
- **Built** ([ED-94](engineering/decisions.md#ed-94-cancelling-an-organisation-purge-after-a-window-legal-hold-tombstone-and-the-storage-clean-up-after-12-months-over-the-plan)):
  1. **Migrations** `0890_organisation_lifecycle.sql` (`identity.tenant_lifecycle`: cancelled at, purge after, reason,
     earlier status, last notice, legal hold; `identity.tenant_tombstone`: tenant id, hashes of slug and name, counts,
     dates, no personal data) and `0895_storage_cleanup.sql` (the clean-up state on `app.plan_usage`; `removed_at` and
     `removed_reason` on `app.attachment`; the check `attachment_purged_needs_archive` relaxed with `NOT VALID` and a
     `-- compatible:` marker). Expand-only; the classifier OK; `prisma db:pull` reproduces `schema.prisma`; the role
     audit has the new grants both ways (operator, retention, app_user reads only `tenant_id` and `legal_hold`).
  2. **Cancel** = the directory status `suspended` plus a lifecycle row, so sign-in and every API call are refused as
     for a suspension (`403 tenant-inactive`); data kept. Operator API: `POST .../cancel` (reason required, days 7-365,
     default `ORGANISATION_CANCEL_RETENTION_DAYS=30`), `POST .../undo-cancel` (back to the earlier status), `PUT
     .../legal-hold`; Reactivate answers `409` for a cancelled organisation. Each action is in the operator audit.
     Console: Cancel organisation..., Undo cancel..., Legal hold... / Lift legal hold..., the deletion day and a Legal
     hold badge on the row.
  3. **Daily job** `tenant.lifecycle` (scheduler): the last notice `ORGANISATION_PURGE_NOTICE_DAYS=7` before
     the purge (a late notice moves the purge day so that it always has 7 days; a failed mail is retried the next
     day), then the purge through the existing `purgeTenant` with the tombstone in the same transaction. Never a
     non-cancelled organisation, never one on legal hold (`purgeTenant` and `tenant:purge` refuse it too). Mails at
     cancellation and at the last notice, in the 6 languages; the export after a cancellation is made by support
     (`tenant:export`, the runbook).
  4. **Storage clean-up** (`STORAGE_CLEANUP_ENABLED=false` by default: nothing is warned about or removed): the pure
     `decideCleanup` and a daily step per organisation over its limit for 12 months: warnings 30 and 7 days before
     (in the app and by mail; a missed warning moves the day), a full data export started at the first warning and
     its expiry extended, removal only after that export succeeded, the oldest files first down to the limit, one
     file per short transaction (object deleted first, then the row marked; a crash resumes). Never removed: files of
     an open repair, an in-progress stocktake, an open assignment signature, an import not finished yet, files uploaded in the
     last 30 days; Enterprise/invoiced, legal hold and cancelled organisations are skipped. Removed files stay listed with
     "Removed (over the storage limit)". A blocked clean-up (only protected files left) is audited once and retried
     daily. Plan banner, contract fields `storage_cleanup_on` and `Attachment.removed`.
  5. **Observability:** two metrics and two alert rules (28 rules; promtool check and rule tests pass).
- **Contract:** 372 operations (3 new), regenerated `openapi.yaml`, `docs/API.md`, the developer docs and the Postman
  collection, the api-client and the UI-API parity manifest (340 web actions).
- **Not verified:** the MinIO and ClamAV variants of the file tests (not set up on this stack); the mails by eye in a
  mail client (only their text in tests); the jobs under the real scheduler and worker processes (the e2e calls the
  job functions); the phone app does not mark a removed file yet (the web app does).
- **Verification:** `pnpm turbo run lint typecheck test build --concurrency=2`: 32/32 (API unit 98 files, 1259 tests,
  with the new `decide.test.ts`; web unit 165 files, 1675 tests; `imports.test.tsx` timed out once at 15 s on the
  loaded machine and passed on the rerun, not touched here); the full API e2e on a fresh PostgreSQL 18, direct and
  through PgBouncer: **1367/1367 each, 0 skipped** (`assert-no-skips.mjs`), with the new
  `test/operator/organisation-lifecycle.e2e.test.ts` and `test/billing/storage-cleanup.e2e.test.ts`; web mock
  Playwright of the operator, files, plans, suspended-organisation and CSP specs: 89 passed (a new cancel / legal
  hold / undo test); the migration classifier OK; `prisma db:pull` reproduces `schema.prisma`; contract, API.md,
  developer docs and UI-API parity current; `i18n-check` 0 problems, `rtl-check` OK; promtool check and rule tests
  pass; `format:check` clean.

### B.123 Phone push notifications through Expo, and the App Review demo organisation - 2026-12-17 (released in 0.8.5)

- **Asked** (founder): M6-MOBL-03 push notifications (Cloud only, opt-in, tokens removed with the sign-in, generic
  payloads, Expo send and receipts) and M6-MOBL-01 the App Review demo organisation (a CLI that creates and resets it,
  a reviewer that never expires and has no MFA and cannot leave, change billing or delete the organisation, a printable
  sheet, a nightly reset, reviewer notes). Decisions in ED-95.
- **Push, built:** migration `0910_push_notifications` (expand only: `app.push_device`, `app.push_message`,
  `app.push_ticket`, all FORCE RLS through `app.create_tenant_table`, granted to `app_retention`;
  `notification_preference.push`; the delivery log's channel `push`); module `src/push` (Expo client with 100 messages
  per request, retries of network errors, 429 and 5xx, a 4xx refusal fails at once without logging the access token;
  the device store with the token encrypted by the SecretBox; the sender jobs `push.send` and `push.receipts`; the
  operations `GET`, `PUT` and `DELETE /v1/auth/push-device`); the notifier queues a push for users with a live phone and
  the type on; the Phone channel in the preferences (`push`, `push_available`) and a Phone column in the web's
  Notification settings when the server sends push; push texts (`push.<type>`) in the six languages. The token is
  removed on sign-out, every revocation, a new sign-in of the same device, password and MFA changes, disabling or
  deleting a user (an after-commit hook of the identity transaction, `afterIdentityCommit`), on erasure (the person
  erasure, `retention/person-erasure.ts`, which belongs to the retention work, now also calls `erasePushRows`) and on
  Expo's `DeviceNotRegistered`. Off unless `PUSH_ENABLED=true`; `EXPO_ACCESS_TOKEN` optional.
- **Phone app:** `expo-notifications` 58.1.11 (SDK 58, older than two weeks; the `app.json` plugin with the Android
  channel `default`); **Notifications on this phone** in Me, off by default with an explanation; the permission asked
  only when it is turned on; Expo Go and a build without an EAS project id say so and stay off; the token is sent again
  on start and dropped on sign-out; a tap opens the asset card (`/asset/<label code>`) or Home.
- **App Review, built:** `src/app-review` (`AppReviewPolicy`, the reset, the sheet, the nightly job
  `app_review.reset` at 03:00 UTC when `APP_REVIEW_NIGHTLY_RESET=true` and `APP_REVIEW_TENANT_SLUG` is set); the CLI
  `demo:review-tenant [--slug] [--email] [--reset] [--new-password] [--sheet <file.pdf>]`. The organisation is marked
  in its settings; a command against an organisation without the mark is refused. The reviewer is an Asset manager:
  no MFA whatever the organisation's policy (`parseMfaPolicy` returns off, enrolment refused), never expires (the
  ordinary 90-day phone sign-in, no password expiry), cannot create another organisation, open checkout or billing
  details, invite users, make API keys or change the organisation settings (403), and cannot see other organisations
  (404). The reset deletes every tenant table except the organisation's own rows and its settings, then seeds the demo
  data again (fake names, `.example` addresses, an open stocktake, six fixed label codes for the sheet); it keeps the
  reviewer's password and sign-in. The sheet (pdfkit, A4) has the steps, a QR for sign-in and six asset labels. The
  PDF boundary test allows `app-review/sheet.ts` (ED-95). Reviewer notes, without the password, in
  [store-readiness.md section 6](engineering/store-readiness.md).
- **Tests:** `src/push/push.test.ts` (8, the Expo client, texts in six languages, defaults); a fake Expo push server
  `test/support/fake-expo-push.ts` (tokens generated at run time); `test/push/push.e2e.test.ts` (15: registration and
  RLS, send and payload, preferences, batches of 100 and 50, retry, `DeviceNotRegistered` on the ticket and the
  receipt, sign-out, revocation, same-device sign-in, erasure, the server with push off);
  `test/app-review/app-review.e2e.test.ts` (6: the data, sign-in without MFA under policy `all`, the refused calls,
  idempotent reset and the sheet, password kept and `--new-password`, other slugs refused); phone
  `src/lib/push.test.ts` (9) and `src/screens/push-setting.test.tsx` (4); the web mock and its test.
- **Verification:** the whole API e2e suite on a fresh Postgres 18 (migrated twice, the second a no-op; the classifier: 9 expand statements; schema lint and role audit clean; `db:pull` reproduces `schema.prisma`) **1458/1458 directly and 1458/1458 through PgBouncer**, no skipped test (`assert-no-skips`), with MinIO and ClamAV; the job payload lint now produces `push.send` too, the route and scope replays list the three push operations as the caller's own and give the three tables fixture rows, the data export lists them as not exported; `pnpm turbo run lint typecheck test build`: API unit 98 files / 1258 tests, web 1673, phone 62 suites / 550 tests; web mock Playwright (notifications and the wave 2 accessibility and layout specs) 122/122; the contract, API.md, developer docs and UI-API parity current; i18n and RTL checks; `format:check` clean.
- **With B.121 and B.122** (merged): the daily retention job (ED-93) also deletes the phone pushes of notifications past
  their period (`app.push_message` first, so a push left behind never holds its notification); the person erasure runs
  both the push rows and B.121's additional copies; the organisation purge and the role audit cover the three push
  tables from the catalogue; the storage clean-up's warning `plan.storage_cleanup_warning` is on by default for the phone
  (a notice that needs attention soon) with its push title in the six languages.
  After the merge: the whole API e2e suite 1473/1473 directly and through PgBouncer, no skipped test; API unit 1281,
  web 1679, phone 550; 376 operations.
- **Not verified:** real delivery to a phone. Expo Go on Android cannot receive remote push since SDK 53 and the app
  needs the EAS project id of an Expo account, which does not exist yet (FOUNDER-TODO section 3). Everything up to
  Expo's HTTP API was tested against the fake server.

### B.124 Usage and errors per organisation in the operator console (M6-TOPS-03) - 2026-12-17 (released in 0.8.5)

- **Asked** (founder's product gaps): find noisy organisations without reading logs: requests, 4xx, 5xx and 429 apart,
  p95, the slowest route patterns, jobs and failures per queue, import and export runs, per organisation and hour; 30
  days of hours and 13 months of days; a Usage column, sort and filter on Organisations and a per-organisation Usage
  page; optional Prometheus top-N; no personal data; the overhead measured. Decisions in ED-96.
- **Built:** migration 0940 (`identity.tenant_usage_hourly`, `tenant_usage_daily`, `tenant_usage_summary`; app_operator
  reads and writes, app_retention may delete; no RLS, like the other control-plane tables of the console); the
  recorder (`apps/api/src/usage/`) in the Fastify `onResponse` hook (the request's organisation, the route pattern,
  never the URL) and in the job worker; the store (one transaction per flush: missing rows inserted, the rows locked
  in key order, the counts added, route and queue maps merged and capped at 25 routes and 40 queues per hour); the
  scheduler's `usage.summary` (every 5 minutes) and `usage.rollup` (hourly: the last two complete days into daily
  rows, then hours older than 30 days and days older than 13 months deleted in batches); `GET
  /v1/operator/organisations/{id}/usage` (`range` 24h, 7d, 30d, 90d, 13m; audited `operator.organisation.usage_viewed`,
  failures too); the `usage` filter, the `usage` summary on each list item and six usage sorts of `GET
  /v1/operator/organisations`; opt-in gauges `tenant_usage_requests_24h{tenant_id}` and
  `tenant_usage_server_errors_24h{tenant_id}` (`USAGE_METRICS_TOP_N`, at most 50, api only); the tables in the
  organisation purge and the role audit. Web: the Usage page (plain SVG charts with a keyboard readout and "Show the
  numbers" table, no inline script), the Usage (24 h) column, filter and action of Organisations, the audit label, six
  languages, the mock API.
- **Overhead (measured):** about 0.45 µs of CPU per answered request (2 million calls over 200 organisations and 40 route patterns, three runs 439 to 472 ns; under 0.4 MB of memory for 200 organisation-hours); a flush of 200 organisation-hours takes about 15 to 18 ms on PostgreSQL 18 (114 ms the first time in an hour, when the rows are inserted), the summary refresh about 17 ms. Against the capacity model (AUDIT B.118: about 50 requests a second
  on one server, p95 177 ms) the recording costs about 23 µs of CPU a second and one small transaction a minute per
  process.
- **Verification:** api unit tests (the aggregate, caps, histogram and p95, a performance bound); the new e2e
  `test/operator/usage.e2e.test.ts` (5 tests: route patterns only and no personal data in the rows, 10 concurrent
  flushes from two stores summing exactly, summary, sort with cursor and filter, the detail endpoint with audit rows
  and 400/401/404, rollup, the 90-day read from daily rows and retention) direct and through PgBouncer; the full api
  e2e suites on a fresh PostgreSQL 18, 1443 of 1443 direct and 1443 of 1443 through PgBouncer, nothing skipped
  (`assert-no-skips`; run with `E2E_MAX_WORKERS=3` on a machine shared with other test runs; the e2e apps start with
  usage recording off, see ED-96); migration classifier, Prisma `db:pull`, schema lint and role audit; contract
  regenerated (370 operations), UI-API parity, i18n and RTL checks; web unit tests and the mock Playwright
  `e2e/operator-usage.spec.ts` with axe in light and dark.

### B.125 Invited people agree to the Terms of Service and the Privacy policy (lawyer brief F-6, invitations) - 2026-12-17 (released in 0.8.6)

- **Asked:** finish F-6: since 0.8.5 (B.121) a sign-up ticks "I agree to the Terms of Service and the Privacy policy"
  and the acceptance is kept; people who join by invitation saw neither text.
- **Built:** the `auth.invitation` email takes the website's address (`siteUrl`, the first entry of `SITE_URL`) and adds
  "When you accept the invitation, you agree to the Terms of Service and the Privacy policy" with both linked
  (`/terms/`, `/privacy/`, with the language prefix of the email's language as the web app's `legalUrl`; a new
  `noteLinks` block, escaped like every value; six languages). Sent by an Administrator's invitation and by the operator
  console's first-Administrator invitation. The web's checkbox is one component (`components/auth/accept-terms.tsx`)
  used by the sign-up and the accept-invitation page (required, never pre-ticked, focused and announced when missing; a
  `422` at `/accept_terms` from the API shows on it). `acceptInvitationSchema` requires `accept_terms: true` (`422`
  before the token is looked at, so the link is not spent); the acceptance writes `terms_accepted_at` and
  `LEGAL_TERMS_VERSION` on the login in the same transaction as a sign-up does, and the `invitation.accepted` audit
  entry's meta has `terms_version` (also for sign-ups, which already carried the acceptance). Contract: `gen.mjs` only,
  then regenerated (377 operations, none added). Every caller of the endpoint now sends the field: api e2e helpers and
  tests, the phone's live integration tests, the real-stack web e2e and the guide screenshot tool; the mock API refuses
  without it.
- **Other ways to get a login (checked):** `tenant:bootstrap` and the operator console create the first Administrator
  as an invitation, so they now tick the box on the invitation page; a verified sign-up joining or creating an
  organisation already copied its acceptance (B.121). **Not asked (open question for the founder):** a signed-in person
  who creates another organisation or joins one that invited them from inside the app (`POST
  /v1/auth/new-organisation`, the join in the user menu) gets a login without a recorded acceptance (they accepted for
  their first login if it was made by sign-up or, since now, by invitation); and the App Review demo organisation's
  reviewer login (our own demo account for Apple and Google, reset by the scheduler), which needs none.
- **Verification:** api unit tests (mail templates: the line, both links in six languages with and without the prefix,
  no marker left, escaping, no line without `siteUrl`, a `javascript:` `siteUrl` refused); the new api e2e test in
  `test/auth/auth-flow.e2e.test.ts` (no field and `false` are `422` at `/accept_terms` and leave the invitation open;
  `true` records the time and version on the login and the version in the audit entry; the mail carries `siteUrl`);
  web unit tests (`password-screens.test.tsx`: links, required box, focus, `aria-invalid`, axe; the other invitation
  tests tick the box); mock Playwright `auth`, `setup-guide`, `organisation-country`, `suspended-organisation`,
  `a11y-auth`, `plans` (135 of 135); the full api e2e suite on a fresh PostgreSQL 18 (own stack,
  `E2E_MAX_WORKERS=3`, no S3/ClamAV variants): direct 1398 of 1398; through PgBouncer 1392 passed with 2 timeouts on
  a machine shared with other runs (`support-isolation` beforeAll, 5 tests not run; one `custody` transfer test), both
  files passing on a rerun through PgBouncer (48 of 48 with `auth-flow`); api unit 1291, web unit 1684 (one `imports`
  test timed out under load in the full run and passed alone, 58 of 58); typecheck (api, web, mobile), lint, Prettier,
  contract regenerated with no difference, `gen-api-md --check`, `gen-dev-docs --check`, UI-API parity, i18n and RTL
  checks. Not run: the phone's live integration tests and the real-stack web e2e (their request bodies changed only);
  the guide screenshot of the invitation page (guide 12) was not retaken.

### B.126 The server set-up for Coolify: production compose file, runbook, local test - 2026-12-17 (released in 0.8.6)

- **Asked** (F-16, plan decisions 32 and 35): the Cloud's server configuration written and tested before the server
  account exists: a production compose file for Coolify, an explained environment list, a runbook, a local test.
  Decisions in ED-97.
- **Built:** `deploy/coolify/docker-compose.yml` (pgbouncer with its config written from the environment, clamav,
  one-shot migrate, api, worker, scheduler, web, site, docs; Traefik labels for `app.<domain>` with `/v1`, `/healthz`,
  `/readyz` to the api and HSTS on the API, `<domain>`, `docs.<domain>`, HTTP to HTTPS; required variables with
  `${VAR:?}`; no published port; locked-down containers; resource limits for 4 vCPU / 8 GB; the master key a file on
  the server); `deploy/coolify/.env.example` (checked against `apps/api/src/config/env.ts`: every variable the
  production roles require, `DATABASE_URL`, `IDENTITY_DATABASE_URL`, `MIGRATOR_DATABASE_URL`,
  `MAINTENANCE_DATABASE_URL`, the master key, is built by the file); `apps/site/Dockerfile`, `apps/docs/Dockerfile`;
  the web image's `NEXT_PUBLIC_*` build arguments; `.dockerignore` lets `docs/guides` and `docs/developers` into the
  build context; `deploy/coolify/compose.local.yml`, `local-test.sh`, `smoke.sh`; the runbook
  `docs/engineering/runbooks/deploy-coolify.md`.
- **Found while testing:** compose secrets made from a variable (`secrets: x: environment:`) fail on read-only
  containers ("cannot create secret ... in read-only service migrate: `file` is the sole supported option"): the master
  key became a host file, the bucket's secret an ordinary variable. The CLI's `operator:create` needs
  `MIGRATOR_DATABASE_URL`: the scheduler gets it (the same owner connection it already has).
- **Verification (local, Docker Desktop, compose 2.40):** `local-test.sh`: `docker compose config` of the production
  file valid, no port published, five Traefik routers; the four images built; the stack up with PostgreSQL 18 (roles
  by `01-roles.sql` with generated passwords), MinIO, Mailpit and Traefik v3.5.3; all 8 of our containers non-root
  (`node`, PgBouncer `postgres`), read-only, `CapDrop [ALL]`, `no-new-privileges`; api, worker, scheduler, pgbouncer,
  web, site, docs and clamav healthy, migrate exit 0, the api cannot write its root filesystem; `smoke.sh` through
  Traefik with `curl --resolve` (no hosts file): `/v1/health` and `/readyz` 200, HSTS on the API, `/metrics` not
  public, `/login/` with `default-src 'none'`, the page's script hashes, HSTS, X-Frame-Options and nosniff, a QR
  address 200, HTTP 301 to HTTPS, the website's and the docs' CSP and HSTS, the price list's CORS to the website, the
  Pagefind index and the contract naming `https://app.at.test`, and a full self-service sign-up (form token, 202, the
  mail through the worker and SMTP, verify, password, organisation 201, `__Host-at_session`, `/v1/auth/me` 200): all
  passed. By hand: a failed sign-in with a forged `X-Forwarded-For: 6.6.6.6` was recorded with the real peer address
  (Traefik drops an untrusted header; `TRUST_PROXY=1` is right); `operator:create` and `operator:list` in the scheduler
  container; the api's `/status` all `ok` (database, sign-in database, jobs, storage, mail); memory in use well under
  every limit (api 328 MB, worker 243 MB, scheduler 288 MB, clamav 1.0 GB); a redeploy of migrate, api, worker,
  scheduler and web took 19 s with about 12 s of `404`/`502` on `/v1/health`.
- **Not verifiable without the real server:** Coolify's own handling of the labels, the file mount and the exited
  one-shot `migrate`; Let's Encrypt certificates (locally Traefik's default certificate, with "nonexistent certificate
  resolver" logged and routing unaffected); the managed database's permissions for `01-roles.sql` and TLS to it; R2's
  CORS rule and signed links; resource limits under real load.

### B.127 Small items: Prices checks and country picker, "Already added" providers, a main site per organisation, the website without "small" - 2026-12-18 (released in 0.8.6)

Four small items the founder approved (B.125 and B.126 are parallel changes). Branch `small-items` from `main`
(`9083a289`, 0.8.5).

- **Prices page checks** (operator console): pure `priceChecks` in `apps/web/src/lib/operator/price-checks.ts`, shown
  in a **Check these prices** banner like the routing warnings, never blocking a save. Thresholds chosen (to confirm
  with the founder): yearly above **12** monthly payments (paying yearly would cost more) or below **8** (a discount above
  a third, most likely a typo); Pro not more expensive than Starter, per currency, monthly and yearly; a currency more
  than **2x** above or below the **median of the other currencies** of the same plan and period after conversion with a
  fixed `REFERENCE_RATES` table (34 currencies, units per US dollar, labelled approximate and dated 2026-12-17; no live
  rate source on purpose; a currency without a rate is not compared; with two currencies only the higher one is named).
  The planned price list (AUDIT B.99: INR 3,499 / USD 39 / EUR 39 / GBP 33 a month, yearly = 10 months) raises nothing.
  The warning "an exception's currency has no prices (customers pay in INR)" already existed (`exception_unpriced`,
  0.8.0); it now names the country ("Switzerland (CH)").
- **Country picker** for the currency exceptions: `CountrySelect` (the Billing details / filter component, Intl
  `DisplayNames` in the reader's language) gained `withCode` ("Canada (CA)", searchable by name or code); the stored
  value is still the two-letter code.
- **"Already added"** in Add provider: pure `accountsOfKind` (`lib/operator/payment-providers.ts`); under each kind with
  accounts, "Already added: <name> (<mode>, <state>); ...". Adding the kind again still creates a second account (by
  design).
- **Main site (head office)**: migration **0960** (range 0960-0979) adds `app.location.is_main_site boolean not null
  default false`, the check `location_main_site_live` (never archived) and the partial unique index
  `location_one_main_site_uq (tenant_id, is_main_site) where is_main_site` (two columns, not `tenant_id` alone, because
  Prisma's introspection reads a unique `tenant_id` as "one location per tenant" and turned the tenant's and company's
  location lists into single relations); marked `-- compatible:` for the classifier (the previous release never writes
  the new column; no ON CONFLICT writer on app.location). RLS and grants are the table's own (no new grant; schema lint
  and the role audit pass). API: `is_main_site` on `Location` (create, update), the list filter `main_site`; setting it
  takes a per-tenant advisory lock and clears the previous main site first (its own version bump and `location.updated`
  audit entry, `meta.main_site_moved_to`); archiving clears it; a location-scoped principal gets `403` (the mark is
  organisation-wide). **Default for new assets is applied by the clients, not the API**: the web **New asset** form
  (from the shared locations lookup, once, never over a chosen value) and the phone's **Create asset** (`main_site=true`
  query) preselect it, with a hint on the web. The API does not fill `location_id` in, because the web form omits
  `location_id` when the field is empty: a server-side default would put back a location the user cleared. **Imports
  are unchanged** for the same reason: an empty location column means "no location" today and is not clearly safe to
  reinterpret. Locations tree and details show a **Main site** badge; Edit has the setting (hidden for site-limited
  users). Contract regenerated from `gen.mjs` (377 operations, none added).
- **Website** (apps/site, en, hi, es, fr, de, ar): the features headline is "Everything you need to track your assets,
  nothing you don't"; the tagline (the meta description), the home eyebrow, the FAQ "Who is it for?" and the help lead
  say "schools, nonprofits and businesses" instead of small teams or organisations. The Free plan's summary ("a small
  school or team getting started") is left: it describes the Free plan's limit, a plan fact. The site was rebuilt (85
  pages, inline scripts re-hashed into each page's CSP by `apply-csp.mjs`).
- **Verification:** API e2e direct 1,403 tests in 137 files: 1,402 passed on the full run, the seed test (M1-REPO-05) timed out
  at 30 s under load and passed on its own together with `main-site.e2e.test.ts` (18/18); API e2e through PgBouncer
  (`ISOLATION_MODE=pooled`) 1,403/1,403, no skips. API unit 1,290; web unit 1,695 (169 files); mobile jest 551 (62
  suites); site 199. Typecheck (api, web, site, mobile), lint, Prettier, i18n-check, rtl-check, migrate twice, schema
  lint and role audit, `db:pull` without drift, the migration classifier, the contract checks (`gen.mjs` re-run without
  a diff, `gen-api-md --check`, `gen-dev-docs --check`, `ui-api-parity`) all clean. Not run: the S3 (MinIO) and ClamAV
  e2e variants, the Playwright browser e2e and a look on a real phone.

### B.128 The database on the Coolify server: its own resource, pgBackRest to R2, a timed restore into a new volume - 2026-12-18 (released in 0.8.6)

- **Asked** (founder 2026-12-18: "Database: on the server itself for now; we will think later about a managed
  database"): make PostgreSQL on the Coolify server the main path, with backups to R2 and a tested restore, the server
  size rebalanced, the managed database kept as the later option. Decisions in ED-97's amendment.
- **Built:** `deploy/coolify/database.yml` (its own Coolify resource: PostgreSQL 18 with pgBackRest from
  `docker/backup/Dockerfile`, as `postgres`, read-only, no capabilities, `init: true`, persistent named volumes, tuned
  settings from variables, WAL archiving every minute, no published port, health check) and
  `deploy/coolify/database.env.example`; `docker/backup/pg_hba.conf` (superuser by socket only, the five roles to `app`
  from `samenet` with SCRAM, everything else refused), `docker/backup/bin/at-roles` and the init script that runs it
  on the first start; the image now built from the repository root (`compose.backup.yml` and `restore-drill.sh`
  follow); `deploy/coolify/db-restore.sh` (the server's restore: from the container's own image, settings and
  volumes; the old data directory moved aside, never deleted; timed); the app's file defaults to `sslmode=disable` for
  the on-server database, every memory limit is a variable, ClamAV reloads its signatures in place
  (`ConcurrentDatabaseReload no`, about 1 GB less at the daily update); `compose.local.yml` uses the production
  database file (the stand-in PostgreSQL is gone) with a MinIO over HTTPS for the backup bucket; `local-test.sh` adds
  the database checks and the backup and restore. Runbooks: deploy-coolify.md (server size with the memory budget,
  section 5 the database on the server with its scheduled backups, section 12 the restore and what to watch, section
  16 the later move to a managed database), backup-and-restore.md (the Coolify commands), the runbooks' README.
- **Found while testing:** `COPY --chmod=0644` of two files into a new directory gave the directory the same mode, so
  PostgreSQL could not read its `pg_hba.conf` and the first start failed half-way; the entrypoint then skipped the
  set-up on the next start (the data directory existed) and the roles were missing. Fixed (the directory made 0755
  first); the runbook says `at-roles` repairs an interrupted first start. The scheduler used about 300 MB at rest, so
  its limit stays 512 MB (384 MB was planned).
- **Verification (local, Docker Desktop 28.5, compose 2.40, project `atcfdb`, ports 474xx):** `local-test.sh` passed with **135 checks and no failure**: `docker compose config` of both production files valid, no port published by either, five Traefik routers; the five images built (api once, web, site, docs, the database); the database container `postgres`, read-only, `CapDrop [ALL]`, `no-new-privileges`, healthy, no published port; the superuser refused over the network even with its right password ("pg_hba.conf rejects connection"); the five roles made on the first start; the settings in force (`shared_buffers` 512MB, `effective_cache_size` 1536MB, `max_connections` 120, `work_mem` 8MB, `archive_mode` on, `wal_level` replica, `ssl` off); the app's 8 containers non-root, read-only, no capabilities, healthy, migrate exit 0 (the app reached the database by its container name `atcfdb-postgres-1`, as `postgres-<id>` on the server); `smoke.sh` all passed (health, readiness, headers and CSP of the three sites, CORS, a full self-service sign-up). Backups: stanza and `check` 0.6 s; full backup with expiry and the encrypted logical dump 3.4 s (database 22 MB); the dump listed in the bucket; the metrics file has the full backup. A second sign-up after the backup (organisations 1 to 2), its WAL archived 0.7 s after the switch. Disaster: the app stopped, the database container removed and its **volume deleted**, a new empty volume, `db-restore.sh`: files from the bucket 10.1 s, WAL replay until open for writes 6.3 s, database restore 19.2 s in all, the app healthy and `/readyz` 200 through the proxy 25.8 s later: **50.2 s from the volume's deletion to the app ready**; both organisations there (the second only in the WAL), on timeline 2, `pgbackrest check` passes (archiving continues), `smoke.sh` passed again with a third sign-up written to the restored database. Memory at rest: PostgreSQL 115 MB, ClamAV 1.0 GB, api 279 MB, scheduler 299 MB, worker 209 MB, web, site and docs 17-19 MB each, PgBouncer 8 MB. Then `down -v` and the images removed.
- **Not verifiable without the real server:** Coolify's predefined network between the two resources and the
  `postgres-<id>` host name (locally the three files share one project network; the app used the database's container
  name), Coolify's scheduled tasks running as the container's user, R2 as pgBackRest's repository (HTTPS, path style,
  region `auto`) and a restore's speed from it, the timed restore on the real server (launch checklist O3), the memory
  budget on the real machine with Coolify and GlitchTip next to it.

### B.129 A signed-in person's new organisation carries their Terms acceptance, or asks again (lawyer brief F-6) - 2026-12-18 (released in 0.8.6)

- **Asked:** B.125's open question. The founder's decision (2026-12-18): a person already signed in who creates another
  organisation (`POST /v1/auth/new-organisation`) or joins one that invited them from the user menu
  (`POST /v1/auth/new-organisation/join`) gets the acceptance on the new login: their earlier acceptance is copied if it
  was for the current Terms version; otherwise they are asked again.
- **How a person's logins relate:** one login per organisation (`app.user_account`, a tenant table under RLS), tied by
  the email (`identity.login_identity.email_lower`, the sign-in pool's table that Switch organisation already reads with
  `IdentityLookupService.findLoginCandidates`). The acceptance is on each login (`terms_accepted_at`, `terms_version`).
- **Built:** `OrganisationSwitchService.termsAcceptances` reads the acceptance of the current login and of every login of
  the same email (any organisation status), each in its own organisation's transaction as the app role (the way the
  switch list reads names): no privilege widened, no migration, no grant list or role audit change.
  `SignupService.termsForNewLogin` picks the newest acceptance of `LEGAL_TERMS_VERSION`: copied with its **original
  time** (`terms_source: carried`); none: `accept_terms: true` is required and the acceptance is recorded **now**
  (`accepted`); without it `422 validation` at `/accept_terms`, checked before the paid checkout starts, before the
  organisation is bootstrapped and before the invitation is used up. A tick sent while a copy was possible counts as a
  fresh acceptance (the newer evidence). The value is written by `AuthService.completeInvitation` in the same tenant
  transaction that activates the new login (`terms_accepted_at`, `terms_version`), and the `invitation.accepted` audit
  entry's meta has `terms_version` and `terms_source`. Sign-up's own steps are unchanged (the sign-up's acceptance).
- **Contract** (`gen.mjs` only, regenerated; 377 operations, none added): `CreateOrganisationStep.terms_acceptance_required`
  (always `false` in a sign-up's own step), optional `accept_terms` (`true` only) in `NewOrganisationCreate` and
  `NewOrganisationJoin`, the two operations' descriptions and `422` texts.
- **Web:** the Create an organisation dialog (the shared step) shows the shared `AcceptTerms` box with one line of
  explanation above Join and Create, and above a paid plan's choice, only when the step asks (or when a `422` at
  `/accept_terms` arrives because the Terms changed meanwhile); not ticked: the error on the box, focused, nothing sent.
  The tick travels through the Razorpay repeat and PayU's hosted return (`HostedResume.acceptTerms`). Two messages in
  six languages; the mock API asks when `termsRequired` is set.
- **Verification:** two new api e2e tests in `test/signup/signup.e2e.test.ts` (creating: an acceptance of the version in
  force is copied with its own time and no field, the audit meta says `carried`; both logins on an older version: the
  step asks, a Free and a paid creation without the field are `422` at `/accept_terms` and record nothing, with it the
  acceptance is now and `accepted`, the earlier logins unchanged; joining: no acceptance at all is asked, no field and
  `false` are `422` and leave the invitation open and the session where it was, with it `accepted`; then the acceptance
  in force of ANOTHER login of the person is carried with its time); web unit tests in `signup.test.tsx` (no box when
  carried; the box required for Create, for Join and for a paid plan, focus and error, axe; a `422` at `/accept_terms`
  after the step loaded shows the box) and `payment-return.test.tsx` (the tick sent again after PayU's page). The full
  api e2e suite on a fresh PostgreSQL 16 (own stack `atterms`, `E2E_MAX_WORKERS=3`, no S3/ClamAV variants): direct
  1399 of 1400, the one a 30 s timeout in `conformance` (ETag walk) on a shared machine, the file 14 of 14 on a rerun;
  through PgBouncer (pooled mode, `POOLED_ONE_URL`) 1400 of 1400, isolation suites included; api unit 1291, web unit
  1689; typecheck (api, web), lint (api, web), Prettier, contract regenerated with no difference, `gen-api-md --check`,
  `gen-dev-docs --check`, UI-API parity, i18n and RTL checks. No migration (no migrate/schema:lint/role audit needed).
  Not run: mock and real-stack Playwright (the dialog's default, no box, is unchanged), the phone (it has no in-app
  create or join).

### B.130 Sign in with Google and Sign in with Microsoft (OpenID Connect, ED-98) - 2026-12-18 (released in 0.8.7)

- **Asked:** M4-SHA-01 for the Cloud (launch checklist P6): "Sign in with Google" and "Sign in with Microsoft" with the
  current best practice, tested against a local stand-in provider; the founder only registers the apps and sets the
  keys.
- **Built (API):** `apps/api/src/auth/federated/oidc.ts` (the protocol, `node:crypto` only, no new package: PKCE `S256`,
  the authorization URL, the code exchange with `client_secret_post`, the JWKS cache with a forced refresh for an unknown
  `kid` at most once a minute, the ID token checks: RS256 only, `kid`, signature, `aud`/`azp`, `exp`/`iat`/`nbf` with
  120 s skew, `nonce`; Google `iss` and `sub`; Microsoft `tid` GUID, `iss` equal to the token's own tenant's issuer, the
  configured tenant, `oid`, `xms_edov`), `federated.service.ts` and `federated.controller.ts` (the flow cookie
  `__Host-at_oidc` sealed with the secret box, one use, 10 minutes; the sign-in through `AuthService.signInLogin`, the
  same path as the password, so the MFA challenge, the organisation's MFA policy, the H1 rule, the device cookie and
  the New sign-in email are unchanged; linking by verified email, from Account > Security with the password and the
  same session, at sign-up; unlink; the tenant choice and sign-up tickets sealed, 10 and 30 minutes),
  `POST /v1/signup/federated` in `SignupService` (a verified sign-up, the Terms required, then the usual organisation
  step), `UsersService` (an Administrator's email change deletes the login's links), six problem codes, the settings
  (`GOOGLE_OIDC_*`, `MICROSOFT_OIDC_*`; the endpoint overrides refused in production). Migration `0980_federated_signin.sql`
  (expand only, comments on every column; no new grant).
- **Security notes:** a Microsoft email never links or signs up without `xms_edov` (Microsoft's own warning about the
  `email` claim of multi-tenant apps); an unverified Google email never links; a link from Account > Security is bound to
  the browser session that started it (the flow cookie carries the session id) and needs the password; an account
  already linked in the organisation (or a login that already has one of that provider) is refused, so a verified-email
  link never replaces an existing one; the tickets carry the verified identity only, never a session; refused callbacks
  count in the password sign-in's per-address budget and are in the security log with their reason; no provider token
  is stored.
- **Contract** (`gen.mjs` only, regenerated): 386 operations (9 added), `LoginResponse` gains `signup_details_required`
  and `federated`, 87 problem codes. Route replay and scope replay list the nine routes as pre-tenant or
  principal-scoped, with reasons.
- **Verification:** the stand-in provider `apps/api/test/support/fake-oidc.ts` (RSA keys made at run time, its own
  JWKS, Google-style and Microsoft-style issuers, codes used once, PKCE and the client secret checked, key rotation,
  failures, tampering: a foreign key, `HS256`, `none`); `test/auth/federated-signin.e2e.test.ts` 26 of 26 direct and
  26 of 26 through PgBouncer (the flow and its refusals: no cookie, another state, another provider, a forged or used
  cookie, a wrong nonce, another audience, expired, a wrong signature, `HS256`, another issuer, a used code, the
  provider down, key rotation, the throttle; the account rules: verified-email link, unverified Google email, Microsoft
  with and without `xms_edov` and its issuer, link and unlink with the password, already linked, the email change; the
  second factor and the organisation's MFA policy; the New sign-in email; sign-up with the Terms; isolation between two
  organisations and the tenant choice; a suspended organisation); `oidc.test.ts` 11 unit tests (the RFC 7636 example,
  the checks, the JWKS cache). After merging main (B.131, B.132): full API e2e 1445 of 1445 directly and 1445 of 1445
  through PgBouncer (no skips), API unit 1315, web unit 1721 (new: the callback page 8, the buttons 4, Account >
  Security 2); the mock Playwright suite 1272 of 1272 (new `federated-signin.spec.ts` 3; the `Sign in` button locators
  are exact now, the provider buttons also start with "Sign in"; `payment-providers.spec.ts` no longer expects Stripe
  "Coming soon", which B.132 made addable); migrations 0980 and 0990 twice, schema lint and role audit OK (the
  retention role clears `federated_provider`/`federated_subject` of an expired sign-up); the federated sign-up records
  an acceptance of the Terms in force, so its second step carries it by B.131's rule.
- **Only the real providers can show:** Google's and Microsoft's consent screens, the exact claims of real Workspace,
  Entra and personal Microsoft accounts (`xms_edov` present once the optional claim is added), the redirect URIs as
  registered, and the keys' rotation in practice (launch checklist P6).

### B.131 Leftovers of 0.8.6: the Terms for a sign-up from before 0.8.5, the guide screenshots, the browser tests not run - 2026-12-18 (released in 0.8.7)

- **Asked:** three leftovers. (1) B.129's note "a sign-up from before 0.8.5 that has no acceptance still creates or joins
  without one": find every path that still makes a login without a Terms acceptance and close it by B.129's rule. (2)
  Retake the guide screenshots that 0.8.5/0.8.6 changed. (3) Run the browser suites and the S3/ClamAV e2e variants the
  0.8.5/0.8.6 agents skipped; fix what those changes broke.
- **Found (1):** the paths that activate a login are `AuthService.completeInvitation`'s callers. The invitation page
  (`acceptInvitation`, B.125) and the signed-in create/join (B.129) always record one. The sign-up's second step
  (`SignupService.createOrganisation`, `checkout`, `join` through `createFromRequest`/`acceptProvenInvitation`) passed
  `termsOf(row)`, which is `null` for a `signup_request` from before 0.8.5 (a request lives up to 7 days after its link
  is opened, longer while it waits for a paid plan), so such a request created or joined with a login without an
  acceptance; a request accepted under texts since replaced was copied as is. `AuthService.acceptSignupInvitation`
  (no caller) would also make a login without one. Not a sign-up path, so not changed: an Administrator's user created
  with `send_invite: false` can set a password through Forgot password and sign in without ever accepting (put to the
  lawyer, with the existing logins).
- **Built (1):** `SignupService.termsForRequest`: the request's acceptance only when it is of `LEGAL_TERMS_VERSION`
  (copied as before, no `terms_source`); otherwise `accept_terms: true` is required, else `422 validation` at
  `/accept_terms`, checked after the password check and before the Free rule, the daily limits, the checkout, the
  claim of the request and the bootstrap (nothing created, paid for or used up). A tick is written on the request
  (`terms_accepted_at`, `terms_version`, so PayU's hosted return and Razorpay's repeat need no second tick) and on the
  login with `terms_source: accepted` in the `invitation.accepted` entry. The step's `terms_acceptance_required` is
  `true` for such a request (verify, password, new password, the sign-in's resume). `acceptSignupInvitation` removed;
  `acceptProvenInvitation`'s `terms` is now required (the compiler refuses a caller without one). Contract (`gen.mjs`
  only, regenerated; 377 operations, none added): optional `accept_terms` in `SignupOrganisationCreate`, `SignupJoin`,
  `SignupCheckout`, the three operations' descriptions and `422` texts, `terms_acceptance_required`'s description.
  Web: the sign-up link's page and the sign-in's resume pass the tick from the shared step (`signupApi.createOrganisation`,
  `join`, `checkout` gained `acceptTerms`); the line above the box in a sign-up's step is a new message
  `signup.step.termsSignup` (six languages; the in-app dialog keeps `termsAgain`); the mock API asks when
  `signupTermsRequired` is set. No forced re-acceptance at sign-in (a lawyer decision): lawyer brief F-6 and section 7
  question 14 now list the logins still without an acceptance and ask (a) prompt at next sign-in, (b) prompt everyone
  when the version changes, (c) whether an Administrator creating a user accepts for them.
- **Found (2):** no guide picture shows a screen 0.8.5/0.8.6 changed: guides 12 and 22 have no screenshots, the
  `shoot.mjs` stages accept the invitation through the API (never the accept-invitation page), and no stage opens the
  Create an organisation dialog, Locations or the New asset form (the demo seed has no main site). Nothing retaken.
  Guide 22's text gained the sign-up step's box; the customer changelog has a 0.8.7 line.
- **Found (3):** the mock Playwright suite had one failure from B.127: `e2e/prices.spec.ts` typed into the exception's
  country as a text field; it is now the `CountrySelect` picker (fill `ch`, choose "Switzerland (CH)"). Nothing else
  failed; no S3/ClamAV failure.
- **Verification:** api e2e on a fresh PostgreSQL 18 (own stack `atleft`, ports 477xx, `E2E_MAX_WORKERS=3`) with
  MinIO and ClamAV as CI sets them (`S3_ENDPOINT`, `CLAMD_HOST`, `CLAMD_PORT`): direct **1488 of 1488** in 137 files,
  no skips (the variants: attachments local+ClamAV 31, S3 (MinIO)+ClamAV 31, pending pictures S3 7, purge S3 9,
  storage S3 3, custody direct/s3/clamd 12, all passed); through PgBouncer (`ISOLATION_MODE=pooled`, `POOLED_ONE_URL`)
  1484 of 1488 on the full run, the 4 a 30 s timeout in `custody` and `accessories` while the Playwright suite ran on
  the same machine, both files 73 of 73 (with `signup`) on a rerun. The new e2e test in `test/signup/signup.e2e.test.ts`
  (a request without an acceptance: the step asks, Free create and paid checkout without the field are `422` and
  nothing is created or recorded, with it the login has the version in force, the time now, `accepted` in the audit
  entry and on the request; a request of older texts asks and a paid plan with the tick is created; joining refuses
  without the tick and leaves the invitation pending, then joins; a request of the texts in force is not asked).
  Web mock Playwright **1269 of 1269** (1268 on the full run plus `prices.spec.ts` after the fix); website Playwright
  66 of 66; docs site Playwright 38 of 38 (both rebuilt). api unit 1291, web unit 1702 (169 files, one new test:
  the sign-up step's box required, focus, axe, then created); typecheck (api, web), lint (api, web), i18n and RTL
  checks, Prettier, contract regenerated with no further difference, `gen-api-md --check`, `gen-dev-docs --check`,
  UI-API parity. No migration.

### B.132 Stripe for customers outside India, built against a fake Stripe server - 2026-12-18 (released in 0.8.7)

- **Asked:** add Stripe as a payment provider without a Stripe account, the way Paddle was built (B.116). The founder's
  decisions (2026-12-18): Stripe only for customers outside India (never offered in India, enforced in routing like
  Paddle); next to Paddle, the operator chooses per country or currency, or offers both and the customer picks; USD, EUR,
  GBP and other non-INR currencies, never INR (no RBI e-mandate); the account is Stripe India (by invitation, export
  payments) or an entity abroad; **our invoice is the legal one for every Stripe payment**, our credit note for every
  refund. ED-99, INTERNATIONAL-PLAN 2.4, payments.md section 12.
- **Built:** the provider kind `stripe` (`billing/adapters/stripe.ts`, `billing/stripe/stripe-api.ts`: form-encoded,
  API version pinned to 2024-06-20, an `Idempotency-Key` on every POST, no `stripe` npm package;
  `billing/stripe/signatures.ts`: `Stripe-Signature` t/v1 HMAC-SHA256, several v1 accepted, 300 s tolerance). The
  credentials (publishable key, secret or restricted key, webhook signing secret) are stored encrypted like every
  provider's; a test key with a live key (or the other way) is refused. Test connection reads the account (country,
  default currency) and creates or finds the Starter and Pro products (tax code for SaaS). The checkout is a Stripe
  Checkout Session in subscription mode at our price (`price_data`), the browser goes to Stripe and comes back to Plan
  and billing; Stripe Billing renews and retries; our subscription follows its signed webhooks (`checkout.session.completed`,
  `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated/deleted`, `charge.refunded`,
  `refund.updated`): renewal, past due -> grace -> Free, cancellation (at the period end, and resumed), plan change (same
  interval: Stripe prorates; monthly <-> yearly: a new checkout), refunds from the operator console. Events are
  idempotent (the event id) and order-safe (state read back from Stripe). Routing: `ABROAD_ONLY_KINDS` (Paddle, Stripe)
  are never chosen for India and `startCheckout` refuses an Indian country, IP, card or INR; a payment with an Indian
  card is refunded. **Invoices:** our invoice for the first payment and every renewal (our series, the customer's
  language and currency, an export of services, place of supply outside India, SAC 998314), under LUT by default;
  `BILLING_EXPORT_UNDER_LUT=false` issues it with IGST included in the price instead (the accountant confirms which);
  Stripe Tax (optional, per provider) is shown apart on our invoice as the foreign tax Stripe collected, and our
  credit notes carry the share refunded. Stripe's own invoices stay internal (described as "payment record only").
  Migration **0990** (`foreign_tax` on invoices and credit notes). Contract through `gen.mjs` (the `stripe` kind, its
  settings, `renewed_by`, `foreign_tax`). Web: the console's add, edit and details for Stripe (mode line, Stripe Tax),
  Plan and billing (Stripe's checkout by redirect, the renewal and tax notes, the foreign tax on an invoice), six
  languages, the mock API. `scripts/stripe-live-test.mjs` checks a real test-mode account (test keys only).
- **Verification:** a new api e2e file `test/billing/stripe.e2e.test.ts` (12 tests against
  `test/support/fake-stripe.ts`: the console and Test connection, the checkout to active with our invoice, the page's
  confirmation and another organisation's refusal, out-of-order and replayed events, a renewal with our second invoice
  and our scheduler not charging it, failed -> grace -> Free, cancel and resume, plan change, partial and full refunds
  with credit notes, Stripe Tax on our invoice and credit note, signature failures, the India refusals) and a unit file
  `src/billing/stripe/stripe.test.ts` (13); web unit tests for the console (`payment-providers-screen.test.tsx`) and
  Plan and billing (`plan-screen.test.tsx`, 4 new). The full api e2e suite on a fresh PostgreSQL 16 (own stack
  `atstripe`, `E2E_MAX_WORKERS=3`): direct 1418 of 1418 and through PgBouncer (pooled mode, `POOLED_ONE_URL`) 1418 of
  1418, no skips; the first full run caught a Paddle regression (Paddle keeps our first payment's reference in every
  renewal's custom data, which the new first-invoice path read) and two payments tests that expected Stripe not to be
  built: fixed, then both runs above. api unit 1304, web unit 1706 (a first run under the e2e load had two timeouts,
  the rerun all passing); typecheck (api, web), lint (api, web), Prettier, migrate twice (0990 then nothing),
  `schema:lint` 0 violations and the role audit, the contract regenerated with no difference, `gen-api-md --check`,
  `gen-dev-docs --check`, UI-API parity, i18n and RTL checks. Not run: Playwright, a real Stripe account.
- **Not verifiable without a Stripe account:** the real API's answers against our fake (checked by the live script once
  the founder has test keys), Stripe India's acceptance of the account for export payments, Stripe Tax's registrations
  and amounts, Stripe's emails and hosted invoice page settings (FOUNDER-TODO lists what to turn off), the payout and
  e-BRC side. Stripe's Managed Payments (Stripe as the seller) was researched, not built (ED-99).

### B.133 The product name Trackora - 2026-12-18 (released in 0.8.7)

> **Superseded the same day by B.134** (Axemtra, domain axemtra.com, store id `com.axemtra.app`): the client changed
> the name again before anything was pushed or released; no customer saw Trackora. Kept as the history of what was
> done.

- **Asked:** the founder's decision (2026-12-18, the client's final choice): the product is **Trackora**; show it
  everywhere a customer, reviewer or visitor sees the name, keep the settings that override it, replace the draft
  spelling "Trackrova", keep internal identifiers. ED-100.
- **Changed:** the API (mail `PRODUCT_NAME`, `CHECKOUT_NAME`, `TOTP_ISSUER` and `MAIL_FROM` defaults, invoice, credit
  note and label PDF metadata, Paddle/Stripe/PayU product texts, notification and push texts in six languages, data
  export README, App Review organisation "Trackora Demo" and its sheet, webhook `User-Agent: Trackora-Webhooks/1`,
  Snipe-IT importer user agent); the web app (every catalogue, German compounds hyphenated, French « de Trackora »;
  the recovery codes file `trackora-recovery-codes.txt`); the phone app (`app.json` `name` and permission texts, iOS
  display name and Android label of each language, every message catalogue); the site and docs defaults
  (`productName: 'Trackora'`, the guides and the contract written with "Trackora", which the override replaces); the
  contract (`info.title` "Trackora API", descriptions, the TOTP example), API.md, the developer docs and the Postman
  collection; the guides, the legal drafts, the translation glossaries (grammar notes added); `.env.example`, the
  Coolify examples and `docker-compose.yml`'s `MAIL_FROM` display name; README, FEATURES, FOUNDER-TODO (name decided,
  trademark/domain/store names to check; the Google and Microsoft app names), store-readiness, translations docs,
  design system note. "Trackrova" is gone from tracked files (examples now `trackora.com`, an example only).
- **Left internal:** `@assettracker/*`, folders, databases, roles and `application_name`s, variable names, images,
  cookies, Prisma models, the problem type URLs, the export `format`, the invoice issuer value `asset_tracker`, the
  `asset_tracker_plan` metadata at Paddle/Stripe, the Expo slug and scheme, the Postman file name, migrations,
  engineering history. **Bundle id / Android package `app.assettracker.mobile` not changed:** proposal
  `com.trackora.app`, founder decides before the first store upload (ED-100).
- **Tests:** a default-name test in each app's configuration (API `env.test.ts`, web `product-name.test.ts`, mobile
  `config.test.ts`, site `config.test.ts`, docs `config.test.ts`); the site override tests now use another name.
  Typecheck (api, web, site, docs, mobile) OK; unit tests api 1317, web 1723, mobile 552, site 200, docs 15, all
  passed; lint, prettier, contract regenerated with no difference, `gen-api-md --check`, `gen-dev-docs --check`, UI-API
  parity, i18n and RTL checks (and the phone's) OK; site and docs rebuilt (CSP hashes); full API e2e directly
  (Postgres 18, E2E_MAX_WORKERS=3) 1526 of 1526; web mock Playwright 1272 of 1272.
- **Not verifiable here:** a trademark search, the domain, the store names (ED-100 lists the products that use the name).

### B.134 The product name Axemtra, the domain axemtra.com and the store id com.axemtra.app - 2026-12-18 (released in 0.8.7)

- **Asked:** the founder's decision (2026-12-18, the client's final choice, the same day as B.133): the product is
  **Axemtra** and the domain **axemtra.com**; later the same day the store id **`com.axemtra.app`**. Replace Trackora
  wherever B.133 put it (Trackora was never pushed or released), use the real addresses where a default or an example
  named a placeholder, rename the Postman download, keep internal identifiers. ED-100 (rewritten).
- **Changed:** every place B.133 changed now says Axemtra: the API (mail `PRODUCT_NAME`, `CHECKOUT_NAME`,
  `TOTP_ISSUER` and `MAIL_FROM` defaults, PDF metadata, Paddle/Stripe/PayU product texts, notification and push texts
  in six languages, data export README, App Review organisation "Axemtra Demo", `User-Agent: Axemtra-Webhooks/1` and
  `Axemtra-SnipeIT-Importer/1`), the web app (every catalogue; French « d'Axemtra » with elision, German
  Axemtra-Konto; `axemtra-recovery-codes.txt`), the phone app (name, labels, permission texts, catalogues; English
  "an Axemtra label"), the site and docs (`productName`), the contract (`info.title` "Axemtra API") and everything
  generated from it, the guides, developer docs, legal drafts, glossaries (the French elision rule rewritten).
  **Addresses:** the website and docs defaults (`domain: 'axemtra.com'`, `docsUrl: 'https://docs.axemtra.com'`,
  `siteUrl: 'https://axemtra.com'`, `supportEmail: 'support@axemtra.com'`), the shared `SUPPORT_EMAIL`
  (`support@axemtra.com`), the phone app's built-in `CLOUD_API_URL` `https://app.axemtra.com` and `CLOUD_SITE_URL`
  `https://axemtra.com`, the contract's server host and the Postman `baseUrl` (`app.axemtra.com`), the Coolify
  examples (`APP_DOMAIN=app.axemtra.com`, `SITE_DOMAIN=axemtra.com`, `DOCS_DOMAIN=docs.axemtra.com`,
  `MAIL_FROM=Axemtra <noreply@axemtra.com>`, `SUPPORT_EMAIL=support@axemtra.com`), the runbook (our addresses, the
  R2 CORS origin `https://app.axemtra.com`, the `status` DNS record, monitors on the real addresses), the developer
  docs and guides (`https://app.axemtra.com/v1/...`), the legal drafts (support@ as the one contact),
  store-readiness, the launch checklist (new item P8) and FOUNDER-TODO (domain decided; still to do: ownership in the
  company's name, DNS at Cloudflare, the mailboxes). The Postman file is now
  `docs/developers/axemtra.postman_collection.json` (the docs site's download
  `/downloads/axemtra.postman_collection.json`).
- **Two mailboxes only** (founder 2026-12-18, a follow-up): `support@axemtra.com` (also the privacy, grievance and
  security contact) and the send-only `noreply@axemtra.com`; no `privacy@` or `security@` anywhere. The website's
  Grievance Officer paragraph shows the support address (`{email}`) in all six languages instead of the
  "[grievance email, or ...]" placeholder; the lawyer brief asks the lawyer to confirm one shared address (section 7,
  question 16). DNS: `axemtra.com`, `app.`, `docs.` now, `status.` at launch, `files.` reserved without a record.
  The Cloud's R2 buckets are `axemtra-files` and `axemtra-db-backups` (Coolify examples and defaults, runbooks,
  FOUNDER-TODO; the local development stack keeps its MinIO bucket `assettracker-files`). The contract's operator
  email example is `ops@example.com` (no mailbox that will not exist).
- **Store id:** the iOS `bundleIdentifier` and the Android `package` in `apps/mobile/app.json` are now
  **`com.axemtra.app`** (were `app.assettracker.mobile`, never in a store). Permanent after the first store upload. A
  phone with an old development build sees the new build as a different app (uninstall the old one, install again);
  Expo Go is not affected. No `eas.json`, native folders, universal links or asset links embed the id yet; push uses
  the Expo project, not the id.
- **Left as it was:** internal identifiers (as B.133, minus the Postman file name and the store id); the sites'
  `appUrl` default (`http://localhost:3001`, the Coolify build sets the real one); `WEB_BASE_URL` and the local
  `MAIL_FROM`; test fixtures with `example.com` / `.test` / `.example` addresses; `<domain>` where a document explains
  the pattern; engineering history.
- **Tests:** the default-name tests now expect Axemtra (API, web, mobile, site, docs); new tests that the website's
  and the docs site's default addresses are on axemtra.com and that the phone app's built-in addresses and store id
  are. Typecheck and lint (api, web, site, docs, mobile, with the phone's i18n and RTL checks) OK; unit tests api 1317,
  web 1731, mobile 554, site 200, docs 17, all passed; prettier, contract regenerated with no difference,
  `gen-api-md --check`, `gen-dev-docs --check`, UI-API parity, i18n and RTL checks OK; site and docs rebuilt (CSP
  hashes); full API e2e directly (Postgres 18, MinIO, ClamAV, Mailpit, E2E_MAX_WORKERS=3) 1526 of 1526; web mock
  Playwright 1271 of 1272: the one failure, `plans.spec.ts` "the Plan action sets an invoiced plan with a contract",
  is an axe colour-contrast reading of a notification while it slides in (no product name in it; it fails the
  same way on main before this change, 8 of 8 runs on 2026-12-21). Fixed in the test: it waits for the
  animations to finish before the check (10 of 10).
- **Not verifiable here:** a trademark search (a web search on 2026-12-18 found no other product named Axemtra), the
  domain's registration and DNS, the mailboxes.

### B.135 One R2 bucket for the files and the database backups - 2026-12-21 (released in 0.8.7)

- **Decision** (founder 2026-12-21, ED-97 amended): the client can use only one bucket; two were recommended. It replaces
  the two buckets named in B.134. The bucket is `axemtra`: files under `tenants/` (unchanged keys), pgBackRest under
  `db-backups/pgbackrest/`, the logical dumps under `db-backups/logical/` (`LOGICAL_DUMP_PREFIX`, new in `at-dump`; the
  default stays `logical/`, so the local drill is unchanged). No application code changed: the API never lists the
  bucket.
- **Accepted risk:** an R2 token reaches the whole bucket, so a stolen app key could delete files and backups. Reduced
  by the server provider's automatic backups (required now) and one token for each use. A lifecycle rule must always
  carry its prefix.
- **Corrected:** the runbooks asked for R2 object versioning, which R2 does not have. The files have no second copy yet
  (open item).
- **Tested:** `deploy/coolify/local-test.sh` (project `atonebucket`, removed afterwards): 136 checks, none failed; new
  check that every backup object is under `db-backups/`; the database deleted and restored from the new path, the app
  ready 47.1 s after the loss.
- **Not tested:** both uses in one real R2 bucket (locally the files and the backups are two MinIO servers).

### B.136 The operator console's sections in a side panel - 2026-12-21 (released in 0.8.8)

- **Change** (founder request): `operator-shell.tsx` uses the app's `SidebarNav`, `SidebarCollapseButton` and `Drawer`
  with its own sections (`components/operator/operator-nav.ts`); addresses, permissions and the API are unchanged.
- **Tested:** new `e2e/operator-side-panel.spec.ts` (eight sections, the open one marked, no sideways scrolling, collapse
  kept after a reload, the phone's drawer closes on a choice, axe): 3 runs, all passed. The other browser tests that use
  the console: 116 passed. Web unit tests 1731 passed; typecheck, lint, i18n, RTL and parity checks OK.

### B.137 Settings in the operator console, step 1: Email, Branding, General - 2026-12-21 (released in 0.8.8)

- **Change** (ED-101, design approved 2026-12-21): the console's Settings override the server's environment for the mail
  account and sender, the support address, public sign-up, the company on invoices and the Google and Microsoft keys, and
  add a logo and a browser tab icon. Migration 1000 (`identity.service_setting`, `identity.service_image`,
  `billing_invoice.logo_image_id`); 12 operations; no new package. Every reader of those values now asks
  `ServiceSettings`; the list is in the developer guide, section 3.
- **Security, each with a test:** the code is asked for every change and a wrong one counts like a failed sign-in;
  `If-Match`; the SMTP password and the client secrets are in no API answer, audit entry, job payload or log line, also
  when the mail server repeats the password in its refusal; ciphertexts are bound to their tab; the role audit pins the
  grants (`app_user` reads three harmless columns, `app_identity` and `app_retention` nothing); the mail server's address
  is checked when saved and at each connection; an image that is not what it claims, too large or a decompression bomb is
  refused.
- **When settings cannot be read** (tested): the process starts, logs an error, keeps the last values, and never uses the
  server's mail account or company in place of the console's.
- **Found and fixed on the way:** importing `SUPPORT_EMAIL` into the web app's first screen built a zod schema before zod
  was told to work without `eval`: a CSP violation on every page. The address is now in a file without schemas.
- **Tested:** API e2e through PgBouncer 1545 of 1545; direct 1543 of 1545 in the last full run: two tests that
  write custody (`custody.e2e.test.ts`, `support-access.e2e.test.ts`) timed out after 30 s. Both passed in the pooled run
  and when their files were run again directly; the cause was not established. 19 of the e2e tests are new
  (`operator-settings.e2e.test.ts`). Unit tests: api 1359, web 1744, phone 558, site 200, docs 17, schemas 69, all passed. Browser tests (mock API): 1280 of 1281 passed, among them seven new ones with axe in light and
  dark and at 360 px, no CSP violation; the one failure, a drawer in `webhooks.spec.ts` still open after Escape, is in a
  part this change does not touch and passed 5 of 5 when repeated. Contract regenerated without a difference; typecheck,
  lint, format, i18n, RTL and parity checks OK.
- **Existing tests changed** only where they list things: the operator routes and actions, the number of tables, the two
  replay lists, the side panel's items, and the data export's check of the migration name (four digits now).
- **Not tested:** a real mail provider, the logo in real mail clients, real Google and Microsoft keys, a real phone; the
  new texts in five languages were not read by native speakers.
- **Found, older than this change, not fixed here:** the scheduler's jobs `billing.renewals` and
  `billing.unfinished-signups` use the sign-in role's pool, which `identity.module.ts` opens on the api only. Run in a
  process with `APP_ROLE=scheduler`, both fail with "the identity pool is not configured on this process"; with
  `APP_ROLE=api` both work. The tests run them in the api role, so they did not notice. Fixed in B.139.

### B.138 The npm package is named `@axemtra/api-client` - 2026-12-21 (released in 0.8.8)

- **Change** (founder decision, ED-76 amendment): the API client's name in its `package.json`, the web and phone apps'
  imports, the lockfile and the current docs. The phone's integration test configuration picks packages to transform by
  scope, so it now also accepts `@axemtra/`. The other workspace packages keep `@assettracker/*`; history keeps the
  old name. Still `private: true`.
- **Tested:** client 16, web 1731 and phone 554 unit tests passed; typecheck and lint of both apps; the web build; the
  Android JavaScript bundle; contract, developer docs and parity checks; the lockfile in frozen mode.
- **Not tested:** the phone's live integration tests (they need a running API; only the changed pattern was checked), a
  real publish, and whether the npm organisation name `axemtra` is free (no public package uses it on 2026-12-21).

### B.139 The scheduler's billing jobs run in the scheduler; the name stays next to the logo - 2026-12-21 (released in 0.8.8)

- **Defect** (since 0.7.0, found while building B.137): `billing.renewals` and `billing.unfinished-signups` run in the
  scheduler, but `identity.module.ts` opened the sign-in pool in the api only. Every run failed: no renewal charged, no
  period ended, no unfinished sign-up refunded. The tests ran both in an api process. No customer was affected (no
  production yet).
- **Fix** (founder decision 2026-12-21, ED-61 amendment): the scheduler opens the pool too (at most 3 connections, through
  PgBouncer); `IDENTITY_DATABASE_URL` is required there, so a missing value stops the start instead of the renewals; its
  `/readyz` checks the pool; both Compose files set it. The worker still has none.
- **Checked:** every other job of the worker and the scheduler: none uses the sign-in pool, except the App Review reset,
  which opens its own and was already written for the variable (it now also unlocks the reviewer's login).
- **Logo** (founder 2026-12-21): a wide logo no longer takes the place of the product's name; it stands next to it in the
  side panel and above it on the sign-in pages.
- **Tested:** new `test/billing/scheduler-role.e2e.test.ts` calls the registered handlers in a process with
  `APP_ROLE=scheduler`: a due renewal is charged and invoiced, an unfinished sign-up refunded with a credit note. Without
  the fix all 3 tests fail with the reported error. API e2e of billing, health, App Review and the operator console: 242
  passed (direct); the new file, payments and plans through PgBouncer: 33 passed. The built scheduler program: refuses to
  start without the variable; with it, ready, and both jobs completed. Unit tests: api 1359, web 1744. Browser tests of
  the console, sign-in and responsive pages: 62 passed.
- **Not tested:** a renewal with a real payment provider, and the deployment on the real server.

### B.140 The file storage in the operator console: Cloudflare R2 or Amazon S3 - 2026-12-21 (released in 0.8.9)

- **Change** (ED-102, design approved by the founder; [operator-console.md](engineering/operator-console.md) section 7d):
  a fourth Settings tab, **Storage**: an account saved as a draft, tested in three steps (the server, the operator's
  browser, whether the files are there) and switched on without a restart. The app copies no files. Migration 1020
  (expand-only, no new grant). 404 operations (6 added), `file_origins` in the public settings.
- **Who used a storage client of their own**, and now use the one that follows the setting: the jobs
  `account.deletion-erase` and `person.erasure-requested`, the organisation purge, and the commands `tenant:purge`,
  `person:erase`, `tenant:export` and `demo:review-tenant`. Left alone, they would have deleted from, or exported, the
  wrong bucket after a switch. A test fails on any new one.
- **Security properties, each with a test:** the address is built from checked parts, so no other host can be reached or
  allowed; the secret key is stored encrypted, never answered, and asked again when anything else of the account changes; an
  unreadable account answers 503 and never uses the server's bucket; results and audit entries hold no key, link or file
  name; provider messages are never repeated; the stand-in addresses for tests are refused in production; the web server
  accepts only plain `https` origins, at most ten.
- **Found while building:** the console's own page keeps the security policy from before the draft, so its browser step
  could never pass on the first try. The page now waits until its own headers name the new address, loads itself again and
  goes on once. Tested against the real web server program with a stand-in api: blocked before, passing after.
- **Tested** with two separate MinIO servers (the second one refuses every region but `ap-south-1`): a real switch and the
  way back, both refused while a file is missing; a wrong key, a missing bucket and a wrong region each with their own
  message; an unreadable key. CI starts the second server too, so these tests are not skipped there.
- **Results** on the final code: API e2e 1564 of 1564 (143 files) direct, and again 1564 of 1564 through PgBouncer; browser
  tests against the mock API 1289 of 1289; unit tests api 1387 of 1387, web 1758 of 1758. The web unit suite passed with
  CI's limit of 30 seconds a test; with the local limit of 15 seconds, on a computer at full load, 2 to 14 tests ran out of
  time in each of four runs. The Storage tests among them were made faster; the two that still ran out of time (Help,
  Imports) are older and pass on their own. Type check, lint, contract, translation, right-to-left and parity checks: no
  problem.
- **Not tested:** real Cloudflare R2 and Amazon S3 accounts (their error codes and a CORS rule at the provider; the missing
  CORS rule was tested with a mock and with the page's policy, not with a provider); a key that may read but not write, only
  in a unit test; the `rclone` commands of [move-files.md](engineering/runbooks/move-files.md), because rclone was not
  available; the five translations, by a native speaker.

### B.141 The operator's browser tab icon stays after a reload - 2026-12-21 (released in 0.8.9)

- **Defect** (0.8.8, founder report): on the customer pages the operator's tab icon was replaced by the product's icon
  after a reload. The framework adds its own icon links again after ours; ours were switched off by `rel`, but the
  browser takes the icons when a link is added and does not look again when one is switched off. The page's code looked
  right, so the browser test of 0.8.8 passed.
- **Fix:** `apps/web/src/lib/public-settings.tsx` adds the operator's link anew each time it switches one off, so it is the last.
- **Tested:** the icon the browser itself reports (its debugging list), six loads of each page: before the fix the wrong
  icon on 18 of 18 loads of the sign-in, sign-up and forgot-password pages in Chrome; after it 0 of 18 in Chrome and in
  Edge. The operator console keeps the product's icon, as designed. New unit and browser test steps fail without the
  fix. The headless test browser reports no tab icon, so the tests check the order of the links.
- **Not tested:** Firefox and Safari, and the signed-in pages with the real icon check (same code on every page).

### B.142 The operator console shows the operator's logo and tab icon - 2026-12-21 (released in 0.8.9)

- **Change** (founder 2026-12-21, amends the ED-101 design): the console shows the operator's tab icon like every other
  page of the web app, and their logo in its side panel and on its sign-in page, next to the names. The tab changes as
  soon as the icon is saved. The web app no longer takes the browser's copy of `GET /v1/public/settings` of up to a
  minute ago, so a reload right after a change shows the change.
- **Tested:** unit tests of the web app (1745 passed), typecheck, lint and translations; the browser tests of the console,
  people, routing and responsive pages on the final code (83 passed). The icon Chrome and Edge themselves report on the
  sign-in, sign-up, forgot-password and console sign-in pages, six loads each: 0 wrong of 24 in both. The full browser
  suite ran before the logo part, on a busy machine: 1279 passed, 2 failed (`people.spec.ts:154`,
  `responsive.spec.ts:332`); both passed when repeated on the final code.
- **Not tested:** Firefox and Safari. The website and the documentation site: B.143.

### B.143 The website and the documentation site show the operator's logo and tab icon - 2026-12-21 (released in 0.8.9)

- **Change** (founder 2026-12-21, ED-103): both sites' servers read `GET /v1/public/settings` once a minute and serve the
  logo and the icon from their own address (`scripts/lib/service-branding.mjs`, `BRANDING_API_URL`). No new package, no
  script in the page, the Content Security Policy unchanged. The name Axemtra is now visible next to the logo on narrow
  phones, where it was hidden.
- **Found while building:** Chrome and Edge do not fetch a tab icon again while its address stays the same (tried with a
  test page: after a change no request on a new page, in a new tab or after a restart of the browser, only on a reload).
  So the icon's address names its content and the server writes it into the page.
- **Security, each with a test:** only the API's own image addresses are fetched; redirects, answers that are too long, other
  file types, sizes out of range and bytes that do not match their SHA-256 are refused, and the last good picture stays.
- **Tested:** unit tests of the website 216 passed, of the documentation 18 passed; browser tests 80 and 52 passed, among
  them a usual, a very wide and a tall logo at 1280, 360 and 320 px in all six languages (header and footer), axe in
  light and dark, no policy violation. The icon Chrome and Edge themselves report, with the founder's local API: right on
  13 of 13 readings on each site in each browser (first open, five reloads, moving between pages, Arabic, the 404 page, back);
  and after a change of the icon at the next visit without a reload. The website's image with a read-only root and 96 MB:
  serves the logo and the icon, 29 MB in use, and starts with the built-in look when the api does not exist.
- **Not tested:** Firefox and Safari; the documentation's image (same steps as the website's); the Coolify stack and
  `smoke.sh` as a whole (its new check alone was run against local servers).

### B.144 The operator's icon on an iPhone's home screen - 2026-12-21 (released in 0.8.9)

- **Change** (founder 2026-12-21): an upload of the browser tab icon also makes a version for a phone's home screen: 180 x 180,
  on white, because a phone can show transparent pixels as black. `touch_icon` in the public and the branding settings; the
  web app and the console name it as `apple-touch-icon`. Kept in `identity.service_image` with the kind `favicon`: no
  migration. An icon uploaded before 0.8.9 has no such version (the original is not kept): upload it once more.
- **Tested:** together with B.140 to B.143 on the merged code: unit tests api 1388, web 1760, mobile 558, website 216,
  documentation 18; the web app's browser tests 1289; the API e2e suite directly on the database with two MinIO servers: 1526
  passed, 5 skipped, 0 failed (no virus scanner, mail server or PgBouncer ran here; CI starts all three and accepts no skip). Found on the way: the Storage audit test read
  the newest 20 entries of a log other test files write to, and failed in 3 of 4 runs next to them; it now reads its own
  operator's entries (three clean runs).
- **Not tested:** a real iPhone. It takes the icon when somebody adds the app to the home screen; an app already there may
  keep its old icon. The website and the documentation site have no icon for the home screen.

### B.145 A small shared Coolify server, and what was reachable on Coolify's shared network - 2026-12-21 (released in 0.8.10)

- **Change** (founder 2026-12-21; ED-104): compose files that only pull (`deploy/coolify/small-server*.yml`, made and checked by
  `small-server.mjs`), four more images published by CI, limits of 3,968 MiB in all, `SEARCH_NOINDEX`.
- **Finding 1, fixed: Coolify's predefined network is shared by all projects of a server** (the runbook asked for it since
  0.8.6; no server was set up with it by us). Reproduced with our images in the shape Coolify's source (v4.7.13 and
  v4.0.0, read) gives them. Two projects with a service `api`: 12 calls of one project reached its own `api` 7 times and
  the other's 5 times; the other way round 10 and 2. From a neighbour's container: clamd answered `PONG` and
  `VERSION` without a password, `/metrics` of api and worker (port 9464) and `/v1/health` were readable, and `postgres`
  resolved to both projects' databases from our api and scheduler. PostgreSQL and PgBouncer always ask for a password.
  With the new files and the setting off, none of it is reachable, also not by address.
- **Finding 2, fixed: the documented `POSTGRES_HOST=postgres-<id>` could not work**: Coolify adds the time of the deploy to a
  container's name. Now `postgres` on the database resource's network.
- **Finding 3, fixed: Coolify writes `$$` for `$` in labels** unless told otherwise; the runbook did not say so, and every
  address would have answered 404.
- **Finding 4, fixed: ClamAV's daily update could end virus scanning for good.** The updater test-loaded the new signatures in a
  second process: about 1.6 GB together. At 1,536 MB, the default of the 8 GB server, it used 87 MB of swap; without swap clamd was
  killed (`oom_kill 1`), the container went on running as "healthy" and no file was scanned any more. With
  `TestDatabases no` the peak was 1,132 MiB. A health check restarts a container whose clamd is gone (scanning again after
  14 s).
- **Measured** (Docker Desktop, the small limits, no swap, 0 OOM kills, 0 restarts), MiB at rest / in light use / highest / limit:
  clamav 1016 / 952 / 1132 / 1408; postgres 94 / 127 / 252 / 768; api 269 / 356 / 378 / 512; worker 243 / 242 / 286 / 448;
  scheduler 336 / 308 / 365 / 448; pgbouncer 8 / 8 / 12 / 64; web 28 / 29 / 71 / 128; site 29 / 30 / 74 / 96; docs 30 / 31 / 72 / 96.
  Together about 2.0 GiB. Light use: 10 people, 100 s, 1,499 requests, median 20 ms, 95% under 34 ms. Uploads clean in 0.5-2.2 s (up to four
  of 8 MiB at once), an EICAR test file found. The daily update takes about 60 s, of which scans wait 41-43 s; a file uploaded then was clean
  after 27.7 s. Three 60 MB files at once reached a 1,280 MB limit through the file cache, without a kill: hence 1,408.
- **Tested:** `local-test.sh` with the normal files and with `SMALL=1`, all checks passed in both (containers non-root and
  read-only, a sign-up, a backup, the database's volume deleted and restored, `smoke.sh` before and after); a run in Coolify's
  shape (two resources, Traefik, a neighbour project) with the images built for the real addresses, 40 smoke checks;
  Coolify v4.0.0's own YAML reader reads all compose files. Unit tests: web 1764, website 217, documentation 22.
- **Open: the database image** (`docker/backup/Dockerfile`, on the pinned `postgres:18`) was scanned for the first time: 65 fixable
  HIGH findings in Debian packages (glibc, krb5 and others) and 30 in `gosu`'s Go library. Not new and not fixed here; CI
  publishes this image without the Trivy gate. It has no public port and only our containers reach it. See section C.
- **Not tested:** Coolify itself and the real server; the publish jobs on GitHub and a pull from `ghcr.io`; Let's Encrypt;
  R2; more than 100 seconds of load; the site and docs images with Trivy locally (CI's gate scans them).

### B.146 The images that were not uploaded, and the database image's findings - 2026-12-22 (released in 0.8.10)

- **Finding 1: the first run on `main` did not upload the web and site images** (CI run 50803342738, commit `f0eb17d7`):
  "Tag and push" failed after 4 seconds in both, with build, Trivy and sign-in green; api, docs and postgres arrived. The
  job logs need a signed-in GitHub user and were not read, so **the cause is not proven**. What the public registry and
  API show: both packages were created and are public, and each holds exactly the five layers of the `node:24-slim`
  base and none of its own (no tag at all), so the job could sign in, create the package and upload; it stopped in the
  middle of the first `docker push`. Ruled out: a wrong image name (the Trivy step saved the image under that exact name;
  the same script and push commands against a local `registry:2` pushed web, site and docs, the published docs image has
  the same layout), permissions (the packages were created by the push itself), size (web and site are smaller than
  docs), two jobs on one package (each package has one job; the site push ran alone, 13:12:02-06). **Most likely** a
  registry error during the upload of the first push into a new package, which nothing retried. **Changed:**
  `scripts/ci/push-image.sh`, used by both publish jobs: errors that can pass (5xx, 429, broken connections, a lost
  layer) are retried four times with 15, 30 and 60 s between; a missing image or a refused manifest stops at once; every
  failure ends with an `::error::` naming the likely cause and quoting docker; each tag must then answer from the
  registry with the pushed digest. Tested against a local registry and a proxy in front of it that answered 500 to the
  first six manifest uploads (three retries, then verified), an unreachable registry, and a missing image. Same images,
  names, tags, permissions and pinned actions.
- **Finding 2, fixed: the database image had 95 fixable HIGH and CRITICAL findings and was published without the gate**
  (B.145; Trivy 0.76.2 with CI's flags on the image the test server runs, `postgres:f0eb17d7`): 65 HIGH in Debian packages
  (glibc, krb5, zstd, zlib, shadow) and 30 in `gosu` 1.20 (Go 1.24.6's standard library, 29 HIGH and 1 CRITICAL). A newer
  `postgres:18` digest at least two weeks old (2026-11-24) still has the same `gosu` and 14 Debian findings, so it was not
  taken. **Changed** (`docker/backup/Dockerfile`): Debian's security updates on top of the same pinned base, from
  `snapshot.debian.org` at `DEBIAN_SNAPSHOT=20261208T000000Z` (no package younger than two weeks, the same packages on every
  build), with PostgreSQL and pgBackRest held so that the upgrade never moves them; `gosu` deleted and replaced by a
  10-line script that does the same step down with Debian's `setpriv` (the entrypoint calls it only when the container
  starts as root, the local drill; the server's database runs as `postgres`). **After:** 0 findings with the gate; without
  the two exceptions 6 HIGH remain, two fixes younger than the snapshot (glibc CVE-2026-136270, fixed 2026-12-08 17:36;
  shadow CVE-2026-150246, fixed 2026-12-15), excepted in `.github/security/trivy-ignore.yaml` until 2027-01-05 with the
  reason (not reachable: no capabilities, no-new-privileges, no logins). CI's Trivy gate now runs on the database image.
- **Backups stay readable:** the same PostgreSQL 18.7 (`18.7-1.pgdg13+2`) and pgBackRest 2.60.1 (`2.60.1-1.pgdg13+1`), the
  same stanza, repository and cipher settings. **Tested** with `DB_IMAGE_FROM=<the server's image> local-test.sh` (new): the
  stanza, a full backup and WAL made by `postgres:f0eb17d7`, then the database moved to the new image on the same volume
  (7.4 s): `pgbackrest info` lists the old full backup with status ok, `archive-get` of a WAL file the old image archived
  (16 MiB, decrypted), `pgbackrest verify` of the whole repository, `pgbackrest check`; then the volume deleted and
  `db-restore.sh` restored the old image's full backup set with the new image (WAL replayed, every organisation back).
- **Tested:** `local-test.sh` with the normal files and with `SMALL=1`, each with and without `DB_IMAGE_FROM`: all checks
  passed (with `DB_IMAGE_FROM` 167 checks each, without 160 each). `small-server.mjs --check`, `format:check`. The root start of the new image (the drill's way): PID 1 is `postgres` as `postgres`.
- **Not tested:** the publish jobs on GitHub (they run only on `main`), so the fix of finding 1 is proven only locally;
  the move on the real server; R2 as the repository.

### B.147 Dependency updates and five audit findings - 2026-12-22 (released in 0.8.11)

- **The open Dependabot pull requests** (#11, #13, #18, #19, #23, #26, #31, #32, #33) were brought in by hand, one group per
  commit, each package at the newest release at least two weeks old (VERSION.md, 0.8.11). Every new
  package in the lockfile, the ones underneath included, was checked against the npm registry's publish time; where a
  dependency's range picked a younger release, a parent-scoped override keeps the older one (pg-boss: cron-parser,
  rrule-temporal; msw: @mswjs/interceptors, yargs-parser), and the AWS SDK and pdfkit were left at their versions
  because their new dependencies are too young. `minimumReleaseAge` and its exclusion list are not raised or widened;
  the exclusions for NestJS 12.5.1 and typescript-eslint 8.73.0 went with those versions.
- **Finding 1, fixed: five advisories in development and build tools.** minimatch 9.0.9 and 10.2.6 (GHSA-g3hv-75wg-m249,
  GHSA-c859-jr93-m5j4, moderate), minimatch 11.0.8 (GHSA-3924-r96c-gp9w, low), glob 10.5.0 and 13.0.7 (GHSA-3g3m-2fjr-6pw4,
  GHSA-qxr8-q827-836c, moderate), through jest 30 and its coverage (test-exclude), Expo's project fingerprint and
  typescript-eslint. Overrides to minimatch 11.0.11 and glob 14.0.8 (`pnpm-workspace.yaml`, each with its removal
  condition); the calls these tools make (`minimatch()`, `Minimatch`, `glob()`, `glob.sync()`) are unchanged. Expo's
  fingerprint of the phone app is the same hash with minimatch 10.2.6 and 11.0.11; the phone app's tests pass with coverage.
- **Finding 2, open: css-what 6.2.2** (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff, moderate), through
  react-native-svg 15.16.0 > css-select 5. The fix is css-what 8.1.0, an ES-module-only major that css-select 5 was not
  written for, inside the app bundle; react-native-svg is pinned by Expo SDK 58. Not reachable: css-what parses only the
  CSS of SVG markup handed to `SvgXml`, `SvgCss` or `SvgUri`, and the app uses none of them (only drawn components). Below
  the audit gate (high); it goes with the Expo SDK update.
- **Finding 3, closed: PgBouncer 1.26.2 (2026-12-15) fixes nine CVEs**, among them one for transaction pooling (a client
  could send the rest of a packet into another user's server connection), one for `max_prepared_statements` (a double
  free), and several in SCRAM and `auth_query` handling. We run transaction pooling with prepared statements. Its image
  (`edoburu/pgbouncer:v1.26.2-p0`, pushed 2026-12-17) was younger than two weeks; **the founder made an exception to
  the two-week rule on 2026-12-22** because of what it fixes. docker-compose.yml, the CI job, `deploy/coolify/docker-compose.yml`
  and `small-server.yml` (by digest `sha256:001ba850...6f28c`) moved to it; before the push the whole API e2e suite ran
  pooled through 1.26.2 with the repo's pgbouncer.ini (1462 passed, 21 skipped without S3, SMTP and ClamAV; isolation
  negative control included), and CI runs it again with everything.
- **MSW 3** (the web app's mock API) needed two changes: `onUnhandledRequest` is now `onUnhandledFrame`, and the mock
  builds alias `msw/browser` to the package's browser file, because MSW 3 exports it without a condition the server render
  of the client components can resolve. Nine unit tests asserted UI that appears after a second mocked request without
  waiting for it; MSW 3 answers a little later, so they now wait.
- **Tested** after each group: `pnpm install --frozen-lockfile`, typecheck and lint of every workspace, unit tests (api
  1388, web 1764, phone app 558, website 217, documentation 22, schemas 69, api-client 16, ui-tokens 22). After all groups:
  the API e2e suite on Postgres 18 with MinIO, a second MinIO in `ap-south-1`, ClamAV and Mailpit, DIRECT and THROUGH
  PgBouncer 1.26.1 (1564 of 1564 each, no skipped test; migrations twice, schema lint, the suite's own pg-boss schema at
  version 48, bootstrap CLI and seed twice); the web app's Playwright suite on the mock build (1289), website (80) and
  documentation (52); `local-test.sh` with `SMALL=1` (160 checks); `pnpm audit --prod --audit-level high`,
  `scripts/ci/audit.mjs`, `format:check`, `gen-api-md.mjs --check`, `gen-dev-docs.mjs --check`, `ui-api-parity.mjs`,
  `small-server.mjs --check`, `expo install --check` (offline) and `expo-versions.mjs`. An OTLP round trip through the new
  trace exporter to a local receiver gave the same body as before.
- **Not tested:** Postgres 16 (CI runs it), the real servers, a phone build.

### B.148 Sign in with Google and Microsoft in the phone app - 2026-12-22 (released in 0.8.11)

- **Asked:** the founder asked for "Sign in with Google" and "Sign in with Microsoft" in the phone app (design
  `docs/superpowers/specs/2026-12-22-mobile-federated-sign-in-design.md`, approved 2026-12-22). Until now the phone kept
  email and password only (ED-98, "Not built"). Decision **ED-105**; ED-98's note is amended.
- **Built (API, 3 public operations, 404 to 407):** `POST /v1/auth/mobile/federated/{provider}/start` (the phone's
  authorization request without email and password; answers the provider's URL and a sealed `flow`, no cookie),
  `POST /v1/auth/mobile/federated/callback` (`flow`, `code`, `state`; answers like `POST /v1/auth/mobile/authorize`: a
  one-time code, `mfa_required`, or the organisation choice with a `federated.ticket`) and
  `POST /v1/auth/mobile/federated/continue` (the organisation choice). The provider sends the browser back to the same
  web callback page as before; the page sees the `m.` state and hands the answer to `assettracker://auth/federated`. The
  app opens the provider in the system browser window (`expo-web-browser` 58.1.0, the version SDK 58 expects, 35 days
  old, no new transitive packages, bundled in Expo Go).
- **Security notes:** the same checks as the browser's sign-in (state, nonce, PKCE, ID token, verified email, failures
  counted per address). The phone's flow is sealed under its own purpose (`auth:oidc-flow-mobile`), so a browser's flow
  cookie cannot finish a phone sign-in and the other way round. A phone's flow works **once**: a record in
  `identity.auth_throttle` (a hash of the state, no secret) is taken before the code goes to the provider, so a replay is
  refused even when the provider failed the first time. Our one-time code is protected by the app's own PKCE pair, as
  with email and password; a stolen hand-off (for example another Android app that claims the scheme) cannot turn the
  provider's code into tokens without the sealed flow, which never leaves the app. Phone and website organisation-choice
  tickets are refused at each other's endpoint. No sign-up on the phone: a Google or Microsoft account that is not linked
  answers `401 federated-not-linked`. MFA is asked on the phone as before.
- **Decided differently from the design:** the "used once" record uses the existing throttle lease, not a new table
  (no migration 1040); the organisation choice has its own phone endpoint instead of a flag on the web one; the callback
  body has no `provider` (the sealed flow names it). Capabilities are unchanged.
- **Tested:** API unit 113 files, 1392 tests pass; API e2e (direct) 142 files pass (2 skipped), 1470 tests pass (21 skipped), of which 8 new in
  `test/auth/federated-mobile.e2e.test.ts` (start, one-time code and wrong verifier, replay and spent after a provider
  error, another state, a forged flow, a browser cookie as the flow, the phone's answer at the browser callback, client
  checks, provider not configured, unverified and unknown email, MFA, several organisations with both ticket kinds); web
  unit 179 files, 1766 tests pass; web mock e2e 1290 pass (one new: the hand-off); mobile 63 suites, 571 tests pass, and tsc; lint and typecheck
  of api, web, mobile, schemas and api-client; `gen-api-md --check`, `gen-dev-docs --check`, `ui-api-parity`,
  `small-server --check`, `format:check`, redocly lint (valid).
- **Not tested:** a real phone with real Google and Microsoft accounts (needs the test server, see FOUNDER-TODO). Expo
  Go on Android cannot come back to the app after the browser window (the `assettracker://` scheme belongs to the
  development build); iPhone Expo Go and the development build can.

### B.149 Bengali as the seventh language, with Latin digits - 2026-12-22 (released in 0.8.12)

- **Asked:** the founder asked for Bengali (বাংলা, `bn`) everywhere the other five languages are, written with Latin
  digits (design `docs/superpowers/specs/2026-12-22-bengali-language-design.md`, plan
  `docs/superpowers/plans/2026-12-22-bengali-language.md`, approved 2026-12-22). Decision **ED-106**. The website's and the
  documentation site's Bengali pages go live with the deploy, with the beta note; the app's Bengali stays off until the
  operator ticks **Offered**.
- **Built:**
  - **The language and its rules (`packages/schemas`):** `bn` in `LANGUAGES` (বাংলা, `ltr`, default `bn-IN`); regional
    formats `bn-IN` and `bn-BD`; `LATIN_DIGIT_LANGUAGES`, `intlLocale(tag)` (adds `-u-nu-latn`, replaces another
    numbering system, keeps other keywords) and `toLatinDigits(text)` (Bengali, Devanagari, Arabic-Indic and Persian
    digits to 0-9). `suggestedLocale` does not suggest `bn-IN` to an Indian organisation (English (India) stays the
    default). Migration **1040**: one row `('bn', false, true)` in `identity.platform_language` (off, beta; expand-only,
    no new grant). Contract: the language enums gain `bn` (additive, regenerated client and API.md).
  - **Texts:** `apps/web/src/i18n/locales/bn.json` (drafted in four parts, then joined), the API's mail, notification and
    invoice catalogues, the phone's `messages/bn.ts` and `locales/bn.json` (iOS permission texts, `app.json`), the
    website's and the documentation site's catalogues (`/bn/` pages, sitemap, `hreflang`, the beta note, the legal drafts
    with their banner), and the glossary `docs/translations/glossary-bn.md`. Machine drafts from the English sources with
    the Hindi files as models, glossary first so the terms agree.
  - **Latin digits everywhere:** the web's money, bytes, number input and error text; the phone's translator
    (`latinDigitsFor` after `Intl`, because Hermes may ignore `-u-nu-latn`), its amounts and time zones; the API's mails
    (`formatTag`, money with `numberingSystem: 'latn'`), notifications (`intlTag()`) and exports; the website's live
    prices (`bn-IN-u-nu-latn`) and the documentation site's dates. Typed Bengali digits are read as 0-9 in the web's and
    the phone's number inputs.
  - **Invoice PDFs:** Noto Sans Bengali 3.011 Regular and Bold with its licence (`apps/api/assets/fonts`, release
    `NotoSansBengali-v3.011` of github.com/notofonts/bengali, published 2026-01-09, 11 months old; SHA-256 Regular
    `5dceda02816fece18ea6796f474f5d3170f1d862f21b1e809cdc94b1caa4b6ec`, Bold
    `2fe8d779e0f19576d1fc11e39f9154b4326a17b693215017dd1f5a8898c3f2c3`, OFL
    `754f0e221aa7d5a915489f3bf1f20fe53ddc35ab2834a4d91656d78f9622de70`; downloaded into an empty folder and checked there).
    `pdf-fonts.ts` gets the script `beng` (U+0980-U+09FF, a danda stays with the Bengali), eight registered faces, and the
    rule that text without letters goes to Noto Sans unless the Bengali font has every character (it has no Latin
    digits, comma, colon, dash, slash, `%` or brackets).
  - **Smaller changes:** `bn` in `SITE_PREFIXED` (the legal links of the invitation mail go to `/bn/terms/`); Paddle's
    checkout has no Bengali (its documented list, checked 2026-12-22), so Paddle shows English; the phone's plural rule
    for Bengali (`one` for 0 and 1) and, found on the way, **Hindi's fallback for 0 < n < 1 fixed to CLDR** (`one`; it
    gave `other`).
- **Shaping check (Bengali in the PDFs).** Method: the same font files in pdfkit 0.20.2 (fontkit 2.0.4) and in Chrome
  (Playwright chromium 1.65.2, the font as a data-URL `@font-face`; a file URL silently fell back to a system font).
  Chrome's PDF keeps the font's glyph ids, so fontkit's ids were compared with Chrome's word by word for both weights,
  and then bitmaps: the real Bengali invoice rendered by pdfkit and rasterised with pdf.js and @napi-rs/canvas next to
  Chrome printing the same lines.
  - **The six sample words** ক্ষ, কি, কো, র্ক, জ্ঞ, ত্র give **identical glyph sequences in Regular and Bold** (k_ssa; iMatra
    before ka; eMatra.init ka aaMatra; ka reph; j_nya; t_ra); ন্ত্র, কৌ, ক্ষ্ম and হ্ম too.
  - **All 51 words of the Bengali invoice texts** look the same as in Chrome; the glyph ids differ only in alternates that
    look the same (fontkit uses the word-initial e-kar `eMatra.init` inside words; `এটি` takes another `tta.flag`).
  - **Limits, for names typed by customers (not in our texts):** (1) ra-phala after a conjunct (ট্রাস্ট, সুরেন্দ্রনাথ, রাষ্ট্র):
    fontkit takes the default ra-phala glyph instead of the contextual one, so the ্র sits under the wrong letter;
    (2) u-kar under a stacked conjunct (স্কুল): a contextual glyph is dropped, so the ু overlaps; (3) reph with ি (মূর্তি,
    আর্থিক): fontkit adds a second zero-width reph exactly over the first, the printed page looks the same; (4) the PDF's
    text layer is in glyph order (as for Hindi), so copied text moves ি, ে and ো. Fixing (1) and (2) needs HarfBuzz
    (harfbuzzjs, a new package) or a fontkit patch; not done.
  - **A fontkit state bug found and worked around:** once a font object has shaped য়, ড় or ঢ় typed as one character
    (U+09DF, U+09DC, U+09DD), it no longer reorders the vowel sign after the two-character form (য + ়, the form our texts
    have) and prints a dotted circle: `হয়◌েছে`. A customer name in the one-character form printed before our own texts would
    have broken "হয়েছে" and "ইনভয়েস" on the same invoice. `fontkitText()` now hands fontkit only the single-character
    forms for Bengali runs; a test pins it for both weights.
- **Decided differently from the plan:** the Bengali font has no Latin digits or punctuation, so a text without letters
  stays in the Bengali font only when the font has every character of it (an amount, a date or a code is written in Noto
  Sans); the API's `billing/gst.ts`, `plan.service.ts`, `exports/csv.ts`, `export-runner.ts`, `stocktakes.service.ts` and the
  importer were left unchanged because their `Intl` calls use fixed `en` / `en-GB` for English messages, the invoice's
  fixed `INR 1,234.50` grouping or currency digits, not a person's regional format (a test pins the export values).
- **Tested:** `node scripts/ci/i18n-check.mjs` 0 problems in all six sets (web, api-mail, api-notifications,
  api-invoices, site, docs; ar, bn, de, es, fr, hi). API unit: 115 files, 1407 tests pass (new: every Bengali key present;
  `mailMoney(123450,'INR','bn-IN') === 'INR 1,234.50'`; no ০-৯ in `bn-IN` / `bn-BD` dates, times, notification values and
  exports; a Bengali mail with `/bn/terms/`; the script runs of a Bengali text; every character of the Bengali invoice
  texts has a glyph in the font of its run, with no glyph 0 and no `dottedCircle`; the six sample words' glyph names; a
  Bengali invoice PDF embeds NotoSansBengali-Regular and -Bold and NotoSans-Regular, with no `?` and no ০-৯; the nukta
  letters), API typecheck, lint and Prettier. New unit tests also in the schemas (`languages.test.ts`), the web (money,
  bytes, number input, error text, legal links, translator), the phone (translator, `amount`, `locale`, `config`,
  `messages/bn.test.ts`, plural rule), the website and the documentation site (`site-languages.test.tsx`,
  `docs-languages.test.tsx`: Bengali script, product name untouched, the number locale equal to `intlLocale('bn-IN')`);
  and a web e2e `languages-bn.spec.ts` (an organisation switched to Bengali). The counts of those suites and the e2e run
  belong to the release checks of 0.8.12.
- **Not tested:** a native Bengali read of any text (every Bengali text is a machine draft; the agents flagged literal
  choices for the reviewer, listed in ED-106 and FOUNDER-TODO); Latin digits on a real phone (Hermes may ignore
  `-u-nu-latn`: the output is converted again and a unit test pins it, a device check is the founder's); a Bengali
  invoice PDF opened in a printer or an accounting program; Paddle's real checkout (English).

### B.150 The nightly Performance check tells why it failed - 2026-12-23 (released in 0.8.13)

- **Found:** `perf.yml` (nightly, 01:30 UTC) failed on 2026-12-04/05/06, 12-08 to 12-13 and every night since 12-15;
  it passed on 12-07 and 12-14. Step **Measure budgets** (`scripts/ci/perf-check.mjs`) ended with exit code 1 on
  every night but 12-18 (that night the in-process budgets failed instead), and the import step after it with exit
  code 127. The job's log and its uploaded `perf-results.json` need a signed-in GitHub account, so which budget was
  missed could not be read; the passing nights in between point at a budget close to its limit, not a broken
  endpoint.
- **Fixed:** (1) `perf-check.mjs` writes each failure (a p95 over budget, an error rate over its limit, a required
  endpoint that could not run) as an `::error title=Performance budget::` annotation when `GITHUB_ACTIONS=true`;
  annotations are public (`GET /repos/{owner}/{repo}/check-runs/{id}/annotations`). Checked against a local fake
  server answering 503. (2) The setup, build and in-process budget steps of `perf.yml` run with
  `if: ${{ !cancelled() }}`, so a missed HTTP budget no longer hides the in-process budgets, and the import step no
  longer runs without pnpm (the exit code 127).
- **Open:** the missed budget itself, read from the first nightly after the push; then a fix or a budget change with
  its reason.

### B.151 Slack and Microsoft Teams alerts - 2026-12-23 (released in 0.8.13)

- **Built:** V1.1-3 (ED-108): three tables (migrations 1060, 1061), nine API operations, the Channels section of
  Settings > Notification rules, the plan feature `chat_alerts`.
- **Security points:**
  - **SSRF:** a link is checked when saved (https, no private or reserved address, the shape of a Slack or Teams
    link) and every post goes through `apps/api/src/outbound`, which checks the address again on connecting, follows no
    redirect and gives up after 10 s.
  - **The link is a secret:** envelope-encrypted, bound to the organisation and channel; no endpoint returns it; it is
    not in the audit log, a log line, a job payload or an error text (answers keep only a short Slack error word); the
    screens show the last 4 characters; not part of the data export.
  - **Escaping:** `& < >` are escaped for Slack, so a name cannot produce `<!channel>` or a disguised link; formatting
    marks get a zero-width space; Slack blocks are `verbatim`; Markdown characters are escaped for Teams; line breaks
    in names are collapsed.
  - **Privacy:** no person's name, file name or asset name in a message.
  - **Isolation:** row-level security on the three tables; route, scope and job-payload replay tests cover them.
  - **Abuse limits:** 20 channels per organisation; bodies are strict.
  - **Support sessions:** `notification:manage` is on the support deny-list (ED-82), also with "allow changes"; the
    notification rules and deliveries routes are refused with it.
  - **Plan:** a post queued before a move to Free is cancelled when its job runs.
- **Fixed in the final review:** (1) a support session with "allow changes" could add or change channels; (2) a long
  rate limit used up a post's attempts and it died unnoticed; (3) a dead or cancelled overdue-loan post kept its key,
  so the loan was never posted again; (4) a post already queued was sent after a move to Free; (5) the summary ignored
  the channel's current alerts, and a manual pause kept the waiting ones.
- **Fixed on the way:** the sweep removed the post of an overdue loan after 30 days, so a long-overdue loan would have
  been posted again; it now stays while the loan is out.
- **Tested** (during the build, against local fake servers): API unit 118 files, 1440 tests; e2e for the data layer,
  delivery, routing and API; web unit 183 files, 1807 tests; a Playwright spec with axe in light, dark and Arabic.
- **Not tested, known limits:** no real Slack or Teams channel; the setup steps not checked against the live apps; the
  six non-English texts not read by a native speaker.
  The 20-channel limit is count-then-insert, so two simultaneous creates could reach 21. **Send a test** has only the
  general API rate limit.

### B.152 The receiver's confirmation of a hand-over - 2026-12-24 (released in 0.8.13)

- **Built:** V1.1-6 (ED-109): migration 1080 (columns on `app.assignment`, `identity.receipt_token`), six API
  operations, the setting, the web page `/confirm-receipt`, the hand-over screen on web and phone, the asset list filter,
  one mail template and one notification type.
- **Security points:**
  - **Token:** 256 random bits; only its SHA-256 is stored; it is looked up before the tenant is known, on the sign-in
    role (ED-61), which reads and writes the table; the retention role may only read and delete (daily retention job,
    erasure, purge); the
    runtime role has no access. Valid 14 days.
  - **GET never answers**, so a mail scanner cannot confirm; only the `POST` from a button does.
  - **Single use and replay:** spent under the asset's lock in the same go as the answer; the same answer again is a
    replay that writes nothing; a different one is refused. A newer link, an on-screen answer or "sorted" deletes the
    unused one; a returned or transferred hand-over refuses it.
  - **Throttling:** 60 failed lookups per client address and 3 re-sends per receiver's address per window; an unknown
    token is recorded as the security event `receipt_link_invalid`, without the token.
  - **The public page shows no receiver name or address**: the organisation, the asset, who handed it over and when.
  - **Logs:** the token in `/v1/receipt-links/{token}` is masked; the page sends no Referer (page-level `no-referrer` and
    `referrerPolicy: 'no-referrer'` on its fetches), so the link's token never reaches API logs. The public answers are
    `no-store`.
  - **Isolation:** everything after the lookup runs in the token's tenant under row-level security; route, scope and
    notification-scope replay tests cover the new routes.
  - **Permissions:** reading `asset:read`; confirming, sending and sorting `asset:checkout`; changing the setting
    `catalog:manage`, reading it `catalog:read` or `asset:checkout`.
  - **Personal data:** typed name and words only on the assignment (and the report's words in the notification);
    cleared by person erasure. The words of a report are kept after a later confirmation (founder, 2026-12-24).
- **Fixed during the build:** the raw token was written to the request log (the path was not masked); the page sent it to
  the API as `Referer`; a scan-mode check-out ignored the setting.
- **Tested** (during the build, fake mail): API unit and e2e, web unit and mock Playwright (the confirmation page with
  axe, narrow screen and Arabic), phone unit tests.
- **Not tested, known limits:** no real phone, mailbox or mail provider; the new texts in six languages not read by a
  native speaker. Scan mode asks nobody if the settings have not loaded or could not be read. The phone's done screen is
  not refreshed after an on-screen answer. The daily retention job deletes links 30 days after they expired. The web server, not the
  API, sees the page address with the token, as for other mailed links. Other mailed-link pages (invitation, password
  reset) still send their address as Referer: older, not part of this change.

### B.153 The sales demo organisation and its reset - 2026-12-24 (released in 0.8.13)

- **Built:** ED-110: the shared demo wipe, `demo:sales-tenant`, migration 1100 (`tenant_overview.demo_kind`, mail status
  `dropped`), the job `sales_demo.reset`, two operator operations, the Demo badge and dialog, safety inside the demo.
- **Security points (a new destructive operator action):**
  - **Only the marked organisation:** the api checks the `sales_demo` mark and the job checks it again, with `app_review`
    refused and the Owner required to be a login of that organisation, before anything is deleted. Only the CLI writes
    the mark. The delete runs under that organisation's row-level security.
  - **Who:** an operator session with two-step sign-in; an advisory lock, `409` while running and a `stately` queue
    keep one reset at a time.
  - **Retention role only in the scheduler** (and the CLI run there); the api only queues ids.
  - **Audit:** a row for each request, refusals included, and one for the result with the counts, or the reason.
  - **Logs:** a dropped mail logs its id and template; a failed job logs the error class; each failed refill try logs the
    slug, the try number and the database's error message, which is passed on as it is and could quote a made-up demo
    value. The log lines we write put no password and no e-mail address into the text themselves.
  - **Mail** is confined to the Owner's address.
  - **The Owner's login** is no weaker than a normal one: two-step sign-in is available and kept across resets, a new
    password ends the sessions, and nobody else in the demo can change or delete that login.
- **Fixed during the build (reviews):** a support grant of another login with an ended session blocked every later
  reset; another Administrator of the demo could change the Owner's email or delete the login (a takeover path inside
  the demo); lifecycle mails skipped the mail rule.
- **Tested** (during the build): API unit and e2e (reset, operator endpoints, safety), web unit and mock Playwright of
  the operator console with axe; the CLI run by hand on a local database.
- **Not tested, known limits:** not run on the live server; no real mail provider; pooled (PgBouncer) mode not run for
  the new tests; the new texts in six languages not read by a native speaker. The queue is outside the operator
  transaction (audit-trail gap if that commit fails). The CLI reset writes no operator audit row and does not take the
  console's lock. Another Administrator in the demo can sign the Owner out. Refill warnings carry the database error
  message. Slack, Teams and webhook links added during a demo are real.

### B.154 GitHub Actions inside a private repository's Free plan - 2026-12-24 (released in 0.8.13)

- **Why:** the repository is to become private on the Free plan (about 2,000 minutes a month, 500 MB storage).
- **Change:** pull requests and pushes to `main` run `check`, the dependency audit and the secret scan; the long jobs
  and the image publish run on `v*` tags and by hand; `perf`, `dast` and `upgrade` are manual; CodeQL is skipped on a
  private repository; `scripts/ci/local-full.sh` and the manual `ghcr-cleanup.yml` are new ([ci.md](engineering/ci.md)
  section 10).
- **Given up:** no nightly performance, DAST or upgrade run; no weekly image scan of an unchanged commit; a broken e2e
  test shows only at a full run; no SAST once private.
- **Not tested:** nothing here has run on GitHub yet, including the clean-up against the real package API.

### B.155 The API's own contract without the operator console - 2026-12-28 (released in 0.8.13)

- **Why:** `GET /v1/openapi.json` (public, no sign-in) listed the 49 operator console operations and their schemas,
  while the documentation site's copy already left them out (`apps/docs/scripts/lib/openapi-public.mjs`). Every one
  of them needs an operator session, so nothing was reachable, but the list told outsiders what the console can do.
- **Change:** `apps/api/scripts/bundle-openapi.mjs` (`publicContract`) drops operations marked `x-operator: true` or
  under `/v1/operator/`, the paths and tags that leaves empty, and every component no remaining operation reaches
  (490 schemas down to 421); `ensure-generated.mjs` rebuilds the bundle when the bundler changes. The source
  `docs/engineering/openapi.yaml`, the generated client and the contract tests still use the whole contract.
- **Tests:** `src/openapi/public-contract.test.ts` (a small contract, and the real one: no operator operation left,
  every tenant operation kept, every `$ref` resolves); `contract.e2e.test.ts` compares the served document with
  `publicContract` of the source and checks no `/v1/operator/` path is served.
- **Given up:** the descriptions of the remaining operations and the contract's introduction still mention the
  console in general words, as the documentation site does. The whole contract stays readable in the repository
  while it is public.

### B.156 Mailed-link secrets kept out of the request log - 2026-12-28 (released in 0.8.13)

- **Why:** the pages opened from mailed links read their secret from the address (`?token=`). The web's
  `strict-origin-when-cross-origin` sends the whole address as `Referer` on same-origin calls, and the API's request
  log writes request headers, so the secret of an invitation, password reset, sign-up check or account-deletion link
  could reach the logs (found during B.152, where `/confirm-receipt` was fixed alone).
- **Change:** two layers. (1) `/invitation`, `/reset-password`, `/signup/verify`, `/account-deletion/confirm` and
  `/account-deletion/cancel` declare `referrer: 'no-referrer'` like `/confirm-receipt`, so the browser sends no Referer
  from them. (2) The API's request serializer (`apps/api/src/logging/logger.ts`, `maskReferer`) logs a Referer
  without its query and fragment (`...?[REDACTED]`), for any page and any older client; the request itself is not
  changed.
- **Tests:** `apps/web/src/app/token-pages-referrer.test.ts` (all six pages); `logger.test.ts` (masking, the
  serializer, the request object untouched); the mock build's HTML of the six pages carries
  `<meta name="referrer" content="no-referrer">`; the web e2e specs opening these pages pass (186).
- **Given up / not covered:** logs written before the deploy keep whatever they held; the web server's own access
  log (Traefik, Coolify) sees the page address itself, as for any link.

### B.157 node-forge 1.5.0 for Expo's developer tool, a founder exception to the two-week rule - 2026-12-29 (released in 0.8.13)

- **Why:** the daily Security workflow's production audit (`pnpm audit --prod --audit-level high`, no exceptions)
  failed on two high advisories published 2026-12-27 against node-forge 1.4.4: GHSA-9qhm-wq3j-j774 (forge.http's host
  name check ignores subjectAltName) and GHSA-q5xr-2c22-5qfr (a certificate can be changed without invalidating its
  signature through a misplaced `=` in base64 data). Every path is `apps/mobile` > expo > `@expo/cli` (and
  `@expo/code-signing-certificates`): Expo's developer tool, never the phone app's bundle, the web or the server.
- **Change:** the override `'node-forge@<1.5.0': 1.5.0` in `pnpm-workspace.yaml`. node-forge 1.5.0 was published
  2026-12-27, two days before; taking it is a **founder exception to the two-week rule** (founder 2026-12-29, "okay"),
  as for PgBouncer in B.147. The production audit then reports no high finding (3 moderate remain, below its level).
- **Found on the way:** the two-week rule is not enforced by pnpm: `minimumReleaseAge` is set nowhere (workspace,
  `.npmrc`, user config), although `.github/dependabot.yml` and comments say so; only `minimumReleaseAgeExclude` exists.
  Fixed in B.158.
- **Given up / not covered:** a release two days old has had little time for the community to notice a hijacked
  version; the exposure is limited to machines that run the Expo CLI (developers, CI). Remove the override once
  `@expo/cli` asks for node-forge 1.5.0 or newer itself.

### B.158 The two-week wait for new packages enforced by pnpm - 2026-12-29 (released in 0.8.13)

- **Why:** B.157 found that `minimumReleaseAge` was not set: the two-week rule for new releases was followed by hand,
  and pnpm 12 accepted node-forge 1.5.0 two days after its release.
- **Change:** `minimumReleaseAge: 20160` (14 days) in `pnpm-workspace.yaml` (founder 2026-12-29). Every install,
  including CI's `--frozen-lockfile`, now checks every lockfile entry; of 1,730 entries only node-forge 1.5.0 was
  younger, and it is listed in `minimumReleaseAgeExclude` as exactly that version (founder exception of B.157, to be
  removed on or after 2027-01-10). Dependabot's cooldown goes from 3 to 14 days in all four ecosystems, so its pull
  requests propose only versions the install accepts.
- **Tests:** `pnpm install --frozen-lockfile` with the rule passes; without the exception it fails with
  `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` on node-forge 1.5.0 only; `pnpm config get minimumReleaseAge` prints
  20160.
- **Given up / not covered:** a security fix younger than 14 days now needs a deliberate exception (founder's OK, one
  exact version, a removal date); Dependabot security updates for such a fix will fail CI until then.

### B.159 Billing work that was lost on an error or a restart is done by the hourly job - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** the deep audit of 2026-12-30 (backend, findings H1-H4, M1, M9) found payment work that happened once, after
  a commit, with nothing to pick it up again when it failed or the process stopped.
- **H2, renewals:** `runRenewals` claims a due subscription by clearing `next_charge_at`; when `renew()` threw (a
  database blip, the provider's settings not read) or the process stopped inside it, nothing set it again: no charge,
  the "payment failed" grace mail, then Free. Now (`rearmRenewals`) a renewal that throws is due again an hour later,
  and each run first takes back claims older than an hour of live subscriptions (not cancelled at the period end, not
  billed by the provider) that have no `next_charge_at` and nothing of the next period beyond `created`. The payment is
  stamped `requested_at` just before its debit is asked for; a `created` payment with that stamp (the process stopped
  right after asking) is never asked again (Razorpay takes no idempotency key on a recurring charge): it becomes
  `pending`, is polled, and the operators are told in the log.
- **H1, cancelled and suspended organisations (ED-111):** Cancel organisation only suspended the organisation; the
  renewal job never read the organisation's status, and the purge deleted subscription and mandate rows without telling
  the provider. Now the renewal claim takes only subscriptions of `active` organisations (a suspended one waits, its
  period ends as usual); Cancel organisation calls `BillingEngine.cancelForOrganisation` after its commit (the
  customer's Cancel path: at the period end, a Merchant of Record's at the provider, a debit under way stopped or
  refunded; also in the grace); Undo cancel leaves it cancelled. `purgeTenant` refuses while a subscription is live or
  a Merchant of Record's mandate is not cancelled; the scheduler's `tenant.lifecycle` job first calls
  `BillingEngine.endForPurge` (all ended now, mandates cancelled at the provider, a Merchant of Record's subscription
  cancelled there or the purge waits for the next run).
- **H4, automatic refunds:** `markPaid` committed the payment as `paid`, then asked for the refund after the commit; a
  restart in between, then a replayed webhook or poll, found the payment already paid with the same id and returned:
  the money was kept, nobody was told. Now the refund is owed in the same transaction (`RefundService.owe`: a
  `billing_refund` row with the new status `owed`, migration 1120, the amount reserved, key `auto-<cause>-<payment>`):
  a payment that must not count, the GST of an export, a payment refused for its location (that payment is also marked
  `failed` in the transaction now, not after the refund). It is sent after the commit (`executeOwed`, claimed
  `owed` -> `requested` once, audited `payment_refunded` with `automatic: true` and the cause) and otherwise by the
  hourly renewals job (`runOwed`, owed for over 10 minutes). The console shows `owed` as `requested`.
  `refundAutomatically` and the engine's own audit of it are gone. Not changed: a payment paid twice through two orders
  (`refundDuplicate`) still refunds outside a transaction; nothing is committed before it, so a replay finds the
  duplicate again.
- **M1, unfinished sign-ups:** the sweep claimed a row (`abandoned_at`) and later runs skipped it; a stop or an error
  before `refund_status` was written left it "cancelling" for ever, and its refund bypassed `billing_refund`. Now the
  claim's transaction owes the refund (key `auto-unfinished-<payment>`), `finish()` sends it and records the outcome
  from the refund row, and rows claimed over an hour ago without `refund_status` are finished by the next run (one
  claimed before this change gets its refund owed then).
- **H3, price increase notices:** the notices were mailed once, after the change, to at most 10,000 subscriptions;
  a mail that failed was never sent again and nothing recorded who was told, yet the higher price applied to every
  subscription 30 days after the change. Now each subscription bought before an increase gets a notice row
  (`identity.price_notice`, migration 1121: sent or not, tries, and `effective_from` = 30 days after its own mail,
  never before the list's date); `BillingEngine.syncPriceNotices` writes the missing rows and mails the unsent ones
  page by page without a cap, from the console's price change and from every hourly renewals run (a failed one again
  after an hour). A renewal (`PriceList.renewalPrice`, `noticedRenewalAmount`) pays at most the old price while the
  subscription's notice is unsent, not yet written, or younger than 30 days at the period start. An unsent notice of an
  increase superseded by a newer one is replaced by the newer one's. Roles: `app_identity` SELECT, INSERT, UPDATE;
  `app_retention` SELECT, DELETE (the organisation's purge).
- **M9, invoice mails:** the class comment promised that the renewals job mails again an invoice whose mail failed,
  but `InvoiceService.catchUp` picked only invoices without a stored PDF, so a mail that failed after the PDF was
  stored was never sent. Now it also takes invoices of the last 7 days with a customer e-mail and no `emailed_at`
  (in a random order, so addresses that keep failing never hold back the others).
- **Tests:** `apps/api/test/billing/billing-recovery.e2e.test.ts` (new): H2, a renewal that threw is charged an hour
  later; a lost claim is charged at the next run; a debit asked for but not recorded is not asked again. H1, Cancel
  organisation cancels the subscription at the period end and nothing is charged, Undo cancel keeps it cancelled; a
  suspended organisation is not charged and is charged after Reactivate; `purgeTenant` refuses while the subscription
  is live, the job without `endBilling` fails for it, with it the mandate is cancelled at the provider and the
  organisation purged. H4, a renewal debited after Cancel whose refund was cut off right after the commit is refunded
  by the renewals job once, with its credit note and one audit entry. M1, an unfinished sign-up claimed by a sweep that
  stopped is refunded by the next run through `billing_refund`. M9, an invoice whose mail failed is mailed by the
  catch-up, once. H3 (`prices.e2e.test.ts`, `prices.test.ts`): a notice
  whose mail failed keeps the old price past the list's date, is sent by the job's next try, and the new price applies
  from 30 days after that mail; the unit cases of `noticedRenewalAmount`; `route-replay.e2e.test.ts` gives the new
  tenant table a row of A (B sees none of it). All failed before the change. The existing billing
  suites (location refusals, the GST of an export, expired checkouts, debits after Cancel, unfinished sign-ups) pass
  unchanged.
### B.160 Forms accepted only where a payment provider posts them; deletion links throttled - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** deep audit 2026-12-30. NestJS registers its own `application/x-www-form-urlencoded` parser, which Fastify
  prefers to the `'*'` parser of `app.ts`, and Fastify has a `text/plain` parser of its own: every route read those
  bodies. A page of another site could post a form to `/v1/auth/login` (or `/v1/auth/mfa/verify`) without a preflight
  and sign its visitor in to the page owner's account. The security review of 2026-12 said such a body gets 415.
  Also: the account-deletion confirm and cancel links did not count or log wrong tokens, and the request log kept the
  CSRF token and the Stripe, Paddle and Cashfree signature headers.
- **Change:** the form parser is registered with `useBodyParser` (so Nest adds none) and answers 415 except on
  `/v1/billing/checkout-return/:checkoutId` and `/v1/billing/webhooks/:providerId` (PayU); `text/plain` is removed.
  `multipart` already answered 415, and `PUT /v1/files/<token>` still takes the raw bytes. Wrong, used or expired
  deletion tokens are limited per address (60 per window, as for password reset and invitations; then `429`) and
  recorded as security event `other` / `account_deletion_token_invalid` (no migration). The five headers are redacted.
- **Tests:** `test/auth/body-types.e2e.test.ts` (failed before the change: form posts to sign-in answered 401 / 422,
  wrong deletion tokens never 429); `logger.test.ts` (the headers); the PayU suite posts its forms unchanged.
- **Given up / not covered:** `Sec-Fetch-Site` is not checked on the sign-in routes (the content type is enough: JSON
  from another site needs a preflight, which is refused). The security event uses the generic type `other`.

### B.161 Internal details out of the public material - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** deep audit 2026-12-30: the public API description carried hundreds of `ED-nnn` and requirement ids, notes on
  who decided, the operator console and its cookie names, server setting names and tools; 18 public documentation files
  carried ids and remarks; five guides still called released features "unreleased".
- **Change:** the texts are rewritten at their source (`docs/engineering/tools/gen.mjs`; openapi.yaml, API.md, the
  error catalogue, the Postman collection and the API client regenerated; only descriptions and examples changed, not
  the structure). `publicContract` (API) and `publicSpec` (docs site) also drop the `operatorSession` and
  `supportSession` schemes; `publicSpec` now prunes the components only the operator console used, as the API did.
  The Postman collection is generated from the public contract (no operator requests). Guides and developer pages
  cleaned (not `docs/guides/changelog.md`); the website's help pages drop `docs-site:hide` blocks.
- **Tests:** `apps/api/src/openapi/public-contract.test.ts` (no internal pattern anywhere in the served contract; fails
  on the earlier text) and `apps/docs/src/lib/public-material.test.ts` (rendered guides, developer pages, changelog,
  the site's contract and Postman collection).
- **Given up / not covered:** API field and value names that say "operator" (`operator_name`, `operator_signed_out`)
  stay (a change would break clients). `docs/engineering/openapi.yaml` still holds the operator operations with their
  descriptions, and the repository files themselves are not covered. The tests match patterns, not meaning: a weakness
  or threshold described in plain words still needs a reader. Behaviour limits customers need (rate, plan and message
  limits) stay documented.
### B.162 Data-lifecycle gaps of the deep audit - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** the deep audit (2026-12-30, M2, M3, M4) found three places where the code did not keep the Privacy policy:
  export files of suspended or cancelled organisations never expired (the scheduler fanned out to active organisations
  only and the worker skipped the others); one failing erasure stopped every erasure after it; a cancellation could be
  given 7 days although Privacy and Terms say 30.
- **Change:** `export.sweep` and `data_export.sweep` are marked `runsWhileSuspended` (catalogue): the scheduler also
  queues them for suspended organisations and the worker runs them; never for one being purged. Account and requested
  person erasures are independent per row (`failed` in the result, logged, sent to error tracking, tried again on the
  next run); the lifecycle job's notices and purge claims likewise. The cancellation window is 30 to 365 days (API,
  console, setting) and the job never purges earlier than 30 days after the cancellation.
- **Tests:** `test/retention/data-lifecycle.e2e.test.ts` (five tests, each failing before the change); `jobs.test.ts`
  (the fan-out); `env.test.ts` (the setting); the organisation-lifecycle e2e and the console's test moved to 30 days
  or more.
- **Given up / open:** the other sweeps (abandoned uploads, label files) still wait while an organisation is suspended.
  The organisation purge still deletes payment and refund rows although Privacy says billing records are kept 8 years
  (audit M6, needs a decision); the notice of policy, terms and sub-processor changes (audit M5) does not exist yet.

### B.163 Payment records kept 8 years after an organisation's deletion - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** the deep audit (2026-12-30, M6; B.162 left it open for a decision) found that the organisation purge deleted
  the subscriptions, payments and refunds although the Privacy policy says invoices and billing records are kept 8
  years (GST: Section 36 CGST Act, Rule 56; Companies Act Section 128(5)); invoices, on the other hand, were never
  deleted. Deleting the payment rows also lost money in flight: an owed refund or a renewal debit under way had no row
  left. Founder decision 2026-12-30: "keep payment records for 8 years" (ED-112).
- **Change:** `purgeTenant` keeps `plan_subscription`, `billing_payment`, `billing_refund` and `payment_event` and, in
  its transaction, clears the payer's name, e-mail and phone, the creator's address in `created_by` and the operator's
  refund note; the subscription is ended with no mandate and no next charge, an unfinished checkout abandoned, an open
  payment cancelled and a renewal debit under way marked "refunded when it is debited" (the constant moved to
  `billing/payment-notes.ts`). Mandates, billing details and price notices are still deleted. The purge's operator
  audit row gains `kept`. New `purgeExpiredBillingRecords` (`retention/billing-retention.ts`), run daily by the
  scheduler's partition job after the record retention and by `cli retention:run`: a payment with its refunds, event
  ids, invoices, credit notes and their PDFs is deleted together once its last date is 8 whole Indian financial years
  old; then the ended subscriptions of deleted organisations left without payments, old event ids and the
  `operator.billing.*` audit rows. Migration 1140: `app_retention` gets UPDATE of those subscription and payment
  columns and SELECT, DELETE on `billing_invoice`; the role audit (`maintenance.ts`) lists them.
- **Tests:** `test/billing/billing-recovery.e2e.test.ts` "B.163" (new; failed before the change: the payment was gone
  after the purge): an organisation with a paid and partly refunded subscription and an earlier one is purged by the
  scheduler; payments, refunds, invoices and credit notes are still there with the same amounts and provider ids, the
  payer's fields are empty, `created_by` holds no address, mandates, billing details and price notices are gone, the
  renewals job charges nothing even 400 days later, a new organisation sees none of it; the retention keeps the
  earlier group at 7 years and deletes it (rows, PDFs, its subscription, the billing audit row) at 9 financial years,
  with an `operator.retention.records_purged` row per table, while the recent payment stays. The H1 test now expects
  the subscription kept (ended, no mandate). `billing-retention.test.ts` (unit): the cutoff, including the last
  minute of a financial year in Indian time, never less than 8 years. `privacy-gaps.e2e.test.ts`: its billing audit
  row is 5 years old (past the 24-month rule, within the 8 years). Retention, billing, isolation, operator, lifecycle
  and schema-lint e2e (direct): 554 passed, 13 skipped; API unit 1472 passed; schema lint and role audit clean.
- **Given up / open:** the refund reason (`billing_refund.reason`) is kept as the ground of the credit note; an
  operator who typed a person's name there leaves it for the 8 years. The Privacy policy says "8 years"; the product
  keeps 8 whole financial years after the year of the last record (8 to 9 years), which the Companies Act needs; the
  text was not changed. The e2e suite shares one database: the new test writes its aged invoices in an invoice series
  of its own (1998-99) so the current series stays without gaps.

### B.164 Phone: unsent actions lost at Sign out, no Privacy policy link - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** the deep audit (2026-12-30) found that **Sign out** on the phone wiped the retry queue without a warning, so
  actions taken without a connection were lost unnoticed; and that Me > Privacy policy said "Not published yet"
  although the policy is published, which the app stores reject.
- **Change:** `src/ui/confirm-sign-out.ts`: with anything in the queue (waiting, being sent or failed) Sign out on Me
  and on "This workspace is not active" shows a system alert with the number of actions, **Cancel** and **Sign out
  anyway** (destructive); with an empty queue it signs out at once. Texts `common.signOutUnsent.*` in English and the
  six translations. `app.json` `extra.links.privacy` = `https://axemtra.com/privacy/` (the app has no Terms link).
- **Tests:** `src/screens/sign-out.test.tsx` (new, both screens) and `src/lib/config.test.ts` (the link in `app.json`),
  failing before the change. Mobile: 622 tests, typecheck, lint, `check:react`, `check:expo-go`, Android and iOS export,
  `i18n-check.mjs`, `format:check`.
- **Given up / open:** no sync is offered in the alert (the queue sends by itself when there is a connection). A sign-in
  ended from elsewhere still wipes the queue without asking. The new translations are not yet read by native speakers.
  The alert is not yet seen on a real phone.

### B.165 CI coverage, page compression and leftovers - 2026-12-30 (unreleased, in 0.8.14)

- **Why:** the deep audit (2026-12-30) found that the long suites ran only on tags and by hand and the website's browser
  tests were optional (M1); no text response of the three front ends was compressed (the app's sign-in page about
  1.4 MB); four pnpm pins were no longer needed; `maxParamLength` set outside `routerOptions` warns FSTDEP022 and stops
  working in Fastify 6; `/v1/version` still answered `@assettracker/api`.
- **Change:** `site-e2e` runs on every pull request and push without `continue-on-error`, and `ci-gate`, `publish` and
  `publish-more` need it. The long jobs also run on a push to `main` while the repository is public (ED-113);
  publishing is unchanged. New `scripts/lib/compress.mjs` (node:zlib): the static servers of web, site and docs answer
  text of 1 KB or more as Brotli or gzip with `Vary: Accept-Encoding`, each distinct body compressed once (cache of at
  most 32 MB); the three Dockerfiles copy it. Removed the overrides `redoc>openapi-sampler`, `pg-boss>rrule-temporal`,
  `yargs@18>yargs-parser` and the age exception `nestjs-pino@5.3.2` (resolved versions unchanged). `maxParamLength`
  moved to `routerOptions`. `/v1/version` answers `name: "axemtra-api"` (the workspace package keeps its name).
- **Why not a Traefik middleware:** Coolify names the routers itself, so a compose label is fragile there, and it cannot
  be tested here; the servers are the one place all three sites share.
- **Tests:** `serve-static-compress.test.ts` in each of the three apps (five cases, all failing before);
  `health.e2e.test.ts` (no FSTDEP warning, a long path parameter still reaches its route, the new name);
  `health.controller.test.ts`.
- **Given up / open:** API responses are not compressed (`@fastify/compress` is not installed; no dependency added).
  `web-e2e` (mock API) and `docs-e2e` stay optional. Branch protection on `main` is still the founder's action.

### B.166 Website and web app items of the deep audit - 2026-12-30 (unreleased, in 0.8.14)

- **Privacy policy and Cloudflare:** section 5 said Cloudflare was "the network in front of our websites"; only the DNS
  is there, not proxied (founder 2026-12-30: change the sentence). It now names file and backup storage (R2) and DNS,
  in 7 languages (machine drafts, English binding). The policy has its own date, `legal.privacyUpdatedDate`
  (30 December 2026); the Terms keep 29 December.
- **No way to report a weakness:** the Security page now has a "Report a security issue" section with
  the support address `support@axemtra.com` (`securityEmail` in `site.config.ts`; founder 2026-12-30: no separate
  `security@` mailbox for now), in place of the one sentence naming it, and the site export has `/.well-known/security.txt` (expires 2027-12-30; a unit test fails after that date).
- **Bengali digits:** one in `operatorSettings.general.cinInvalid`; `scripts/ci/i18n-check.mjs` now refuses
  U+09E6-09EF in Bengali catalogues.
- **`/ui` in production:** the page is `app/ui/page.gallery.tsx`, a page extension only under `next dev` and
  `build:mock` (the axe tests use it); `check-static-export.mjs --built` fails on `out/ui`.
- **Toast over a button** (the flaky `repairs.spec.ts` "started and cancelled"): a drawer's footer reports its height
  (`--toast-clearance`) and the toasts sit above it.
- **Tests:** new cases in `site-languages.test.tsx`, `security-txt.test.ts`, `no-hardcoded-brand.test.ts`,
  `site.spec.ts`, `i18n-check.test.ts`, `static-export-check.test.ts`, `components.test.tsx` and `repairs.spec.ts`
  (failed before the change).
- **Open:** the founder creates the `security@` address before the release is deployed (FOUNDER-TODO section 2). The
  Terms still name the support address for security reports (legal text, unchanged). Data processing terms are still
  not published (a lawyer task, FOUNDER-TODO). Dialog footers (not drawers) can still be under a toast on a very small
  screen.

### B.167 Advisories against Expo's developer tools, ws as a founder exception - 2026-12-31 (unreleased, in 0.8.14)

- **Why:** the Security workflow on `7485f3d6` failed at the production audit (`pnpm audit --prod --audit-level
  high`, no exceptions): 18 findings (9 high, 8 moderate, 1 low), all under `apps/mobile` > Expo's tooling, none in the
  API, web app or website. High: ws 8.23.1 and 7.5.14 (GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w,
  GHSA-25qv-j4h4-x525: denial of service through crafted frames or compressed payloads) and js-yaml 4.3.2
  (GHSA-2xrw-5p2q-h55j). Moderate: ua-parser-js 0.7.41 (expo-device), css-what 6.2.2 (react-native-svg's optional
  `/css` entry, through css-select 5), minimatch 11.0.11 and its helper `@isaacs/nonrecursive-glob-match`.
- **Change:** overrides in `pnpm-workspace.yaml`: ws 8.23.4 and 7.5.16, js-yaml 4.3.3 (and 3.15.3, which
  `scripts/ci/audit.mjs` found in the development tooling), ua-parser-js 0.7.42, `css-select@5>css-what` 8.1.0.
  ws (published 2026-12-18) is a **founder exception to the two-week rule** (founder 2026-12-31), listed in
  `minimumReleaseAgeExclude` until 2027-01-01. css-what 8 is a major version (an ES module, like domutils 4 in the same
  place); the founder asked to keep it only if the checks pass, and they did.
- **Verified:** `pnpm audit --prod --audit-level high` passes (5 moderate/low remain, all minimatch); `node
  scripts/ci/audit.mjs` passes; in a fresh worktree with `pnpm install --frozen-lockfile --config.hoist=false`, the
  `eas-build-post-install` hook and `npx expo export --platform android` succeed and the phone app's jest passes;
  mobile typecheck, lint, `check:react` and `check:expo-go` pass.
- **Not done:** minimatch 11.0.25 (the founder also approved an exception for it) needs brace-expansion 5.1.6 and
  `@isaacs/nonrecursive-glob-match` 1.1.13, both younger than two weeks and not part of that approval; these advisories
  are moderate and low, so the fix waits until 2027-01-08 instead of widening the exception. Remove the ws exclusions on
  or after 2027-01-01.

## C. Open items

| Item                                                                                                     | Why it matters                                                        | Owner / where tracked                                                                                    |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Report throughput at scale (B.76), confirmed by the load test (B.118): each report page and the dashboard's counts evaluate the whole organisation (inventory report 458 ms, assets summary about 119 ms at 400,000 assets); cache or pre-compute the counts of large organisations; an index-ordered first page would need nested loops under RLS | The first thing that uses up the Cloud server's CPU as organisations grow | Claude, before the launch ([capacity.md](engineering/capacity.md) section 5) |
| Global search scans with `strpos` (42-91 ms on a 400,000-asset organisation, B.118); a trigram index on the search text would make it an index lookup | Search is 11% of the load test's mix | Claude, before the launch |
| Audit log `request_id` filter has no index (B.76: 35 ms sequential scan over 600,000 entries, linear in the log) | Slower filter once the log reaches millions of rows | Claude, revisit with the Cloud's real volumes |
| Label die-lines and print calibration unverified                                                         | Labels may be off the physical stock until printed and measured       | Founder 👤, M2-TAG-04, F-02                                                                              |
| Real USB scanner not yet tested                                                                          | Scanner input timing is only simulated                                | Founder 👤, LIFE-08, F-02                                                                                |
| External bug report 2026-12-04, layout defaults to confirm: phone assets list as a table or cards (AT-037), tablet rail (AT-041), theme in the user menu on phones (AT-047) (B.68) | Low; defaults taken, options in the triage | Founder 👤 |
| Snipe-IT importer: the founder run against a real Snipe-IT (M5 checklist 0.5.2); the dockerised Snipe-IT CI bench (evaluated, not built); two Snipe-IT instances in one organisation share `external_source = snipeit` on assets (B.69, ED-71) | The importer is tested against fixtures written from the public API reference only | Founder 👤 |
| Security review deferrals SR-12, SR-13 and founder items SR-14, SR-15, SR-17 (B.62; SR-16 done in B.119) | Low; listed with reasons in security-review-2026-12.md (section 4 "Re-walk 2026-12-17" lists every ASVS L2 gap with its owner) | Founder 👤 / M6-SEC |
| The operator console is served from the customers' web app origin (B.109): a script injected into the web app could act in an operator's browser; a separate origin (its own host and cookies) would isolate it. The web CSP's `script-src` (SR-16, B.119) now blocks injected scripts, which lowers the risk | Medium-term defence in depth for the console; a larger change (hosting, cookies, CORS) | Founder 👤 (decision), then M6-SEC |
| Phone notifications never delivered to a real phone (B.123): tested against a fake of Expo's push service only; Expo Go on Android cannot receive remote push (SDK 53+) | A store or development build could still miss a credential or a payload detail | Founder 👤 (Expo account, EAS project, FCM/APNs credentials; FOUNDER-TODO section 3), then Claude |
| The Coolify set-up (B.126, B.128) tested only on one machine with stand-ins: Coolify itself (the app joining the database's network, B.145; the scheduled backups), Let's Encrypt, R2 as the backup repository and the timed restore on the real server (launch checklist O3) not yet exercised | The first deploy may need small fixes; the RTO is measured only locally | Founder 👤 (server and accounts, FOUNDER-TODO), then Claude: the first deploy, smoke.sh against the real addresses, `db-restore.sh` timed on production before the first pilot customer |
| Two Trivy exceptions for the database image (B.146: glibc CVE-2026-136270, shadow CVE-2026-150246) expire on 2027-01-05 | After that the database image's publish job fails until its Debian snapshot is moved | Claude: move `DEBIAN_SNAPSHOT` to 2026-12-30 or later, delete both entries, `local-test.sh` with `DB_IMAGE_FROM`; then the founder moves the server's `DB_IMAGE_TAG` |
| The publish jobs' fix (B.146) is tested only locally; the cause of the web and site uploads of 2026-12-21 is not proven | A failed upload would block a deploy that needs that commit | Claude: read the next `main` run's five Publish jobs |
| Bengali (B.149): every text is a machine draft, off until the operator ticks Offered; fontkit misplaces ra-phala after a conjunct and u-kar under a stacked conjunct in names typed by customers; Latin digits not yet seen on a real phone | A wrong word, a misplaced sign on an invoice name or a Bengali digit on a phone would be seen by customers | Founder 👤 (a native Bengali reviewer, the phone check; FOUNDER-TODO), then Claude: the corrections |
| Settings in the console (B.137): a real mail provider, the logo in Gmail and Outlook, real Google / Microsoft keys, a native read of the new texts | Rendering and provider details can differ from the stand-ins | Founder 👤 (FOUNDER-TODO section 4) |
| Storage in the console (B.140): real R2 and S3 accounts, and the `rclone` commands of the move runbook, never run | A provider's error code or CORS detail can differ from the stand-ins; a wrong command in the runbook could cost files | Founder 👤 (FOUNDER-TODO section 4: a second key for the bucket in use, a test bucket at S3), then Claude: a rehearsal of the move with two test buckets |
| Customers' files have no second copy (B.135): one R2 bucket, no versioning in R2 | A deleted or emptied bucket loses every photo and document for good | Founder 👤 chooses a second provider, then a nightly copy, before the first pilot customer |
| The product name Axemtra and the domain axemtra.com (B.134) not yet secured: a trademark search, the domain bought or confirmed in the company's name, DNS at Cloudflare, the mailboxes | A conflict found late means another rename; the domain is printed on every label; the store id `com.axemtra.app` is permanent after the first store upload | Founder 👤 (FOUNDER-TODO section 2, store-readiness item 18) |
| Sign in with Google / Microsoft (B.130) tested only against the stand-in provider: real accounts, consent screens and the `xms_edov` claim not yet exercised | A claim or redirect detail of the real providers could differ | Founder 👤 (the two registrations, FOUNDER-TODO section 4), then Claude: a check with real accounts on staging |
| **External penetration test** before the Cloud launch                                                    | Independent test of a multi-tenant internet-facing service            | M6-SEC-02; vendor to be booked at the start of M5 (F-21); no open cross-tenant finding allowed at launch |
| DAST covers the local stack only; ZAP's API scan reaches operations with an `{id}` only with made-up ids (400/404), so their active tests stop at validation (B.119) | Depth of the dynamic scan | M6-SEC-03: against staging with seeded ids once staging exists (M6-INF-03); the pen test (M6-SEC-02) |
| The payment providers' real checkouts not yet opened under the enforcing CSP (stand-ins from their hosts only, B.119) | A provider host missing from the policy would block a payment | Founder 👤 (FOUNDER-TODO), then Claude adds the host |
| Isolation re-verification on the real cloud stack, RDS Proxy test                                        | The spike covered PgBouncer only                                      | M6-SEC-01                                                                                                |
| Hosted CI: run 46588395418 confirmed B.40 but for three failures, fixed in B.42 on branch `ci-green-2` (not yet run on GitHub); CodeQL availability unknown; branch protection and CODEOWNERS inactive | Gates exist but are not enforced on the hosted repository             | Founder 👤, F-01; STATUS.md section 4; the first hosted run of `ci-green-2` confirms B.42                 |
| ADRs 0003 to 0009 still `PROPOSED`                                                                       | Decisions are built but not signed off                                | Founder 👤                                                                                               |
| No audit-log read endpoint, screen or export (retention enforced since B.58)                             | The record cannot be inspected in the product; it grows without bound | M5-AUD-01, M5-AUD-02, M4-DB-02                                                                           |
| No production Compose bundle, "refuse default password" check, restore drill, single-tenant restore test | Needed before real users and before Cloud                             | M4-BND, M4-REL, M6-MON-03, M6-TOPS-02                                                                    |
| Sign-in floods from many thousands of addresses (B.118 measured 5,000 addresses at 40 a second: 212% api CPU, others still served; 60 correct sign-ins a second already make everyone wait) | Beyond the per-address limit only the edge can stop a large distributed flood | M6-SEC-03 (edge rate limit), threat model T-AUTH-10 |
| `effect` overridden to 3.22.4 for `@prisma/config` (GHSA-7589-6fvf-x4pw, dev only); the allow-list is empty since GitHub PR #16 | Remove the override when Prisma ships a fixed `effect`                 | `pnpm-workspace.yaml` overrides                                                                          |
| Two open Dependabot pull requests (GitHub Actions; OpenTelemetry exporter)                               | The exporter was pinned on purpose                                    | Founder 👤, STATUS.md                                                                                    |
| `ensurePartitions` can use up its 10 NOWAIT attempts under sustained writes (known, not fixed)          | `migrate` or the monthly partition job then fails and must be rerun; no data is lost | `apps/api/src/db/maintenance.ts`; found by the 0.2.7 independent verification (B.30) |
| `assertAnotherAdmin` is a plain count without a row lock (known, not fixed; predates 0.2.7)              | Two concurrent removals of two different admins could leave a tenant with no admin | `apps/api/src/auth/users.service.ts`; found by the 0.2.7 verification (B.30) |
| `flows.e2e.test.ts` "commits in batches" can miss its `import.completed` notification when the compose `worker`'s outbox relay (it relays every active tenant, the test tenants too) claims the event first (known, not fixed) | A run with the compose stack up can fail that one test; a rerun passes | Found by the 0.2.10 verification (B.34); fix: hand the event to the subscriptions in-process, as the loaner mail tests do (B.20) |
| Two e2e flakes (known, not fixed): TOTP time-step test (`auth-security.e2e.test.ts:630`), scan wait in `custody-files.spec.ts:177` (5 s) | A step boundary or a slow scan can fail a run; a rerun passes | Found by the 0.2.7 verification (B.30) |
