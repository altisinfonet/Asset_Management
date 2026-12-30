# Engineering decisions (ED log)

Status: ACCEPTED by the founder on 2026-11-17. Scope: the data model, schema and API contract in this folder (`data_model.md`, `schema.sql`, `openapi.yaml`). These decisions resolve the open questions that were listed in section 11 of `data_model.md`; each entry says what changed, or what is only recorded for a later milestone.

Milestone = the milestone in which the decision takes effect (M1 tenancy/identity/registry, M2 custody, M3 stocktake and mobile, M4 first real users, M5 integrations).

| ED | Title | Milestone | Effect now |
|---|---|---|---|
| ED-01 | `person` is separate from `user_account` | M2 | recorded (already modelled) |
| ED-02 | State type `undeployable` | M1 | recorded (already modelled) |
| ED-03 | Stocktake belongs to M3 | M3 | note in `data_model.md`; built in 0.3.5 (ED-51) |
| ED-04 | Mobile auth: OIDC + PKCE, short-lived access token, rotating refresh token | M3 | note in `data_model.md`, no OpenAPI change |
| ED-05 | Separate narrow DB role and pool for `identity` lookups before M4 | M1 now, M4 change | note in `data_model.md`; **done in 0.4.0 (ED-61)** |
| ED-06 | Audit retention, offboarding and DSAR deletion through a dedicated retention role | M4 | note in `data_model.md`; **built in 0.4.0 (ED-62)** |
| ED-07 | Location scoping via `ancestor_ids` in the repository layer; RLS stays tenant-only | M2 | recorded (already modelled) |
| ED-08 | Database-side `uuidv7()` defaults removed; schema runs on PostgreSQL 16, 17 and 18 | M1 | `schema.sql` changed |
| ED-09 | `asset_history` partitioned monthly from day one | M2 | `schema.sql` changed |
| ED-10 | Import and integration credentials in an encrypted `integration_connection` table | M5 | note in `data_model.md` |
| ED-11 | Accessory partial returns via `quantity_returned` | M2 | `schema.sql` and `openapi.yaml` changed |
| ED-12 | Asset tags are never reused | M1 | recorded (already modelled) |
| ED-13 | Check-out, check-in and transfer return the updated asset and the assignment | M2 | `openapi.yaml` changed |
| ED-14 | Auth contract completion (2026-11-18) | M1 | `openapi.yaml` changed |
| ED-15 | Locations, people and custody as built (M2 wave 1) | M2 | `openapi.yaml` changed, migrations 0040-0041 |
| ED-16 | Editing a location: `kind` is free, address limits are named on their field (founder report 2026-11-24) | M2 | `openapi.yaml` changed (`Address.country` pattern) |
| ED-17 | Managed departments replace the free-text department (founder request 2026-11-24) | M2 | `openapi.yaml`, `data_model.md`, `schema.sql` changed, migration 0100 |
| ED-18 | The import as built: one row per file row, one worker job per batch, a dry run that runs the real validators (M2-IMP) | M2 | `openapi.yaml` (Imports replaced), `data_model.md`, `schema.sql` changed, migration 0110, ADR 0010 |
| ED-19 | What an import keeps, who may read it, and how files round-trip | M2 | permissions, `import_row` content, formula guard, retention note |
| ED-22 | Asset list sorts with empty values last; linking a person and a login account (M2-REG-03, M2-USR-03) | M2 | `openapi.yaml` changed (`sort`, `link-user`, `User.person_id`, 3 problem codes) |
| ED-23 | Undo of a custody action is one guarded inverse operation (M2-UX-02) | M2 | `openapi.yaml`, `data_model.md`, `schema.sql` changed, migration 0130 |
| ED-24 | Loaner pools: loan length precedence, mail to borrowers without a login, next available = idle longest (founder, 2026-11-24) | M2 | `openapi.yaml`, `schema.sql`, `data_model.md` changed, migration 0140 |
| ED-25 | Import data retention: rows, samples and files of finished imports are purged after `IMPORT_ROW_RETENTION_DAYS` (30) | M2 | `openapi.yaml` (`ImportJob.data_purged_at`), `schema.sql` changed, migration 0141 |
| ED-26 | Location scoping of role assignments: an application-layer predicate, not RLS; out of scope looks like not found (M2-LOC-03) | M2 | `openapi.yaml` (`Me.location_scope`, scope notes), `schema.sql`, `data_model.md` changed, migration 0150 |
| ED-27 | Role assignments are added and removed one at a time; the guards (only assignment, last administrator, own administrator access) and why (M2-USR-04) | M2 | `openapi.yaml` changed (2 operations), no migration |
| ED-28 | Isolation guarantees the database states itself: the attachment owner guard, tenant_id paired with tenant_id in every key, partition DDL yields to application transactions (M2-SEC-01) | M2 | `schema.sql`, `data_model.md` changed, migration 0170 |
| ED-29 | Google Admin import: org unit to department, disabled devices retired; the dry run rehearses what it creates; next available loaner and label fixes; partition locks taken up front (0180) | M2 | `openapi.yaml` (contract text), `schema.sql`, `data_model.md` changed, migration 0180 |
| ED-30 | Development over plain HTTP from a LAN address: `SESSION_COOKIE_SECURE=false` gives an `at_session` cookie without `Secure`; refused in production | M2 | none in the contract (cookie name and flag are runtime configuration; the default is unchanged) |
| ED-31 | The import test corpus (M2-IMP-09): what each messy file does, the length message of a row error, `.txt` Unicode text refused at upload (M2-IMP-10) | M2 | none in the contract (message text only), no migration |
| ED-33 | The login's own automatic person record cannot be unlinked (409); `Person.is_login_placeholder`; the unlink message says where the login went | M2 | `openapi.yaml` (`Person.is_login_placeholder`, unlink 409 text), API.md, api-client; no migration |
| ED-32 | Lost, found and dispose on screen (M2-LIFE-05): a lost or retired status set by hand stays allowed and is pointed at the actions; bulk dispose is one request per asset; Settings > Organisation shows what the API exposes | M2 | none (web only; the API and the contract are unchanged) |
| ED-34 | An asset import's unknown person (`Assigned to`) is a row error, as ED-18, guides 1 and 2 and the value step say (walk-through BUG-4) | M2 | none in the contract (row messages), no migration |
| ED-35 | "Tag, else serial number": a new tag with a serial another live asset has is a row error `serial-taken`, in the dry run and at commit (founder decision, BUG-6) | M2 | none in the contract (row codes are free text), no migration |
| ED-36 | A single-cell "TOTAL ITEMS: 120" footer is a skipped `summary-row` (walk-through, step 28) | M2 | none |
| ED-37 | The value step and the dry run resolve names by the same rules: models in their rows' category, bare location names counting the paths of the same file; `ImportValue.issue` (BUG-5) | M2 | `openapi.yaml` (`ImportValue.issue`, operation text), api-client; no migration |
| ED-38 | "Print labels for the new assets": the asset list and label filter `import_job_id` (BUG-2) | M2 | `openapi.yaml` (list filter, `LabelAssetFilter`), api-client; no migration |
| ED-39 | After a scan opens an asset, focus stays in the scan box; the opened asset is announced (founder decision, BUG-8) | M2 | none (web only) |
| ED-40 | Import polish: `.txt` / `.tsv` import files (M2-IMP-10, stored as `text/csv`), rupee prices (`Rs.44000/-`), uniqueness errors that name the field and the record, the value step's failing row count and category, "Nothing to change" on an unchanged re-import | M2 | `openapi.yaml` (`ImportValue.issue.rows` / `.categories`, summary and upload texts), api-client; ADR 0006 amended; no migration |
| ED-41 | The currency of an import's prices: a currency the price column's header names ("Price (Rs)") counts for its plain numbers; the order cell, Currency column, wizard, header, organisation; the wizard's choice in the mapping; the dry run says it once; never converted | M2 | `openapi.yaml` (`ImportMappingColumn.currency`, `ImportTemplateColumn.currency`, `ImportColumnProfile.currency_hint`, summary and option texts), api-client; no migration |
| ED-42 | Model stock and receiving: the units of each model by state (one grouped count over `asset_model_stock_idx`, location-scoped), a minimum per model with a low-stock alert queued by triggers and decided by the outbox relay (latch as a row), a delivery of N units in one all-or-nothing request; a **Models** tab under **Stock** (M2-REG-04) | M2 | `openapi.yaml` (4 operations, `AssetModel.min_in_stock`, the `receipt_id` list and label filter), api-client, API.md; `schema.sql`, `data_model.md` changed, migration 0190; ADR 0005 and 0008 amended |
| ED-43 | Categories of every kind on Settings > Categories (kind on create, a Kind column and filter, restore, **New category** in the stock form); a deleted attachment's stored object and thumbnail are removed after the commit by the job `attachment.purge` (idempotent, retried), with a sweep for older deletes (M2-ACC-05, M2-FILE-05) | M2 | `openapi.yaml` (`restoreCategory`, the attachment delete text), api-client, API.md; `schema.sql`, `data_model.md` changed, migration 0200; ADR 0006 amended |
| ED-44 | The mobile app foundation (0.3.1): Expo SDK 58 in Expo Go only, expo-router, isolated pnpm install with one React per app; mobile sign-in as authorization code + PKCE (S256) against the first-party sign-in, 15-minute bearer access token, rotating refresh token whose replay revokes the family, a phone as an `identity.session`; `GET /v1/capabilities`; the setup QR; MDM pre-fill and biometric unlock deferred (M3-MOB-01, -03, -04, -05, M3-AUTH-01) | M3 | `openapi.yaml` (4 mobile auth operations, `getCapabilities`, `SessionInfo.client`/`device_*`, `Me.tenant.slug`, `Me.auth.method` `mobile`, 5 problem codes, `bearerMobile`), api-client, API.md; `schema.sql`, `data_model.md` changed, migration 0210; ADR 0012 |
| ED-45 | Scanning on the phone (0.3.2): one scan-code parser shared by the web and the app (`packages/schemas`); the asset card composed from existing endpoints (`scan/resolve`, then the asset with `expand`, the location's ancestors, the manufacturer, the picture's signed thumbnail), no new API; expo-camera with QR, Code128, DataMatrix, Code39, EAN-13, a 2 s repeat window, haptics only; scan-to-result times kept in memory on the phone (M3-SCAN-01, M3-SCAN-02) | M3 | no contract, schema or migration change; `extractScanCode` / `isScannable` moved from `apps/web` to `packages/schemas`; app dependency `expo-haptics` |
| ED-46 | The asset's main photo in the web (0.3.2): a **Photo** field in the asset form (new: the file waits in the browser and is uploaded once the asset exists, then set; edit: uploaded and scanned at once, set on Save; Replace, Remove) and the photo at the top of the asset page; `image_attachment_id` only takes a **clean** image attachment of that very asset or model (no longer one still being scanned), read `FOR SHARE` against a concurrent delete; `attachment.purge` and its sweep never touch a file still used as a picture | M3 | no contract, schema or migration change (the 422 `/image_attachment_id` gains the code `not-ready`); API rule in `registry/picture.ts`; web Photo field, asset page photo, mock parity |
| ED-47 | Custody on the phone (0.3.3): check-out, check-in and transfer sheets with the web dialog's rules over the existing custody endpoints (`Idempotency-Key` made when the sheet opens, `If-Match` with the asset's ETag, a conflict reloads and explains); a persisted retry queue in the app's document folder (expo-file-system) that keeps only "no answer" failures and replays them with the same key and frozen body, in order per asset, wiped with the tokens; photos downscaled on the phone (1600 px, JPEG 0.8) and uploaded by expo-file-system's native PUT before the action that links them; Undo for 10 s (M3-FLOW-01, -02, -03) | M3 | no contract, schema or migration change; app dependencies `expo-file-system`, `expo-image-picker`, `expo-image-manipulator`, `expo-network` (all bundled in Expo Go SDK 58) |
| ED-48 | A picture picked in a form but never saved is deleted (0.3.5): the web Photo field uploads with `purpose: picture`, which marks the attachment `pending_picture`; setting it as `image_attachment_id` (asset or model) clears the mark in the same transaction; the form deletes every upload of its session that is not saved (a replaced pick at once; Cancel, leaving or closing the tab with a `keepalive` DELETE); `attachment.sweep` archives and purges marked uploads older than 24 h that are not a picture; files of the Attachments tab, custody photos and import files are never marked; a replaced SAVED photo stays under Attachments (ED-46 unchanged) | M3 | migration 0220 (`attachment.pending_picture`, CHECK photo of an asset or model, partial index); contract: optional `purpose` on `AttachmentCreate`; env `FILES_PENDING_PICTURE_MAX_AGE_SECONDS` (86400) |
| ED-49 | Loans and repairs on the phone (0.3.4): a Loaner pool entry with the pools' counts; quick check-out with the web desk's rules (borrower by badge scan or search, due date from the pool with chips, devices scanned one after another and each lent at once with its own key, a device refused by its status before any request, the desk's words), lend next available, bulk check-in by scan, open loans with overdue badges; Log a repair and Close repair with the web dialogs' rules (cost in the organisation's currency, the in-repair status, photos, the repair's ETag; a checked-out asset is checked in first, no forced check-in); the card's repairs and last check-out and check-in photos; every write (loans, returns, repairs, new assets) through the one retry queue with the 0.3.3 guarantees (M3-FLOW-04, -05) | M3 | no contract, schema or migration change |
| ED-50 | Quick-create from a scan (0.3.4): Create asset only for `asset:create`; decided from the code alone, never from the server: an Asset Tracker label (QR URL or label code) is never adopted; any other code becomes the tag, the serial or neither, with a default from its shape (the organisation's tag prefixes -> tag; EAN/UPC digits -> neither; else serial); the photo is uploaded after the create, scanned clean and set with the asset's ETag (ED-46) (M3-FLOW-06) | M3 | no contract, schema or migration change |
| ED-51 | Stocktake (0.3.5): `stocktake` and `stocktake_item` with the expected set snapshotted at the start (a place with or without its sublocations, a saved filter, a category or their intersection; not archived, lost or checked out to a person or asset; at most 10,000) and the counts read from the items; scans classified found / unexpected / unknown (out of scope looks unknown), a second scan never counts twice; manual marks; completion with mark lost / move / ignore through the asset services, each in its own savepoint, mark lost and move needing `asset:update`; `stocktake:read` / `stocktake:manage` for the Asset manager, Technician and Auditor, never the Viewer; the scan throttle counted inside the request's transaction; the variance CSV (M3-STK-01) | M3 | `openapi.yaml` (tag Stocktakes, 9 operations, problem code `stocktake-closed`, export resource `stocktake_items`), api-client, API.md; `schema.sql`, `data_model.md` changed, migration 0230 |
| ED-52 | Stocktake on the phone (0.3.5): Home's Stocktake for `stocktake:manage`; the sessions, a new stocktake of a place or a saved filter, the counting screen with the continuous scanner strip and haptics, the unexpected sheet (Move / Ignore / Flag kept on the phone), Finish with the missing marked lost only for `asset:update`; every write through the retry queue in strict order per stocktake (`inOrder`); the open session reopened after the app is killed (M3-STK-02) | M3 | no contract or schema change; no new app module (Expo Go) |
| ED-53 | Stocktake on the web (0.3.5): **Stocktakes** in the sidebar for `stocktake:read`; the list, New stocktake by place, saved filter or category; one stocktake with live counts, scan or type to confirm (a key per scan), the filter tabs incl. Misplaced, Found / Missing / Undo, per-item and bulk resolutions kept in the tab until Finish, Finish with defaults and overrides, Cancel, the variance CSV; no `If-Match` on complete and cancel (M3-STK-03) | M3 | API filter `misplaced=true` on the items and their CSV (contract, API.md, api-client); web only otherwise |
| ED-54 | Stocktake, checked-out assets (0.3.5, founder report): an unexpected item says why (`unexpected_reason` checked_out with the holder and due date / elsewhere / in_place), read from the asset's open custody period, not stored, so items counted before the fix read correctly; never a Move to where an asset is registered; resolution `check_in` through the custody service (`asset:checkin`, scope-aware); Flag for review stored on the server and set or cleared from the phone or the web; counts checked_out / flagged / needs_attention; phone sheet and web tab "Checked out, found here" | M3 | migration 0231 (`schema.sql`, `data_model.md`); contract `flagStocktakeItem` and new item / count fields (API.md, api-client) |
| ED-55 | The app redesigned (0.3.6): the phone's own palette `tokens.mobile` (dark from the design, a matching light scheme, AA-checked; the web untouched), System / Light / Dark and accent presets chosen on Me (five; eight and a splash screen since 2026-12-03) and kept on the phone, Inter and JetBrains Mono bundled, five tabs (Home, Assets, raised Scan, Loaners, Me; Assets for `asset:read`, Loaners for `loaner:checkout`), the Assets tab on `GET /v1/assets`, Home counts and a 12-week trend from the new `GET /v1/assets/summary` (each count the total of an asset-list filter; the trend from `created_at` / `archived_at` with the current location's scope) | M3 | contract `getAssetSummary` (API.md, api-client), web mock; `tokens.json` namespace `mobile`; app deps @expo/vector-icons, expo-linear-gradient, react-native-svg, expo-font, @expo-google-fonts (in Expo Go or JavaScript only); no migration |
| ED-56 | The minimum app version (0.3.6): the app sends `X-App-Version` on every request; the API answers `X-App-Min-Version` (`MOBILE_MIN_APP_VERSION`) and `X-App-Latest-Version` (new `MOBILE_LATEST_APP_VERSION`) on those responses and refuses an older app with `426 app-update-required` before authentication (capabilities, health, version exempt; requests without the header never checked); `GET /v1/capabilities` gains `latest_app_version`; the app shows Update required over everything (the retry queue kept and sent after the update) and a dismissable "newer version" banner; store, privacy and support links from app config | M3 | contract (problem code, 426 on every operation, two headers, `latest_app_version`; API.md, api-client), web mock; no migration, no new app module |
| ED-57 | Web camera scanning (0.3.7): **Scan with camera** beside the scan panel's field, stocktake counting and the loan desk; the browser's `BarcodeDetector` when it reads QR, Code128 and DataMatrix, else the `barcode-detector` ponyfill on `zxing-wasm` loaded by dynamic import, its `.wasm` emitted by the bundler and served same-origin (never jsDelivr); the phone's five formats and 2 s repeat window; a read goes to the screen's own scan handler; single read in the panel's open mode, continuous elsewhere; scan-to-result and decode times in memory only; a future CSP needs `'wasm-unsafe-eval'` | M3 | web deps `barcode-detector` 3.2.5, `zxing-wasm` 3.1.8; no API change, no migration |
| ED-58 | The operator console (0.4.0, M4-TOPS-01): our staff sign in apart from every tenant (accounts created only by the CLI over the owner connection; email + password + TOTP always in one request, one `401` for any wrong value, replay refused, throttled per email and IP from the operator audit log; own `__Host-at_operator` cookie, `SameSite=Strict`, 15 min idle / 4 h absolute, own session table and CSRF); routes `/v1/operator/*` (`x-operator`, `@OperatorOnly`) never read tenant credentials and tenant routes never read the operator cookie; own login role `app_operator` with its own pool through PgBouncer, granted only the operator tables and SELECT on the tenant directory (no USAGE on schema `app`), checked by the role audit; counts taken by the system under RLS and stored in `identity.tenant_overview`; create through `bootstrapTenant` with the owner's invitation in the same transaction, resend, suspend / reactivate (M1-TEN-07 status); every action and sign-in attempt in the append-only operator audit log; plan from the entitlement stub (Beta); a suspended organisation answers `403 tenant-inactive` to every credential, sign-out excepted (B.60) . **Amended 2026-12-11 (founder), in 0.6.7 (AUDIT B.87):** the operator audit log in plain words (every action an enum of the contract, a label for each, a support request named from its method and path), filters (operator, organisation, action, outcome, dates, one support session), the requests of a support session grouped by the API into one line (exact pages), a drawer with the redacted detail (plan before / after, reasons, support session and request), CSV export, the operator accounts for the filter **Amended 2026-12-11, in 0.6.8 (AUDIT B.89):** a Support requests page (the Contact support messages of every organisation, filters, a drawer) read from the control-plane copy `identity.support_request_lookup` the api writes with each message; still no tenant table | M4 | migration 0232; role `app_operator` (01-roles.sql, compose `postgres-roles`, PgBouncer userlist); contract tag Operator, 9 operations (API.md, api-client); web `/operator`; CLI `operator:*`; amendment: migration 0680, `exportOperatorAuditEvents`, `listOperators`, `listOperatorAuditEvents` changed; amendment 0.6.8: migration 0700, `listOperatorSupportRequests` |
| ED-59 | Switch organisation (0.4.0, M4-TOPS-02): from a live, full sign-in of a person (browser session or phone, never an API key) to a login of the **same email** in another organisation that is active, whose user and organisation are active, that has a password (taken up by the person from their mailbox) and is not locked (anything else `404`); **no password**, the target login's **own** TOTP or recovery code when it has one; a new session (web) or token pair for the same device (phone), the old sign-in revoked, its absolute end carried over; audited `auth.organisation.switched_out` / `switched_in` in both organisations (linked by the request id, neither naming the other) and once in the control-plane security log; the phone refuses while its retry queue holds anything, and the queue's requests are bound to their sign-in; not on a tenant hostname | M4 | contract `listMyOrganisations`, `switchOrganisation`, `mobileSwitchOrganisation` (API.md, api-client), web mock; no migration, no new app module |
| ED-60 | First-run onboarding (0.4.0, M4-TOPS-03): one tenant row per organisation, `app.tenant_onboarding` (FORCE RLS), holds the set-up guide (status `open` / `completed` / `dismissed` / `not_offered`, started / completed / dismissed times, five step states) and the activation events (first asset, 100 assets not archived, first label sheet rendered), each written **once**, in the transaction that causes it, never waiting on another writer (`for update skip locked`); bootstrapTenant opens the guide for new organisations, the demo seed and pre-0.4.0 organisations are `not_offered`; the operator console sees the timestamps only through `identity.tenant_overview`, copied by the system with the counts (no new grant); new permission `organisation:manage` (org-only) for the guide and the new `PUT /v1/settings/organisation` (name, currency); the web: Settings > Set-up guide, the first dashboard visit of an administrator of a new organisation lands there, a dashboard card while open | M4 | migration 0233; contract tag Organisation (6 operations), `OperatorOrganisation.activation` / `setup_guide`; web mock |
| ED-61 | The sign-in tables get their own role (0.4.0, M4-DB-01, closes ED-05): login role `app_identity` with its own pool through PgBouncer and `IDENTITY_DATABASE_URL` (api role only, required), granted exactly the `identity` tables of authentication and nothing in schema `app`; `app_user` keeps only SELECT and INSERT on `tenant_directory` (42501 on `credential`, `session` and every other sign-in table); the role audit checks the narrow sets both ways; no transaction spans the two pools: spent secrets and revocations commit first, new factors / passwords / email lookups last, rows pointing at new tenant rows after the tenant commit (`afterTenantCommit`) | M4 | migration 0240; role `app_identity` (01-roles.sql, compose `postgres-roles`, PgBouncer userlist); no contract change |
| ED-62 | Retention role (0.4.0, M4-DB-02, after ED-06): login role `app_retention` with its own pool and `RETENTION_DATABASE_URL` (scheduler and CLI only), SELECT and DELETE on every tenant table (never INSERT, never UPDATE of the audit log or the history), the personal columns of person / login, the organisation's sign-in rows; it OWNS the monthly partitions of `audit_log` / `asset_history` and drops those past `AUDIT_LOG_RETENTION_MONTHS` (36) / `ASSET_HISTORY_RETENTION_MONTHS` (84) in the daily partition job; `tenant:purge` (suspended organisations only, slug typed again: every row, file and sign-in in one transaction) and `person:erase` (sign-in and personal rows deleted, person and login anonymised, history and audit kept, last administrator refused); each recorded in the control-plane operator audit in the same transaction **Amended 2026-12-11 (founder), in 0.6.9 (AUDIT B.90):** the erasure also clears the person's Contact support messages in place (text "[Message erased]", user agent emptied; the row, its reference and `user_id` kept) | M4 | migration 0241 (`ensure_partitions`, `apply_tenant_conventions` replaced); role `app_retention` (01-roles.sql, `app_owner` member of it, PgBouncer userlist); CLI `tenant:purge`, `person:erase`, `retention:run`; no contract change; amendment: migration 0720 (column UPDATE on `app.support_request`) |
| ED-63 | Full data export (0.4.0, M4-SHA-02): an organisation-wide administrator (`organisation:manage`; never a location administrator, never an API key) asks for one zip of everything: a CSV and a JSON array per exported table (36 tables, all columns but generated, storage and secret-looking ones; the audit log of the last 365 days), re-importable CSVs of locations, departments, people and assets in the importers' layout, the original files, a manifest and a README; every `app` table is exported or listed as not exported with a reason (tested); the worker reads under RLS in its own long transaction, paged by key, streams the zip to a temporary file (fflate, no zip64: 4 GiB) and writes progress in short separate transactions; a signed link per download, audited; archives deleted after 7 days (`DATA_EXPORT_RETENTION_DAYS`) | M4 | migration 0260; contract tag Organisation (4 operations); `StorageAdapter.writeFile`; `withSeparateTenantTx`; web Settings > Data export and mock |
| ED-64 | Upgrade mechanics, Cloud part (0.4.0, M4-REL-03): every migration after 0260 is classified by `apps/api/scripts/migration-classifier.mjs` (CI `check` job) as expand, contract, data or unknown against a model of the schema replayed from 0001; a contract step needs `-- contract: <what> (expanded in 0.x.y / migration NNNN; code stopped using it in 0.x.z)`, verified against the release tags (ships at least one release after the code stopped using the old shape), an unknown one `-- compatible: <why>`; CONCURRENTLY in a transactional file and table rewrites fail; index builds and validation scans warn; a nightly upgrade test runs the previous release against the new schema; backup prompt and rollback by digest wait for the Self-hosted edition | M4 | CI step and `upgrade.yml`; developer guide "Writing migrations: expand and contract"; past migrations reported in AUDIT B.61 (0240 was a contract step) |
| ED-65 | Security review before the Cloud beta (0.4.0, M4-SHA-04, AUDIT B.62): an email changed by an administrator is not proven (every sign-in of the user ends, the caller's too; the login's password and its outstanding reset and invitation links are deleted, so only a link to the new address opens it; Switch organisation can no longer be reached that way); a data export (ED-63) refuses API keys on list, read and download too; an export is listed and fetched only with its list's read permission; a label logo must be inside the caller's location scope; every API answer `no-store` and `nosniff` unless the route says otherwise; a phone link or setup QR only fills in the server address (Continue connects; the previous sign-in is revoked); the edge headers of the web written once with anti-framing | M4 | migration 0280 (`app_identity` DELETE on `identity.credential`); no contract change; [security-review-2026-12.md](security-review-2026-12.md) |
| ED-67 | External test report 2026-12-04, custody and inventory group (0.5.1, AUDIT B.65): an ordinary check-in of a loan without a place returns the device to its pool's home as the loaner return does (the web's check-in leaves the place empty for a loan and says so); an export refuses a filter its list does not know (`422 unknown-filter`); a path parameter error names the parameter; a duplicate tag is named as stored; labels print a Latin letter outside WinAnsi as its base letter; the people form checks a phone loosely and the asset form warns (never blocks) on a warranty before the purchase; the loaner desk counts returns, not log lines; the stocktake finish dialog splits the ignored number; the phone's "In repair" tile and chip say "Not deployable". **Amended 2026-12-08:** a closed repair takes new files from `repair:manage` (`403` otherwise) and never loses one (`409` for every role) | M5 | contract text of `createExport` and `checkinAsset` (gen.mjs; api-client regenerated); amendment: `createAttachment`, `archiveAttachment`; no schema change, no migration |
| ED-68 | External bug report of 2026-12-04, security group (0.5.1, AUDIT B.66): every API answer without its own carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer` (HSTS stays with the TLS edge); an attachment's name is stored sanitised by the download rule and the stored name answered; Account > Security gets **Sign out all other devices** on the existing `DELETE /v1/auth/sessions`. Lockout strategy, company scope, the Technician's rights and password strength left to the founder. **Amended 2026-12-07** (founder decisions): sliding sign-in lockout per account and address with an account-wide cap of 50 (AT-009), no new company-scoped grants (AT-010), passwords of a short repeated pattern or plain sequence refused (AT-015), Technician kept (AT-028) | M5 | `openapi.yaml` (description of `AttachmentCreate.filename`; amendment: descriptions, `PasswordPolicy.rejection_codes`), no migration |
| ED-69 | Bug report 2026-12-04, web screens (0.5.1, AUDIT B.67): the assets list writes its search, filters, sort and page into its address (`router.replace`, the deep-link names; a linked page walks the cursors before it, up to page 100) and keeps its columns and density in this browser (`at-asset-list-layout`, forgotten on Switch organisation); the command palette searches people, locations, accessories and consumables, and offers **Open asset** only until the asset search has answered | M5 | web only; no contract change |
| ED-70 | Bug report 2026-12-04, layout on phones and tablets (0.5.1, AUDIT B.68): from 1024 to 1279 px the sidebar starts as the 56 px rail, a choice kept per range (`at-sidebar-tablet`); a DataTable pins its trailing action column to the end edge, is its own stacking context and, below 768 px, has no height of its own; tabs never wrap; a dialog's body scrolls under a pinned header and close button; below 640 px the breadcrumb is a back arrow and the current name, the theme is in the user menu and the asset filters fold behind **Filters** | M5 | web only; no contract change |
| ED-73 | The audit log screen (0.5.4, M5-AUD-01/02, AUDIT B.71): `GET /v1/audit-log` served (keyset, filters incl. `actor_type`, `actor_name` / `entity_name` as they are now, the diff redacted again on read), `GET /v1/audit-log/facets` (loose index scans), export `resource: audit_log` (CSV/XLSX, sensitive read); the organisation's audit retention in `tenant.settings.audit_log` (`null` = the service maximum, 36 months; founder question on the default and the M6 tiers) enforced per organisation by row deletion under its own RLS context as `app_retention`, which writes `audit_log.purged` in the same transaction (new INSERT grant on the audit log parent); `app_user` still cannot delete | M5 | migration 0400 (export resource, `audit_log_action_idx`, the grant); contract tag Audit (3 new operations, `AuditEntry` names, `actor_type`), API.md, api-client, web mock |
| ED-74 | Outgoing webhooks (0.5.4, M5-HOOK-01..03, AUDIT B.72): endpoints with an event filter and an envelope-encrypted secret shown once (create, rotate; no Idempotency-Key), fan-out from the outbox relay in its transaction, `v1=` HMAC-SHA256 over `timestamp.body`, one job per attempt with 1 min x 5^n backoff (8 attempts, about 24 h), auto-pause with a notification, SSRF guard of ED-71 at save and on every connection (no redirects), `webhook_delivery` partitioned monthly (3 months), replay, rotation with an overlap (`v1=new,v1=old`); permission `webhook:manage` (org-only); six founder questions | M5 | migration 0420; contract tag Webhooks (13 operations), API.md, api-client, web mock; guide 18 |
| ED-75 | API keys and rate limits (0.5.5, M5-API-01/02/06, AUDIT B.73): a key acts for its owner (the creator), its explicit permissions (no wildcards, never `apikey:manage`) cut down to the owner's at every request (lost permission `403`, inactive owner `401` = `disabled`), status and `missing_scopes` on read, last use written once a minute, create refuses an Idempotency-Key, at most 50 in use; per-organisation fixed one-minute window counted in an UNLOGGED PostgreSQL table on the sign-in pool (no Redis), `RATE_LIMIT_PER_MINUTE` (120; 0 = unlimited) or a per-organisation override set with the CLI, keys only (`RATE_LIMIT_SESSIONS` off), `RateLimit-*` and `429` + `Retry-After`; founder questions | M5 | migration 0440; contract `[M5-API-KEYS]`, API.md, api-client, web mock; guide 19 |
| ED-76 | The complete API (0.5.5, M5-API-03..05, AUDIT B.74): the UI-API parity gate derives the web's actions from its typed-client calls (manifest `apps/web/src/lib/ui-actions.ts`, `scripts/ci/ui-api-parity.mjs` in the CI `check` job); every operation gets a generated example request and answer, a curl sample and every problem code a fix (`[M5-API-DOCS]` in gen.mjs); developer docs in `docs/developers/` (one home) with guide 20 as the entry for administrators; generated error catalogue, Postman collection (v2.1) and a self-contained HTML reference (Redocly, not published); the api-client publish-ready with an `apiKey` option (not published); a deprecation policy from 0.5.5 (12 months; 6 months from 2026-12-10); the conformance suite walks every operation from the contract's metadata with an explicit exemption list; six founder questions | M5 | no migration; contract: examples, `x-codeSamples`, `x-problem-codes.*.fix`, `info`, `listImportRows` limit 1-500; API.md, api-client; guide 20 |
| ED-77 | Plans and entitlements (unreleased, in 0.6.1; M6-BILL-02/04/05, AUDIT B.77): one plan table in code (Free 250 active assets and 25 licences, Starter 500, Pro 2,500, Enterprise 10,000 by agreement; no row = Free, no unlimited plan; every module on every plan; site limits from Starter; SAML Enterprise or the Pro add-on; API 60/120/600), a plan row per organisation in `identity.tenant_plan` (no row = Free), the Free limits after a contract's end and grace, the active-asset meter (retired, disposed, archived never count) enforced in the transaction of every write that adds (never reads, export, check-in, retiring, archiving), `403 plan-limit-reached` / `plan-feature`, module flags (`@PlanModule`, `x-plan-module`), the operator's Plan action and daily contract job, the fake payment provider (dev and tests only) | M6 | migration 0510; contract `[M6-PLANS]`; settings `PAYMENT_PROVIDER`, `PLAN_GRACE_DAYS`, `PLAN_REMINDER_DAYS`, `ENTITLEMENTS_CACHE_SECONDS` |
| ED-78 | Self-service sign-up (unreleased, in 0.6.1; M6-TOPS-01, M6-TOPS-03 organisation limits, AUDIT B.78): nothing before the email is verified, then the organisation in seconds on Free (the tenant bootstrap, the owner signed in, the set-up guide), one Free organisation per person (a paid plan; from 2026-12-10 no customer request for approval; from 2026-12-11, in 0.6.7, no operator approval either: for a special case the operator creates the organisation and invites the owner), a honeypot, a signed timing token and daily limits instead of a CAPTCHA (refusals in the security log), the sign-up funnel, `SIGNUP_ENABLED` off in production until the launch, control-plane mail straight to the transport. **Amended 2026-12-09 (founder):** two steps (the person, then after the link "Create your organisation" with the invitations of the email first), 7 days to finish, "Create an organisation" in the user menu (the current login's password hash copied, then a switch, ED-59). **Amended 2026-12-09 (founder), in 0.6.2:** signing in with a pending sign-up's email and password (no login matched) asks to confirm the email first, then shows Create your organisation with a 30-minute token; the same 401, cost and lockout otherwise; `/signup/resume` removed. **Security amendment 2026-12-09 (0.6.2):** signing up again never replaces a waiting sign-up's password; the link's holder confirms it (or sets a new one) before it is used. **Amended 2026-12-10 (founder), in 0.6.2:** a second Free organisation must be paid; no customer request for approval, `POST /v1/signup/approval-request` and `POST /v1/auth/new-organisation/approval-request` removed | M6 | migrations 0520, 0540, 0550; contract tag Sign-up, `/v1/auth/new-organisation`; settings `SIGNUP_ENABLED`, `SIGNUP_*` |
| ED-80 | Delete my account (unreleased, in 0.6.5; M6-MOBL-02, AUDIT B.81): `POST /v1/auth/me/deletion` (password, plus TOTP when enrolled) switches the login off at once (disabled, every session, phone sign-in and API key revoked) and schedules the ED-62 person erasure 7 days later (`account.deletion-erase`, hourly, scheduler, retention role); cancellable from the mailed link (a person's own) or by an Administrator (an Administrator's, `POST`/`DELETE /v1/users/{id}/deletion`); `409 last-administrator` for the only active Administrator; "all my logins" mails a confirmation link to each other login of the email (its own factor asked, no organisation learns about another); Administrators notified of items still checked out; web Account > Delete account, phone Me > Delete my account, public `/delete-account` (draft text for the lawyer) **Amended 2026-12-11 (founder), in 0.6.9 (AUDIT B.90):** the erasure after the grace (the same code as ED-62) clears the text and user agent of the login's Contact support messages | M6 | migration 0580 (`identity.account_deletion`); contract block `[M6-MOBL-02]` (7 operations, problem code `last-administrator`); env `ACCOUNT_DELETION_GRACE_DAYS`, `ACCOUNT_DELETION_CONFIRM_HOURS`; notification `user.account_deleted`; 8 founder questions |
| ED-81 | Per-plan limits (unreleased, in 0.6.6; M6-TOPS-03, M6-BILL-03, AUDIT B.82): stored files per plan (Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement; counted by a trigger on attachments, recounted daily; `403 storage-limit-reached` on a new upload only; exports and data-export archives never count); the plan sets the longest audit retention (Free 1, Starter 12, Pro 36 months; the organisation may choose less; a smaller plan applies only after a 30-day notice to the Administrators, existing organisations included); imports and list exports at a time and rows per import per plan (`429 import-quota-exceeded`, `429 export-quota-exceeded`); operator overrides of storage and retention; paid but unfinished sign-ups cancelled and refunded through Razorpay after 7 days (or an operator's task), with a mail; amended 2026-12-10 (founder): over its plan's storage an organisation keeps its files and is refused new uploads, its Administrators are reminded monthly with the day it went over, and after 12 months continuously over (warnings at 30 and 7 days, a full data export offered) the oldest files would be removed down to the limit (decided, NOT built: M6-TOPS-05; Terms of Service) | M6 | migrations 0600 and 0640 (`app.plan_usage`, two `tenant_plan` overrides, the sweep's columns on `billing_subscription`); contract block `[M6-LIMITS]` (2 operations, 334 in all); env `AUDIT_RETENTION_NOTICE_DAYS`, `BILLING_UNFINISHED_SIGNUP_DAYS`, `BILLING_UNFINISHED_REFUND`, `IMPORT_MAX_CONCURRENT` default 4; jobs `plan.limits-check`, `billing.unfinished-signups`; notifications `plan.audit_retention_reduced` and `plan.storage_over_limit`; 8 founder questions |
| ED-82 | The support console (unreleased, in 0.6.6; M6-TOPS-04, AUDIT B.83): an organisation-wide Administrator grants support access in Settings > Support access (1 hour, 24 hours by default or 7 days; read-only by default, "allow changes" by choice; a note; one grant at a time, revocable, expiring); while it is in force an operator starts a support session from the operator console (the authenticator code again, a reason; at most `SUPPORT_SESSION_MINUTES`, 60, never past the grant) in its own cookie `__Host-at_support`: a separate principal (`actor_type: support`) acting for the granting Administrator, refused every change when read-only (`403 support-read-only`) and a fixed deny-list at every level (`403 support-not-allowed`); every request in the organisation's audit log as the operator, marked support, and in the operator audit log; the Administrators notified at the start; web only | M6 | migration 0620 (`app.support_grant`, `app.support_session`, `identity.support_grant_lookup`, `identity.support_session_lookup`, `actor_type` `support`); contract block `[M6-TOPS-04]` (8 operations, 4 problem codes); env `SUPPORT_SESSION_MINUTES`; job `support.expiry`; notification `support.session_started`; 11 founder questions |
| ED-83 | Help and support (unreleased, in 0.6.7; M6-TOPS-06, AUDIT B.85): Help and support in the web's user menu (`/help`) and on the phone's Me tab: the guides by title, the support address, Contact support (a subject and a message of 10-5000 characters; `POST /v1/support/requests`, self-service: never an API key or a support session; 5 per person an hour, `429`), stored in the organisation, audited, mailed through the outbox to the support address (the organisation, the person, the plan, the app; never a secret) with a confirmation to the person ("SR-..., we reply by email"); "If we need to look into your data" leads to Settings > Support access (ED-82); one support address for web, phone and API (`packages/schemas`) **Amended 2026-12-11, in 0.6.8 (AUDIT B.89):** every guide linked to the public website (`NEXT_PUBLIC_SITE_URL`, `GUIDES` of @assettracker/schemas), the phone's Guides row, the operator console's Support requests, the worker's mailer fixed **Amended 2026-12-11 (founder), in 0.6.9 (AUDIT B.90):** a person's erasure (ED-62, ED-80) keeps their messages' rows but replaces the text by "[Message erased]" and empties the user agent | M6 | migration 0660; amendment 0.6.9: migration 0720 (`app.support_request`); contract block `[M6-TOPS-06]` (1 operation, tag Support); env `SUPPORT_EMAIL`, `SUPPORT_REQUESTS_PER_HOUR`; mail templates `support.request`, `support.request-received`; 10 founder questions |

## ED-01. `person` is separate from `user_account`

- **Decision.** The assignee of a custody period is a `person` (employee, student, contractor, external), which may have no login. `user_account` holds only login-capable accounts; a person optionally links to one (`person.user_id`, unique). `assignment.person_id` targets a person, never a user. One person row is auto-created for each user.
- **Rationale.** The education case has thousands of students who never log in; forcing them into the authentication tables would bloat them and blur the security boundary. Directory sync (SCIM, Entra/Google in v1.1/v2) naturally writes people, not accounts.
- **Consequences.** Departs from the plan's `ASSIGNMENT.user_id` and `USER_ACCOUNT.can_login` (data_model.md section 8). Offboarding works on people (`GET /v1/people/{id}/assignments`). Disabling a user does not touch the person's custody.
- **Milestone.** M2 (tables `app.person`, `app.assignment`). Already in `schema.sql`.

## ED-02. State type `undeployable`

- **Decision.** `status_label.state_type` is one of `deployable`, `deployed`, `pending`, `undeployable`, `archived`, `lost`. `undeployable` is added to the plan's five types; "In repair" and "Broken" are seeded labels of that type.
- **Rationale.** A broken or in-repair asset must not be checkable out, but it is not archived (still owned, still in the registry) and not pending (not waiting for an event). Without the type the lifecycle module would need a second flag.
- **Consequences.** Only `deployable` assets can be checked out; opening a repair moves an asset to an `undeployable` label and completing it restores `restore_status_id`. The plan's list of state types is superseded.
- **Milestone.** M1 (`app.status_label`). Already in `schema.sql`.

## ED-03. Stocktake belongs to M3

- **Decision.** Stocktake (physical audit: a counting session over a location or category, scanned items, found/missing/unexpected outcomes) is delivered in M3 together with the Expo scanning flows. It is not part of M1 or M2.
- **Rationale.** The stocktake workflow is driven by the mobile scanner; building the tables before the client exists would freeze a shape nobody has exercised.
- **Consequences.** No stocktake tables, endpoints or permissions in this folder. `data_model.md` carries a short "Planned M3" note listing the entities. Plan 5.2 still counts stocktake as an MVP Must; it ships with M3, not M2.
- **Milestone.** M3.
- **Built in 0.3.5 (ED-51, ED-52, ED-53).** The tables, endpoints and permissions exist since migration 0230 (`data_model.md` section 3.10). Differences from the note above: no draft status (a stocktake starts `open`), the counters are read from the items instead of stored, "found in another location" is the derived `misplaced` flag, and a stocktake can also start from a saved asset filter.

## ED-04. Mobile authentication: OIDC with PKCE, short-lived access token, rotating refresh token

- **Decision.** The Expo app authenticates with the OIDC authorization-code flow with PKCE and holds a short-lived access token plus a rotating refresh token (each refresh returns a new refresh token and invalidates the old one; replay of a used refresh token revokes the whole token family). The token endpoints are added in M3. Device-scoped API keys are not used for people.
- **Rationale.** Matches architecture section 9, keeps long-lived secrets out of the app binary, and gives per-device revocation. API keys stay for integrations and scripts.
- **Consequences.** The contract today has only the session cookie and API-key bearer auth; no OpenAPI change is made now. M3 will add token and refresh endpoints and an identity table for hashed refresh tokens (see the "Planned M3 endpoints" note in `data_model.md`).
- **Milestone.** M3.

## ED-05. Narrow DB role and pool for `identity` lookups before M4

- **Decision.** In M1 the runtime role `app_user` reads and writes the `identity` tables (no RLS, hashes and ids only) through the same pool as tenant queries. Before M4 (first real users) a narrow second role (working name `app_auth`) with its own connection pool takes over every `identity` access, and `app_user` loses its grants on `identity`.
- **Rationale.** With one role, a SQL-injection bug in a tenant query could read `identity.credential` and `identity.session` for all tenants. A second role closes that at the cost of a second pool; deferring it to M4 avoids the work while only test data exists.
- **Consequences.** The auth module must be the only code that touches `identity`, so the later split is a configuration change plus grant changes, not a refactor. Tracked as a hard gate for M4. See the tenancy section of `data_model.md`.
- **Milestone.** M1 (accepted exposure), changed in M4. **Done in 0.4.0** (M4-DB-01): see ED-61 (the role is `app_identity`).

## ED-06. Audit retention, offboarding and DSAR deletion through a retention role

- **Decision.** `app_user` stays append-only on `audit_log` (and `asset_history`). Retention by plan tier, tenant offboarding purge and DSAR deletion run through a dedicated DB role (working name `app_retention`) that holds `DELETE` on those tables, is subject to RLS (it sets the tenant per run) and whose actions are themselves written to the audit log. Introduced in M4.
- **Rationale.** Keeps the append-only guarantee for the request path while still allowing the deletions the law and the pricing tiers require, without per-tier partitioning.
- **Consequences.** Not in `schema.sql` yet. Grants on the partitioned parents only, as for every other role (no grants on partitions).
- **Milestone.** M4. **Built in 0.4.0** (M4-DB-02): see ED-62 (the role also owns the monthly partitions, so that it can drop them).

## ED-07. Location scoping through `ancestor_ids`; RLS stays tenant-only; no `ltree`

- **Decision.** A role assignment scoped to a location (`scope_type = location`) is enforced by the repository layer using `location.ancestor_ids` (`ancestor_ids @> ARRAY[<id>]`, GIN-indexed with `tenant_id` first). Row-level security stays tenant-only. `ltree` is not used for now.
- **Rationale.** Keeps the isolation-critical policy trivial and uniform; the array column is trigger-maintained and fast enough for the expected depth and size (architecture 5.1).
- **Consequences.** Every repository query on a location-scoped resource must apply the scope; this is covered by `PolicyService` tests, not by the database. Revisit `ltree` only if subtree queries become a measured bottleneck.
- **Milestone.** M2 (`app.location`). Already in `schema.sql`.

## ED-08. No database-side `uuidv7()` defaults; PostgreSQL 16, 17 and 18

- **Decision.** Cloud runs PostgreSQL 18; the self-hosted edition supports bring-your-own PostgreSQL 16 and 17. Every `DEFAULT uuidv7()` is removed from `schema.sql`. Ids are always generated by the application as UUIDv7 and passed in the INSERT. `schema.sql` uses no other PostgreSQL 18 feature and is tested on 16, 17 and 18.
- **Rationale.** `uuidv7()` exists only in 18. One schema for every deployment avoids a second migration track.
- **Consequences.** SQL-side inserts and seeds must supply ids. `app.provision_tenant` seeds its rows with `gen_random_uuid()` (v4, PostgreSQL 13+), which is fine because nothing relies on seed ids being time-ordered. `app.schema_lint()` has a new rule that fails the install if a `uuidv7()` default reappears. `asset.label_code` keeps its `gen_random_uuid()` default (13+). Features used and their minimum versions are listed in the `schema.sql` header.
- **Milestone.** M1 (schema baseline).

## ED-09. `asset_history` partitioned monthly from day one

- **Decision.** `app.asset_history` is range-partitioned by month on `at`, with a default partition, under the same rules as `audit_log`: `app_user` holds `SELECT, INSERT` on the parent only; every partition has `FORCE ROW LEVEL SECURITY` and the tenant policy and no grants; no `ALTER DEFAULT PRIVILEGES`. The primary key is `(id, at)`.
- **Rationale.** It is the highest-volume table after the audit log (every status, location and custody change); converting a populated table to partitioned later is a painful migration.
- **Consequences.** The old `UNIQUE (tenant_id, id)` is gone (a unique key on a partitioned table must contain the partition key, and nothing references the table). One factory, `app.ensure_partitions(from, months)`, creates both tables' partitions (it replaces `ensure_audit_partitions`); the maintenance job must run it monthly. Retention for this table falls under ED-06.
- **Milestone.** M2.

## ED-10. Import and integration credentials in `integration_connection`

- **Decision.** Credentials for imports and integrations (for example the Snipe-IT URL and API token) are stored envelope-encrypted in an `integration_connection` table, not in `import_job.options`.
- **Rationale.** Secrets must not sit in a plain jsonb column that appears in exports, logs and API responses.
- **Consequences.** Until M5 the Snipe-IT importer is the only consumer and `import_job.options` must not be used for tokens. Recorded only; no DDL now.
- **Milestone.** M5.

## ED-11. Accessory partial returns via `quantity_returned`

- **Decision.** `assignment` gets `quantity_returned integer NOT NULL DEFAULT 0`. A partial return of an accessory increments it on the same row, which stays open; the return that makes `quantity_returned = quantity` also sets `checked_in_at`. Constraints: `0 <= quantity_returned <= quantity`, and `(checked_in_at IS NULL) = (quantity_returned < quantity)`. A trigger rejects changing `quantity` and decreasing `quantity_returned`. Outstanding units are `quantity - quantity_returned` (stock check and `v_accessory_availability`). An asset (quantity 1) closes with `quantity_returned = 1`. The accessory check-in request accepts `quantity`.
- **Rationale.** One row per custody period is kept (no close-and-reopen churn, stable assignment ids for the history and attachments).
- **Consequences.** `Assignment` in the OpenAPI contract has `quantity_returned`. Each partial return is recorded in the audit log, since the row only keeps the running total. Application code that closes an assignment must set both columns in the same UPDATE.
- **Milestone.** M2.

## ED-12. Asset tags are never reused

- **Decision.** The unique index on `lower(asset_tag)` covers archived assets, so a tag is never reassigned, even after a retention period. `app.next_asset_tag` only moves forward.
- **Rationale.** Printed labels and history stay unambiguous; a reused tag could make an old label resolve to a different asset.
- **Consequences.** To re-tag, create a new tag. No reuse job is built.
- **Milestone.** M1 (already in `schema.sql`).

## ED-13. Custody responses return the asset and the assignment

- **Decision.** `POST /v1/assets/{id}/checkout`, `/checkin` and `/transfer` return the updated asset (with its new `ETag` in the response header) together with the assignment (`{asset, assignment}`; transfer adds `transfer`). The loaner-pool check-out returns the same shape, because the client may not know which pool member was chosen.
- **Rationale.** Clients chain the next call (for example a check-in right after a scan) without re-fetching the asset, and always hold a current `ETag`.
- **Consequences.** New schema `CustodyResult`; `TransferResult` now includes `asset`. The accessory check-out and check-in keep returning the assignment alone (there is no asset ETag involved). Client code written against the earlier draft (bare `Assignment`) must read `assignment` from the body.
- **Milestone.** M2.

## ED-14. Auth contract completion (2026-11-18)

- **Decision.** The contract now covers every auth screen the web team built, plus the admin operations the M1-AUTH backlog implies (18 operations, 114 -> 132 on 82 paths).
  - Password reset: `POST /v1/auth/password/forgot` (always 202, no account enumeration), `POST /v1/auth/password/reset` (204; 404 `token-invalid`, 410 `token-expired`, 422 at `/password`; revokes every session).
  - Invitations: `GET /v1/auth/invitations/{token}` (`InvitationInfo`), `POST /v1/auth/invitations/accept` (returns `LoginResponse`; 404 `invitation-not-found`, 410 `invitation-expired`), admin `POST /v1/users/{id}/invitation/resend` and `DELETE /v1/users/{id}/invitation`.
  - MFA (TOTP): `POST /v1/auth/mfa/enrol`, `POST /v1/auth/mfa/enrol/confirm` (ten recovery codes, once), `POST /v1/auth/mfa/recovery-codes/regenerate` and `DELETE /v1/auth/mfa` (both need password or TOTP in the body; wrong value is 403 `reauth-failed`, never 401; disable is 403 `mfa-required-by-policy` when the tenant enforces MFA), admin `DELETE /v1/users/{id}/mfa`. Secret-bearing responses are never stored for idempotent replay, so these operations take no `Idempotency-Key`.
  - Sessions: `GET /v1/auth/sessions`, `DELETE /v1/auth/sessions/{id}` (409 `cannot-revoke-current`), `DELETE /v1/auth/sessions` (all others), admin `GET /v1/users/{id}/sessions` and `DELETE /v1/users/{id}/sessions/{session_id}` (M1-AUTH-03: user and admin can revoke).
  - Search: `GET /v1/search?q&types&limit` returns `{data:[{type,id,label,sublabel,href_hint}]}`, filtered per type by the caller's permissions. M1 returns asset, model and category only; person and location are accepted but empty until M2.
  - `GET /v1/auth/me` gains `mfa_enrolment_required`, `session` (`idle_expires_at`, `absolute_expires_at`; null for API keys) and `tenant.branding` (`logo_url`, `accent_color`, both null until M4+).
  - `GET /v1/auth/password-policy` (public) and schema `PasswordPolicy`: min length 12, max 128, no composition rules, breached-password check (bundled local list always; optional online k-anonymity provider).
  - Problem codes: a catalogue of every `code` (root `x-problem-codes`, schema `ProblemCode`), and each error response lists its own codes in `x-problem-codes`.
- **Rationale.** The web screens were built against proposed shapes; fixing them in the contract lets the web and API sides converge without a later rename, and the code catalogue makes error handling testable. Re-authentication failures are 403, not 401, so clients keep `401` for "session gone".
- **Consequences.** (1) The contract keeps the codes the platform code already emits: `validation` (not `validation-failed`), `idempotency-key-reuse` and `too-many-requests` (not `rate-limited`), plus `unauthorized` for a generic 401. (2) New permission `search:read`, granted to every built-in role, for `GET /v1/search`; self-service auth operations carry `x-self-service: true` instead of `x-permission` (the role matrix test must whitelist them). (3) `schema.sql` has no table for password-reset tokens yet: M1-AUTH-05 needs `identity.password_reset_token` (hash PK, tenant_id, user_id, expires_at, used_at), mirroring `identity.invitation_token`; not added here. Tenant branding and the MFA-enforcement flag live in `app.tenant.settings` (jsonb), so no DDL. (4) Revoking an invitation archives the never-activated account; resend replaces the token.
- **Milestone.** M1 (M1-AUTH-02 to 07); branding values M4+.


## ED-15. Locations, people and custody as built (M2 wave 1)

- **Decision.**
  - **People.** Every login account has exactly one `person`, created (or linked, when an unlinked person with the same email exists) by a database trigger on `user_account`, so every code path that creates a user gets it. There is no separate "link a person to a login" endpoint: the link is made by email when the account is created. Deactivating a person who still holds assets is `409` with `usage.open_assignments` unless the update carries `force: true` and a `reason` (stored in the audit trail only); an inactive person cannot receive assets; a person with a login account cannot be archived.
  - **Locations.** At most ten levels (`depth <= 9`); a move rewrites the subtree in the database (trigger) and is serialised per tenant by an advisory lock; archiving is refused with counts of children, assets, people and open assignments. `asset_count` includes descendants and is computed per request.
  - **Custody.** Check-out, check-in and transfer lock the asset row, answer `{asset, assignment}` (transfer adds `transfer`) with the asset's new ETag, require an `Idempotency-Key` and accept an optional `If-Match`; the asset row is always touched so its ETag changes with every custody change. Only a `deployable` asset can be checked out (new problem code `asset-not-deployable`; `asset-already-checked-out` and `asset-not-checked-out` are now emitted). Lost assets cannot be checked out; marking an asset lost closes its open custody; disposal sets an archived-type status, archives the asset and records reason, date and note (`Asset.disposal`); restoring a disposed asset clears the record. The allowed action per state is one table (`registry/asset-actions.ts`), used by the services, by `scan/resolve` (`allowed_actions`) and by the state-machine test.
  - **History.** `asset_history` is written in the same transaction as every change of an asset (created, updated, status and location changes, custody, archive and restore, lost and found, disposal) with the actor (user, or API key by name). Two custody events carry attachment ids only as ids (no existence check until the attachments service meets this branch).
  - **Contract additions** (all in `gen.mjs`): `POST /v1/assets/{id}/move`, `POST /v1/assets/bulk-move`, `/dispose`, `/mark-lost`, `/mark-found`, `GET /v1/people/{id}/history`; `asset_count`, `direct_asset_count`, `child_count` on `Location`; `assets_held` on `Person` and `force` / `reason` on `PersonUpdate`; `overdue`, `attachment_ids`, `checkin_attachment_ids`, `asset_tag`, `asset_name` on `Assignment`; `overdue` on `AssignmentSummary` and as an asset filter; `disposal` on `Asset`; `asset_tag` on `HistoryEvent`; the asset filters `include_sublocations`, `assigned`, `assigned_person_id` and `overdue` are live; search returns people and locations.
- **Rationale.** The first drafts left these rules to the implementer; pinning them keeps the web and mobile clients, the importer and the later waves (accessories, loaners, repairs) on one behaviour.
- **Consequences.** Not built (reported to the integrator): default location on models and categories (M2-LOC-02 mentions it, the contract has no field), location scoping of roles (M2-LOC-03, last by plan), an explicit person-to-login link action. The accessory and loaner foreign keys on `assignment` and the attachment validation are left to the integrator (see `data_model.md` 3.6.1). Update: the attachment validation was done in wave 1b and the accessory foreign key and stock trigger in wave 2 (migration 0080, ADR 0008); only the loaner foreign key is open.
- **Milestone.** M2.

## ED-16. Editing a location: `kind` is free, address limits are named on their field

- **Report.** "Location edit for site [type]: at edit time I got an error but right now I did not get it." Reproduced against the real stack: only a **site** shows the address fields, and an address value over its limit (typically a country name instead of the two-letter code) is a `422` whose pointer is `/address/country`. The edit dialog matched pointers to fields by name only, so it could not place that pointer and showed the generic "The request body failed validation (1 problem)" with no field marked; the same edit with a valid value (a two-letter code, or the field left empty) saved, hence "right now I did not get it". No `500` exists on any edit path: every scenario of the report (rename, change of kind, move, duplicate name, stale ETag, archived location, role) was replayed against the API and answers with a documented 2xx / 4xx.
- **Decision.**
  - **`kind` is editable at any time** and there are **no rules between `kind` and the tree**: a site may have a parent (a campus of sites, a site inside a region location), a room may be a root, any kind may have children and assets, changing the kind never moves, archives or recounts anything and is audited as an ordinary update. The only structural rules stay the ones that protect the tree: no cycle (`422`, `/parent_id`, code `cycle`), at most ten levels (`too-deep`), a live parent, a name unique among the live children of a parent (`409`, `/name`).
  - `address.country` must be exactly two letters (ISO 3166-1 alpha-2) and is stored upper-case (`no` is saved as `NO`); every address member has its documented length limit and a violation is a `422` on `/address/<member>`.
  - The generic form dialog (`FormDialog`) maps a nested pointer to the field that lists it (`pointers`), checks the field limits and custom rules before it calls the server (message names the field and the limit), lists a problem that matches no field in the banner instead of hiding it, and answers a `412` with "Someone saved this before you" and a **Reload latest** action that reopens the form with the other version.
  - Changing a site to another kind keeps its address (the address fields are hidden, not cleared; change it back and it is there), and an edit keeps `address.line2`, which the old form silently dropped.
- **Rationale.** The error was a message-quality bug, not an API bug; the fix puts the message on the field and stops the form from losing data. Keeping `kind` free avoids inventing hierarchy rules nobody asked for; the database has none either.
- **Consequences.** `Address.country` gets `pattern: ^[A-Za-z]{2}$` in the contract. Stored addresses written before this with a longer country value are still readable and are re-validated only when edited.
- **Milestone.** M2 (backlog M2-LOC-05).

## ED-17. Managed departments replace the free-text department

- **Decision.**
  - A tenant table **`app.department`** (`name` unique among live rows ignoring case and padding through the stored key `name_key`, optional `code` unique likewise, `description`, optional `manager_person_id`, `archived_at`, `version`) with the tenant conventions (FORCE RLS, composite FKs). People get `department_id`, **assets get an optional `department_id`** (owning / cost-centre department; the plan lists CostCenter / Department as an allocation dimension of Asset; the location stays where the asset is).
  - **Migration 0100** creates one department per distinct trimmed, case-insensitively deduplicated free-text value per tenant (most used spelling wins) and links the people without changing their version. `person.department` (text) is **kept one release as a deprecated, unused column** (nothing reads or writes it; the person read model derives `department` as the name of the linked department) and dropped later; it is not dropped now so that a rollback of the application does not lose the old values.
  - **API.** `/v1/departments` (list with `q`, counts of live people and assets, create, get, patch with `If-Match`, archive). Archiving a department that live people or assets still use is a `409` with `usage` (`people`, `assets`) unless `reassign_to=<id>` moves them to another live department in the same transaction (the merge). `department_id` is a filter of the people and asset lists, a field of both read models, writable on person create / update, asset create / update / bulk update / clone, and `expand=department` embeds it in an asset; the people and asset CSV exports carry the department name. A `department` key on person create / update is a `422` (strict bodies).
  - **Permissions.** `department:read` for every built-in role, `department:manage` for the Asset manager (and the Administrator through `*`); migration 0100 updates existing tenants and replaces `app.provision_tenant` from its definition in 0094.
  - **Web.** Settings -> Departments (list, create, rename, archive with usage message, merge), a type-ahead `DepartmentPicker` on the person form, the asset form and the bulk edit, a department column and filter on People and Assets, and the department on both detail views.
- **Rationale.** Free text produced "Maths", "maths " and "Mathematics" as three departments, which breaks every filter and report. A managed list with ids makes a rename a one-row change and a merge one call.
- **Consequences.** Breaking for API clients that wrote `department` text or filtered by `?department=`: they use `department_id`. The old column is dropped in a later migration. Departments are not yet part of the global search.
- **Milestone.** M2 (backlog M2-ORG-01, M2-ORG-02).

## ED-18. The import as built (M2 wave 3)

- **Decision.**
  - **One `import_row` per file row, both phases.** The data model of the first drafts had a row per `(job, phase, row_no)`; with 100,000 rows that doubles the storage and makes "the rows left to commit" a join. The row now carries the raw cells, the typed record, the dry-run verdict (`plan`, `errors`, `warnings`, `entity_id`, `entity_version`) and the commit verdict (`result`, `result_errors`, `created_id`, `before_image`); its key is `(tenant_id, job_id, row_no)` and nothing else refers to a row. The file is read once, at analysis; every later phase works from these rows.
  - **States** `draft, uploaded, analyzing, analyzed, mapped, dry_running, dry_run_done, committing, completed, failed, cancelled` replace the placeholder set of the contract (`dry_run_queued ... committed`). The `import_job` CHECK still says "no commit without a dry run digest"; the digest now also covers the value map and every row's plan.
  - **Sources and entity types.** `csv`, `xlsx` and `google_admin_csv`; `asset`, `person`, `location`, `department`. `snipe_it` is removed from the contract until M5 builds it (its credentials belong in `integration_connection`, ED-10); accessories, consumables, models and categories are created as **references** of an asset import, not imported as such.
  - **A dry run runs the real validators.** Assets call the facade with `dryRun: true` (it stops before the first write); people, locations and departments run their service in a savepoint that is always rolled back. Nothing the dry run does can disagree with the API.
  - **Matching** (`match_on`: tag, serial or external id; `on_match`: skip, update, error) is decided again at commit time; an update never overwrites a record whose `version` moved since the dry run (`changed-since-dry-run`); an asset that is checked out keeps its status.
  - **One worker job per batch**, queued by the previous batch in its own transaction; resumability is the cursor on the job plus the results on the rows (ADR 0010 section 6). `import.sweep` wakes a job that lost its worker.
  - **References** are resolved by name (ignoring case and padding) after the value map; `create` is the default policy for category, manufacturer, model, location, department and vendor, `must_exist` for status labels (never created) and people. Creating the Chromebook category and fields is part of **creating** a Google preset import, not of its dry run.
  - **Contract.** Tag `Imports` is rewritten in `gen.mjs` (block `[M2-W3 IMP]`): jobs, analysis, apply-template, values, dry run, rows, error report (`errors.csv`), commit, cancel, presets and their template files, saved mapping templates; new problem codes `import-wrong-state` and `import-quota-exceeded`; `import-stale-dry-run` is emitted. Attachments already accepted `import_job` / `import_file`.
  - **Upload sniffing** accepts UTF-16 (BOM) and Windows-1252 CSV for `import_file` attachments (decoded for the markup check only).
- **Rationale.** The drafts were written before the facades, the job queue and the files pipeline existed; the pieces they assumed (a staging area per phase, a worker that holds a transaction per phase) do not fit a pooled, multi-tenant system. The built design keeps the invariants (mandatory dry run, writes only through facades, audit with the job id, before-images stored) and drops the assumptions.
- **Consequences.** The web agent's wizard talks to the replaced contract (the old operations had no implementation). `import_row.raw` is tenant data (ED-19). Rolling an import back is still v1.1. A tenant may run at most `IMPORT_MAX_CONCURRENT` (2) imports at once and `IMPORT_MAX_ROWS` (100,000) rows per file.
- **Milestone.** M2 (backlog M2-IMP-01..07).

## ED-19. What an import keeps, who may read it, and how files round-trip

- **Decision.**
  - **Permissions.** `import:read` (held by every built-in role) lists and shows imports, presets and saved templates: counts, mapping, options, the column profile. Everything that shows rows (`rows`, `values`, the error report) or changes anything needs `import:run`; `GET /v1/imports/{id}` answers everybody with the shape of the file (headers, counts, mapping, options, column statistics) and only to `import:run` holders with the cells the file contains (the 50 sample rows, the sample values of each column and the source values of the value map). `import:run` is held by the (Administrator and Asset manager), plus the entity's write permission (`asset:create`, `person:manage`, `location:manage`, `department:manage`; `asset:update` when `on_match` is `update`; `asset:checkout` for `assigned_to`; the catalogue's, `department:manage`, `location:manage` or `person:manage` for references the import may create). They are checked when the dry run and the commit are requested; the worker acts as the requesting user and stops if that account is no longer active.
  - **What is kept.** The cells of every row stay in `import_row.raw` (unmapped columns included) with the verdicts; the file stays an attachment. Both are tenant data and may contain personal data (an import of people does). They are removed after `IMPORT_ROW_RETENTION_DAYS` (default 30) by the scheduled sweep (ED-25).
  - **Round trip with exports (ADR 0009).** A text cell of the file passes `stripFormulaGuard` (the apostrophe an export put before `=`, `+`, `-`, `@`, tab, CR), so an exported file imports to the original values; the error report goes through the export's CSV writer, so formulas in the file come back guarded. The header names of the exports (`asset_tag`, `serial`, `cf:<key>`, `path` for the ancestors of a location next to its `name`) are recognised by the mapping heuristic.
  - **Audit.** `import_job.created / updated / analysis_requested / dry_run_requested / commit_requested / cancel_requested / cancelled` (the API) and `import.analyzed / dry_run_completed / batch_committed` (one per batch) `/ completed / failed / cancelled` (the worker) are audit entries of the job; the records the import writes are audited as usual with `meta.import_job_id` and `meta.import_row` (assets, people, locations, departments; catalogue records created as references are audited by their own service without the job id, their request id is the worker job's).
- **Rationale.** Raw rows are the only way to offer "fix and re-upload" and a faithful error report; the price is retention, which is named instead of hidden. Splitting read from run keeps the 50 sample rows and counts visible to everybody who may see the registry while the file content stays with the people who import.
- **Consequences.** Retention is ED-25. The notification `import.completed` carries counts only.
- **Milestone.** M2 (backlog M2-IMP-01, M2-IMP-04).

## ED-20. Loaner pools: a pool is a set of assets with loan rules, a loan is an assignment with a pool

- **Decision.**
  - **Model.** Tables `app.loaner_pool` (name unique among live pools through the stored key `name_key`, `home_location_id`, `default_loan_days`, `max_loan_days`, `max_loans_per_person`, `eligible_person_kinds` (empty = every kind), `owner_user_id`, `is_active`) and `app.loaner_pool_member` (primary key `(tenant_id, asset_id)`: an asset is in at most one pool) as designed in `schema.sql`, plus the foreign key `assignment.loaner_pool_id` that migration 0041 left open (migration 0120). No new entity for the loan: **a loan is an assignment with `loaner_pool_id`**; the database already requires an asset and a due date for it (`assignment_loan_due`). Everything the custody model guarantees (one open assignment per asset, asset lock, `If-Match`, history, audit, outbox) therefore holds for loans, because lending goes through `CustodyService.checkout`.
  - **Membership.** Add / remove one (`POST` / `DELETE /v1/loaner-pools/{id}/members`) or up to 100 (`members/bulk-add`, `members/bulk-remove`, per-item results). An archived asset cannot join; an asset in another pool is `409`; removal is refused while the device is on loan from the pool. A member can still be checked out the regular way (`POST /v1/assets/{id}/checkout`): that assignment has no pool and is not a loan. Archiving a pool is `409` with `usage.open_loans` while a member is checked out, otherwise it releases the memberships. The asset list filters `loaner_pool_id=<id>` and `in_loaner_pool=true|false` are live (the first used to answer `400` "not available yet").
  - **Rules** enforced when lending: the pool is active (`409 loaner-pool-inactive`), the borrower is active and of an eligible kind (`422 not-eligible`, pointer on the borrower), at most `max_loans_per_person` open loans of the pool per person (`409 loan-limit-reached`; the borrower row is locked, so two scans cannot both slip under it), the due date is today or later and at most `max_loan_days` from today (`422 in-the-past` / `exceeds-max-loan`). **The due date of a loan is the request's `expected_return`, else today (UTC) + `default_loan_days`.**
  - **Next available device** (`POST /v1/loaner-pools/{id}/checkout` without `asset_id`): the lendable member (live, `deployable`, not out) with the lowest asset tag, locked with `FOR UPDATE SKIP LOCKED`, so 50 simultaneous requests for 5 devices lend exactly 5, each device once, and the rest get `409 no-loaner-available`.
  - **Quick flows by scanning** (the API of the web screens M2-LOAN-02): `POST /v1/loaner-pools/{id}/quick-checkout` takes one borrower (`person_id`, or `borrower` = the scanned email or `employee_ref`, which is the badge / student number: people have no separate badge field) and up to 50 `codes` (label code or label URL, asset tag, exact serial: the lookup of `GET /v1/scan/resolve`, shared in `registry/asset-codes.ts`, an ambiguous serial is refused, never guessed). The borrower is validated once for the whole request; every code is then its own loan, answered per item in request order (`results[].status` and `error`, the bulk convention), and a failing item (unknown code `404`, not in this pool `422 not-in-pool`, already out, not deployable, past the limit) does not stop the others. `POST /v1/loans/return` takes up to 100 codes of any borrowers and checks each in (the device must be in a pool, optionally in `loaner_pool_id`); it moves the device to the request's `checkin_location_id`, else to the pool's `home_location_id` (when that location is still live), and an explicit `null` leaves it where it is. Both need an `Idempotency-Key` (a retry replays the stored result, nothing is lent twice); unknown codes count as misses of the scan-resolve throttle (429 once exceeded), hits never do.
  - **Extension.** `POST /v1/loans/{id}/extend` moves the due date later (not an extension: `422 not-an-extension`; past the pool's maximum counted from the day the loan started: `422 exceeds-max-loan`). It is logged: audit `loan.extended` with old and new date and the note, outbox `loan.extended`, and an asset history entry of type `updated` whose payload carries `loan_extended: {from, to, note}`. No new history event type was added, so the web timeline and the `HistoryEvent` enum do not change. The asset's ETag changes (its `current_assignment` did).
  - **Lists and dashboard.** `GET /v1/loans` (open by default; `state=on_loan,due_today,overdue,returned`, `loaner_pool_id`, `person_id`, `asset_id`, `due_within_days`, `q`, sort `expected_return` / `checked_out_at`, keyset cursors, `include_total`), `GET /v1/loans/{id}`, `GET /v1/loans/overdue` (all open asset check-outs past due, loaner or not, with the holder), `GET /v1/loaners/dashboard` (per pool: members, available, out, overdue, due today, due soon, plus totals and the latest 20 check-outs and returns). The pool resource itself carries the live counts. All counts are computed per request; "today" is the UTC date.
  - **Contract.** Tag Loaners, 18 operations (the pool CRUD, five member operations, `checkoutLoaner`, `quickCheckoutLoaners`, `listLoans`, `getLoan`, `extendLoan`, `listOverdueCheckouts`, `returnLoans`, `getLoanerDashboard`); schemas `LoanerPool` (new members above), `Loan`, `PersonBrief`, `QuickLoanRequest/Result`, `LoanReturnRequest/Result`, `LoanExtendRequest`, `LoanerDashboard`; `OverdueCheckout` gained `asset_tag`, `asset_name`, `holder_name`, `pool_name`; problem codes `loan-limit-reached` and `loaner-pool-inactive` (and `no-loaner-available`, which the catalogue had only in the contract, now also in the API). Permissions are the existing `loaner:read` (everybody), `loaner:manage` (Asset manager, Administrator) and `loaner:checkout` (also the Technician), no new ones.
- **Rationale.** The plan says "modelled with the existing asset and assignment tables; no new entity". Keeping the loan an assignment means the 50-way race, history, the person's offboarding checklist and the overdue filters already work; the pool only adds who may borrow, how long and how many. Per-item answers are what a scanning screen needs (a bad scan must not roll back the nine good ones).
- **Consequences.** (1) `GET /v1/loans` lists loans from pools only; a regular overdue check-out shows in `GET /v1/loans/overdue` but is not a loan and raises no alert (ED-21). (2) Eligibility is by `person.kind`; "homeroom" and "device number" (the K-12 vocabulary of the backlog) are not modelled: the founder still has to confirm the labels (M2-LOAN-01). (3) Pool membership changes are audited but do not appear in the asset's history (no event type for it).
- **Milestone.** M2 (M2-LOAN-01, the API of M2-LOAN-02 and M2-LOAN-04).

## ED-21. Loan alerts, the tenant day and the custody settings

- **Decision.**
  - **The job.** Queue `loan.alerts`, one job per active tenant per day (singleton-keyed like the digest). It looks at open loans of loaner pools only and emits one outbox event per loan and state: `loan.overdue` (payload ids and counters: assignment, asset, person, pool, `daysOverdue`, `alertDate`) and `loan.due_soon` (`dueOn`). Subscriptions in `notifications/subscriptions.ts` turn them into the existing `loan.overdue` / `loan.due_soon` notification types (in-app, email immediately by default; every user can switch them off or to the digest in their preferences, an administrator can switch a type off or re-address it by role).
  - **Once per loan and state is a database fact.** The job first writes `app.loan_alert` (unique per loan and due date for `due_soon`, per loan and day for `overdue`) and emits the event only when its insert won. Running the job twice a day, a retry and two scheduler replicas cannot notify twice; the notification dedupe key repeats the rule for a redelivered event. **Overdue repeats once per day** while the loan is out (M2-LOAN-03: "once per loan per day with escalating copy"; the text adds a line from 7 and from 14 days). **Due soon** fires once per loan and due date, `loan_reminder_days` before it (default 2, 0 = no reminder), and an extension (new due date) re-arms it.
  - **Recipients.** The borrower when the person has a login account (a person without a login cannot be notified: there is no mail to non-users), and for overdue also the pool's owner (`owner_user_id`) when it has an active one, else every user who holds `loaner:manage`. Due-soon reminders go to the borrower only. A returned loan is never alerted (the subscription re-reads the assignment).
  - **The tenant day is UTC.** There is no tenant time zone setting yet (`user_account.timezone` is a per-user display preference), so "today", "overdue", "due today" and the job's day are all the UTC date, in the lists, the dashboard, the counts and the job. The job takes `today` as a parameter, which is how the tests advance the clock; a tenant time zone would be one setting read in one place.
  - **Custody settings (M2-LIFE-09).** `GET` / `PUT /v1/settings/custody` (tag Custody; read `catalog:read`, write `catalog:manage`, the permission the other settings use: the backlog's `catalog:write` does not exist), stored in `app.tenant.settings.custody`, versioned with the tenant row, `ETag` / `If-Match`, audited (`tenant_settings.custody_updated`). Members: `default_expected_return_days` (null or 1-366) and `loan_reminder_days` (0-30, default 2); PUT replaces both. **The API never applies `default_expected_return_days`**: it is the number the check-out and transfer dialogs pre-fill (today + N days), as the LIFE-09 criteria say; a check-out without `expected_return` stays open-ended. The default of a *loan* is the pool's `default_loan_days`.
- **Rationale.** A scheduler that only "usually" runs once would notify twice after a crash, so the guard is a unique index, not a clock comparison. Alerting only pool loans keeps the existing regular check-outs (which may carry old due dates) from suddenly mailing people every morning.
- **Consequences.** (1) The `loan.alerts` queue is created by the migrate step (catalogue change). (2) Moving the "tenant day" to a time zone later changes `todayUtc()`, the `now() at time zone 'UTC'` in the loan queries and the job parameter, nothing else. (3) The founder may still want the tenant default to feed the pools' default (a pool without its own `default_loan_days`); not built.
- **Milestone.** M2 (M2-LOAN-03, M2-LIFE-09).
- **Amended 2026-12-11 (founder), in 0.6.9: superseded by ED-84.** "The tenant day is UTC" no longer holds: an
  organisation has a time zone (`app.tenant.time_zone`, `Asia/Kolkata` for every organisation that existed before) and
  "today", overdue, due today and the job's day are its days. The job now runs once per organisation and local day,
  from 08:00 there (hourly producer, `app.daily_job_run`); `today` is still a parameter for the tests. Consequence (2)
  above happened as predicted: `todayUtc()` and `now() at time zone 'UTC'` were replaced by the organisation's day.
## ED-22. Asset list sorts with empty values last; linking a person and a login account

- **Decision (sorting, M2-REG-03).**
  - `GET /v1/assets?sort=` accepts `location`, `assignee` and `due`, ascending or descending. **Empty values are listed last in both directions** (an asset with no location, in stock, or with no expected return): for a person scanning a list the empty rows are noise, whichever way they sort. This differs from `name`, `purchase_date` and `warranty_end`, which keep sorting an empty value as the smallest (changing them would reorder lists people already use).
  - **Keyset paging with NULLs.** The platform `listPage` cannot page over a nullable column (a NULL cannot be compared with `>`, so it refuses a cursor that holds one). The asset list already has its own keyset (ADR 0005, section 3); a key that can be empty is now **two terms**: a boolean "is empty" flag, always ascending (`false` = has a value, so values come first), followed by the value itself in the direction the client asked for, with a constant filler (`''`, `0001-01-01`) where it is empty. The cursor carries both (text forms, full precision) and the unique `id` tiebreaker follows the client's direction, so rows without a value are ordered by `id` among themselves and every page boundary falls between two distinct tuples. The flag terms (`location.null`, ...) are internal: `?sort=due.null` is a 400. A forged cursor with a non-boolean flag is `invalid-cursor`. The binding hash includes the flag terms, so a cursor of another sort or direction is still refused.
  - **What is compared.** `location`: the full path as the table shows it (`hq > floor 2 > room 4`), lower-cased, built once per statement as ONE jsonb map `{id: path}` over the tenant's small `app.location` table (an uncorrelated aggregate; a per-asset lookup is then a key access whatever join order the planner picks: a first version joined a derived table with a correlated path subquery and, when the planner under-estimated the tenant (an RLS tenant is unknown at plan time), evaluated the path once per ASSET: 450 ms instead of 40). `assignee`: the name of the open custody's target (person display name, location name, or asset tag), lower-cased. `due`: `expected_return` of the open custody. The custody comes from a left join on `assignment_one_open_per_asset_uq` (at most one row per asset, so the join never duplicates or drops an asset). The joins are added to the statement only when the sort needs them; the label-printing selection (`selectAssetIds`) uses the same terms and joins.
  - **Performance under RLS (ADR 0005).** The key expressions use `lower()`, `coalesce` and joins, which no index can serve under RLS (not leakproof) and which cannot be indexed as a derived value in any case, so the sorts look at every live asset of the tenant: the cost is linear in the **tenant's** asset count (like `name`), independent of the page depth. To keep that cost low the statement is **two-phase**: the inner statement carries only the asset id and the sort keys and ends in a top-N heapsort for `limit + 1` rows (its scan of the assets is an **index-only scan of the existing partial indexes** `asset_created_idx` or `asset_location_idx`: the `tenant_id = ...` condition is leakproof and `archived_at IS NULL` is the index predicate, so no heap access), and only the page of ids is joined back to the full rows (an index lookup each). The first version sorted the wide rows (custom data, notes) and took 100-500 ms; the narrow version is 3-8 times faster. The assets checked out to another asset get their tag through a scalar subquery, so the whole asset table is not hash-joined for them. Materialised sort columns with triggers on assignment, person and location were considered and rejected: three more write paths to keep correct for a gain that is not needed at the sizes in the budget; revisit with the `q` search at ~500k assets per tenant. Measured with 50,000 assets in each of two tenants, 125 locations, 40 people, 40% of the assets checked out (about 20,000 open periods), through `app.inject` on the real stack (PgBouncer), 120 samples, in the full e2e suite (a database that holds hundreds of other small tenants, the state in which the planner under-estimates a big one):

    | Request | p50 | p95 | p99 |
    |---|---|---|---|
    | sort=location (first page) | 53.3 ms | 57.9 ms | 60.8 ms |
    | sort=location (page 20 cursor) | 83.6 ms | 88.7 ms | 104.6 ms |
    | sort=-location (first page) | 57.4 ms | 61.9 ms | 67.7 ms |
    | sort=-location (page 20 cursor) | 86.7 ms | 91.4 ms | 93.8 ms |
    | sort=assignee (first page) | 58 ms | 65.5 ms | 68.9 ms |
    | sort=assignee (page 20 cursor) | 66.7 ms | 73.9 ms | 83.9 ms |
    | sort=-assignee (first page) | 59 ms | 65.7 ms | 69.6 ms |
    | sort=-assignee (page 20 cursor) | 65.8 ms | 74.6 ms | 80.1 ms |
    | sort=due (first page) | 43.1 ms | 49.7 ms | 54.4 ms |
    | sort=due (page 20 cursor) | 44.3 ms | 49.7 ms | 51.8 ms |
    | sort=-due (first page) | 46 ms | 51.9 ms | 58.4 ms |
    | sort=-due (page 20 cursor) | 45.1 ms | 49.7 ms | 55.7 ms |
    | sort=due, limit 200 | 49.3 ms | 54.2 ms | 60 ms |
    | sort=-assignee + category filter | 40 ms | 43.4 ms | 47.7 ms |
    | sort=location + assigned=true | 92.8 ms | 101.7 ms | 111.1 ms |
    | (reference) default (limit 50, -created_at) | 15.6 ms | 24.4 ms | 49.2 ms |

    The suite (`test/perf/registry-perf.e2e.test.ts`, "sorts by location, assignee and due date", the last test of the file so that its 45,000 updated rows cannot slow the other measurements) asserts p95 < 500 ms for each, checks the first pages against an independent SQL order, checks that the narrow statement is an index-only scan, and writes the three plans to `test-results/registry-plans-sorts.txt`. A sort of 100,000 assets in one tenant takes about twice as long (linear).
- **Decision (linking, M2-USR-03).**
  - `POST /v1/people/{id}/link-user` (`{user_id}`) and `DELETE /v1/people/{id}/link-user`, permission **`user:manage`** (Administrators), optional `If-Match`, audited as `person.user_linked` / `person.user_unlinked` with an outbox event each. Both answer `200` with the person.
  - **ED-01 and ED-15 say every login has exactly one person** (a trigger makes it), so "link an existing person" cannot simply fill an empty slot. **Linking replaces the system-made placeholder**: the login's current person is archived (never deleted: assignments, history and the audit trail keep pointing at it; `user_id` is cleared first because `(tenant_id, user_id)` is unique) and the login moves to the chosen person, who **keeps every assignment and history entry**; a department the placeholder headed is headed by the linked person. The placeholder is recognised by `created_by IS NULL` (made by the trigger, the backfill, or an unlink), not by a flag: a person that somebody created or linked on purpose is never replaced silently.
  - **Conflicts (409).** `person-already-linked`: the person already has a login (the same pair again is a no-op 200). `login-already-linked`: the login's person was chosen by somebody (unlink it first). `login-person-in-use` (`usage.open_assignments`): the placeholder still holds assets: check them in or transfer them first. 422 `/user_id` for an unknown or archived account; 404 for a person of another tenant (route replay covers it).
  - **Unlinking** detaches the login from the person and **changes nothing else about the person** (assets, history, name, email stay). The login must keep exactly one person (ED-15), so a new placeholder is created from its name and email (the email is left empty while a live person uses it, the case right after the unlink). The person is not archived, the account is not disabled and nobody is signed out. The person's name and email are not synchronised at link time; a later rename of the login account renames the linked person again (ED-15 trigger).
  - `User.person_id` (always `null` until now) is filled by `/v1/users` and `/v1/auth/me`; login responses still carry `null` (no tenant transaction there).
  - **Web.** Person page: "Link to a login" (picker of login accounts, the consequence shown before the button enables) and "Unlink login" (confirmation: the person keeps everything, the login gets a new empty person). Settings -> Users: a Person column, "Link to a person" (only people without a login are offered) and "Unlink person". A refusal of the API is shown in the dialog with its own sentence.
- **Rationale.** Sorting: the cursor never has to compare NULL, and empty-last is what a person expects of a "sort by due date". Linking: the schema (unique `user_id`) and ED-01 already forbid two persons per login; replacing the placeholder is the only reading under which the backlog's "link an existing person to an existing login" is possible without a merge feature, and archiving rather than deleting keeps the history truthful.
- **Consequences.** New problem codes `person-already-linked`, `login-already-linked`, `login-person-in-use` (catalogue and contract). The sort `enum` of the asset list grew by six values. There is no person merge: two real people are never combined. An archived placeholder is visible with `?archived=include`.
- **Milestone.** M2 (backlog M2-REG-03, M2-USR-03).

## ED-23. Undo of a custody action is one guarded inverse operation

- **Decision.**
  - **Server operation, not client-composed inverse calls.** `POST /v1/assets/{id}/undo-custody` with `{assignment_id}` reverses the **last** check-out, check-in or transfer of the asset in one transaction: an inverse action, never a delete. Composing the inverse from the existing endpoints in the browser was rejected: a check-in cannot restore the previous status or location exactly, a check-out after a check-in would carry a different checkout time, the pair of calls is not atomic (a failure between them leaves a half-undone asset) and the guard "nothing changed since" cannot be expressed. The operation uses the action's history payload (`status.from_id`, `location.from`) as its source of truth.
  - **What each undo does.** Check-out: close the opened period (note "Undo of check-out") and restore the previous status. Check-in: open a **new** period for the same holder with the same due date and note (a closed period is never re-opened: `assignment_returned_state`), restore the previous status and, if the check-in moved the asset, its location. Transfer between holders: close the new period, open a new period for the previous holder, restore the location, add a reversing `transfer` row. Transfer out of stock: like a check-out. Every undo writes a `custody_undone` history event (migration 0130; summary "Undid check-out (Ana)"), an `asset.custody_undone` audit row, the outbox event and a new version of the asset. **The original event, assignment, transfer and audit rows are untouched**, so the history shows both.
  - **Guards (all inside the asset row lock).** (1) `If-Match` is **required** and must name the exact ETag the action answered with (`*` is refused with 428): any later change of the asset (edit, move, status, another custody action) is a 412. (2) `assignment_id` must belong to the **newest** history event of the asset, which must be a check-out, check-in or transfer: otherwise 409 `undo-asset-changed`; if that event is already an undo, 409 `undo-not-possible` ("already undone"). (3) The event is at most **five minutes** old, else 409 `undo-expired` (the web offers Undo for 10 seconds; the server window is wider so a slow click or a paused toast still works, and narrower than "forever" so a forgotten tab cannot reverse yesterday's work). (4) The caller needs the permission of the action it reverses (`asset:checkout`, `asset:checkin` or `asset:transfer`; the route's declared permission is `asset:checkout`), else 403. (5) What the inverse needs must still be valid: the previous holder (person active and live, location live, asset live, no cycle) and the previous status, else 409 `undo-not-possible`. Loaner custody is refused (409 `undo-not-possible`): the loaner screens own that flow.
  - **Idempotency.** The operation requires an `Idempotency-Key`: a retry replays the stored answer; a second undo with a new key finds an undo as the newest event and is refused. Concurrent undos serialise on the asset lock.
  - **Edge cases.** Asset edited, moved or touched between the action and the click: 412 / `undo-asset-changed`, the toast says "{tag} changed in the meantime, so this cannot be undone." and nothing changes. Undo of a bulk action: one call per asset (the bulk actions are already a loop of single calls); the toast reports "Undone: 3 assets are back as they were." or "n of m" with the reasons. A check-in that photographed the asset keeps its photos on the closed period. Notifications already sent for the action are not recalled.
  - **Web.** The success toast of the custody dialog (check-out, check-in, transfer; single and bulk, also the successful part of a partly failed bulk) carries the hint "You can undo this for 10 seconds." and an **Undo** action; the toast pauses while hovered or focused (Radix). It is announced politely (`role="status"`), **F8** moves keyboard focus to the notifications region (Radix default, listed in the shortcuts help) where Undo is the first control, and the result is announced by a second toast. History timeline: new event type "Custody undone" in the custody filter.
- **Rationale.** The backlog asks for "the inverse action (never a delete) so the history stays truthful" and "absent when the inverse is no longer valid"; a server operation guarded by the ETag of the action is the only way to make "the asset changed meanwhile" reliable and the undo atomic.
- **Consequences.** New problem codes `undo-expired`, `undo-asset-changed`, `undo-not-possible`; new history event type; the history payloads of check-out, check-in and transfer-from-stock gained `status.from_id` / `to_id` (older events lack them, which is why only recent ones are undoable). Scan-batch mode has its own log and no undo. Undo of an import, a bulk edit or other actions is not offered.
- **Milestone.** M2 (backlog M2-UX-02).

## ED-24. Loaner pools: loan length precedence, mail to borrowers without a login, next available device

- **Decision** (founder, 2026-11-24).
  - **Due date of a loan, in this order.** (1) the request's `expected_return`; (2) the pool's `default_loan_days`; (3) the organisation's `default_expected_return_days` (`GET` / `PUT /v1/settings/custody`); (4) 7 days. The first three are today (UTC) + N days. A derived date is cut to the pool's `max_loan_days`; an explicit date beyond it is still `422 exceeds-max-loan`. `default_loan_days` of a pool is **optional** (nullable, null = inherit; migration 0140 drops the NOT NULL and the default of 7); `max_loan_days >= default_loan_days` is checked only when both are set. The pool carries a read-only `effective_default_loan_days` (what a request without a date gets right now, resolved through 2-4 and cut to the maximum), which is what the loaner desk pre-fills. The tenant default still does **not** apply to an ordinary check-out (ED-21: that stays open-ended, the dialogs pre-fill it); it applies only to loans from a pool without its own default.
  - **Mail to borrowers without a login.** A borrower who has no login account but has an e-mail address gets the due-soon and overdue mails when the pool allows it. The setting is per pool: `email_borrowers_without_login` (boolean, nullable). **null = automatic: every kind of person except students** (employees, contractors, external people; a pupil's or student's address is not written to unless somebody decides so on purpose); **true** = every borrower with an address, students included; **false** = nobody without a login. The rule is by the **borrower's kind**, not by the pool's eligible kinds, so a mixed pool never mails a student by accident. The mail is e-mail only (there is no account for an in-app row), has no link (they cannot sign in) and uses the same text as the in-app notification. A borrower **with** a login keeps the existing path (in-app plus e-mail by their preference) and is never mailed twice. **Overdue is always also reported** to the pool owner, else the users who hold `loaner:manage`, whatever this setting says. The mail respects the notification type's tenant rule (`loan.overdue` / `loan.due_soon` switched off sends nothing) and the ledger of ED-21 (once per loan and state). Implementation: the NOTIFIER port gained `notifyEmail` (mail to addresses that are not users, tenant rule applies, no preference, no in-app row); a subscription may name `emailRecipients` next to `recipients`.
  - **Next available device** (`POST /v1/loaner-pools/{id}/checkout` without `asset_id`): the lendable member that has been **idle the longest**: the earliest `checked_in_at` of its last custody period; a device that was never lent comes first; ties go to the lowest asset tag. Locked with `FOR UPDATE SKIP LOCKED` as before, so concurrent requests still lend different devices. This spreads wear across the cart instead of lending device 1 every time.
  - **No new fields for K-12.** A student ID is the person's `employee_ref` (the scanned badge or student number), a homeroom is the person's department (or a room location), a device or cart number is the asset tag (or a custom field). Documented for admins in `getting-started.md` and `FEATURES.md`; the user guides follow in M2-DOC-01.
- **Rationale.** The founder wants the cart to work with the data schools already have, short default loans that need no setting for every pool, wear spread over the devices, and parents' and pupils' mailboxes left alone unless chosen. A per-borrower-kind default is safer than a per-pool one, and a boolean on the pool keeps the override one click.
- **Consequences.** API: `LoanerPool.default_loan_days` is nullable, new members `effective_default_loan_days` (read-only) and `email_borrowers_without_login`; a pool created without a number no longer stores 7. Clients that showed `default_loan_days` as a number use `effective_default_loan_days`. Migration 0140. Existing pools keep the number they have. The mail needs the person's `email`; people without one are simply not mailed.
- **Milestone.** M2 (M2-LOAN-01, M2-LOAN-03, M2-LIFE-09).

## ED-25. Import data retention: rows and files of finished imports are purged

- **Decision.** (ED-19 open item.)
  - **What is purged.** The scheduled `import.sweep` job (every 5 minutes per tenant, the job that already wakes lost imports) removes the content of an import that is `completed`, `failed` or `cancelled` and finished more than `IMPORT_ROW_RETENTION_DAYS` ago (default **30**, 1-3650): every `import_row` of the job (the cells of the file, the mapped records, the dry-run and commit verdicts, the before-images), the column `profile`, the 50 `samples`, the `value_map` (its keys are values of the file), and the **uploaded file** (the attachment is archived and its object deleted; `file_attachment_id` is cleared).
  - **What stays.** The job: state, filename, counts of both phases, `summary`, `mapping`, `options`, `parse`, `headers`, dates, error text, its audit trail. The records the import wrote are ordinary records and are not touched. The job gets `data_purged_at` (migration 0141, shown in the API) and an audit entry `import.data_purged` with the number of rows deleted. An import that is still open (anything not finished) is never purged.
  - **How.** Up to 5 jobs per run, rows deleted in statements of 10,000, all inside the tenant transaction of the sweep. After a purge `GET /v1/imports/{id}/rows` is empty and `errors.csv` has only its header: the web wizard says so instead of showing an empty table.
  - **Testable clock.** `ImportRunner.sweep` and `purge` take `now` as a parameter (the job passes the real clock); the sweep's six-hour give-up (an import running more than six hours is ended `failed`) and the purge are tested with an injected clock instead of rewriting `updated_at`.
- **Rationale.** The rows hold personal data of whatever was imported (people, e-mail addresses, serial numbers). Keeping them as long as the job was ED-19's stated gap. Thirty days is long enough to fix a file and re-run or to download the error report, short enough to be defensible; it is one environment variable.
- **Consequences.** A failed row can no longer be inspected after the period: download the error report first. The before-images stored for a v1.1 import rollback are purged too, so a rollback is only possible inside the retention period (to be revisited when rollback is built). Increase the variable if auditors need longer.
- **Milestone.** M2 (M2-IMP).

## ED-26. Location scoping of role assignments (M2-LOC-03)

- **Decision.** A role assignment with `scope_type = location` and `location_id` limits its holder, for the permissions of that role, to the location and its whole subtree (`location.ancestor_ids`, ED-07). Org-wide assignments behave exactly as before.
  - **Per permission.** The auth guard computes the scope of a request from the grants that give the route's permission. If any of them is org-wide (`tenant`, or `company` until company scoping ships), the request is not limited; otherwise it is limited to the union of the location subtrees of those grants. A Technician at School A who is also an org-wide Viewer reads everywhere but checks out only at School A. Self-service routes use the principal as a whole. Where a route also needs a second permission for the records it touches (an export of assets needs `asset:read`, an import of people `person:manage`, each search type its read permission, the check-in half of a forced repair `asset:checkin`, an undo the permission of the action undone), the scope is narrowed to the intersection of both scopes, so a role bundle never widens what its holder can read or change.
  - **Granting.** Nobody grants a permission wider than they hold it: assigning a role org-wide needs each of its permissions org-wide; assigning it at a location needs each of them org-wide or in a subtree that contains that location (`403` otherwise). This also stops a user widening their own scope.
  - **Org-only permissions.** A location-scoped assignment never grants `user:read`, `user:manage`, `role:read`, `apikey:manage`, `audit:read`, `catalog:manage`, `department:manage` or `notification:manage`, not even through `*`: they act on tenant-wide records that a subtree cannot bound. A scoped Administrator is therefore a location administrator. `GET /v1/auth/me` lists the effective permissions without them, and their routes answer `403` (a route is not a secret).
  - **What is inside a scope.** Assets, accessories and consumables by their `location_id`; people by their home location; loaner pools by `home_location_id`; loans, custody records, repairs and attachments through their asset (or accessory, consumable, person, location); the locations of the subtree themselves (not their ancestors). The tenant-wide catalogue (categories, manufacturers, models, status labels, vendors, custom fields, departments, companies, label and import templates, settings) stays readable by everybody with the read permission.
  - **No location means outside every scope.** An asset, person, stock item or pool without a location is invisible to scoped principals. Writes by a scoped principal must keep the record inside the scope: creating it without a location, setting the location to none, or creating a top-level location is `422` with code `required` (`/location_id`, `/home_location_id`, `/parent_id`).
  - **Out of scope looks like not found.** A path id outside the scope is `404`, with the same body as a missing id. Lists, counts, search and scan resolve leave the record out. A request that names an out-of-scope record as a target is refused exactly as for an unknown id (`422` `not-found` at the field). This covers check-out, transfer and check-in to a person, location or asset outside the scope; moving an asset, a location or a person's home out of the scope; repair performers; pool members and borrowers (also a borrower found by email or badge); label batches; attachments; the default location and the value mapping (by id) of an import; the id references a saved view's filters are checked against (the view warns `not-found`, as for an unknown id). The one unavoidable signal is uniqueness: an asset tag, serial or person email that is taken outside the scope is still a duplicate (`409` / `422`), because uniqueness is tenant-wide. It says that a value is used, not where or by what.
  - **Bulk actions with mixed rows.** Each row is checked on its own, as before (one savepoint per item): rows outside the scope fail as `404` in the per-item results, the others succeed.
  - **Loan returns** put a device back at its pool's home only when that place is inside the caller's scope; otherwise it stays where it is.
  - **Exports and imports.** The scope of the requester at request time is stored on the job (`export_job` and `import_job` `location_scoped` + `location_scope`, migration 0150), and the worker applies exactly that scope. A CSV never holds a row the requester could not list. An import matches existing records inside the scope only, resolves location paths from the scope roots down and people inside the scope, and refuses targets outside it. The exports, imports and label batches of a scoped principal are its own only, because they carry the content of whatever they touched. Department imports and the "create missing" of catalogue references need org-only permissions and are refused.
  - **Dashboard and counts.** Totals (`include_total`), location roll-ups, department counts, pool counts and the loaner dashboard count inside the scope only, so a scoped user's numbers are smaller than an administrator's.
  - **The holder of an in-scope asset (accepted, founder 2026-11-25).** An asset inside the scope shows who or what holds it even when the holder is outside the scope: the holder's id and name in `current_assignment`, in the asset's history and custody list, and in the assets CSV export. The holder's own record stays `404` (`GET /v1/people/{id}` and its sub-resources), and the holder is absent from the people list and search. Filtering the in-scope assets by that holder (`GET /v1/assets?assigned_person_id=<id>`) returns the in-scope assets the person holds, consistent with what each asset shows; it never returns their assets outside the scope.
  - **History.** The timeline of an asset inside the scope is shown whole; it may name a place or a holder outside the scope (as text). A person's timeline and custody list show only the items inside the caller's scope.
  - **Location filters.** A location filter selects inside the scope: `location_id=<id>` with sub-locations returns the in-scope part of that subtree. A location outside the scope that is not above it returns nothing, like an unknown location. An ancestor of a scope root (which the principal sees by name in `/auth/me`) returns the in-scope locations below it.
  - **`GET /v1/auth/me`.** `location_scope.locations[].path` names the ancestors above each scope root (for example "District / School A"): the principal is told where its subtree sits, by name only. The ancestors themselves stay `404`.
  - **Scan resolve.** `allowed_actions` lists an action only when the permission it needs reaches the asset (that permission's scope contains the asset's location), not merely when the principal holds the permission somewhere.
  - **Saved views** store filters only. A shared view applied by a scoped user returns scoped results (see Location filters).
  - **Notification recipients.** A user whose scope (as a whole) does not contain the location of the subject (asset, accessory, consumable) is not told, except the holder the event is about (their own check-out or loan). Personal notices (export, import, label batch, infected upload) go to the requester as before. Webhooks stay tenant-level (architecture item 14).
  - **Enforcement: an application-layer predicate, not RLS.** The guard puts the scope on the request context, and every `withTenantTx` of the request inherits it. A job acting for a user sets it explicitly; a nested call or a second permission narrows the scope to the intersection (computed from `ancestor_ids`), never widens it. The repository layer applies `location_id IN (SELECT id FROM app.location WHERE ancestor_ids && <roots>)`, or the same as `IN (<ids>)` through Prisma, on every scoped read and write path: the asset load, lock, list, count and selection helpers, the loads of locations, people, stock, pools, loans, repairs and attachments, and the target lookups. Row-level security stays tenant-only (ED-07, architecture A1).
- **Rationale.** Scoping in RLS would need a second per-request setting and policies that join `location` on every table. The array operators such a policy needs (`&&`, `@>`) are not leakproof, so under RLS they cannot drive an index (ADR 0005): every scoped query would scan the tenant, and tenant isolation, the property that must never fail, would get a more complex policy. In the application layer the subtree is resolved against the tenant's small location table, and the hot tables are filtered with plain uuid equality (`IN`), which is leakproof and uses the existing `(tenant_id, location_id)` btree indexes. No materialised path or `ltree` key is needed, so ED-07 stands. The price of the application-layer choice is that a forgotten predicate leaks inside a tenant. The scoped route replay (`apps/api/test/isolation/scope-replay.e2e.test.ts`) covers that: it replays every route as a location administrator against another site's records, fails on any response that contains their markers or any write to them, and fails when a new route has no scoped case. 404 rather than 403, because a 403 confirms that the id exists.
- **Consequences.** Migration 0150 (the job scope columns). `Me.location_scope` (null for org-wide principals) drives the web "Scoped to" indicator, and the users screen sets the scope per assignment. Company scoping is still not enforced (accepted, behaves like `tenant`). Not filtered, by design: the tenant-wide catalogue, and the place names in an in-scope asset's own history.
- **Milestone.** M2 (M2-LOC-03; closes the scoping criterion of M2-LIFE-06).

## ED-27. Adding and removing one role assignment (M2-USR-04)

- **Decision.** A user's role assignments are added and removed one at a time, besides `PATCH /v1/users/{id}`, which still replaces the whole set.
  - **API.** `POST /v1/users/{id}/role-assignments` (body: one `RoleAssignment`, `201` with the updated `User`) and `DELETE /v1/users/{id}/role-assignments/{assignment_id}` (`200` with the updated `User`). Both need `user:manage` and `If-Match` (the user's ETag; `428` without, `412` when stale) and answer with the new `ETag`. A missing or archived user and an assignment that is not the user's are `404`. The problem pointers of the add are relative to the one assignment (`/role_id`, `/location_id`, `/scope_type`), not to a list.
  - **The ED-26 rules hold, through the same code as `PATCH`.** Nobody grants a role with permissions they lack, nor wider than they hold them (`403`; a user manager who is a Technician at one site only cannot add Technician org-wide or at another site, nor to themselves). A location-scoped assignment never gives the org-only permissions, even for an Administrator role (the add is accepted; the holder simply does not get them). A user cannot be changed by someone holding fewer permissions than the user already has (`403`). A location-scoped Administrator cannot reach the routes at all (`403`: `user:manage` is org-only).
  - **Sessions and audit.** An add and a remove revoke every session of the target user, like a role change today; when you edit yourself your current session stays. Each writes one audit entry in the same transaction: `user.role_assigned` / `user.role_removed`, `before` and `after` the role ids, and `meta` with the assignment id, role, scope type, company or location and `sessions_revoked`.
  - **Guards (`409 conflict`, nothing changes).** (1) **The only assignment of a user cannot be removed.** It is refused, not treated as a disable: a login without a role has no meaning, `PATCH` and create already require at least one, and disabling or archiving are explicit actions with their own guards and effects (they also free or keep the address and end invitations). The message says to add another first or to disable or archive the user, and the web shows the button disabled with that reason. (2) **The last active administrator.** Removing the assignment that makes the last active user an administrator (org-wide, every permission) is refused. The product has one top role, "Administrator" (`tenant_admin`); the Owner of a tenant is an Administrator, so this one guard is the last-Owner guard. (3) **Your own last administrator access.** Removing your own assignment that gives you `user:manage` for the whole organisation, when no other assignment of yours does, is refused even if other administrators exist (another administrator can do it for you). (4) The same role with the same scope twice, and more than 20 assignments per user (the limit of `PATCH`).
  - **Web.** The access dialog of Settings > Users lists the assignments, each with a Remove action (a confirmation that names the access and says the user is signed out of every device; disabled with a reason when it is the only one) and an "Add access" action (role plus whole organisation or limited to a location). A refusal is shown in the dialog that asked. The role select of the table still changes the first assignment's role through `PATCH`.
  - **Pending logins on the Users tab.** A login whose invitation is not accepted yet is listed on the Users tab with a "Pending" badge (it stays on the Pending invitations tab too). Its actions: rename, access (add and remove assignments), link to a person, resend and revoke the invitation. Not offered, because they need a sign-in: signed-in devices, two-step reset, deactivate and reactivate. **A pending login can be linked to a person** (decided, founder 2026-11-25): the API already allowed it (`link-user` checks only that the account exists and is not archived), every login has its placeholder person from creation (ED-15), which the link replaces exactly as for an active login, and the invited person then signs in as the person that holds the assets. An invitation whose email matches an existing person still links automatically at creation (ED-22, unchanged). Changing the access of a pending login changes what it gets at first sign-in; the invitation mail keeps naming the role it was sent with, and the last-administrator guards apply to active administrators only.
  - **Login picker.** "Link to a login" (person page) shows under each account's name its email, its role names and "pending invitation" for a pending one, so accounts with the same name are told apart; the search matches the name and the email (the API's `q` of `GET /v1/users` and the people search key already did; the second line is new).
- **Rationale.** Replacing the whole set from a stale copy can drop a grant that someone else added in between; one assignment per call, with the user's ETag, makes each change explicit, small and auditable (who gave or took which role, where). The two operations reuse the ED-26 checks instead of a second implementation, so the escalation rules cannot drift between them.
- **Consequences.** Two operations in the contract (`addUserRoleAssignment`, `removeUserRoleAssignment`), no new problem code and no migration. Route replay, scoped replay, route rules and the role matrix cover the routes. The web mocks mirror them, including the problem details.
- **Milestone.** M2 (M2-USR-04; the known gap of 0.2.6).

## ED-28. Isolation guarantees the database states itself (M2-SEC-01)

- **Decision.**
  - **The attachment owner is checked by the database.** `app.attachment.entity_id` is polymorphic (asset, model, accessory, consumable, location, person, repair, assignment, import), so no foreign key can keep it inside the tenant. Until now only the API checked it (`422 not-found`). Migration 0170 adds the trigger `attachment_owner_guard` (BEFORE INSERT and UPDATE OF `tenant_id`, `entity_type`, `entity_id`): the owner must exist as `(tenant_id, id)` in the table that `entity_type` names, otherwise the write fails with `foreign_key_violation` (23503), exactly like a composite foreign key. The function is not SECURITY DEFINER (lint rule 5), so under RLS it sees what the writer may see, and it compares tenant ids, so it also binds the owner role and a BYPASSRLS superuser.
  - **Composite keys pair `tenant_id` with `tenant_id`.** Schema lint rule 8 required `tenant_id` somewhere among the referencing and the referenced columns; a key such as `(tenant_id, parent_id) references parent (id, tenant_id)` passed. The rule now requires the two `tenant_id` columns at the same position (0170). Every existing key already complied.
  - **Partition DDL yields** (the one description of the design; ED-29 refers here). Creating (or dropping) an `asset_history` partition clones (drops) its foreign keys and so takes ACCESS EXCLUSIVE on the parent and SHARE ROW EXCLUSIVE on `app.asset` and `app.assignment`, one after the other, while a custody transaction takes the same locks in the opposite order (it updates `app.asset`, then inserts into `asset_history`): a lock cycle, in which the deadlock detector cancelled whichever process checked first, sometimes the check-in (a 500; the intermittent failure of AUDIT B.13 / B.22 / B.24). Two layers make the DDL always the side that gives way. (1) **In the database** (migration 0180, found by the ED-29 verification): `app.ensure_partitions` first works out whether anything is missing (an idempotent call takes no lock at all), then takes every lock it will need in one go and with `NOWAIT` (the tables the partitioned parents reference, then the parents and their default partitions), so it never waits while holding a lock and cannot be part of a cycle; a lock that is taken makes it fail at once with 55P03 `lock_not_available`, having done nothing. (2) **In `ensurePartitions`** (`apps/api/src/db/maintenance.ts`, ED-28): the call runs in its own transaction with `lock_timeout = 200ms`, far below `deadlock_timeout` (1 s), which bounds any lock wait the function still meets (the CREATE / DROP of a partition itself, or a caller that runs DDL without the function); any 55P03 (from `NOWAIT` or from the timeout) and any 40P01 rolls the transaction back and is retried, up to 10 attempts with a growing pause (250 ms x attempt plus jitter), so a busy writer delays the rotation and never the reverse. The test fixture that drops far-future partitions uses the same timeout-and-retry. Regression tests (`schema-lint.e2e.test.ts`): a writer that holds `app.asset` and then needs `asset_history` and `audit_log` within a 400 ms `lock_timeout` while the rotation starts, and the rotation still creates its 6 partitions afterwards.
  - **The harness discovers what it checks from the catalogue.** The route replay fails for a route without a replay case (unchanged), and now also probes every tenant table (B sees none of A's rows, A sees all of its own) and every foreign key between tenant tables (a row re-pointed at a record that exists only in another tenant is refused with 23503; a control proves that an unenforced key is reported). The e2e suite's in-memory job queue applies the same payload lint as the pg-boss adapter, and one test runs the real producer of every catalogued queue. Object-key columns (`storage_key`, `thumb_key`, ...) are found by name and must carry the tenant-prefix CHECK.
- **Rationale.** Tenant isolation must not depend on every code path remembering a check: a support script, a future importer or a bug in a service writes rows too. Where a foreign key is possible the schema already says it; the trigger says the same for the one polymorphic reference that carries tenant data. The deadlock was a real production risk (the monthly partition rotation against custody writes), seen first as the intermittent e2e failure of B.13 and B.22.
- **Consequences.** Migration 0170. Writing an attachment row now costs one primary-key probe. Writes that set `entity_id` to a record created in the same transaction keep working (the custody re-pointing at a new assignment). Other polymorphic references (`audit_log.entity_id`, `notification` subjects, `outbox_event.aggregate_id`) are written by the server only and carry ids, not access; they stay unchecked.
- **Milestone.** M2 (M2-SEC-01).

## ED-29. Google Admin import: org unit to department, disabled devices retired; the dry run rehearses what it creates; small desk and label fixes

- **Decision** (founder, 2026-11-25; found while writing the user guides).
  - **Org unit path -> department** (ED-17), not location. The `google_admin_chromeos` preset maps `Org unit path` to `department` and no longer creates locations (no top-level "Students", "Staff" or "Retired" locations). When the file is analysed the preset fills the **value map** of the department column with one entry per org unit (at most 200 distinct units; more fall back to the ordinary name match): `/Students/Grade 5` becomes the department **"Students / Grade 5"** (the path's parts joined by " / ", so two units with the same last part never merge); an existing live department of exactly that name is used, else the one department named like the last part ("Grade 5"), else the entry asks the import to create it; the root unit `/` is skipped. The person running the import sees and can change every entry in the value-mapping step (map to an existing department, rename, skip). Creating departments follows the normal reference rules: the preset's `references.department` is `create`, so the dry run and the commit need `department:manage` (ED-19), and a location-scoped principal cannot use it (ED-26). A location column can still be mapped by hand, with the usual create-or-must-exist policy.
  - **Disabled and deprovisioned devices are Retired.** The preset's status hints map `DISABLED` and `DEPROVISIONED` (and `RETIRED`) to the tenant's label of the `archived` type, preferring one named "Retired" (every tenant is provisioned with "Retired", `archived`); before, `DISABLED` went to the first `undeployable` label, "In repair", with no repair record. `ACTIVE` and `PROVISIONED` stay on the default deployable label.
  - **The dry run rehearses the references it would create.** Until now a row that needed a new category, model, location, department or person skipped the facade / service checks and said so on every row ("the rest of the checks run when it is committed"), so a first import showed that sentence on every row and could still fail at commit. Now the asset, person and department handlers run each dry-run batch inside a savepoint that is always rolled back (`rehearse` in `importer/handlers/shared.ts`): a commit-mode resolver really creates the missing references through their services, then every row is checked by `AssetsFacade.createInTx(dryRun)` or the service probe against the real ids, exactly as the commit will (required custom fields, location scope, permissions and name rules of the references, email and employee-number rules of people...). Each row runs in its own savepoint inside the rehearsal, so a row that breaks the transaction costs only itself. The created records are still announced as `will-create` (and summarised in `summary.will_create`); nothing survives the batch (registry, audit and outbox counts are equal before and after, tested). Cost: the references are created once per batch, then every row gets the full check; measured 3,000 rows in 7.2 s (projected 4 minutes per 100,000 rows, the budget is 10).
  - **What stays commit-only, said once.** Location imports are not rehearsed (their references are rows of the same file: a parent created on the way is adopted by its own row at commit, which a rehearsal would report as already existing), so a location below a parent the same import creates still gets the row warning `validated-at-commit`; the dry run counts those rows in `summary.validated_at_commit`, and the web review states it once above the rows instead of on each row. The review also says, once, what no dry run can know: a tag or serial taken, or a record edited, by someone else between the dry run and the commit (`changed-since-dry-run`, `duplicate`).
  - **Loaner desk.** A "Lend next available device" action lends, to the chosen borrower with the due date shown, the device the API picks (`POST /v1/loaner-pools/{id}/checkout` without `asset_id`, ED-24: idle the longest, never lent first, ties by the lowest tag) and shows that tag large in the feedback panel. A scanned or typed device whose status is neither deployable nor deployed (In repair, Broken, Retired, Lost...) is refused at once with its status named ("CB-0007 is In repair and cannot be lent"), instead of joining the list and failing at Lend; a device that is out keeps the "already out, return it instead" path.
  - **Labels.** The dashboard tile counts every overdue check-out (loans included) and opens the asset list with "Overdue only", so it is labelled "Overdue check-outs" and its card says what it counts; the loaner overview counts loans from pools only and says "Overdue loans". The hint of the organisation's "Return date offered at check-out" says that an empty value offers no date at check-out and that pools without their own length then lend for 7 days (ED-24).
- **Rationale.** A Chromebook's org unit says who it belongs to (a grade, the staff, the library), which is what a department is; turning it into locations created a second, wrong location tree. A disabled device is out of service, and "In repair" without a repair record misled the repair list and the loaner desk. A dry run that skips its checks for every row of a first import is the dry run people need most and trust least; rehearsing inside a rolled-back savepoint keeps "a dry run changes nothing" and uses the real validators.
- **Consequences.** The preset's departments use " / " names; a school that prefers "Grade 5" maps it in the value step or names its departments first. Re-importing an earlier Google file that created locations does not move the assets out of those locations (the location column is no longer mapped). `summary.validated_at_commit` is a new member of the dry-run summary (free-form object in the contract; documented). No new endpoint or problem code; the contract text of `checkoutLoaner`, the dry run and the preset changed. Migration 0180 (found by the verification of this change): `app.ensure_partitions` takes every lock it needs up front with NOWAIT, so the partition rotation can no longer deadlock with a custody write (the cause of the intermittent 500 on check-in that AUDIT B.13 / B.22 recorded as a flake); it works together with the `lock_timeout` and retry of `ensurePartitions`, and the combined design is described once, under "Partition DDL yields" in ED-28.
- **Milestone.** M2 (M2-IMP-04, M2-IMP-06, M2-LOAN-02, M2-LOAN-04, M2-DOC-01 follow-ups).

## ED-30. Opening the development stack from another device: the session cookie without `Secure` (dev only)

- **Decision** (founder request, 2026-11-25).
  - **Setting.** `SESSION_COOKIE_SECURE` (boolean, default `true`). `true`: `__Host-at_session=...; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age` (unchanged). `false`: `at_session=...; Path=/; HttpOnly; SameSite=Lax; Max-Age` (no `Secure`). The name changes with the flag because a `__Host-` cookie is only accepted with `Secure`.
  - **Reading.** Only the cookie name of the active mode is read; the other one is ignored (a leftover cookie of the other mode does nothing, the user signs in again). Everything else is unchanged: server-side sessions hashed at rest, the CSRF token header, rotation, expiry, revocation, the session binding.
  - **Production refuses it.** `loadConfig` fails at start-up when `SESSION_COOKIE_SECURE=false` and `NODE_ENV=production` (every role). In any other environment the API role logs one warning at start-up when it is off.
  - **Compose and web.** `docker-compose.yml` passes `SESSION_COOKIE_SECURE` (default `true`), `WEB_BASE_URL` (default `http://localhost:3001`, so mailed links can point at the LAN address) and `S3_PUBLIC_ENDPOINT` (default unchanged) from `.env` to the api, worker and scheduler. `next.config.ts` reads `DEV_ALLOWED_ORIGINS` (comma list) into `allowedDevOrigins` in the dev-server phase only; the static export does not see it.
- **Rationale.** A browser stores a `Secure` cookie received over plain HTTP only from a secure context, which `localhost` is and `http://192.168.x.y` is not. On a LAN address the sign-in succeeded and the cookie was silently dropped, so the portal could not be opened from a second machine in local development. Options: HTTPS with a local certificate (correct, and the documented alternative, but a proxy and a trusted certificate on every device for a dev convenience), or a dev-only switch. The switch is a configuration flag with a hard production guard, not a code path that can be reached by a request, and it does not weaken the default.
- **Consequences.** With the flag off the cookie can be sent over, and read from, plain HTTP on the network: anyone on the same network can sniff it and the `__Host-` protection against a sibling subdomain setting the cookie is gone. That is accepted for a trusted development LAN with demo data and is the reason for the production refusal and the start-up warning. No contract change (the cookie name appears in `openapi.yaml` for the default mode, which stays the documented one) and no migration. Tests: unit (config validation, cookie strings and reading in both modes) and an API e2e file for the `at_session` flow. Threat model T-AUTH-4 and T-SH-2 note the dev-only mode.
- **Milestone.** M2 (developer experience; no feature).

## ED-31. The import test corpus: the documented behaviour of each messy file, and one message fixed

- **Decision** (M2-IMP-09, first criterion).
  - **The corpus.** Seventeen small files in `apps/api/test/importer/fixtures/corpus/`, written by `apps/api/test/importer/corpus.ts` and checked in byte for byte (`.gitattributes`: the directory is `-text`, `*.xlsx` binary; the e2e test fails when a checked-in file differs from what the builder writes). `corpus.e2e.test.ts` sends each through the real pipeline (attachment upload and content sniffing, analysis, the suggested mapping, dry run, commit) and pins the parsed values or the row error. The 100,000-row file is generated at test time by `messyAssetCsv(rows)` (deterministic) in `apps/api/test/perf/import-corpus-scale.e2e.test.ts`: 2,000 rows in every e2e run, 100,000 in the nightly perf job (`PERF=1`).
  - **What the files do (the behaviour the corpus pins; unchanged unless said).** UTF-8 with a BOM, UTF-16 LE with a BOM (tab-delimited, as Excel's "Unicode text" writes it) and Windows-1252 without a BOM (the euro sign, smart quotes) decode to the right characters, and a BOM never ends up in the first header. CRLF, LF and a lone CR end records; a quoted cell keeps its line breaks as `\n`; row line numbers count the physical lines. Semicolon files with `1.234,56` and `31.12.2025` / `31/12/2025` parse; a date column with one day above 12 makes the whole column day-first (`date_format: dmy` written into the mapping), so `01.02.2025` is 1 February. Under `number_format: auto` a lone `12,500` is twelve thousand five hundred, as the contract says; `number_format: comma` reads it as 12.5 (the importer does not guess a file-wide decimal comma). Title, blank and merged group rows above the header are passed over while they fill fewer than half the columns (in CSV and in XLSX with `mergeCells`); otherwise `parse.header_line` names the header. Trailing empty columns become unmapped `Column E`...; empty and whitespace-only rows are not data rows. Header case and spacing do not change the suggested mapping. Duplicate serials and tags inside the file (case and padding ignored) are skipped with `duplicate-in-file` and the row they repeat; matches with existing assets follow `on_match` (skip, update, or a row error that says so). A blank category is a row error on `category`; a row with only a category is a valid asset whose tag is numbered, as `POST /v1/assets` would. A cell above the reader cap (32,000 characters) or an unclosed quote fails the file with the line and the reason. XLSX: styled serial dates (built-in and custom formats) become ISO dates, numbers and dates stored as text parse like typed ones, formulas give their cached value, an error cell (`#DIV/0!`) is a row error that quotes it, a date typed as a General number is a `date` row error, the first visible sheet is read (a hidden one, or another, by `parse.sheet`). Formula-looking cells (`=`, `+`, `-`, `@`, a leading tab) are imported as the text they are (an export's apostrophe guard is removed, ED-19); the error report and the asset export put the apostrophe back on every such cell, headers included.
  - **Changed: the length message.** A cell longer than its field (serial and name 200, tag 64, notes 10,000; people, locations and departments by their own schemas) was reported with the schema library's sentence "Too big: expected string to have <=200 characters". It now reads **"Too long: at most 200 characters."** (and "Too short: at least N characters." for a minimum above one). Field and code (`too_big`, `too_small`) are unchanged.
  - **Not changed, logged: Unicode text files named `.txt`.** The importer reads UTF-16 tab-delimited text, but the attachment allow-list (ADR 0006) and the wizard's file picker take `.csv` and `.xlsx` only, so Excel's "Unicode text" file is refused at upload (`415 unsupported-media-type`, "The file name extension "txt" does not match text/csv") until it is renamed to `.csv`. Accepting `.txt` / `.tsv` for import files touches the upload allow-list, the web picker and the guides: story **M2-IMP-10**.
- **Rationale.** The importer's claims (ADR 0010 section 2, M2-IMP-02/03) were tested on unit-level samples and two synthetic files; a corpus that runs the full pipeline is the check that the claims hold together (sniffing, decoding, header detection, mapping, the facade's validation, the error report and the export). Most cases already behaved as documented; the one message that did not read like the rest was fixed in the shared helper of all four entity handlers.
- **Consequences.** A new fixture is added in `corpus.ts`, written with `node apps/api/test/importer/corpus.ts apps/api/test/importer/fixtures/corpus` and given its case in the test. No contract change (row messages are free text), no migration. The real-file trial with the founder's files (second criterion of M2-IMP-09, F-09) is still open.
- **Milestone.** M2 (M2-IMP-09).

## ED-32. Lost, found and dispose on screen; a status set by hand; the Organisation page

- **Decision** (v0.2.8, the M2 close-out before the founder walk-through).
  - **The actions.** The asset page offers **Mark as lost or stolen** (any asset that is not lost or archived, checked out or
    not: `POST /v1/assets/{id}/mark-lost` closes the open check-out and the dialog says so), **Mark as found** (lost assets:
    a ready status and "Where is it now?", `mark-found` with `location_id` only when it changed) and **Dispose** (reason,
    date, note; `dispose` archives). Dispose is offered on a checked-out asset too: the dialog warns, and the API's
    `409 asset-already-checked-out` is shown in it, so the person learns why instead of missing the button. The `409` for
    accessory units still checked out to the asset (`usage.accessory_assignments`, `usage.units`) gets its own sentence.
  - **A lost or retired status set by hand stays allowed.** `PATCH /v1/assets/{id}` and `bulk-update` keep accepting any
    live status label (API semantics unchanged): a lost-type label set that way does not close the check-out and an
    archived-type one does not archive. The asset form and the bulk edit say so when such a label is picked and point at
    the action (the form offers it in place, like the "no repair logged" notice); saving is not blocked. Refusing those
    labels in `PATCH` (or making `PATCH` run the action) would change the contract and the importer's status mapping
    (the Google Admin import retires disabled devices by status, ED-29), so it is left for a later story if the founder
    asks for it.
  - **Bulk.** There is no bulk endpoint for the three actions. Bulk **Dispose** loops over the selected assets, one
    request each with its own retry key, after leaving checked-out ones out (a toast says how many); the outcome uses
    the results dialog of the other bulk actions. Lost and found stay single-asset actions (rare, and each needs its own
    note or place). The bulk move uses `POST /v1/assets/bulk-move` from the bulk edit ("Location"); a location-scoped
    user sees only the locations of its scope in the picker and cannot clear the location (ED-26).
  - **Settings > Organisation.** The contract has no endpoint to read or change the organisation's name or currency, so
    the page shows them read-only from `GET /v1/auth/me` (`tenant.name`, `plan`, `base_currency`) and edits what the API
    does expose: the check-out defaults (`/v1/settings/custody`, the same form as on the loaner pools page) and the file
    settings (`/v1/settings/files`: the upload cap in whole MB, never above the plan, and EXIF stripping). The
    placeholder ("Organisation is not built yet") is gone.
- **Rationale.** Every API operation was built and tested in M2 wave 1; the walk-through preparation found that the web
  app had no way to reach them, so the founder's checklist could only test a status change that leaves custody open.
- **Consequences.** Web only: no contract change, no migration, no API change. The "Open PDF" button of the label
  window fetches the sheet into an `application/pdf` blob URL (the stored file is served as an attachment, so a plain
  link downloads it).
- **Milestone.** M2 (M2-LIFE-05, M2-UX-01 preparation).

## ED-33. The login's own automatic person record cannot be unlinked

- **Decision** (v0.2.8, founder report). A person whose `user_id` is set and that has neither `created_by` nor
  `updated_by` is the login account's own automatic record: the one the database trigger made for a new login (ED-15,
  also the 0040 backfill) or the one an unlink leaves the login with (ED-22), untouched since. `created_by` alone is not
  enough: the demo seed makes people without an actor too, and linking such a person to a login (which sets
  `updated_by`) must not turn it into an "automatic record". Timestamps cannot tell them apart either (the trigger's row
  takes the transaction start, the login's `created_at` is set by the client, up to minutes later in the seed). An
  automatic record that an administrator edited counts as chosen and can be unlinked (the old behaviour, rare).
  `POST .../link-user` keeps its 0.2.5 rule (`created_by` null) for the record a link replaces. `DELETE /v1/people/{id}/link-user` refuses it with `409 conflict`: "This is the automatic record
  of the login <email>; there is nothing to unlink. To attach the login to a real person, open that person and use Link
  to a login." Nothing changes and nothing is audited. `Person` gets the read-only `is_login_placeholder` (true for such a
  record), so clients can tell. Linking (`POST .../link-user`) is unchanged: it still replaces that record.
- **Web.** Such a record has the badge **Login's own record** on the person page and in the People list, no
  **Unlink login** button (the sentence above instead) and no **Unlink person** in the Users menu. After a successful unlink
  the message says "<person> keeps their assets and history. The login <email> now has its own empty record."; on the
  person page it offers **Open the new record** (its id comes from `GET /v1/users/{id}`, `person_id`).
- **Rationale.** The founder unlinked a login, opened the new record (same name, "Has a login account"), took it for a
  failed unlink and unlinked again, three times: each unlink of the automatic record made one more empty record with the
  same name. Unlinking the automatic record never achieves anything (the login always keeps exactly one person), so it is
  refused instead of explained.
- **Found while re-shooting guide 7:** with `created_by` alone, the seeded Alice Johansen (no maker recorded) linked to
  a new login was taken for the login's record and lost her Unlink button; hence `updated_by` in the rule.
- **Consequences.** Contract: one read-only Person field and the 409 text of the unlink (generated by `tools/gen.mjs`;
  API.md and the api-client regenerated). No migration. The duplicates already made stay (empty, without a login); an
  administrator archives them. Audit `before`/`after` of person changes do not carry the derived flag.
- **Milestone.** M2 (M2-USR-03 follow-up).

## ED-34. An asset import's unknown person is a row error, as documented

- **Decision** (v0.2.9, walk-through BUG-4). An `Assigned to` value that resolves to no person (and has no value-map
  entry) makes the row an **error** (`field: assigned_to`, `code: not-found`, "No person named ... Create it first, map
  the value to an existing person, or allow creating missing people.") in the dry run and at commit, when the import
  checks assets out (`options.assign`, the default). With `assign: false` the column is not used for a hand-over, so the
  miss stays a warning and the asset is imported without an assignee. "Create it" (the `person` reference policy
  `create`, or a value-map entry) still creates the person; "Leave it empty" (`skip`) imports the row unassigned.
- **Which side was wrong.** The documented rule is "error": ED-18 makes `must_exist` the default policy for people;
  guide 1 ("Not found: its rows will be errors" for people), guide 2 ("a user it does not know makes that row an error")
  and the value step ("When a person matches nothing: Report an error", "Not found: its rows will be errors") all say
  so; and ED-29's rehearsal exists so that the dry run says what the commit does. Only the asset handler turned the miss
  into a warning ("a missing person never blocks the asset"), so the code was changed, not the documents. Guide 2 now
  also names the two ways out (**Leave it empty**, **Create it**).
- **Consequences.** A Google Admin file whose users are not in People shows those rows under Errors until the people
  are imported or the values are decided. No contract change (row messages are free text). The e2e test that pinned the
  warning now pins the error, the `assign: false` warning and the `create` policy.
- **Milestone.** M2 (M2-IMP-04, M2-UX-01 follow-up).

## ED-35. "Tag, else serial number": a new tag with a serial another live asset has is a row error

- **Decision** (founder, 2026-11-26: "error the row"; walk-through BUG-6). With `match_on: auto` a row is matched by its
  tag, and by its serial number only when it has no tag (unchanged). A row whose tag matches no asset and whose serial
  number a live (not archived) asset already has is now a row **error** in the dry run and again at commit:
  `field: serial`, `code: serial-taken`, "Serial number X40100037 is already used by OFF-0001." Before, such a row
  silently created a second asset with that serial (59 assets in the walk-through's `3-office-assets.xlsx`).
- **In-file repeats keep their rule.** A serial repeated inside the file is the duplicate-in-file case of the later row
  (`dup_of`: skipped, applied on top, or an error by `on_match`), never `serial-taken`, also when the earlier row's asset
  was created by an earlier batch of the same commit. The modes `asset_tag`, `serial` and `external_id` are unchanged.
- **Where.** `AssetHandler.match` (`apps/api/src/importer/handlers/asset.ts`), used by the dry run and the commit, so a
  serial taken by someone between the dry run and the commit is caught too. The registry still allows equal serials on
  assets made by hand (`POST /v1/assets`): this is an import rule, not a database constraint.
- **Words.** The wizard's **Duplicates and settings** says it under **Recognise existing assets by** while "Tag, else
  serial number" is chosen; the Assets template's notes ("Good to know"), guide 1 and the corpus (`duplicates.csv`)
  say and test it. The web catalogue of row codes has `serial-taken`.
- **Milestone.** M2 (M2-IMP-04).

## ED-36. A "TOTAL ITEMS: 120" footer is a skipped summary row

- **Decision** (walk-through, step 28 file 2; the preferred option). A data row whose only non-empty cell starts with
  `total`, `totals`, `subtotal` / `sub-total`, `grand total`, `sum` or `count` (any case), contains a digit and is at most
  120 characters long is planned `skip` by the dry run of every entity type, with the warning `summary-row` "A summary
  line ("TOTAL ITEMS: 120"), not data; skipped." It gets no de-duplication keys, and the commit marks it skipped.
  Before, it was an error whose reason was whatever field it lacked ("The row has no category").
- **Why skipping is safe.** A real asset row has more than one filled cell (a category at least). A single filled cell
  is matched only when it reads like a total with a number ("Totally new laptop 2", a plain "Total" and `TOTAL-001` next
  to a category are not; unit-tested). Skipping says what the line is and keeps it out of the error report; a clearer
  error message was the fallback and was not needed.
- **Consequences.** `importer/mapper.ts` `summaryRowText`, used by `engine.ts`; mirrored by the web mock. No contract
  change (warning codes are free text).
- **Milestone.** M2 (M2-IMP-09).

## ED-37. The value step and the dry run resolve names by the same rules

- **Decision** (walk-through BUG-5). `GET /v1/imports/{id}/values` resolves each value with the dry run's resolver and
  the job's value map, without creating anything, and returns a new member `issue` (`{ code, message }` or null) when a
  record of that name exists but the rows would still fail:
  - **Models are looked up in the category (and manufacturer) of their rows**, after the value map of those columns, as
    the asset handler does. A model that exists only under another category gives `issue.code: invalid` with the dry
    run's own message ("... already exists in the category "Network equipment", not in this asset's category."); once
    the category is mapped to the model's category, the value matches. A category the import creates is new and
    empty: a model whose name exists under another category is flagged the same way (the dry run refuses it too, found
    by the UI re-run of step 28 with "Network" / "UniFi U6 Pro"); a model name that exists nowhere is created.
  - **A bare location name counts the locations the file itself names.** The resolver gets the location texts of the
    import's column (those with a path separator, after their value-map entries; every prefix of two parts or more). A
    bare name such as "Lab 1" is resolved against the live locations of that name **plus** the paths of the file ending in
    it. One candidate in all is that location (if the file creates it, the bare name means that path, so "Store" and
    "Annex > Store" in one file are one location); two or more are `ambiguous` ("... matches 2 locations, counting "Main
    Building > Lab 1" named in this file; write the full path ..."). The answer and its words are the same on the value
    step, in the dry run's rehearsal and at commit, whatever the order of the rows or batches. Only when the import may
    create locations (policy `create`).
- **Web.** Such a value is shown as **Needs a decision: its rows will be errors** with the reason, counts as open (so the
  value step is never skipped as "nothing to decide"), and **Create all that are missing** leaves it alone.
- **Consequences.** Contract: `ImportValue.issue` (required, nullable) and the operation's text (gen.mjs; api-client
  regenerated; the API.md catalogue is unchanged). People imports with a location column use the same location rule. A
  model value whose rows have several categories is shown as matched only when every one of them matches.
- **Milestone.** M2 (M2-IMP-03).

## ED-38. "Print labels for the new assets": the asset filter `import_job_id`

- **Decision** (walk-through BUG-2). `GET /v1/assets`, the label batch `filter` (`LabelAssetFilter`) and the registry's
  bulk selection accept `import_job_id`: the assets whose row of that import has `result: created`
  (`import_row.created_id`). **Print labels for the new assets** on **Import finished** opens the print-labels window
  with that filter ("7 assets match the current filter"), so exactly the assets the import created are printed. Before,
  the button linked to the unfiltered asset list.
- **Why a filter, not the ids.** The created ids are only reachable page by page (`/rows`, `import:run`) and a batch takes
  at most 2,000 ids; a filter is one parameter, serves the preview and the count, and the label batch already takes list
  filters. Reading the asset list needs `asset:read` only: the filter tells which of the assets a user can see an import
  made, nothing about the file. Location scoping applies as for every list filter. After the import's rows are purged
  (ED-25, 30 days) the filter matches nothing; the button is shown only when the import created assets.
- **Consequences.** Contract: one list filter and one `LabelAssetFilter` member (gen.mjs, api-client); no migration
  (`import_row` is keyed by `(tenant_id, job_id, row_no)`).
- **Milestone.** M2 (M2-IMP-08, M2-TAG-03).

## ED-39. After a scan opens an asset, focus stays in the scan box

- **Decision** (founder, 2026-11-26: "stay in the scan box"; walk-through BUG-8). A scan from the top bar's **Scan or type
  tag** box, or a keyboard-wedge burst while nothing editable has focus, opens the asset and leaves (or puts) the focus
  in that box; the asset page no longer moves it to its primary custody button (0.2.4 behaviour, "so Enter starts the
  hand-over"). The box lives in the app shell, so it stays mounted across the page change; it is emptied as soon as a code
  is submitted, and the scan queue handles codes in the order they arrive, so a scanner can read label after label
  without losing characters or an Enter. A polite live region announces "Opened LAP00006, <name>." for screen readers. A
  field the user is typing in keeps its focus. The scan panel's modes are unchanged ("Open each asset" still closes the
  panel to show the asset).
- **Rationale.** With focus on **Check in** / **Check out**, the next scan's characters went nowhere and its Enter opened
  the custody dialog; in fast runs a code lost its first characters. Hand-over by keyboard stays one Tab away.
- **Consequences.** Web only; tested in unit tests and in the mock e2e with a simulated scanner (10 tags, 2 ms per key,
  Enter, back to back).
- **Milestone.** M2 (M2-LIFE-08, M2-TAG-04).

## ED-40. Import polish before the real-file trial: Unicode text files, rupee prices, named uniqueness errors, the value step's row counts, "nothing to change"

- **Decision** (v0.2.10; M2-IMP-10 and the "candidates for stories" of AUDIT B.33).
  - **`.txt` and `.tsv` import files (M2-IMP-10).** An attachment of kind `import_file` may be named `.csv`, `.tsv` or
    `.txt` and declared as `text/csv`, `text/plain` or `text/tab-separated-values` (what browsers report for those names).
    It is stored, signed and served as `text/csv` (the upload instructions carry that type) and sniffed exactly like a
    CSV import file: no magic number of another format, no NUL bytes outside UTF-16, valid UTF-8, UTF-16 with a byte
    order mark or Windows-1252, no markup (`files/content.ts`, `IMPORT_TEXT_MIMES`). Every other kind of attachment
    keeps `.csv` only and `text/plain` stays off the general allow-list, so nothing new can be uploaded as a document or
    a photo (ADR 0006 section 3, amended). The importer already read UTF-16 LE tab-delimited text (`formatOf` takes
    `.txt` / `.tsv`); the wizard's picker now offers `.csv,.tsv,.txt,.xlsx` and says so, and the corpus file
    `utf16le-unicode-text.txt` is uploaded under its own name.
  - **Rupee prices.** `parseNumber` strips a leading `Rs`, `Rs.`, `INR` (any case) or a currency symbol (`₹ $ € £` ...),
    a trailing `Rs`, and the `/-` or `/=` that closes an amount on Indian and East African bills, then reads the digits by
    the existing rules (so `1,14,900.00` is 114900 and `1.234,50` is 1234.5). `Rs.44000/-`, `Rs 44,000/-`, `INR 44000` and
    `₹1,14,900.00` are numbers; a trailing minus without the slash is still a negative number; a word ("donated") is still
    a `number` row error. The currency hint: `₹` and `INR` are INR; `Rs` is the rupee of several countries, so it names the
    import's or the organisation's currency when that is a rupee (INR, PKR, LKR, NPR, MUR, SCR), else INR. A bare
    `44000/-` takes the import's or the organisation's currency, as any bare number does. Corpus file `rupee-prices.csv`.
  - **Uniqueness errors name the field and the record.** A tag that another asset has (with matching on serial number or
    external id, as the Google Admin preset does) said only "is already in use"; the row now says "Asset tag CHR-00001 is
    already used by another asset." The registry's own 409s say the same (`Asset tag ... is already used by another
    asset.`, `Email ... is already used by <person>.`, `Employee number ... is already used by <person>.`, `Department code
    ... is already used by the department <name>.`, `External id ... (source ...) is already used by another asset.`;
    `registry-base.ts` `takenBy`). The field errors keep the short `duplicate` text that forms show next to the field; an
    import row takes the problem's sentence for every `duplicate` field error (`handlers/shared.ts` `issuesOf`).
  - **The value step says which rows fail.** `ImportValue.issue` gains `rows` (how many of the value's rows the dry run
    will reject, at most `count`) and `categories` (for a model: the categories, as written in the file, of those rows).
    The web shows **Needs a decision** with "3 rows in category Network will be errors" (or "2 rows will be errors" for a
    location), then the reason. A reason longer than two lines wraps inside its column (it ran into **Your choice**),
    is clamped to two lines with the whole text in the `title` and behind **Show the whole reason** (`aria-expanded`).
  - **"Nothing to change".** The dry run's summary gains `skipped_by_code` (`[{ code, n }]`, the last warning of each
    skipped row: `exists`, `unchanged`, `duplicate-in-file`, `summary-row`). When nothing would be written, no row is an
    error and every skipped row is `exists` or `unchanged` (repeats and summary lines of the file aside), the review shows
    the neutral (info) banner "Nothing to change: every row matches what is already there." instead of the amber "No row
    can be imported. Fix the file and upload it again.". **Nothing to import** stays disabled.
- **Rationale.** All five were found by the automated walk-through run (B.33) or the corpus (ED-31) and would meet the
  founder in the first real-file trial (M2-IMP-09): an Excel user's "Unicode text" save, an Indian register's prices, a
  Google re-import whose tags exist, a model shared by two categories, and the second run of an unchanged file.
- **Consequences.** Contract (gen.mjs; api-client regenerated; the API.md catalogue is unchanged): `ImportValue.issue.rows`
  and `.categories` (required), the `summary` description (`skipped_by_code`), the attachment and import create texts. No
  migration. ADR 0006 has an amendment note. Mock API parity (allow-list, analysis of `.txt`, issue counts, the summary).
- **Milestone.** M2 (M2-IMP-02, M2-IMP-03, M2-IMP-04, M2-IMP-08, M2-IMP-10).

## ED-41. The currency of an import's prices: the header of the price column, and which currency wins

- **Decision** (v0.2.11; the "seen, not changed" item of AUDIT B.34).
  - **The header names the column's currency.** When the column mapped to `purchase_cost` has a header that names a
    currency, the plain numbers of that column take it: "Price (Rs)", "Cost in INR", "cost_inr", "Price ₹", "Cost (USD)",
    "Amount $", "Price (US$)", "Price EUR", "Price in euros", "€", "£", "GBP" (`headerCurrency` in `importer/values.ts`).
    The table is the one of a money cell (ED-40): `₹` and `INR` are INR; "Rs" (or "rupees") is the organisation's rupee when
    its currency is INR, PKR, LKR, NPR, MUR or SCR, else INR; a bare `$` (or "dollars") is the organisation's dollar when it
    has one (USD, CAD, AUD, NZD, SGD, HKD, TWD, MXN), else USD, and `US$`, `A$`, `C$`, `NZ$`, `S$`, `HK$` name theirs; `€`,
    `£`, `¥` and a few more symbols; the common codes and words in any case; any other ISO 4217 code written in capitals
    ("Cost (CHF)"), except in a header written all in capitals and except codes that are English words (`ALL`, `TOP`, `CUP`
    ...). Only whole tokens count: "Rs" inside "Prsice" or "Rsvp", or "INR" inside "PriceINR", does not. A header that names
    two currencies ("Price (USD/INR)") names none. The analysis stores the result per column as `profile[].currency_hint`
    (with the organisation's currency deciding "Rs" and "$"); the dry run works it out again from the header.
  - **Precedence**, highest first, for each row (`costCurrency` in `importer/mapper.ts`, unit-tested level by level):
    1. a currency in the cell itself (`₹ 58,000`, `Rs.44000/-`, `$1,200`, `EUR 12`);
    2. the row's mapped `currency` column, when that cell is filled;
    3. a fixed currency the user set in the wizard: the one chosen beside Purchase cost (`columns[].currency`, a code), else a
       fixed value `mapping.constants.currency`, else the import option `default_currency` ("Currency of costs without one");
    4. the currency the header names (`currency_hint`), unless the user chose a currency for the column or chose none;
    5. the organisation's base currency.
    Levels 3 to 5 are "the currency of the column's plain numbers"; "Rs" and "$" in a cell follow it when it is a rupee or a
    dollar (`Rs 10` under "Price (LKR)" is LKR). Until 0.2.10 a mapped Currency column came before the cell, and a `$` cell
    had no currency of its own (it took the import's or the organisation's): a cell that says `$` now says USD (or the
    organisation's dollar). Amounts are never converted.
  - **The wizard.** The Match columns step shows, under the field chosen for the Purchase cost column, "Currency: INR (from
    the column name "Price (Rs)")" (or "chosen by you", "a fixed value of this import", "the currency of costs without one,
    below", "the organisation's currency"), says that a price naming its own currency keeps it (then the Currency column,
    when one is mapped), and offers a picker: "From the column name (INR)" (when the header names one), "Use the
    organisation's currency (USD)", then every ISO 4217 code. The choice is stored in the mapping column: `currency` absent
    = the header's, a code = that currency, `null` = none (falls to the Default currency option, else the organisation's).
    Saved mapping templates keep it (`ImportTemplateColumn.currency`, copied by "save from import" and by apply-template);
    the column loses it when it is mapped to another field. A `currency` on a column that is not mapped to Purchase cost is
    a mapping problem (`code: target`) and a 422 on a template.
  - **The dry run says it once.** The summary gains `currencies` (`[{ currency, n }]`, the currencies of the costs the
    commit would write) and `base_currency`. When one of them is not the organisation's, the review shows one line under
    the checks note: "Prices in this file are in INR; your organisation uses USD. They are stored in INR." (several:
    "Prices in this file are in INR and USD; your organisation uses USD. Each price is stored in its own currency, not
    converted.").
- **Rationale.** An Indian register writes the currency once, in the column title, and leaves the cells plain; reading only
  the cells gave INR for `Rs.44000/-` and the organisation's USD for `58000` in the same column (B.34). The cell still comes
  first because it is the most specific statement, and a Currency column is a per-row statement that beats anything said
  about the whole column; what the user sets in the wizard beats a guess from the title, and the title beats the default.
  Converting would need a rate and a date nobody gave, so prices stay in the currency they were written in and the review
  says so.
- **Consequences.** Contract (gen.mjs; api-client regenerated; the API.md catalogue is unchanged): `ImportMappingColumn.currency`,
  `ImportTemplateColumn.currency`, `ImportColumnProfile.currency_hint` (not required: absent on imports analysed before
  0.2.11, whose picker then offers no "From the column name"), the `summary` and `default_currency` descriptions. No
  migration (mapping, profile and summary are JSON). Mock API parity (the hint in the profile, the precedence, the summary,
  the mapping and template `currency`). Corpus file `price-rs-header.csv` (19 fixtures now).
- **Milestone.** M2 (M2-IMP-03, M2-IMP-04, M2-IMP-08).

## ED-42. Model stock and receiving: the units of each model by state, a minimum per model, a delivery of N units in one request

- **Decision** (v0.2.12; story M2-REG-04).
  - **Serialised stock is counted by model.** Every unit is an ordinary asset; the units of one model are that model's
    stock. `GET /v1/model-stock` (`asset:read`; `q` on the model name and model number, `category_id`, `manufacturer_id`,
    `low_stock=true|false`, `cursor`, `include_total`) lists the live models by name, each with `counts` and `low_stock`;
    `GET /v1/models/{id}/stock` (`asset:read`) gives the same for one model, an archived one too. `counts.total` is every
    live unit (not archived, whatever its status) = `in_stock` (state type `deployable`, "Ready to deploy") + `assigned`
    (`deployed`) + `not_deployable` (`undeployable`, `pending`, and a live asset in a status of type `archived`, a
    retirement set by hand, ED-32) + `lost`; `archived` (`archived_at` set, disposed assets included) is counted apart and
    is not part of `total`. Every number links to the asset list with the same filter (`model_id` with
    `state_type=deployable`, `deployed`, `undeployable,pending,archived` or `lost`, or `archived=only`), and the API e2e
    checks that each count equals the total of its list.
  - **One grouped count over one index.** Migration 0190 replaces `asset_model_idx (tenant_id, model_id)` with
    `asset_model_stock_idx (tenant_id, model_id, status_id) INCLUDE (location_id, archived_at) WHERE model_id IS NOT NULL`
    (its prefix still serves the `model_id` filter and the foreign-key checks). The counts of a page are ONE statement: the
    page of models first, then, for each of those models, a lateral `GROUP BY status_id` straight off the index (an
    index-only scan that returns the rows in (model, status) order, so the grouping streams without a sort), and only those
    few (model, status) groups are joined to the status labels for their state type (`registry/model-stock.ts`); a
    `low_stock` filter counts the candidate models first and pages after. A first version joined every asset row to its
    status label: on the demo perf seed (50,000 assets in 19 models) that cost 104 ms per call and `perf-check.mjs` measured
    p95 297 ms of the 300 ms budget under 10 connections; the lateral form takes 14 ms and p95 58 ms. Measured on 2 x
    50,000 assets with `PERF=1` (p95): first page 26.9 ms, `include_total` 37.2 ms, `low_stock=true` 25.2 ms,
    `low_stock=false` 23.2 ms, a user scoped to one site 94.3 ms, one model 9.6 ms; budgets 300 ms for the list shapes and
    150 ms for one model (`test/perf/model-stock-perf.e2e.test.ts`, entry `model-stock` in `scripts/ci/perf-budgets.json`),
    and the plan check asserts the index-only scan.
  - **Location scope (ED-26).** A location-scoped principal's counts cover only the assets inside its scope (the usual
    `location_id IN (...)` predicate, which the included `location_id` keeps index-only); the models themselves are the
    tenant-wide catalogue. `low_stock` then compares the minimum with the counts that caller sees.
  - **The minimum.** `AssetModel.min_in_stock`: `null` (default) = no minimum, `0` = tell me when none is left, at most
    100,000. It is set on Settings > Models (**Minimum in stock**) or with **Edit minimum** on the model page (both
    `catalog:manage`, with `If-Match` like every model edit). A model is LOW while a minimum is set, the model is live and
    `in_stock <= min_in_stock` (at or below, as in ADR 0008 section 3).
  - **The alert: triggers queue, the outbox relay decides.** Triggers on `asset` (insert and delete, per statement; an update
    of `model_id` or `status_id`, or archiving and restoring, per row), on `status_label` (a change of `state_type`) and on
    `asset_model` (a change of `min_in_stock` or of archived; a model created with a minimum) call
    `app.queue_model_stock_check`, which inserts ONE outbox event `asset_model.stock_changed` `{ modelId }` per model and
    transaction (a transaction-local setting remembers the models queued; a savepoint that rolls back takes its insert and its
    setting back together), and only for models that have a minimum or are alerted. The relay's subscriber
    (`ModelStockSubscriber`, worker role) locks the model row `FOR NO KEY UPDATE`, counts the in-stock units
    organisation-wide in a new statement and flips the latch: entering LOW inserts the model's row in
    `asset_model_stock_alert` and publishes `asset_model.low_stock` `{ modelId }` once; leaving it deletes the row (re-arm);
    the next crossing alerts again. The triggers' event ids are UUIDv7 made in SQL (`app.new_event_id()`), so the relay keeps
    creation order; it is a function the trigger calls, not a column default, so ED-08 stands.
  - **The notification.** Type `asset_model.low_stock`, **Low model stock** ("The units of a model in stock fell to or below
    its minimum."), in the bell and in the daily-digest e-mail by default, role-configurable on Settings > Notification
    rules; recipients: the holders of `asset:create`; the dedupe key is per event, so a redelivered event notifies once.
    Title "Low stock: <name>", body "<name> is at or below its minimum. 3 in stock (minimum 5).", link `/stock/model?id=`.
    Only ORGANISATION-WIDE users are told: `keepInScope` drops every location-scoped recipient for the entity `asset_model`,
    because the count covers the whole organisation.
  - **Receiving.** `POST /v1/asset-receipts` (`asset:create`, `Idempotency-Key` required) takes one live model, 1 to 500
    serial numbers and the details the units share (status, location, department, supplier, purchase date, cost per unit,
    order number, notes, name) and creates one asset per serial in ONE transaction through the ordinary asset create
    (validation, the next automatic tag of the category, one `created` history entry per unit with the `receipt_id`, the
    outbox event `asset.created` per unit): every unit or none, so any refused serial, reference or field is a `422` and
    nothing is written. The receipt is a row of `asset_receipt`, audited once (`asset_receipt.created`, with the ids of the
    units and the first and last tag; the units write no audit row of their own), and `asset.receipt_id` marks its units, so
    the asset list and the label batch filter `receipt_id` select exactly them (the ED-38 approach). A unit cannot start in a
    status of type `deployed` (nobody holds it yet); the default is the default status label. `POST
    /v1/asset-receipts/check` (`asset:create`) writes nothing and says which serials the receipt would refuse: `duplicate` (a
    repeat inside the list, ignoring case, every entry after the first) and `serial-taken` (a live asset has it: "Serial
    number X is already used by LAP00012.", the rule and the words of ED-35). For a location-scoped user the location is
    required and must be inside its scope (`422` `required` or `not-found` at `/location_id`), and an asset outside its scope
    that has the serial is "another asset", without its tag: uniqueness stays tenant-wide, only the holder's name is hidden.
  - **Where it lives in the web app.** A **Models** tab under **Stock** (`/stock?kind=model`), next to **Accessories** and
    **Consumables**: Model, Category, Manufacturer, Total, In stock, Assigned, Not deployable, Lost, Archived (each number a
    link to the asset list), Minimum and a **Low stock** badge, with search, category and manufacturer filters and **Low stock
    only**. The page is titled **Models, accessories and consumables**, and the sidebar item **Stock** now also shows for
    `asset:read`. The model page `/stock/model?id=` (its counts, the minimum with **Edit minimum**, the low-stock line,
    **Receive units**). The receive form `/stock/receive?model=`, reached from the model page, the Models tab (toolbar and
    row) and **Receive units** next to **New asset** on Assets: serial numbers one per line (a USB scanner's Enter only starts
    a new line), live duplicate and taken checks, the limit of 500 stated, the `Idempotency-Key` kept while the content is
    unchanged so a retry never creates the units twice; then "3 assets created" with **Print labels for these assets** (the
    label dialog with the filter `receipt_id`), **View assets** and **Receive more**. Settings > Models stays the catalogue
    where a model is defined and gets the **Minimum in stock** field. The dashboard's **Low stock** panel lists the low
    models first.
- **Rationale.**
  - **Why by model.** A school or an office buys laptops by the box; "how many Latitude 5440 are on the shelf" and "tell me
    before the last ones go" were answerable only by filtering the asset list by hand. Accessories and consumables had a
    minimum and an alert; serialised items had neither, and a delivery of 30 laptops meant 30 asset forms or an import.
  - **Why under Stock.** Stock is where quantities, minimums and low stock already live (two tabs, the dashboard panel, the
    low-stock notifications), so a third tab puts "how many are left" in one place, readable by everyone who reads assets.
    Settings > Models is the catalogue, managed with `catalog:manage` (an org-only permission, ED-26) and opened by few
    people; it keeps the definition and gets the minimum field, but not the counts. Rejected: the counts on Settings > Models
    (an administration screen that mixes catalogue and stock) and a new sidebar item (one more top-level entry for one list).
  - **Why triggers and the relay, not the writing transaction.** ADR 0008's in-statement latch works because a consumable's
    quantity is a column of its own row. A model's count is spread over many asset rows written by many paths (registry,
    custody, lifecycle actions, repairs, imports, seeds); counting in each writing transaction would need a lock on the model
    in every asset write, which serialises bulk edits and imports on a few model rows and deadlocks when two of them touch the
    same models in another order. Counting after the commit, under the model's row lock, makes two evaluations of one model
    run one after the other, each seeing the other's committed change and latch. Triggers catch every write path without
    each having to remember a call; queuing only for models with a minimum or an alert keeps the cost off the rest, and one
    event per model and transaction turns a 500-unit receipt or a bulk edit into one re-evaluation per model. The alert
    comes a relay cycle later (seconds), which is fine for a reorder warning.
  - **Why the latch is a row.** A `low_stock_alerted` column on `asset_model` (the accessory and consumable way) would bump
    the model's `version` at every crossing, and the model form sends that version back as `If-Match`: a catalogue edit
    would fail with `412` because stock moved. A row of its own leaves the model untouched.
  - **Why only organisation-wide users are told.** The count covers the whole organisation; a site-limited user told "3 in
    stock" would learn about units outside its scope. Per-scope counts and alerts were rejected (one latch per model and
    scope, and a crossing that depends on who looks). A scoped user still sees its own counts and the **Low stock** badge
    computed from them.
  - **Why all or nothing, with a required key.** A delivery is one event; a half-created box is harder to put right than a
    refused one, and the check shows every problem before **Create** is pressed. A dropped connection after a 500-unit
    request must not create 1,000 assets, so the key is required and the form keeps it for retries of the same content.
- **Consequences.** Contract (gen.mjs block `[M2-REG-04]`; api-client and API.md regenerated): `listModelStock` and
  `getModelStock` (tag Models), `createAssetReceipt` and `checkAssetReceiptSerials` (tag Assets); schemas `ModelStockCounts`,
  `ModelStock`, `ModelStockList`, `AssetReceiptCreate`, `AssetReceipt`, `ReceiptSerialCheck`, `ReceiptSerialProblem`,
  `ReceiptSerialCheckResult`; `AssetModel.min_in_stock`; the asset list filter and `LabelAssetFilter` member `receipt_id`.
  Migration 0190 (range 0190-0199): the column, the tables `asset_model_stock_alert` and `asset_receipt`, `asset.receipt_id`,
  the index swap, `app.new_event_id`, `app.queue_model_stock_check` and six triggers (`schema.sql` B11a, `data_model.md`
  3.3.1). Eleven notification types now (Low model stock), one new audit action. ADR 0005 and ADR 0008 have amendment notes.
  Mock API parity. Tests: API e2e (`test/registry/model-stock.e2e.test.ts`), route replay and scoped replay, the perf suite,
  web unit tests, the mock e2e (axe in light and dark, three widths) and the real-stack e2e. Not built: a list or page of
  receipts (their assets are reached through `receipt_id`), a minimum per location, units without a serial number.
- **Milestone.** M2 (M2-REG-04).

## ED-43. Categories of every kind on screen; a deleted file leaves the storage

- **Decision** (v0.2.14; stories M2-ACC-05 and M2-FILE-05; founder decisions of 2026-11-30).
  - **Categories of every kind.** The API has had category `kind` (`asset`, `accessory`, `consumable`; fixed at
    creation; the name unique per kind among live categories) since M1, but the web created asset categories only, so an
    accessory or a consumable could not be given a category and the stock form's hint ("Add one under Settings >
    Categories") was false. Settings > Categories now lists every kind with a **Kind** column and a **Kind** filter
    (default **All kinds**), asks for the kind on create (default **Asset**), shows it read-only when editing, and offers
    the tag prefix and the custom fields only for asset categories (custom fields are refused on the other kinds; the
    screen says "Custom fields and tag prefixes apply to asset categories only."). The archive dialog counts the records
    of the category's own kind (assets, accessories or consumables), as the API's archive guard does.
  - **Restore.** `POST /v1/categories/{id}/restore` (`catalog:manage`, `If-Match` required) takes an archived category
    back with its kind, prefix, description and custom fields: `409 conflict` when it is not archived, `409` with a
    `duplicate` error at `/name` when a live category of the same kind has its name, audited `category.restored`. It is
    a generic `CatalogService.restore`, exposed for categories only. Archived rows show **Restore** under **Show
    archived**.
  - **New category from the stock form.** The accessory and consumable form has **New category** next to the category
    (for holders of `catalog:manage`): a small dialog creates a category of the form's kind and selects it. Without the
    permission the hint says to ask an administrator; with it, it links to Settings > Categories. The asset pickers
    (asset form, asset filters, models, custom fields, import) still list asset categories only.
  - **A deleted file leaves the storage at once.** `DELETE /v1/attachments/{id}` keeps the row as history (archived,
    the audit row `attachment.archived` with who and when) and queues the job `attachment.purge` `{ tenantId,
    attachmentId }` in the same transaction, so it runs only after the commit and never for a delete that rolled back.
    The worker deletes the object, the recorded thumbnail and the derived `<key>.thumb` (a thumbnail whose row update was
    rolled back has no key on the row), then stamps `attachment.purged_at` (migration 0200) and writes the audit row
    `attachment.purged` once. Only an archived row is purged (a CHECK says so too); every key must carry the tenant's own
    prefix (`tenants/<tenant_id>/`) or the job fails without deleting; the job runs in the tenant transaction of its
    payload, so a job naming another tenant's attachment finds no row under RLS. A missing object is success (S3
    `DeleteObject`, `rm --force`); a storage error throws, the transaction rolls back and pg-boss retries (10 attempts,
    30 s doubling to 30 min, then the dead-letter list). A replay finds `purged_at` and does nothing.
  - **The upload URL window.** A presigned PUT stays valid for `FILES_UPLOAD_URL_TTL_SECONDS` (default 600) after the
    row was created, so a client holding it could write the object again after a quick delete. A purge inside that window
    queues one more purge (`purge-late:<id>`) for 30 s after the window; it deletes again and moves `purged_at` past the
    window, after which nothing runs again.
  - **Which paths purge.** Every path that archives an attachment makes it permanently unreachable (no restore or
    undelete of an attachment exists; an archived attachment is never listed, served, linked or read by an import), so
    every one purges: `DELETE /v1/attachments/{id}` (the job, at once); the import retention purge of ED-25 (the import's
    file, now through the job instead of a best-effort delete inside its transaction); rejected uploads (size, content),
    abandoned uploads and scan failures (their object is deleted in place as before; the sweep sets `purged_at`).
    Archiving, disposing or restoring an asset, a model, a person, a location, an accessory, a consumable, a repair or a
    loan does NOT archive its attachments (they stay with the record, which can come back), so nothing is purged there.
    An infected file keeps its row unarchived with the object deleted at scan time; deleting that row purges (a no-op for
    the store).
  - **Backfill.** `attachment.sweep` (every 5 minutes per tenant) also queues the purge of up to 200 archived rows with
    no `purged_at`, oldest archive first (partial index `attachment_unpurged_idx`): the files deleted before 0.2.14, and
    anything a lost job left behind. No archived row has to keep its object (an import's file is archived only by the
    retention purge, after which the import no longer reads it).
  - **Serving.** Unchanged: an archived attachment is `404` on `GET /v1/attachments/{id}` and never has a
    `download_url` or `thumbnail_url`; a URL issued before the delete stops working when the object is gone (S3 `404`,
    the local driver's `/v1/files/<token>` `404`).
- **Rationale.** The founder asked for files to go when they are deleted, with no grace period: files hold photos of
  people and documents, and an organisation that deletes one expects it gone. The job path makes the delete reliable
  without a storage call inside the request: the object is removed only after the row change is durable, retried while
  the store is down, and the sweep repairs anything that slipped. Keeping the row keeps the history (who uploaded and
  deleted what, when). Restore was added because archiving a category by mistake had no way back; it is limited to
  categories because no other catalogue screen needs it yet.
- **Consequences.** Contract (gen.mjs block `[ED-43]`; api-client and API.md regenerated, 210 operations):
  `restoreCategory`; `archiveAttachment` is summarised "Delete an attachment" and says the stored file is removed.
  Migration 0200 (range 0200-0209): `attachment.purged_at`, its CHECK and `attachment_unpurged_idx` (`schema.sql`,
  `data_model.md` 3.4.1). New queue `attachment.purge` (job catalogue, payload lint, files isolation and job payload
  tests). ADR 0006 has an amendment note. Mock API parity (kinds, the archive guard of accessories and consumables,
  restore). Tests: API e2e (`test/files/purge.e2e.test.ts` on the local driver and MinIO,
  `test/registry/category-kinds.e2e.test.ts`, the contract walk, route replay and scoped replay, import retention), web
  unit tests, the mock e2e (axe in light and dark) and the real-stack e2e (`e2e-real/stock-categories.spec.ts`).
- **Milestone.** M2 (M2-ACC-05, M2-FILE-05).

## ED-44. The mobile app foundation: Expo Go, the mobile sign-in, the setup QR

- **Decision** (v0.3.1; stories M3-MOB-01, M3-MOB-03, M3-MOB-04, M3-MOB-05, M3-AUTH-01; founder decision of 2026-11-30
  that the app is tested only on physical phones through Expo Go).
  - **Expo SDK 58 (58.1.0, React Native 0.88.1, React 19.3.0), the latest stable SDK on npm on 2026-11-30**, which the
    plan pinned too. Expo Go runs only the latest SDK, so the founder's phones need the current Expo Go from the App Store
    or Google Play (Expo Go for SDK 58). **Only libraries bundled in Expo Go** are used (`expo-router`, `expo-camera`,
    `expo-secure-store`, `expo-crypto`, `expo-device`, `expo-constants`, `expo-linking`, `expo-status-bar`,
    `react-native-screens`, `react-native-safe-area-context`, `@expo/metro-runtime`); no custom native module and no
    config plugin that needs a development build. `scripts/check-expo-go.mjs` fails when a runtime dependency has native
    code Expo Go does not bundle, or a bundled one at a version the SDK does not accept; `npx expo install --check` and
    `expo-doctor` (20 checks) are clean. Minimum OS: iOS 16.4 (Xcode 26.4 for store builds, M3-MOB-02) and Android 7
    (API 24), the SDK 58 floors; Node 22.13+.
  - **expo-router** (file-based routes under `apps/mobile/src/app`) rather than React Navigation directly: it is Expo's
    default, ships in Expo Go, wraps React Navigation, and gives deep links for free (label QR URLs in 0.3.2). Bottom
    tabs from `expo-router/js-tabs` (Home, Scan, Me).
  - **The pnpm workspace stays isolated** (no `nodeLinker: hoisted`): Expo's Metro config detects the monorepo and
    follows pnpm's symlinks; `metro.config.js` resolves `react`, `react-dom` and `react-native` from the app wherever
    they are imported. The web app keeps React 19.3.1 while React Native 0.88.1 ships a renderer built for exactly React
    19.3.0, so **each app has its own React version and exactly one copy in its graph**: `scripts/check-single-react.mjs`
    (CI job `mobile`) checks that `react`, `react-native` and `react-dom` each resolve to one version in the app's graph.
    The `hoisted` fallback was not needed; web and API build and test unchanged. The workspace packages are consumed
    from their built `dist/` (`api-client`, `schemas`, `ui-tokens`).
  - **Theme and component kit**: one theme per scheme built from `packages/ui-tokens` (the web's colours, spacing, radii;
    body 16, controls 44 pt, primary 52 pt), following the phone's light/dark setting; `Screen`, `Text`, `Button`,
    `TextField`, `Card`, `Banner`, `ListItem` (design system section 7, M11), plain StyleSheet (no NativeWind).
  - **Mobile sign-in = authorization code + PKCE against the first-party sign-in, in the app's own screens** (ED-04 named
    OIDC in the system browser; there is no OIDC provider yet, so the password and the second factor are entered in the
    app with the same PKCE binding; the system-browser path arrives with Google/Microsoft sign-in).
    `POST /v1/auth/mobile/authorize` runs exactly the browser login (`AuthService.login`: account lookup, argon2id,
    throttling per hashed email and per IP shared with the web, organisation choice, MFA challenge) and ends in a
    **single-use code** (60 s, SHA-256 at rest) bound to `client_id`, `redirect_uri`, the S256 `code_challenge` and the
    device; `POST /v1/auth/mobile/authorize/mfa` completes a TOTP or recovery code (a mobile challenge carries the
    authorization request in `mfa_challenge.mobile_request`; the browser verify endpoint refuses it and vice versa).
    `POST /v1/auth/mobile/token` redeems the code with the verifier: the code is spent by the first attempt, right or
    wrong; a second redemption revokes what the first created (RFC 6749 4.1.2). Only `S256` exists: `plain` or a missing
    challenge is `422` (no downgrade). The client is first-party and fixed (`MOBILE_CLIENT_ID`, default
    `assettracker-mobile`; `MOBILE_REDIRECT_URIS`, default `assettracker://auth/callback`); others are `400 invalid-client`.
  - **Tokens**: an access token `atm_…` (15 min, `MOBILE_ACCESS_TOKEN_MINUTES`) and a refresh token `atr_…` (lapses after
    30 days unused, `MOBILE_REFRESH_IDLE_DAYS`; the sign-in ends after 90 days, `MOBILE_SESSION_ABSOLUTE_DAYS`); 256-bit
    random, SHA-256 at rest (`identity.mobile_token`). **A phone is an `identity.session` row** (`client_kind='mobile'`,
    no cookie token, `device_id`, `device_name`, `device_platform`): the refresh-token family. Each refresh spends the
    presented token (`rotated_at`, an atomic update) and issues a new pair; **a spent refresh token presented again
    revokes the session** (`401 refresh-token-reused`, security event `refresh_token_reused`, audit `session.revoked`),
    so does a refresh token presented with another device id or client (`400 invalid-grant`). A new sign-in on the same
    device ends the previous one. The device binding is the id the app generates once and keeps in secure storage (not
    proof of possession; DPoP is later).
  - **Revocation and distinguishable problems**: every request checks the session, so revoking takes effect at once: the
    Security page (`GET/DELETE /v1/auth/sessions`), an administrator (`GET/DELETE /v1/users/{id}/sessions`), sign out
    everywhere, a password change, an MFA reset, a disabled user. `SessionInfo` gained `client`, `device_name`,
    `device_platform`. Codes: `access-token-expired` (refresh and retry), `device-signed-out` (the sign-in ended: wipe
    and sign in), `refresh-token-reused`, `invalid-grant`, `invalid-client`. `POST /v1/auth/logout` with a bearer token
    ends the phone's sign-in; `POST /v1/auth/mobile/revoke` (RFC 7009 style, always `204`) does with either token.
  - **Bearer tokens go through the cookie's path**: `AuthenticationService` turns `atm_…` into the same `AuthContext` as
    a cookie (`method: 'mobile'`): tenant from the stored session only (never a header), the tenant-active and host
    checks, the user's grants, the MFA policy (a limited session stays limited), the location scope of ED-26,
    `withTenantTx` under FORCE RLS. Self-service routes accept a person (`session` or `mobile`), never an API key; CSRF
    stays required for cookie mutations and is not asked of bearer tokens (no ambient credential). A refresh token or a
    code is never a bearer credential. Confirming an MFA enrolment with a bearer token marks the phone's session
    MFA-verified in place (no cookie to rotate; `MfaEnrolmentConfirmed.csrf_token` is then absent). The route replay and
    the scoped replay run every route a second time with a mobile bearer token.
  - **Server onboarding**: `GET /v1/capabilities` (public, no tenant data: product, `api_version`, server version, the
    mobile client, redirect URIs, PKCE and MFA methods, token lifetime, `min_app_version` = `MOBILE_MIN_APP_VERSION`,
    default 0.3.1) instead of the architecture's `/.well-known/asset-tracker`, because only `/v1` reaches the API in
    every deployment (Caddy, CloudFront). The app normalises the address (`https://` added, path dropped), requires
    HTTPS unless `__DEV__` (Expo Go and development builds accept `http://` for a LAN stack such as
    `http://192.168.1.101:3000`), checks `/v1/health` and `/v1/capabilities`, then stores it. **Setup QR**: Settings >
    Organisation > **Connect the mobile app** shows `assettracker://setup?server=<address>&tenant=<slug>` (the address
    defaults to the page's origin and can be edited; the organisation is optional); no secret is in it. `Me.tenant.slug`
    added for it.
  - **On the phone**: tokens, the device id and the server only in `expo-secure-store` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`);
    a refresh 30 s before expiry, one at a time (a parallel second refresh would look like a replay); sign-out and a
    server-ended sign-in wipe the tokens and every in-memory cache (the user, the API client and its ETags); the server
    address stays until "Use another server".
  - **Deferred**: MDM managed app configuration (reading iOS AppConfig / Android managed configurations needs a native
    module Expo Go does not bundle: with the first development build, M3-MOB-02); biometric unlock on resume (optional
    and off by default; Face ID needs a usage string only a development build carries: a later 0.3.x); EAS profiles and
    store builds (M3-MOB-02, founder accounts F-06 to F-08).
  - **Versions**: `apps/mobile` joins the "all versions equal" rule (its `package.json` and `app.json` `expo.version`
    are 0.3.1, bumped with the six others). Store build numbers (iOS `buildNumber`, Android `versionCode`) are separate
    and arrive with EAS (M3-MOB-02).
- **Rationale.** The founder tests with Expo Go only, so anything outside Expo Go would block the walk-through. Reusing
  the browser login keeps one throttle, one tenant choice and one MFA path; a session row per phone makes the existing
  device lists, revocations and their tests apply to phones without new code paths. Short access tokens plus checking the
  session on every request give immediate revocation without a deny-list.
- **Consequences.** Contract (gen.mjs block `[ED-44]`, 215 operations): `mobileAuthorize`, `mobileAuthorizeMfa`,
  `mobileToken`, `mobileRevoke`, `getCapabilities`, the `Mobile*` schemas and `CapabilitiesResponse`, security scheme
  `bearerMobile`. Migration 0210 (range 0210-0219): `identity.session` columns and checks, `identity.mobile_auth_code`,
  `identity.mobile_token`, `mfa_challenge.mobile_request`, three security event types. Configuration: the six `MOBILE_*`
  variables. ADR 0012 records the mobile auth design. Tests: `test/auth/mobile-auth.e2e.test.ts`, the role matrix
  (mobile = session for every operation), route replay and scoped replay with bearer tokens, the app's unit tests
  (jest-expo, React Native Testing Library) and the app's JavaScript against a live API (`test:live`).
- **Milestone.** M3 (0.3.1).

## ED-45. Scanning on the phone: one scan-code parser, a card from existing endpoints, scan timings

- **Decision** (v0.3.2; stories M3-SCAN-01, M3-SCAN-02; the app still runs in Expo Go only, ED-44).
  - **One parser for what was scanned**, shared by the web's scan field and the phone: `extractScanCode` and
    `isScannable` moved unchanged from `apps/web/src/lib/scan/parse.ts` to `packages/schemas` (`scan.ts`). A bare tag or
    label code is kept (trimmed); an `http(s)://` URL gives its last path segment, percent-decoded, on **any host** (a
    label printed while the server had another address, or with `WEB_BASE_URL` still `localhost`, still scans); query
    and fragment are ignored; text that only looks like a URL, or a broken `%`-escape, is kept as read. Tests on both
    sides (`packages/schemas/src/scan.test.ts`, the web's `wedge.test.ts`).
  - **The asset card is composed from existing endpoints; no API change.** `GET /v1/scan/resolve` already answers the
    asset, `match_type` and the `allowed_actions` for this asset now and this user, so the card is shown from it at
    once; then it is filled in from `GET /v1/assets/{id}?expand=model,category,location`, `GET /v1/locations/{id}` for
    each ancestor of the location (the path, as `Me.location_scope` writes it, `Site / Building / Room`), `GET
    /v1/manufacturers/{id}` (the model's maker) and `GET /v1/attachments/{id}` for the picture's short-lived
    `thumbnail_url` (else `download_url`). Every call carries the phone's bearer token, so the location scope (ED-26),
    RLS and the permissions apply exactly as on the web (every built-in role has `catalog:read`, `location:read` and
    `attachment:read`); a call that fails (offline, an ancestor above the user's scope answering `404`, a picture still
    being scanned) only leaves its line out ("–"). Nothing new reaches the route or scope replay. Pull to refresh repeats
    the whole lookup; Home's **Recently changed** opens the same card by label code.
  - **Not found never leaks**: unknown codes, another organisation's labels and records outside the user's locations
    are all `404` from the API; the app also reads `403` as not found, and shows one sentence for every miss: "No asset
    with that label". A Code128 tag is matched in the caller's organisation only (the demo tags repeat across
    organisations on purpose, so another organisation's tag finds this organisation's own asset with that tag, never the
    other one). `409` (a serial shared by several assets), `429` (too many misses), no connection and accessory or
    consumable labels have their own sentences.
  - **Actions** are the server's `allowed_actions` (architecture 6.a) in the wireframe's order: **Check in**, **Check
    out**, **Transfer** ("Coming in 0.3.3") and **Log a repair** ("Coming in 0.3.4"), listed and not active, like the
    home's entries; `update` stays in the web app; a Viewer's list is empty ("No actions you can take on this asset
    now"). Nothing on the card changes the asset.
  - **The scanner**: `expo-camera` (`CameraView`) full screen, mounted only while the Scan tab is in front; symbologies
    `qr`, `code128`, `datamatrix` (the labels), `code39` and `ean13` (manufacturer and older stickers; cheap, the same
    decoder), nothing else, so Android's decoder stays fast. Torch toggle; **haptics only** (`expo-haptics`, bundled in
    Expo Go: success on a match, warning on a miss), no sound (a beep needs a bundled audio file and changes the phone's
    audio session; the design system's "haptic feedback on scan result" is met). **Repeat window 2 s**: the same code
    again within 2 s of its latest sighting is the label still in view and is ignored (the window restarts with every
    sighting); every read is dropped while a lookup runs or an answer is on screen; back on the scanner (from the card or
    another tab) any code is read at once, except the one just looked up, which waits one window. A tag typed by hand
    is always looked up. Lookup is the only mode in 0.3.2 (no mode picker); **Continuous scan** keeps the camera open and
    shows each result in the **Last** line (tap it to open the card), the stocktake's way of scanning, which M3-STK-02
    builds on. Camera permission: not asked yet (explain, **Allow camera**), refused once (**Allow camera** again),
    blocked or restricted (**Open settings** through `Linking.openSettings()`, read again when the app returns to the
    front), and **Enter tag manually** in every state; a camera that fails to start says so and offers manual entry.
  - **Routes**: the signed-in area `(app)` is a stack holding the tabs `(tabs)` and the card `asset/[code]` (by label
    code); Back returns to the scanner. The scanner hands its result to the card in memory (taken once), so a scan costs
    one lookup.
  - **Scan-to-result time** (M3-SCAN-01, for the M3-QA-04 comparison with the web's camera scanning, M3-WEB-01): from the
    camera's callback (or **Look up** for a typed tag) to the commit of the card or the scanner's answer (an effect after
    render), on `performance.now()`. The last 20 are kept **in memory only**, without codes (milliseconds, outcome,
    camera or typed), logged to the Metro console in development (`[scan] camera -> card in 412 ms`) and summarised on
    the **Me** tab (**Scan timings**: the last five and the median); wiped on sign-out with the other in-memory state.
- **Rationale.** The resolve endpoint already decides found / not found under the scope and returns the allowed
  actions; a mobile-only card endpoint would duplicate the asset read and need its own contract, tests and replay entries
  for a screen whose extra fields are ordinary reads the role already has. Showing the card from the resolve answer keeps
  the scan-to-result time to one request. One parser in `packages/schemas` keeps the browser and the phone from drifting
  on what a label URL is.
- **Consequences.** No contract, schema or migration change; the web only imports the parser from `packages/schemas`
  (behaviour unchanged). App: dependency `expo-haptics` 58.0.8 (bundled in Expo Go SDK 58, so `check:expo-go` and
  `expo install --check` stay clean); new `src/lib/scan.ts`, `asset-card.ts`, `scan-timings.ts`, the screens
  `ScanScreen` and `AssetCardScreen`, the stack route. Tests: unit and screen tests with a stand-in camera
  (`jest.setup.js`), live tests against a real API (`src/integration/live-scan.test.ts`: QR URL on any host, Code128 tag,
  unknown code, another organisation's label, a location-scoped technician's in- and out-of-scope labels, the viewer's
  empty actions, the card against `GET /v1/assets/{id}` and the signed thumbnail), and the real app walked through a
  scan in `live-app.test.tsx`, each with Node's fetch and an Expo-like fetch.
- **Milestone.** M3 (0.3.2).

## ED-46. The asset's main photo in the web; only a clean file becomes a picture

- **Decision** (v0.3.2; founder request of 2026-12-01: the phone's asset card shows `image_attachment_id`, but the web
  could neither set nor show it).
  - **The rule of `image_attachment_id`** (assets and models, one helper `apps/api/src/registry/picture.ts`): a live
    (not deleted) attachment whose owner is this very record (`entity_type` `asset` / `asset_model` and `entity_id`);
    read in the caller's tenant transaction, so another organisation's id does not exist (RLS), backed by the composite
    foreign key `(tenant_id, image_attachment_id)`; an image (`content_type` `image/*`; the attachment's `kind` is not
    checked); and, **new**, scanned **clean**. Before, a file still `pending` (even one whose upload was never
    completed) was accepted; a later rejection (size or checksum mismatch, abandoned upload) archives the row and the
    sweep then purged the object, leaving a picture that pointed at nothing. A `pending` file now answers `422` on
    `/image_attachment_id` with the code `not-ready`; infected, errored or non-image files keep `invalid`, another
    record's or an unknown id keeps `not-found`. Setting the same id again is a no-op. `null` clears it. Not accepted on
    create (unchanged): a picture is an attachment OF the record, so it exists only after the record does.
  - **Deleting a picture's file** stays refused (`409` with `usage: {assets, models}`, "clear it there first"). The
    check and the delete cannot both pass concurrently: the PATCH reads the attachment `FOR SHARE`, the delete locks it
    `FOR UPDATE` before counting its users. The web words that 409 in the Attachments tab as "This file is the photo of
    the asset. Remove it as the photo first (Edit, then Remove photo), then delete it" and marks the file **Asset
    photo** in the list.
  - **Purge**: with the rule above a picture is never archived, so never purged. As a guard for rows from before the
    rule, the `attachment.purge` job skips (and logs) a file that an asset or model still uses as its picture, and the
    sweep does not queue it; once nothing uses it, the sweep purges it like any deleted file.
  - **The web form** (new, clone and edit; bulk edit has none): a **Photo** group under the serial number. Editing, a
    picked picture (JPEG, PNG, WebP, GIF, within the organisation's upload cap) goes through the attachments pipeline
    against the asset at once (stored, virus-scanned, **Ready**) and the Save buttons wait for it; Save sends
    `image_attachment_id`. For a new asset (and a clone) the file waits in the browser with a preview ("Uploaded and
    checked for viruses when you save"); after `POST /v1/assets` succeeds, the form uploads it against the new asset,
    waits for the clean scan and PATCHes the photo with the new asset's ETag. If that step fails, the asset is still
    created and a warning says why and to add the photo with Edit. **Replace** and **Remove** act on Save; a replaced or
    removed photo stays under Attachments (nothing is deleted behind the user's back); a picked file dropped again
    before Save is deleted.
  - **The asset page** shows the photo at the top, left of the title (96 px thumbnail from `thumbnail_url`, else the
    `download_url`), a button that opens the full picture in a dialog with "Open the original in a new tab"; nothing at
    all (no placeholder) without a photo. One `GET /v1/attachments/{id}` per page, refreshed after a minute (the URLs are
    short-lived).
  - **No thumbnail column in the asset list**: the list returns `image_attachment_id` only, and a signed URL per row
    would be one request per asset; not worth it for a list of 50.
- **Rationale.** "Clean only" is the one rule under which a picture can never point at a purged object, and the web
  waits for **Ready** anyway (as the check-in photos do), so it costs a user nothing. Uploading the new asset's photo
  after the create keeps the API's ownership model (an attachment always has a live owner) instead of a temporary owner
  or a new endpoint.
- **Consequences.** No contract, schema or migration change (the `422` gains a code; the contract's text "upload it,
  then set its id here" still holds). API: `registry/picture.ts`, the asset and model PATCH use it, the attachment
  delete locks the row, the purge and sweep skip pictures; e2e: a pending picture refused, a picture's file never
  purged (`purge.e2e.test.ts`). Web: `PhotoField`, `AssetPhoto`, `uploadOne` (one file start to finish), the
  Attachments badge and 409 text, the mock API's same rule, a 409 on deleting a picture, and a refusal of the field on
  create; unit, mock e2e (with axe light and dark) and real-stack e2e (`e2e-real/asset-photo.spec.ts`). The phone's
  card needs no change (`S3_PUBLIC_ENDPOINT` must be the PC's LAN address for a phone to load the picture).
- **Milestone.** M3 (0.3.2).
- **Amended by ED-48 (0.3.5).** "A picked file dropped again before Save is deleted" held only for a pick whose scan had
  finished; a pick replaced while it was still uploading or being scanned, and every pick of a form left without Save
  (Cancel, another page, a closed tab), stayed behind as an ordinary photo attachment of the asset. Now every upload of
  the form session that is not the saved picture is deleted, and the server marks such uploads so its sweep deletes
  what the browser could not. A replaced or removed **saved** photo still stays under Attachments.

## ED-47. Custody on the phone: the sheets, the retry queue, the photos

- **Decision** (v0.3.3; stories M3-FLOW-01, M3-FLOW-02, M3-FLOW-03; Expo Go only, ED-44).
  - **The sheets follow the web dialog** (`custody-dialog.tsx`): the same fields, defaults, validation and words, over
    the same endpoints; nothing new on the server. **Check out**: to a **Person** (type-ahead `GET /v1/people?q=`,
    active people by name; the last five people this phone handed something to under **Recent**), a **Location** or
    another **Asset**; **Expected return** pre-filled with today + `default_expected_return_days` (Settings >
    Organisation, `GET /v1/settings/custody`; only a pre-fill, as on the web) with the chips **Tomorrow**, **In a week**,
    **In a month**, **No date** (typed as `YYYY-MM-DD`: no date-picker module is added, and chips are faster on a phone
    than a calendar); **Status after check-out** when the organisation has more than one deployed status; **Notes**;
    **Photos**. **Check in**: "From <holder>", **Condition** as the API models it (Not recorded, Good, Fair, Poor,
    Damaged; the wireframe's "Needs repair" is not a condition of the contract, so Poor and Damaged show **Needs a
    repair?**: repairs from the phone arrive in 0.3.4, log it in the web app meanwhile), **Status after check-in**
    (Default (ready) and the deployable, pending and undeployable statuses, so an "In repair" status can be chosen),
    **Location now** (the asset's location, sent only when changed), **Notes**, **Photos**. **Transfer** (one step):
    "From", the new holder (not the current one), an optional physical destination, expected return, reason, notes,
    photos. The sheet opens from the card's buttons, which are the server's `allowed_actions` (a Viewer has none), and
    reads the asset again first (`scan/resolve` and `GET /v1/assets/{id}`) for its holder and ETag. Home's **Check out**,
    **Check in** and **Transfer** open the scanner ("Scan the asset to check out"); the scanned card then opens that
    sheet at once when the action is allowed.
  - **Keys and versions.** The `Idempotency-Key` is made when the sheet opens and reused by every retry of that request
    (the queue keeps it); it is replaced only after the server refused the request (nothing was applied, and the
    corrected request is a different body: the API answers `422 idempotency-key-reuse` to a changed body under a used
    key). `If-Match` carries the asset's ETag from the sheet's fresh read (the card's when the phone is offline).
  - **Conflicts**: `409` (`asset-already-checked-out`, `asset-not-checked-out`, `asset-not-deployable`) and `412` reload
    the asset in the sheet and explain with its current state ("This asset is already checked out to J. Okafor...",
    "Someone changed this asset after you opened it (it is now with Ana)..."); if the reloaded asset no longer allows
    the action the sheet says so and offers **Back to the card**. `403`, `404` (outside the user's locations, worded like
    a missing asset) and `422` (messages under the fields) are shown in the sheet. **None of these is ever queued.**
  - **Done screen** (MOB-04 step C): "Checked out / Checked in / Transferred", "<tag> → <holder>", the due date, notes
    such as a photo left out, **Undo (10s)** (the web's window; `POST /v1/assets/{id}/undo-custody` with the assignment
    and the ETag the action answered with, ED-23; not offered for an answer the server replayed), **Scan next**,
    **Done** (back to the card, read again).
  - **The retry queue (online-first, M3-FLOW-03).** `apps/mobile/src/lib/outbox.ts`, plain TypeScript with injected
    storage and senders. Every action is written to the queue file **before** its request leaves (state `sending`) and
    removed when the server answered (done or refused). Only **no answer** keeps it: no connection, a dropped
    connection, a timeout (20 s; past the deadline counts as no answer even if the platform's `fetch` ignores the abort),
    and two answers that clear by themselves: `409 idempotency-key-in-flight` (the first request with that key is still
    running on the server) and `429` / `502`-`504`. The body is **frozen** (photos resolved to attachment ids) and written
    before the first custody request, so every retry is byte-for-byte the same request under the same key and
    `If-Match`. The server then either applies it (it never arrived) or replays its stored answer
    (`Idempotent-Replayed: true`; the handler and its `If-Match` check do not run again, so our own first request cannot
    make the replay fail with `412`). On start an entry the app was sending is simply sent again. One drain at a time,
    oldest first; a later action of an asset waits behind an earlier one of the same asset that is waiting or failed; a
    drain stops at the first "no answer". It drains when the queue opens (start, sign-in), when the phone's connection
    comes back (expo-network), when the app comes to the front, on **Retry now**, and on a timer while something waits
    (20 s, 40 s, then every 60 s: a LAN server that was down sends no network event). A refusal during a replay marks the
    action **failed** with the reason (MOB-10: "1 action failed: Check out AT-00123 to Ana: Already checked out"); it is
    never retried by itself, only **Discard**ed. The card blocks new actions on an asset while one of its actions waits
    ("Send or discard it first").
  - **Where the queue lives**: one JSON file in the app's document folder (`outbox/queue.json`, written to
    `queue.json.new` and moved over it, so a kill mid-write leaves the old file or the new one) and the photos beside it
    (`outbox/photos/*.jpg`), through expo-file-system. Not expo-secure-store (about 2 KB per value, meant for secrets);
    not expo-sqlite (a database for one short list is more moving parts; offline-first in v2 brings SQLite with the
    synced working set, plan 6.5). The file holds **no token or secret**: the asset id and tag, the request body (ids,
    dates, condition, the note), the key, the ETag, photo paths and attachment ids, and the last five people (id and
    name). It is bound to `<server> <sign-in session id>`: a queue of another server or an earlier sign-in is wiped,
    never sent. **Sign-out, a sign-in ended by the server (revoked on the Security page, a refresh token reused or
    expired) and "Use another server" wipe the file and every photo** with the tokens.
  - **Keys expire after 24 hours on the server** (`app.idempotency_key.expires_at`). An action that waited longer is
    still safe: its `If-Match` names the asset's version before the first attempt, so if that attempt had applied it,
    the replay is refused with `412` (shown as failed) instead of applied twice. Without an ETag (opened offline from a
    card that never got one) the check-out's own rule (`409 asset-already-checked-out`) still refuses a second one.
  - **Photos (M3-FLOW-02).** **Take photo** opens the camera full screen (expo-camera `CameraView.takePictureAsync`, the
    module the scanner already uses) and **Choose from gallery** the system photo picker (expo-image-picker; no library
    permission on Android 13+ and iOS 14+). Each picture is downscaled on the phone (expo-image-manipulator) to at most
    **1600 px** on its longer side and re-encoded as **JPEG 0.8** (about 2 MP, design system M7; typically a few hundred
    KB; the re-encode drops the camera's EXIF, GPS included), then kept in the queue's photo folder. Up to three per
    action. The sheet uploads it at once against the asset: `POST /v1/attachments` (`kind=photo`, a retry key of its
    own), the presigned **PUT** by **expo-file-system's native upload** (`File.upload`, `BINARY_CONTENT`, exactly the
    headers the API listed; React Native's `fetch` cannot send a local file as a raw body), `POST .../complete` (a
    derived key); it shows **Uploading 45%**, **Uploaded, being checked for viruses**, **Ready** or **Rejected by the
    file check**. The action links it by `attachment_ids` (the contract accepts a `pending` photo: the action never waits
    for ClamAV). Without a connection the photo reads "sent with the action when the connection is back" and the action
    is queued with the local file: the queue uploads the photo first and only then sends the action (photos before the
    mutation that references them, architecture 6.a). **An optional photo never blocks the action**: one the server
    refuses (too large, wrong type), one the storage refuses three times (an expired upload URL starts over with a new
    create), or one the custody request refuses (`422` at `/attachment_ids/<i>`, for example rejected by the scan
    meanwhile) is left out with a note and the action goes on (after a `422` under a new key: nothing was applied).
  - **Background and Expo Go limits.** On iOS the native upload runs in a background URL session, so a transfer in
    progress continues while the app is in the background; on Android it continues while the process lives. If the app
    is killed the transfer is lost (Expo Go cannot restore a JavaScript upload task) and the queue sends the photo again
    on the next start. Nothing runs the queue while the app is closed (background tasks need a development build); it
    drains on the next start or return to the front.
- **Rationale.** The server already makes a retried custody request safe (idempotency keys, ETags, one open custody per
  asset); the phone's job is to keep the same request until it has an answer. Writing it before sending and freezing
  the body make "the app died somewhere in between" the same case as "the answer was lost". A plain file is enough for
  a short list and is what Expo Go offers without a native module.
- **Consequences.** No contract, schema, migration or API code change (the API's `package.json` version only); the web
  is unchanged. App: `custody.ts`, `custody-api.ts`, `outbox.ts`, `outbox-files.ts`, `outbox-context.tsx`, `photos.ts`;
  the screens `CustodyScreen` (route `custody/[code]`, a modal above the card) and `QueueScreen` (route `queue`); the
  queue's banner on Home and the card; `AuthClient.sessionId()`; dependencies `expo-file-system` 58.0.15,
  `expo-image-picker` 58.0.10, `expo-image-manipulator` 58.0.16, `expo-network` 58.0.6 (all bundled in Expo Go SDK 58,
  so `check:expo-go`, `expo install --check` and expo-doctor stay clean); `app.json` photo permission texts.
  `test:live` now runs its files one after the other (three files sign the MFA owner in; parallel TOTP steps can lock
  the account). Tests: unit and screen tests (the queue's persistence, order, replay, kill and resume, wipe; the sheets;
  the photo pipeline with stand-ins for the camera, the manipulator and the file system) and live chaos tests
  (`src/integration/live-custody.test.ts`, both fetch variants) with a proxy that forwards a check-out to the API and
  kills the connection before the answer reaches the phone, or holds it while the "app" is killed.
- **Milestone.** M3 (0.3.3).

## ED-48. A picture picked in a form but never saved does not stay behind

- **Decision** (0.3.5; founder report of 2026-12-02: two copies of `batman-profile.jpg` left under the asset's
  Attachments after picking a picture in the edit form and leaving it without saving).
  - **The cause.** The edit form's Photo field uploads a pick at once (ED-46) and sets it only on Save. A pick replaced
    while still uploading or being scanned, and every pick of a form left without Save, stayed an ordinary `kind=photo`
    attachment of the asset, listed on the Attachments tab, with its object in the store.
  - **The marker** (migration 0220): `app.attachment.pending_picture boolean not null default false`. `POST
    /v1/attachments` takes an optional `purpose: "picture"` (the only value), accepted only for `kind: photo` of an
    `asset` or `asset_model` (`422` at `/purpose`, code `invalid`, otherwise); a CHECK constraint says the same in the
    database, so a file of the Attachments tab (no `purpose`), an import file or any other record's file can never carry
    the mark. The mark is cleared (and the row's `version` bumped) in the transaction that sets the file as
    `image_attachment_id` of its asset or model (`claimPicture` next to `pictureProblem` in
    `apps/api/src/registry/picture.ts`), after the picture rule accepted it; a PATCH refused for any other reason rolls
    the clear back. `linkToOwner` (custody photos, repair files) also clears it: a file that now belongs to another
    record is not a picture waiting for a save. Chosen over a timestamp column (`pending_until`): the age is measured
    from `created_at`, so one boolean is enough and the deadline stays a deployment setting.
  - **The form** (web, `useUnsavedPictures` in `apps/web/src/lib/files/unsaved-pictures.ts`, owned by the asset form and
    handed to the Photo field): every attachment row the field creates is recorded as soon as `POST /v1/attachments`
    answers (also one whose transfer is cancelled). **Replacing** or **removing** a pick deletes all of them at once with
    the ordinary `DELETE /v1/attachments/{id}` (archive, then the ED-43 purge removes object and thumbnail); cancelling
    an upload in the list deletes that one. **Save** keeps the saved picture and deletes any other. **Leaving without
    Save** (Cancel, a link, Back, unmount) and **closing or reloading the tab** (`pagehide`) delete what is left; those
    requests use `fetch(..., { keepalive: true })` through the typed client, so they outlive the page and carry the
    session cookie and the in-memory `X-CSRF-Token` like any DELETE (`navigator.sendBeacon` was not used: it cannot set
    the CSRF header and sends a POST). A row created after the form is gone (its upload was in flight) is deleted as
    soon as it is known. All of it is best-effort; a 404 (already deleted, or rejected by the scan) is ignored.
  - **The new-asset form** uploads its photo after the create (ED-46) with `purpose: picture` too; if the scan rejects
    it, it times out or setting it fails, the upload is deleted at once (the warning toast is unchanged).
  - **The sweep** (`attachment.sweep`, every 5 minutes per tenant, in the tenant's transaction): marked rows that are
    still live, older than `FILES_PENDING_PICTURE_MAX_AGE_SECONDS` (default 86400 = 24 h; tests shorten it) and not the
    picture of any asset or model are archived, audited as `attachment.archived` with the reason `picture-not-saved`
    (actor `system`), and their `attachment.purge` is queued; up to 200 per run, oldest first, over the partial index
    `attachment_pending_picture_idx (tenant_id, created_at) WHERE pending_picture AND archived_at IS NULL`. The query is
    one `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)` with an explicit tenant filter on top of RLS: a row
    a PATCH is saving right now is locked `FOR SHARE` by the picture check and skipped; one saved before is no longer
    marked. The job payload stays `{ tenantId }`; keys stay tenant-prefixed (ED-43's purge refuses any other).
  - **What stays.** A replaced or removed **saved** photo stays under Attachments as ED-46 says: it was the asset's
    picture, it may be referenced in the History, and deleting it is a visible user action (Attachments tab). No strong
    reason was found to change that. Rows uploaded **before** this release are not marked and are never deleted
    automatically; the founder's two leftovers can be deleted from the asset's Attachments tab (Delete on each file).
    The phone (0.3.3 custody photos, 0.3.4 repair photos and the quick-create picture) never sends `purpose`, so its
    uploads are never marked either.
  - **Model pictures.** The API treats them the same (`purpose: picture` on an `asset_model`, the mark cleared by the
    model PATCH), but the web has no Photo field for models (Settings > Models has no picture field yet; a model picture
    is set through the API only), so there is nothing to change in the web for them now.
- **Rationale.** The browser knows when a pick is abandoned, so it deletes at once in the common cases; the server knows
  only what it can see, so the mark is what lets the sweep tell an abandoned pick from a file the user meant to keep.
  Marking by purpose at upload time (instead of guessing from "a photo of an asset that is not its picture") is what
  keeps the sweep away from every other file.
- **Consequences.** Migration 0220 (`prisma/schema.prisma` regenerated, `schema.sql`, `data_model.md`); contract:
  `AttachmentCreate.purpose` (generated client); API: `files/schemas.ts`, `attachments.service.ts` (create, link),
  `registry/picture.ts` (`claimPicture`), the asset and model PATCH, `files/pipeline.ts` (sweep), env
  `FILES_PENDING_PICTURE_MAX_AGE_SECONDS` (also in `docker-compose.yml`); web: `useUnsavedPictures`, `PhotoField`, the
  asset form, `useUploads` / `uploadOne` (`purpose`, `onCreated`), `attachmentsApi.archive` (`keepalive`), mock API
  parity. Tests: API e2e `test/files/pending-picture.e2e.test.ts` (local and MinIO), web unit, mock e2e and real-stack
  e2e (`e2e-real/asset-photo.spec.ts`).

## ED-49. Loans and repairs on the phone: the desk's rules, one request per scan, every write through the queue

- **Decision** (v0.3.4; stories M3-FLOW-04, M3-FLOW-05; Expo Go only, ED-44).
  - **Loaners entry**: Home's **Loaner pool** (roles with `loaner:checkout`) opens the pools the user can see
    (`GET /v1/loaner-pools?is_active=true`, within their locations) with the server's **Available / On loan / Overdue**
    counts and the pool's loan length, longest loan and limit per borrower, plus **Bulk check-in**. A screen, not a
    fourth tab: the wireframe's "Pool" tab would show an empty tab to a Viewer or Auditor, and the Home entry is
    already role-aware.
  - **Quick check-out follows the web desk** (`loaners/desk`, `lib/loaners/helpers.ts`, the `loanerDesk` words): first
    the **borrower**: scan their badge (the people model has `employee_ref`, the desk's "borrower card", and `email`;
    the scanned text is searched with `GET /v1/people?q=` and one match, or the one exact badge, email or name match,
    is chosen, else the candidates are listed) or search by name (**Recent** people as on the custody sheet); then the
    **due date**: today + the pool's `effective_default_loan_days` (ED-24: the pool's own length, else the
    organisation's default, else 7, cut to `max_loan_days`) with the chips **Tomorrow**, **In a week**, **Pool
    default** (none past the pool's longest loan); a date in the past or past the longest loan is refused before
    sending, with the desk's sentences. Then the devices are **scanned one after another**, each **lent at once**:
    the scan is looked up (`scan/resolve`); a device whose status cannot be lent (not `deployable`: In repair, Broken,
    Lost, Retired) is refused there and then, naming its status, as the desk does; an unknown code is "No device
    matches"; otherwise `POST /v1/loaner-pools/{id}/quick-checkout` with **that one code** (its tag) and a key of its
    own. The desk sends a list in one request; the phone sends one per scan, so each device's result shows at once in
    the list and a dropped connection concerns one device, not a batch. The server's refusals of the device (not in
    this pool, already out, the borrower's limit, not deployable) and of the request (pool switched off, borrower not
    eligible or inactive, date) are shown in the desk's words. **Lend next available** (`POST
    /v1/loaner-pools/{id}/checkout` without a device: the pool picks the device idle the longest) names the device to
    hand over. The pool's open loans are listed (overdue first, **Overdue** badge and "5 days late", **Due today**,
    "due in 2 days") with **Check in** each.
  - **Bulk check-in**: scan devices continuously, each returned at once (`POST /v1/loans/return`, one code, to the
    pool's home location as on the web); a late return says "returned, 3 days late"; "not on loan" and "not a loaner
    device" as refusals. From a pool or from the pools screen (any pool).
  - **The scanner strip**: a camera window inside the screen (the wireframe's MOB-06 strip) that reads one label at a
    time (the next read waits until the last one is handled; the same label in view is ignored for the 2 s window of
    ED-45), a torch, and the code typed by hand; without camera permission the typed field still works.
  - **Repairs follow the web dialogs** (`repair-dialogs.tsx`, `repairForm` / `repairClose`): **Log a repair** from the
    card (the server's `open_repair`) or Home's **Repairs** (the scanner first): **Date** (today, chips Today and
    Yesterday, never in the future), **What happened** (the repair's title, required), details, **Quoted cost** in the
    organisation's currency (`Me.tenant.base_currency`, integer minor units, the web's strict parsing), **Asset status
    while it is being repaired** (the organisation's `undeployable` statuses such as In repair, the first preselected
    as on the web, or keep its status), photos. **A checked-out asset cannot open a repair**: the server refuses it
    unless `force_checkin` is sent with a note, and the web offers no forced check-in either, so the phone does not:
    the card says "check it in first: the check-in offers Log a repair", and the check-in sheet's **Needs a repair?**
    (Poor or Damaged) now leads to a **Log a repair** button on the done screen for roles with `repair:manage`.
    **Close repair** (open repairs on the card, `repair:manage`): finishing date (not before it was reported), what was
    done, the final cost (pre-filled, in the repair's own currency), **Asset status when done** (the status it had
    before, or a ready status), photos; `POST /v1/repairs/{id}/complete` with the repair's **ETag** (`If-Match`) read
    when the sheet opens, so a close needs the connection once (a stale ETag is refused with 412 and explained, never
    queued).
  - **Repair photos** go the 0.3.3 way (ED-47): taken or chosen, downscaled, uploaded at once **against the asset**
    (the repair's create and complete accept a photo of the asset and move it to the repair), linked by
    `attachment_ids`; without a connection they wait and are sent with the action.
  - **The card** lists the asset's repairs (`GET /v1/repairs?asset_id=`, `repair:read`; the latest five, newest first,
    status badge, dates, cost) with **Close repair** on the open ones, and the **photos of the last check-out and the
    last check-in** (the newest custody periods whose `attachment_ids` / `checkin_attachment_ids` are not empty, from
    `GET /v1/assets/{id}/assignments`; each photo's signed thumbnail; only photos the virus check passed; the
    borrower's name read from the person): the same photos the web shows since B.45.
  - **One queue for every write.** The retry queue of ED-47 now carries `loan`, `loan-next`, `return`, `repair`,
    `repair-close` and `create` actions besides the custody ones (`lib/actions.ts`: one request per entry with its key,
    `If-Match` when it has one, the path's other id in `ref`). The same guarantees: written before sending, body
    frozen, the same key and body on every retry, only "no answer" queued, a refusal never queued, in order per asset
    (a loan or return queued before the device was looked up is ordered by its scanned code). A device's own refusal
    inside a `200` bulk answer is treated as the refusal of the action (the phone sends one code per request), so a
    refused loan sent from the queue is marked failed with the desk's words instead of counting as sent. Idempotency
    keys on `POST /v1/repairs`, `/complete` and `POST /v1/assets` are optional on the API and always sent by the phone.
- **Rationale.** The server already decides everything a loan or a repair needs (pool, borrower, limits, due date,
  status handover, scope); the phone's work is the field workflow (scan, scan, scan) and keeping each write until it has
  an answer. One request per scanned device keeps "exactly once" per device and the feedback immediate.
- **Consequences.** No contract, schema, migration or API code change (the API's `package.json` version only); the web
  is unchanged. App: `actions.ts`, `loans.ts`, `loans-api.ts`, `repairs.ts`, `repairs-api.ts`, `problem.ts`, the
  queue's kinds; screens `LoanersScreen` (`/loaners`), `LoanDeskScreen` (`/loan-desk`), `RepairScreen`
  (`/repair/[code]`, a modal); `ScanStrip`, `usePhotos`; the card's Repairs and custody photos; Home's Loaner pool and
  Repairs entries. Tests: unit and screen tests, live tests (`live-loans.test.ts`, both fetch variants, the chaos proxy
  of 0.3.3 for a loan whose answer is lost), and the app walk lends, returns and logs a repair.
- **Milestone.** M3 (0.3.4).

## ED-50. Quick-create from a scan: what an unknown code becomes

- **Decision** (v0.3.4; story M3-FLOW-06).
  - **Who**: only roles with `asset:create` (Asset Manager and Administrator) see **Create asset** under "No asset with
    that label"; a Technician or Viewer keeps the plain "No asset with that label". The server enforces the same
    (`403`).
  - **What the code becomes is decided on the phone from the code alone**, never from the server, so nothing about
    other organisations or locations leaks (the "not found" of ED-45 stays indistinguishable):
    - **An Asset Tracker label** (a QR whose text is a URL, `<server>/s/<label code>`, or a bare 32-character
      hexadecimal label code) is **never adopted**: a label code is made by the server for one asset (128 random bits)
      and cannot be given to a new asset; an unknown one belongs to an asset of another organisation, outside the
      user's locations, deleted, or was never issued, and the phone cannot tell which. It says "This label cannot start
      a new asset: create the asset in the web app and print a new label, or scan the barcode of the device itself",
      and offers no Create.
    - **Any other code** (Code128, Code39, DataMatrix, EAN-13, a QR with plain text) is offered as the new asset's
      **Asset tag**, its **Serial number**, or **Neither** (the tag is then made by the server from the category's
      prefix), with a default the person can change: the organisation's tag shape (the tag template's prefix or a
      category's `tag_prefix` followed by digits, or the generic `ABC-00123`) -> tag; 8, 12 or 13 digits only (EAN-8,
      UPC-A, EAN-13: a product's barcode, the same on every unit) -> neither; anything else -> serial (manufacturer
      stickers carry the serial as Code128 or Code39). A code with spaces or longer than 64 characters cannot be a tag
      (the contract's `asset_tag`), so the tag choice is not offered for it.
  - **The form** (MOB-09): the scanned code, **Use the scanned code as**, **Category** (required; asset categories),
    **Model** (optional, of the chosen category; choosing one sets its category), **Location** (optional, within the
    user's locations), **Name** (optional), one **Photo** (optional). The status is the organisation's default.
    **Create** sends `POST /v1/assets` through the retry queue with the key made when the sheet opened; a taken tag
    ("Another asset of your organisation already has this tag") is explained with the way out (use the code as the
    serial, or let the tag be made); the corrected request gets a new key.
  - **The photo after the create** (ED-46: a picture is a clean image attachment of that very asset, so it exists only
    after the asset does): the picture is prepared on the phone and kept; once the asset exists it is uploaded against
    it, the phone waits for the clean virus scan (up to 90 s) and sets it with `PATCH /v1/assets/{id}` and the asset's
    ETag; then the new asset's card opens. If that step fails the asset stays created and the sheet says why ("add it
    with Edit in the web app"). A create queued without a connection is sent once later; its photo is not kept (the
    photo needs the asset first), which the sheet says.
  - Known and accepted: a tag that an asset outside the user's locations already has is refused as taken (the tag is
    unique per organisation); the web's create answers the same.
- **Rationale.** Only the code's shape is safe to reason about on the phone. Adopting a printed label of the system
  would need an API to re-home a label code, which nobody asked for, while a manufacturer's barcode is exactly what a
  technician has in hand for an unregistered device.
- **Consequences.** No contract, schema, migration or API code change. App: `quick-create.ts`, `create-api.ts`,
  `QuickCreateScreen` (`/create`, a modal), the scanner's **Create asset**; `PhotoField` gains the state "Uploaded and
  set as the photo once the asset is created". Tests: unit, screen and live (an unknown Code128 tag created by the
  asset manager with its photo set, a taken tag, a technician refused).
- **Milestone.** M3 (0.3.4).

## ED-51. Stocktake: the session, the snapshot, one count per asset, completion through the asset services

- **Decision** (0.3.5; story M3-STK-01; ED-03 placed it in M3).
  - **Two tables** (migration 0230, `data_model.md` section 3.10). `app.stocktake` is the session: name, status `open`
    -> `in_progress` (at the first count) -> `completed` or `cancelled`, what defined the expected set (`location_id`
    with `include_sublocations`, `category_id`, `saved_view_id`, and the `filters` copied at the start, so changing or
    deleting the view later changes nothing; the view column is `ON DELETE SET NULL` of that column only), the note, who
    started, completed or cancelled it and when, and `version`. **The counts are not stored**: they are one indexed
    aggregate over the items, so two phones scanning at once never write the session row. `app.stocktake_item` has one
    row per expected asset (the snapshot) and one per unexpected or unknown scan: `asset_id` (null for an unknown
    code), the `code` and its generated `code_key`, `expected`, `expected_location_id`, `result` (`found`, `missing`,
    `unexpected`, `unknown`; null = pending), `method` (`scan` or `manual`), `scanned_location_id`, who counted it and
    when, and what completion did (`resolution` `mark_lost` / `move` / `ignore`, `resolution_status` `applied` /
    `failed`, `resolution_error`, `resolved_at/by`). Partial unique indexes on `(tenant, stocktake, asset)` and, for
    rows without an asset, `(tenant, stocktake, code_key)`: a second scan of the same asset or code finds the row
    instead of adding one, so nothing is ever counted twice, whoever scans. CHECKs keep the combinations honest (an
    expected row is an asset and only found, missing or pending; unknown exactly when there is no asset). Composite
    foreign keys and FORCE RLS through `apply_tenant_conventions`, as every tenant table.
  - **The snapshot**, taken in the start's transaction: the live assets of the place (with everything below it unless
    `include_sublocations=false`), of the saved view's filters, of the category, or their intersection, inside the
    caller's locations. A saved view is the caller's own or a shared one; its filters are the web list's state,
    translated to the API's names (`person_id` -> `assigned_person_id`, `assigned` yes / no, empty values dropped).
    **Not expected**: archived assets, assets marked lost, and assets checked out to a person or to another asset (they
    are not on the shelf); an asset checked out to a place is expected (ED-54: one of them scanned anyway reads "checked out, found here"). At most 10,000 assets (`422 too-many`). The name
    defaults to "<place, view or category> <date>".
  - **Scans** (`POST /v1/stocktakes/{id}/scans`, `Idempotency-Key` required, body `{code, location_id?}`; the code is
    read as `scan/resolve` reads it: label URL or code, tag, exact serial). An expected asset is `found`; an asset the
    caller may see that is not expected is `unexpected`, recorded once with where it is registered; anything else (no
    asset, another organisation's, outside the caller's locations) is `unknown` with the same answer, so a scan never
    tells whether a code exists elsewhere (ED-26). A second scan by anyone, with any key, answers `duplicate: true` and
    changes nothing; the same key replays the stored answer. **Misplaced** is derived: found at a place that is neither
    where the asset is registered nor above it. A serial shared by two assets is `409 conflict` (scan the label).
  - **Marks** (`POST .../items/{item_id}/mark`, `found` / `missing` / `pending` to take a mark back): the Found / Missing
    buttons, only for expected assets (`422 not-expected`); a later scan of a missing asset makes it found.
  - **Concurrency.** A scan holds the session row `FOR SHARE` (scans run side by side) and its item `FOR UPDATE`;
    complete and cancel take the session row `FOR UPDATE`, so they wait for the scans in flight, and a scan after them
    is `409 stocktake-closed` (the new problem code; also for marks, complete and cancel of a closed stocktake).
  - **Completion** (`POST .../complete`, key required, `If-Match` optional; body `missing_action` ignore | mark_lost,
    `unexpected_action` ignore | move, `resolutions[{item_id, action}]`, `note`): every expected asset not counted
    becomes `missing`; then each item's resolution runs **through the asset services**, each in its own savepoint:
    `mark_lost` is the asset's mark-lost (lost status, an open custody period closed), `move` moves it to where it was
    counted (`mark-found` there for an asset marked lost), `ignore` is recorded only. History and audit say what
    changed (`asset.marked_lost`, `asset.moved`, `asset.marked_found`, and `stocktake.created`, `stocktake.completed`,
    `stocktake.cancelled`), with the stocktake's name in the note. One that fails (the asset changed meanwhile) is kept
    on the item (`resolution_status: failed`, `resolution_error`) and listed in `failures`; the others still apply.
    **Marking lost and moving also need `asset:update`** and act only inside that permission's scope (`403`
    otherwise): an Auditor completes with Ignore only. Cancel ends the stocktake without changing any asset.
  - **Permissions.** `stocktake:read` (list, get, variance, items) and `stocktake:manage` (start, scan, mark, complete,
    cancel), held by the Asset manager, the Technician and the Auditor; the Administrator holds `*`. **The Viewer holds
    neither, not even read** (founder decision 2026-12-01, "never a Viewer": a stocktake records found, missing and
    misplaced, a change to the records, and its lists show where things are not). The Auditor's description becomes
    "Read-only including the audit log; runs stocktakes". The migration updates existing tenants and replaces
    `app.provision_tenant` from its 0100 definition.
  - **Location scope** (ED-26). The two permissions are not org-only: a location-scoped assignment grants them. A
    stocktake is inside a scope by its place; one without a place (a filter or a category only) is outside every scope.
    A scoped user must give a place when starting (`422 required`). Items and counts cover only the assets inside the
    caller's locations, so two people with different scopes can read different counts of one stocktake.
  - **Variance and CSV.** `GET .../variance`: the counts, the progress, how many items need attention (missing +
    pending + unexpected + unknown + misplaced) and, once completed, what the resolutions did. `GET .../items` filters
    `result`, `variance=true`, `misplaced=true`, `q`. The CSV is an export of its own resource `stocktake_items`
    (`export_job.resource` CHECK extended; filters `stocktake_id` plus the item filters), needing `export:run` and
    `stocktake:read`.
  - **The scan-resolve throttle inside the request's transaction.** Unknown codes count towards the miss limit of
    `GET /v1/scan/resolve` (`SCAN_RESOLVE_MAX_MISSES`, 60 per 15-minute window per user; `429` with `Retry-After`).
    The stocktake's scan records the miss in its own (keyed) transaction (`assertAllowedIn` / `recordMissIn`); the
    old way opened a second connection per scan, and under many parallel scans every request held one connection while
    waiting for another, so the pool ran dry. Found by the "two auditors at once" e2e test. A miss of a request that
    fails is rolled back with it. `GET /v1/scan/resolve` itself is unchanged.
- **Rationale.** A snapshot makes "missing" mean "was here when we started", whatever moves during the count. Keeping
  one row per asset with a unique index is what makes concurrent scanning and retried requests safe without locking the
  session. Completion goes through the asset services so a stocktake changes assets exactly as the asset pages do, with
  the same history, audit and permission checks.
- **Consequences.** Migration 0230 (`schema.sql`, `data_model.md`, `schema.prisma` pulled); contract: tag Stocktakes
  (9 operations), `stocktake-closed`, export resource `stocktake_items`, later the `misplaced` filter (ED-53);
  api-client and API.md regenerated. API: module `src/stocktakes/`, the export runner, `ThrottleService.blockedForIn` /
  `hitIn`. Tests: `test/stocktakes/stocktakes.e2e.test.ts` (snapshot rules, classification, replayed key, two auditors
  at once, marks, misplaced, completion with history and audit, a failing resolution, roles, cancel, saved view and
  category, a site-limited technician, another tenant, the CSV), the role matrix, route rules, route and scoped replay
  over every stocktake route and both tables, and the performance budget (`PERF=1`, `test/perf/stocktake-perf`): a
  2,000-asset start in 101 ms (budget 2 s), 200 scans p95 27 ms (150 ms), the first item page 34 ms (300 ms),
  completing 1,800 missing in 1.0 s (3 s).
- **Milestone.** M3 (0.3.5).

## ED-52. Stocktake on the phone: count by scanning, decide on the spot, every write in order

- **Decision** (0.3.5; story M3-STK-02; wireframe MOB-06; Expo Go only, ED-44).
  - **Who.** Home's **Stocktake** is active for `stocktake:manage` (Technician, Asset manager, Auditor, Administrator;
    never a Viewer). This replaces the 0.3.2 stand-in (`asset:read` + `location:read` and `asset:update` or
    `audit:read`) that held the founder's rule until the permission existed. When a stocktake is open on this phone,
    Home shows **Continue the stocktake**.
  - **Screens.** **Stocktakes** (In progress, Completed; **+ New**). **New stocktake**: a place (with **Include them** /
    **This place only** for the rooms and shelves below it) or a saved filter, an optional name; a user limited to some
    locations must pick a place. **The counting screen**: the progress and "34 of 55 found", counters (they switch the
    list), the continuous scanner strip of ED-49 with haptics (a new find succeeds; a repeat or an unexpected asset
    warns; an unknown code errs), the **Last:** line with the answer (tap it to open the card), the list of what is not
    yet counted a page at a time with **Found** / **Missing** on each row. **Finish**: the summary, **Mark the N missing
    as lost** (only with `asset:update`), a note, **Submit**, **Keep open**, **Cancel the stocktake** (asked twice).
  - **The unexpected sheet**: **Move to <place>** (only with `asset:update` and on a stocktake that has a place),
    **Ignore**, **Flag for review**, **Open the asset**, **Decide later**. The choice is kept on the phone, per item,
    in `outbox/stocktake.json`; Submit sends Move and Ignore as `resolutions`, `unexpected_action: ignore` and
    `missing_action` from the switch. **Flag** sends nothing: the server's default (ignore) applies if the phone
    submits, so Finish warns and offers **Keep open** to let someone decide on the web.
  - **One queue, strictly in order.** Start, every scan, every mark, the completion and the cancel go through the retry
    queue of ED-47 with the key made when the person acted. All writes of one stocktake share the queue key
    `stocktake:<id>` and carry the new opt-in flag `inOrder`: a later write waits behind an earlier one not yet sent, so
    a scan never overtakes another and the completion waits for every scan. `Outbox.onSettled` lets the screen show the
    answer of a scan sent later by a drain. The phone never sends `location_id`: the stocktake's place is where it counts.
  - **Resume.** The memory file holds the session the person is in and the decisions, bound to the server and the
    sign-in and wiped with the queue (sign-out, a sign-in ended elsewhere, another server). At launch Home reopens, once,
    the session that was open when the app was killed (not one entered later in the same run).
  - **200 scans stay responsive**: memoized rows, stable callbacks, no list refetch per scan (the counts come with each
    answer); a unit test checks it.
- **Rationale.** The server already decides what a scan is and keeps the counts; the phone's work is fast feedback and
  never losing or reordering a write. Keeping the unexpected decisions on the phone needs no new API; Flag is the only
  choice without a server state, so Finish says what will happen to it.
- **Consequences.** No contract, schema or migration change; no new app module. App: `stocktake.ts`, `stocktake-api.ts`,
  `stocktake-memory.ts`, `stocktake-context.tsx`, the queue's `inOrder` and `onSettled`, `outbox/stocktake.json`;
  screens `StocktakesScreen` (`/stocktakes`), `NewStocktakeScreen` (`/stocktake-new`), `StocktakeScreen`
  (`/stocktake/[id]`); Home's entry and Continue card. Tests: mobile unit 30 suites / 296 tests; live 85 passed, 2
  skipped, with `live-stocktake.test.ts` 12/12 in both fetch variants (a room; found, again, unexpected, unknown; marks;
  completion with mark lost and move; a scan whose answer is lost resent with its key, counts not doubled; two phones on
  one session; an Auditor refused mark lost and move and completing with ignore; a Viewer refused; a site-limited
  technician). Only a phone can confirm: the camera's read rate in continuous scanning, the haptics, the sheet over the
  camera with TalkBack and VoiceOver, long lists at large text, reopening after Expo Go is killed. Open: Flag has no
  server state (closed by ED-54: Flag is stored on the server and shown on the web).
- **Milestone.** M3 (0.3.5).

## ED-53. Stocktake on the web: follow, confirm and settle

- **Decision** (0.3.5; story M3-STK-03; wireframe WEB-18).
  - **Who.** **Stocktakes** in the sidebar (icon `clipboard-check`) for `stocktake:read`; starting, scanning, marking,
    finishing and cancelling need `stocktake:manage` (without it the page says "You can follow this stocktake").
  - **The list**: tabs **In progress**, **Completed**, **Cancelled**; name, what is counted, status, a progress bar,
    Expected / Found / Missing / Unexpected, started; read again every 15 s on In progress. **New stocktake**: Place with
    **Include everything inside it**, Saved filter, Category, Name, Note (at least one of the three; a scoped user picks
    a place inside their locations).
  - **One stocktake** (`/stocktakes/view?id=`): the header with progress and who started it; the counts read again
    every 5 s while it is open and the tab is visible. **Scan or type tag to confirm**: each code is sent with a key of
    its own; a USB scanner works anywhere on the page; the last result is announced. Filter tabs **Expected**, **Not
    counted**, **Found**, **Missing**, **Unexpected**, **Unknown**, **Misplaced** (the API's `misplaced=true`, added
    for this tab so every page is full), **Needs attention**, and a search. Rows link to the asset's History tab.
    **Found** / **Missing** / **Undo** per expected row.
  - **Resolutions**: a **When finishing** choice per item (Default, Mark lost, Move here, Ignore) and the same for the
    selected rows in bulk; kept in the tab's session storage until Finish. **Finish stocktake...**: the variance, the
    defaults for missing and for unexpected assets, the per-item overrides, the plan ("Completing will mark 2 lost,
    move 1 and ignore 3"), a note; the answer lists applied, failed and ignored, and what could not be done. **Cancel
    stocktake** with an optional reason. A completed stocktake shows each item's resolution and whether it was done or
    failed, with the error.
  - **Without `asset:update`** Mark lost and Move are disabled ("needs asset editing") and a banner says the stocktake
    can be finished with Ignore only.
  - **Export variance (CSV)** only with `export:run` (export resource `stocktake_items`).
  - **No `If-Match`** on complete and cancel: phones keep counting while the page is open and would make every Finish a
    conflict; the `Idempotency-Key` makes a resend safe and the server serialises completion with the scans (ED-51).
  - **No audit-log link**: the web has no audit-log page yet; the asset's History shows what a stocktake changed.
- **Rationale.** The web is where a stocktake is reviewed and settled; the phone is where it is counted. Both read the
  same counts from the server, so either can finish.
- **Consequences.** API: the `misplaced=true` filter on the items and their CSV (contract, API.md, api-client). Web:
  `app/(app)/stocktakes/**`, `components/stocktakes/**`, `lib/stocktakes/**`, the messages, the mock API with an
  Auditor account (`audrey.auditor@example.org`). Tests: web unit 984; mock e2e `e2e/stocktakes.spec.ts` 6/6, axe
  `e2e/a11y-stocktakes.spec.ts` 40/40 (light and dark, 375, 768 and 1440 px), the full mock suite 898/898; real-stack
  `e2e-real/stocktake.spec.ts` 5/5.
- **Milestone.** M3 (0.3.5).

## ED-54. Stocktake: a checked-out asset found during the count, never a Move to where it is registered, Flag on the server

- **Decision** (0.3.5, folded in before the release was pushed; founder report on the first stocktake, approved
  2026-12-02; amends ED-51, ED-52 and ED-53).
  - **The report.** A stocktake of "Lab 1 and below" classified 14 scanned assets **Unexpected** although they are
    registered in Lab 1; the phone said "MOB00019 is registered in Lab 1" and offered **Move to Lab 1**. They are checked
    out to people (MOB00019 to Julie Dahl, LAP00005 to David Nilsen; status Deployed, location still Lab 1), so the
    snapshot left them out of the expected set (ED-51, by design: they are not on the shelf), and their scan became a
    plain unexpected item with a move to the place they are already registered at.
  - **Model: why an unexpected asset is unexpected is read, not stored.** Every item read joins the asset's open custody
    period (`assignment` with `checked_in_at is null`, at most one per asset) and where the asset is registered now, and
    answers `unexpected_reason`: **`checked_out`** (an open assignment to a person, a place or another asset; the item's
    `checked_out` names the holder, the due date and whether it is overdue), else **`in_place`** (registered at the
    counted place or below it), else **`elsewhere`**. The result stays `unexpected` (no new result, no backfill), so the
    founder's open stocktake "Test", whose 14 items were written before the fix, reads correctly after the update without
    scanning again. Chosen over a stored reason because the reason is about the asset now (checked in or out meanwhile),
    and because rows written before the change need no data migration.
  - **Never a Move to where it is registered.** Move (explicit or the `unexpected_action: move` default) applies only to
    `elsewhere` items and misplaced found items whose current place does not contain the counted place; an explicit
    move of a checked-out or in-place item is `422` at `/resolutions/N/action`. Phone and web never offer it.
  - **Check in here**: the new resolution `check_in` (migration 0231 extends the CHECK), only for a `checked_out` item
    with a counted place. Completion calls the custody service's own check-in in the item's savepoint:
    `checkin_location_id` = the counted place, no condition, the default deployable status, note
    `Stocktake "<name>": found here`; history `checked_in`, audit `asset.checked_in`, exactly as a check-in from the
    asset page. It needs `asset:checkin` (`403` otherwise) and acts only inside that permission's location scope, like
    mark lost and move with `asset:update`. Never a default: a checked-out item is ignored unless someone chose Check in
    here for it. The variance's resolutions count `checked_in`.
  - **Flag for review on the server**: `flagged_at` / `flagged_by` on the item (0231) and
    `POST /v1/stocktakes/{id}/items/{item_id}/flag {flagged}` (`stocktake:manage`, any item of an open stocktake, the
    first flagger kept, `409 stocktake-closed` after completion). A flagged item needs attention. This closes the open
    point of ED-52 (Flag kept only on the phone).
  - **Counts and filters**: `checked_out`, `flagged` and `needs_attention` (each item once; the variance number is it);
    item filters `checked_out=true` and `flagged=true`, `variance=true` includes flagged items. The CSV adds the holder,
    the due date and the flag.
  - **Phone**: the sheet of a checked-out asset reads "MOB00019 is checked out to Julie Dahl, but it was found here."
    with the due date or **Overdue**, and **Check in here** (off with the reason without `asset:checkin` or without a
    place), **Ignore**, **Flag for review**, **Open the asset**, **Decide later**; an in-place asset offers Ignore and
    Flag only. Check in here is kept on the phone with Move and Ignore and sent with the completion through the retry
    queue (the decisions file is version 2; version 1 still loads, and a Move it remembers for an item that may not be
    moved is dropped). Flag and its clearing are sent at once through the stocktake's ordered queue, each with its own
    key. The Last line says "MOB00019: checked out to Julie Dahl, found here".
  - **Web**: tabs **Checked out, found here** and **Flagged**; the holder and due date or **Overdue** on the row;
    **Flag** / **Unflag** per row; per-item and bulk **Check in here** (disabled with "needs check-in permission" for an
    Auditor); the plan "mark N lost, move N, check in N and ignore N"; a completed item reads "Checked in here".
- **Rationale.** A checked-out asset in the room is information about custody, not about the register's place: the
  useful questions are "check it in here?" or "leave it with the person", never "move it to where it already is".
  Reading the reason at read time keeps one source of truth (the assignment) and fixes stocktakes already counted.
- **Consequences.** Migration **0231** (`schema.sql`, `data_model.md` 3.10, `schema.prisma` pulled); 0230 was already
  applied on the founder's stack, so it was not edited. Contract: `flagStocktakeItem` (10 Stocktakes operations),
  `StocktakeItem.unexpected_reason` / `checked_out` / `flagged*`, `StocktakeCounts.checked_out` / `flagged` /
  `needs_attention`, `StocktakeItemFlag`, resolution `check_in`, `resolutions.checked_in`; API.md and api-client
  regenerated. API: `StocktakesModule` imports `LifecycleModule` (custody check-in). Tests: see AUDIT B.48, note
  "Checked-out assets found during a stocktake".
- **Milestone.** M3 (0.3.5).

## ED-55. The app redesigned: the phone's palette, System / Light / Dark and accent presets, five tabs, the Assets tab, Home counts and trend

- **Decision** (0.3.6, founder-approved redesign of 2026-12-02 with the accent addition of 2026-12-03;
  `docs/design/mobile-dark-redesign/`).
  - **A visual change.** Every phone screen follows the design: navy surfaces, the violet-to-pink gradient for primary
    actions and highlight cards, mint for the accent, pills for statuses, line icons. Wording, behaviour, status rules,
    permissions, accessibility labels and the retry queue are unchanged. Screens without a design (Stocktakes, New
    stocktake, the counting screen and its sheets, Quick create, Setup QR, Repair) use the same system. Where the design
    is stale the app wins (Home's Stocktake is a working, permission-gated action since 0.3.5, not "soon").
  - **The phone's own palette.** `docs/design/tokens.json` has a namespace `mobile` (colours per scheme, the accent
    presets, radii, sizes) that only `tokens.ts` carries; `tokens.css` and the Tailwind theme are generated exactly as
    before, so the web does not change. The dark scheme uses the design's values except where they fail WCAG AA:
    muted text `#A1AACD` (the design's `#9AA3C7` is 4.32:1 on the raised fill), input and secondary-button outlines
    `#737EAE` (the design's `#4C5585` is under 3:1), secondary text on the gradient `#FAF0FF` (`#F5E8FF` is 4.49:1 on
    the end stop). The light scheme keeps the layout, the gradient and the status roles on light surfaces (bg
    `#F4F5FB`, surface `#FFFFFF`, text `#191E3A`, muted `#545C80`), with darker shades where the dark values fail on
    white (mint accent `#0A7A69` / text `#08705F`; status text ready `#08705F`, checked out `#6D28D9`, on loan
    `#075985`, in repair `#8A4B08`, overdue `#B4123A`, each on its own tint). The ui-tokens contrast test checks 59
    pairs per scheme (text and muted on every surface, the accent, white on every gradient stop, each status on its
    pill and on the surfaces, the text on each solid fill, outlines and focus at 3:1).
  - **Appearance on Me.** **Theme**: System (default, follows the phone), Light, Dark. **Accent colour**: Violet-pink
    (the design, default), Teal, Blue, Orange, Green; each preset is a brand gradient and an accent per scheme and
    drives the primary buttons, the raised Scan button, the active tab, the highlight cards, avatars, links,
    switches and selections; status colours never change. Both choices apply at once (status bar included) and are
    kept on the phone in the store the app already uses (expo-secure-store, keys `at.theme.v1` and `at.accent.v1`;
    the defaults store nothing); signing out or changing server keeps them; no API or web change. Every preset passes
    AA in both schemes (the contrast test runs all 59 pairs for each of the 10 preset-scheme combinations).
  - **Fonts and icons.** Inter (400-700) and JetBrains Mono (asset tags) bundled through expo-font and
    `@expo-google-fonts/*` (in the app, never fetched); the system font shows until they load. Icons are Feather from
    `@expo/vector-icons`; gradients `expo-linear-gradient`; the trend line and the gauges `react-native-svg`. All are
    in Expo Go (`check:expo-go`).
  - **Five tabs.** Home, Assets, the raised gradient Scan button, Loaners, Me, with icons and labels, in the layout (the
    screens end above the bar, which keeps clear of the home indicator). Assets needs `asset:read`; Loaners needs
    `loaner:checkout` (the rule of Home's Loaner pool); a tab a role cannot use is neither shown nor reachable. The
    loaner pools became the Loaners tab (no Back link); a tab switch still checks the sign-in.
  - **Assets tab.** The existing `GET /v1/assets` (tenant, role and location scope on the server): newest change
    first, 25 a page with the cursor, the search `q`, chips All / Available / On loan / Overdue / In repair (the
    filters of the Home counts), pull to refresh, a tap opens the card; an error says so with Try again. No API was
    needed.
  - **Home counts and trend: `GET /v1/assets/summary`** (`getAssetSummary`, `asset:read`, no parameters). Each count is
    the `page.total` of `GET /v1/assets?include_total=true` with a list filter, built from the list's own conditions
    (location scope included), so the numbers match the web's lists: `total` no filter (archived assets excluded, as
    the list's default), `available` `state_type=deployable`, `on_loan` `assigned=true` (any open custody period, loans
    included), `overdue` `overdue=true` (open custody with `expected_return` before today UTC; since 0.6.9 the organisation's today, ED-84; included in on_loan),
    `in_repair` `state_type=undeployable` (opening a repair moves an asset there; other undeployable statuses count
    too: open repairs have no list filter). **Trend**: 12 weekly points, oldest first, `points[i].end` = today minus
    7 x (11 - i) days; `points[i].total` = assets with `created_at` before the end of that day (UTC; since 0.6.9 the end of the organisation's day, ED-84) and not archived at
    that instant (`archived_at` empty or later). The last point equals `total`. Approximations: the location scope of a
    past week uses the asset's current location; an asset archived and later restored counts as never archived. One
    scan of the tenant's assets with `count(*) filter` columns in the request's tenant transaction; no migration or
    index. Home shows the total on the highlight card with the line, the four counts as tiles; offline it shows the
    last answer of this sign-in marked "Last known counts", or dashes before the first; a role without `asset:read`
    sees neither and the server is not asked.
- **Rationale.** The founder tests on a phone through Expo Go, so only modules Expo Go ships are used. A separate token
  namespace keeps the web byte-for-byte unchanged. Counts defined as list filters can be checked on the web and cannot
  drift from the lists; a trend from `created_at` / `archived_at` needs no new history table.
- **Consequences.** Contract `getAssetSummary`, schemas `AssetSummary` / `AssetSummaryPoint` (226 operations), API.md
  and api-client regenerated; web mock handler (the web does not call it). `tokens.json` `mobile`, ui-tokens
  `checkMobileContrast` / `checkMobileAccentContrast`. App dependencies @expo/vector-icons 15.1.1, expo-linear-gradient
  58.0.4, react-native-svg 15.16.0, expo-font 58.0.12, @expo-google-fonts/inter 0.4.2 and jetbrains-mono 0.4.1. Tests:
  AUDIT B.49.
- **Milestone.** M3 (0.3.6).
- **Note 2026-12-03 (founder's change request): eight presets and a splash screen.**
  - **Rose, Purple and Graphite** join the five presets (eight in all, keys of `tokens.mobile.accents`), so Me shows a
    4 x 2 grid of equal tiles (two columns under 360 pt or above font scale 1.3; both divide eight, so no row is
    left with one stretched tile). Rose: gradient `#BE123C` > `#9F1239`, accent dark `#FB7185` (text `#FDA4BC`, a
    pinker rose than the danger text `#FDA4AF`), light `#BE123C` (text `#9F1239`). Purple: a single-hue purple
    `#9333EA` > `#6B21A8` with no pink end, so it reads apart from Violet-pink; accent dark `#C084FC` (text `#D8B4FE`),
    light `#7E22CE` (text `#6B21A8`). Graphite: neutral slate `#475569` > `#334155`; accent dark `#CBD5E1`, light
    `#475569` (text `#334155`). Each passes the 59 pairs in both schemes (16 preset-scheme combinations). The stored
    value is still the preset name in `at.accent.v1`, so the five older values load as before. The web is unchanged.
  - **Splash screen.** `expo-splash-screen` 58.0.15 (in Expo Go SDK 58) with a **placeholder** mark (an asset tag with
    a QR-style code in the Violet-pink gradient) on `#F4F5FB` light and `#1F2440` dark (the screen backgrounds), plus
    a placeholder app icon and Android adaptive icon; all are rendered from `apps/mobile/assets/brand/mark.svg` by
    `apps/mobile/scripts/generate-brand-assets.mjs` and are replaced when the brand exists (F-15, name F-30). An
    in-app launch screen (the same image at the same size, the product name, a spinner) covers the app until the
    fonts, the Appearance choices and the stored session have loaded, then fades out in 240 ms (at once with Reduce
    motion). The native splash is held until the launch screen has drawn in the person's theme (at most 3 s), so a
    store build shows no white flash; Expo Go shows its own loading screen and then the launch screen. Screen readers
    hear "Asset Tracker, loading" once; the overlay is hidden from them and never takes focus.
- **Note 2026-12-07 (performance): the counts are the list's count statements.** The single scan with five
  `count(*) filter (where <list conditions>)` columns ran the custody conditions (`exists` open assignment) as
  correlated sub-plans for every asset, and the plan's cost at 50,000 assets switched on JIT compilation (p95 ~1 s on
  the nightly runner). `assetSummarySql` now selects each count as a scalar sub-select that is exactly
  `assetCountSql` (the statement of `include_total=true`), so the equality with the list's `page.total` is literal
  and the planner uses semi-joins; the trend is still one scan in the scope (assets archived before the first point
  and created after the last left out). No migration (a `(tenant_id, created_at, archived_at)` index was measured and
  not needed). AUDIT B.49 note 2026-12-07.

## ED-56. The minimum app version: `X-App-Version`, `426 app-update-required`, Update required

- **Decision** (0.3.6, M3-QA-03 minimum-version part; F-08 keeps over-the-air updates and their signing for M6).
  - **Where the server says it.** Both in `GET /v1/capabilities` (`mobile.min_app_version` as before, new
    `mobile.latest_app_version`, `null` when not configured), which the Connect screen already reads, and on **every
    answer to a request that carried `X-App-Version`**: `X-App-Min-Version` and, when configured,
    `X-App-Latest-Version`. A signed-in app therefore learns a raised minimum on its next request (a tab switch, the
    app back to the front, a drain of the queue), without a restart and without an extra call. No credential is needed
    to read either, and both are the same for every tenant (environment, not tenant settings).
  - **Enforcement.** A request whose `X-App-Version` (`a.b.c`) is below the minimum is refused with **`426`**, problem
    `app-update-required` (extension `min_app_version`, and `latest_app_version` when set), by a Fastify `onRequest`
    hook that runs before routing and authentication, so nothing is read or written and an old app's queued write can
    never be applied with a semantic the server no longer has. Exempt: `/v1/capabilities`, `/v1/health`,
    `/v1/version`, `/v1/openapi.json`, `/healthz`, `/readyz`. A request without the header (the web app, scripts,
    integrations, apps up to 0.3.5) or with a malformed one is never checked, so the web is unaffected. The status is
    426 although no protocol `Upgrade` is offered: a distinct status lets every client (and a proxy log) tell "update
    the app" from a refusal without reading the body; the contract documents it on every operation.
  - **Configuration.** `MOBILE_MIN_APP_VERSION` (default `0.3.1`, unchanged) and new `MOBILE_LATEST_APP_VERSION`
    (default unset: no banner); a latest older than the minimum is refused at start-up. The app version is also put on
    the request context, so every log line of the request carries `app_version`.
  - **The phone.** `src/lib/app-version.ts` (plain TypeScript, also run by the live tests in Node): the
    `AppVersionGate` and a `fetch` wrapper; `src/lib/app-update.ts`: the app's one gate (reset when the server
    changes), passed to the `AuthClient` by the session. The wrapper adds `X-App-Version` (app config `expo.version` through expo-constants) to every request to the server (sign-in,
    tokens, API calls, the Connect checks; never the presigned photo upload, another host) and reads the headers and
    the 426. The `AuthClient` turns a 426 into `UpdateRequiredError`, a kind of `NetworkError`: to the retry queue it
    is "no answer", so the action stays queued with its key and body (state waiting, "Waiting for the app update") and a
    drain stops at the first refusal; photos waiting for upload are kept the same way. The sign-in and the queue
    survive: nothing is wiped. **Update required** (`UpdateRequiredScreen`, in the 0.3.6 design system, `accessibilityViewIsModal`, the
    screens underneath hidden from screen readers but kept mounted) says the version the phone has and the one
    needed, how many actions are kept, and how to update: **Update the app** opens the store page of the platform
    from `expo.extra.links.storeIos` / `storeAndroid`; in Expo Go (no store page for this app) or while no store link
    is set it explains how to load the newer version. **Check again** reads the capabilities and, if the minimum was
    lowered, lets the app go on and sends the queue. Between the minimum and the latest release Home shows "A newer
    version is available" with **Not now**, remembered per version (`at.update-dismissed.v1`); Me > About shows the
    version and "x.y.z available" / "Update required". The Connect screen's "app too old" names both versions.
  - **Links from app config.** `expo.extra.links` (`storeIos`, `storeAndroid`, `privacy`, `support`; HTTPS only, empty
    until the founder publishes them, F-24 / F-11 / F-27) feed Update required and Me's new **About** rows (App version,
    Privacy policy, Help and support), the in-app links the stores require (store-readiness.md).
- **Rationale.** The capabilities alone are read only at Connect; a header on every answer reaches a phone that stays
  signed in for weeks, at no cost and with no polling. Refusing on the server protects data from an app that no longer
  matches the API even if the app's own check failed; keeping refused writes in the queue honours ED-47 ("nothing the
  person did is lost"). Store pages belong to the one store app, not to a tenant, so they live in app config.
- **Consequences.** Contract: problem code `app-update-required` (426), response `AppUpdateRequired` on every operation
  built by `addOp`, headers `AppMinVersion` / `AppLatestVersion`, `Problem.min_app_version` / `latest_app_version`,
  `CapabilitiesResponse.mobile.latest_app_version` (required, nullable), a "Mobile app version" section in the
  description; API.md and api-client regenerated; shared schema and header names in `@assettracker/schemas`; web mock
  `GET /v1/capabilities` (the web never calls it). `app.json`: `extra.links`, and from the store-readiness assessment
  `ios.config.usesNonExemptEncryption: false`, `android.blockedPermissions`, reworded permission texts. No migration,
  no new app module (Expo Go). Tests: AUDIT B.52.
- **Milestone.** M3 (0.3.6).

## ED-57. Web camera scanning: the browser's detector, else ZXing WebAssembly served by us, through the scan field's own handler

- **Decision** (0.3.7, M3-WEB-01; "Should" since 2026-11-17, architecture section 3).
  - **Where.** A **Scan with camera** button beside every web scan field: the **Scan assets** panel (reachable from the
    top bar on every width, so also from a phone or tablet browser), stocktake counting (`StocktakeScan`) and the loan
    desk's Device and Return fields. Not beside the top bar's own field: that field is hidden below `sm` and the panel
    is one click away on every width.
  - **Same path as a typed code.** The dialog hands each decoded text to the screen's own scan handler:
    `scan.scan(code, 'panel')` in the panel (so the open / check-out / check-in modes, the 800 ms duplicate rule, the
    announcement and the batch log are the same), `send` in stocktake counting (a fresh `Idempotency-Key` per scan), the
    desk's `onScan` (device first, else the borrower). The handlers now return what they did (`ScanResult` /
    `{ ok, message, tone }`) so the camera window can show it while it covers the page.
  - **One read or continuous.** The panel's **Open each asset** mode is single-read: the camera stops and the dialog
    closes as soon as a code is read, then the asset opens. Everything else (stocktake, desk, panel check-in and
    check-out) is continuous, with the phone's `ScanGate` copied to `apps/web/src/lib/scan/camera/gate.ts`: no new read
    while one is being handled, the same code ignored for 2 s from its latest sighting, another code at once.
  - **Decoder.** `createDecoder` uses `window.BarcodeDetector` when `getSupportedFormats()` includes `qr_code`,
    `code_128` and `data_matrix` (Chrome / Edge on Android, macOS, ChromeOS), asking only for the phone's formats
    (QR, Code128, DataMatrix, Code39, EAN-13) it has; otherwise the **`barcode-detector` ponyfill** (3.2.5, MIT) on
    **`zxing-wasm`** (3.1.8, MIT), loaded by `import('barcode-detector/ponyfill')` on the first camera opening (its own
    43 kB chunk; no page pays for it before). The ponyfill defaults to fetching `zxing_reader.wasm` from jsDelivr; we
    override `locateFile` with `new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url)`, which the bundler
    emits as a hashed same-origin file under `/_next/static/media/` (immutable caching, works in the static export, no
    third-party request, no copy script). `zxing-wasm` is therefore a direct web dependency pinned to the version
    `barcode-detector` uses.
  - **Camera.** `getUserMedia` with `facingMode: environment` (or the chosen `deviceId`), no audio, 1280x720 ideal;
    the switcher only with more than one video input, the torch only when the track's capabilities say so. The stream
    is stopped on Close / Escape, on unmount, on a pathname change, after a single read, and when a camera granted
    after the dialog closed arrives late. Frames are decoded every 120 ms; 15 decoder failures in a row count as
    "this browser cannot scan". Closing returns focus to the button (the dialog has no Radix trigger, so
    `onCloseAutoFocus` does it).
  - **Problems in plain words**, decided before asking where possible: an insecure page (`window.isSecureContext`
    false, i.e. `http://` other than localhost, which is what a phone gets on the LAN address) says why and points to
    the mobile app, https or `http://localhost`, and never calls `getUserMedia`; then denied (`NotAllowedError`, with
    Try again), no camera (`NotFoundError` / `OverconstrainedError`), in use (`NotReadableError`), unsupported (no
    `mediaDevices`, or no decoder could be loaded), failed.
  - **Timings** (`src/lib/scan/camera/timings.ts`, the twin of the phone's `ScanTimings`, ED-45): per camera read the
    time from the decoder reporting the code to the handler's result being on screen (the phone's measure), plus the
    decoder's own time on that frame and which decoder it was. Memory only, last 20, no codes, never sent; logged to the
    console in development; shown in a closed **Scan timings** section of the camera dialog (last five, median, decode
    median and decoder).
- **Rationale.** The ponyfill has the native detector's exact API, so one code path serves both; it is actively
  maintained (both packages released in November 2026) and is what `expo-camera` already uses for the phone app's web
  build, so the lockfile already held these versions; zxing-cpp (C++ to WebAssembly) reads DataMatrix and worn or
  small codes better and faster than the JavaScript port. **`@zxing/browser` was rejected**: it needs no WebAssembly
  (no CSP change), but `@zxing/library` underneath is in maintenance mode, slower on full frames and weaker on
  DataMatrix, and its own reader API would have meant a second code path. Serving the `.wasm` ourselves keeps the app
  working without access to a CDN and tells no third party who scans.
- **Consequences.** No API change, no migration. **CSP:** none is deployed yet (Caddy and CloudFront set it from M4;
  architecture section 9); compiling WebAssembly under a CSP needs `'wasm-unsafe-eval'` in `script-src` (not
  `'unsafe-eval'`), and the `.wasm` fetch is same-origin (`connect-src 'self'` suffices); the architecture's CSP note
  now says so. The loan desk's two fields wrap their buttons on narrow screens. iOS Safari still lacks
  `BarcodeDetector` and uses the fallback. Not verified on real devices (checklist 0.3.7). Tests: AUDIT B.53.
- **Milestone.** M3 (0.3.7).
## ED-58. The operator console: a separate sign-in, a separate database role, counts only

- **Decision** (0.4.0, M4-TOPS-01; plan decision 29: the Cloud beta is invite-only, so organisations are created by us).
  - **Who.** Operators are our own staff, never a tenant login. Accounts live in `identity.operator_account` and are
    created, reset (new password and new TOTP secret, sessions ended) and disabled **only by the CLI**
    (`operator:create|reset|disable|list`), over the owner connection (`MIGRATOR_DATABASE_URL`). The console's own role
    has no INSERT on that table and may update only `totp_last_used_step`, `last_login_at`, `updated_at`; there is no API
    that creates an operator. The CLI generates the password (24 random bytes, base64url) and the TOTP secret and prints
    both once, so neither is typed on a command line; the secret is envelope-encrypted with the api's master key
    (context `operator-totp:<id>`).
  - **Sign-in.** `POST /v1/operator/auth/login` takes email, password **and** the authenticator code in one request: MFA
    is not optional and there is no enrolment step. Any wrong value, an unknown or a disabled account answer the same
    `401 invalid-credentials` after one password verification of equal cost. A code's time step is accepted once
    (replay). Throttling as the tenant sign-in (`LOGIN_MAX_FAILURES_PER_ACCOUNT` per email since its last success,
    `LOGIN_MAX_FAILURES_PER_IP` per IP, both in `AUTH_THROTTLE_WINDOW_MINUTES`), counted from the operator audit log
    where every attempt is written; no separate counter table (amended 2026-12-16: per address, in the sign-in pool's
    throttle table, see ED-68). The breached-password check does not apply: the password
    is generated (it is still passed through the policy by the CLI).
  - **Session.** Its own table (`identity.operator_session`, token hash only), its own cookie `__Host-at_operator`
    (`at_operator` with `SESSION_COOKIE_SECURE=false`), `SameSite=Strict`, 15 minutes idle and 4 hours absolute
    (`OPERATOR_SESSION_IDLE_MINUTES`, `OPERATOR_SESSION_ABSOLUTE_HOURS`), its own CSRF token (a different derivation from
    the tenant one), required on every mutation.
  - **Routes.** `/v1/operator/*`, access rule `operator` (`@OperatorOnly()`, contract `x-operator: true`, scheme
    `operatorSession`). The tenant `AuthGuard` returns early on that rule without reading any tenant credential and
    without setting a tenant principal (so no tenant transaction, no idempotency scope); the global `OperatorGuard` acts
    only on that rule and reads only the operator cookie. A tenant session, phone token or API key on an operator route
    and an operator session on a tenant route are therefore both `401` (and a planted token fails the other table's
    hash lookup). The role matrix test proves `decideAccess` forbids every operator operation to every tenant principal.
  - **The database role.** A third login role, `app_operator` (01-roles.sql; the migrator cannot create roles), with
    its own pool through PgBouncer (`OPERATOR_DATABASE_URL`, its own userlist entry; transaction pooling needs nothing
    else since there is no session state). Migration 0232 grants it the four operator tables and SELECT on
    `identity.tenant_directory`, nothing in schema `app` (not even USAGE) and no other identity table; `app_user` gets
    nothing on the operator tables. `auditRoles` (schema:lint, migrate) checks the exact privilege set both ways. A
    second `TenancyService` instance on that pool is used only through `withPreTenantTx`. Without the URL the console
    is off (`404`).
  - **Counts without tenant access.** The list shows name, status, plan, active assets (not archived), users (not
    archived), the first owner's email and status, and the creation date. The counts are taken by the **system** on the
    application pool: one tenant transaction per organisation under RLS, `count(*)` only, plus the owner row; the result
    is stored in `identity.tenant_overview`, which is all the console reads. Refreshed when older than a minute: the full list first counts the organisations never
    counted (newest first, at most 200 per request), a search counts only the rows it shows (so a search by name
    finds a never-counted organisation only after a full list; its slug always matches). No SECURITY DEFINER function (banned by the schema lint, and the
    owner is bound by FORCE RLS) and no policy for the role on tenant tables.
  - **Actions.** Create runs `bootstrapTenant` (the one code path of the CLI and the seed) with a new `onCreated` hook
    that queues the owner's invitation mail in the same transaction; an existing slug is `409` (never a silent reuse).
    Resend replaces the owner's pending invitation with a fresh single-use link (only while the owner is `invited` and
    the organisation active) and writes `invitation.resent` to the organisation's own audit log as `system`. Suspend /
    reactivate use `ControlPlaneService.setTenantStatus` (M1-TEN-07): requests (session, phone token, API key, sign-in)
    and jobs (worker skip, scheduler fan-out) of a suspended organisation were already refused by the existing checks;
    the e2e test now proves it end to end, and that reactivation restores them. Nothing is deleted.
  - **What a suspended organisation's people see** (amended 2026-12-04 after the checklist run, AUDIT B.60). One
    answer for every credential: **`403 tenant-inactive`** with the detail "This workspace is not active. Contact your
    administrator." for a sign-in whose password was right (browser and phone), every request of a browser session
    (whichever way it began: signing in or accepting an invitation; both pass the same check after the session's own
    validity, so an expired or revoked session is still `401` first), a phone's access token **and its refresh** (it
    was `401 device-signed-out`, which signed the phone out) and an API key. The credentials are kept (the refresh token
    is not spent), so a reactivation lets them in again. Exception: **sign-out** (`POST /v1/auth/logout`,
    `@AllowInactiveTenant()`) still ends a browser session or phone of a suspended organisation (it was refused, so a
    "signed out" session came back to life on reactivation), and `GET /v1/auth/me` of a browser session answers the same
    `403` with the session's `csrf_token` (sign-out needs it after a reload). The web treats the code as its own auth
    state (`tenant_inactive`, never the "server did not answer" error): a full page "This workspace is not active" /
    "Contact your administrator." with **Sign out**, and the sign-in page and its later steps show the same sentence;
    the phone shows the same full screen over the signed-in area, keeps its sign-in and its retry queue, and returns
    by itself on the next check after a reactivation. Other `403`s keep the generic "You do not have access to this.".
    The run's note that a session made by signing in got `401` instead could not be reproduced: both kinds of session
    get the same answer from the same check (e2e for both); a `401` there means the session itself had already ended
    (for example 30 minutes idle, `SESSION_IDLE_MINUTES`) before the reload.
  - **Audit.** `identity.operator_audit` (append-only for the role): operator, action, organisation, time, IP, user
    agent, request id, outcome (`succeeded` / `failed`, a refused action too) and a small detail. Readable at
    `GET /v1/operator/audit-events` (cursor). The operator audit row is written after the action in its own transaction
    (another role, another connection): a crash between the two would leave an action unaudited; accepted for the beta.
  - **Plan.** No billing before M6: `Entitlements` gains `plan`, the stub returns `beta` / "Beta".
  - **Web.** `/operator`, `/operator/login`, `/operator/audit`, outside the app shell and the tenant session, with its
    own API client and CSRF memory (an operator `401` never signs anybody out of the tenant app); a tenant `?next=` can
    never point at `/operator`.
- **Rationale.** The story's guarantee ("no access to tenant data") is only as strong as the weakest code path; with a
  role that cannot even see schema `app`, a bug or injection in the console cannot read tenant rows. A separate login
  role (rather than `SET LOCAL ROLE` from `app_user`) also keeps `app_user` away from operator sessions, because
  `app_user` cannot switch into the operator role. The few things the console must do inside an organisation run as
  fixed system operations, never as queries shaped by operator input.
- **Consequences.** An existing database needs the role before migration 0232 (which refuses to run without it):
  compose re-applies `01-roles.sql` on every `up` (one-shot `postgres-roles`); elsewhere run it as the superuser
  (runbook `engineering/operator-console.md`). New env `OPERATOR_DATABASE_URL`, `OPERATOR_SESSION_*`; CI passes the URL.
  ED-05 (a narrow role for `identity` lookups) is not done by this change; `app_user` still reads the tenant identity
  tables. Tests: AUDIT B.54.
- **Milestone.** M4 (0.4.0).
- **Amended 2026-12-11 (founder), in 0.6.7: the operator audit log as useful as the organisation's** (AUDIT B.87).
  - **Every action named.** `apps/api/src/operator/operator-actions.ts` lists every action written to
    `identity.operator_audit` (22: the console, the sign-in pool for Razorpay and support requests, the scheduler, the
    retention CLI); the contract's `OperatorAuditEvent.action` is that enum (a unit test compares them and scans the
    api for a writer of an unlisted action), and the console names each one (`lib/operator/audit-labels.ts`, a
    compile-time check that every enum value is in an action group and a unit test that each has words). A support
    request is named from its detail ("Support viewed assets", "Support changed people", "Support was refused
    (read-only)"); an unknown action of a newer API shows its code.
  - **Read model.** An entry also answers `user_agent`, `request_id` and `group`. Filters `operator_id`, `action`,
    `outcome`, `from` (inclusive), `to` (exclusive) and `support_session_id` join `organisation_id`, all bound to the
    cursor. The detail is redacted on read like the organisation's audit log (`redactSensitive` by key) and a
    token-like segment of a support request's `path` (32+ URL-safe characters, not a uuid) becomes `[REDACTED]`.
  - **Support requests grouped by the API, not the page.** `group=support_session` returns the requests of one
    session as one entry placed at its latest request, with `group` = count, refused count, first and last time; the
    other entries as they are. The grouping aggregates every request that matches the filters (one `GROUP BY` on
    `detail ->> 'session_id'` through the new `(action, at, id)` index), then merges with the other entries in
    `(at, id)` order; the keyset applies to each line's own `(at, id)`, so pages are exact and a session never appears
    twice or splits across pages. Rejected: grouping on the client over a page (a session's requests span pages, the
    page sizes would vary and "N requests" would be wrong) and the support-sessions list (`GET
    /v1/operator/support-sessions`: the latest 50 sessions, no filters, no paging). A group opens with
    `support_session_id` + `action=operator.support.request` and the same filters, so it adds up to its count.
  - **Export.** `GET /v1/operator/audit-events/export`: the filtered list as CSV (the exports' RFC 4180 writer, byte
    order mark, formula guard), one line per entry, never grouped, at most 100,000 lines, read in pages of 1000;
    synchronous and not audited (the operator log is the console's own record, no tenant data). XLSX was not asked for.
  - **Operators.** `GET /v1/operator/operators` lists the operator accounts (name, email, last sign-in) for the filter.
  - **Migration 0680** (expand-only): `operator_audit_operator_idx (operator_id, at desc, id desc) where operator_id is
    not null` and `operator_audit_action_idx (action, at desc, id desc)`; plain `CREATE INDEX` (a control-plane table of
    operator actions).
  - **Web.** Filters in the address (`organisation`, `operator`, `action`, `outcome`, `from`, `to`, `session`,
    `group=off`), the When and who / Action / Organisation / Outcome / IP / Details table, a group line with **Show the
    requests**, the drawer (facts, a Changes table for `before` / `after`, the other fields by name, "Hidden" for a
    secret, **Show this support session**), **Export CSV**. `Select` options take an optional `group` heading.

- **Amended 2026-12-11 (founder), in 0.6.8: Support requests, the console's first read of customer content**
  (AUDIT B.89). A **Support requests** page (nav item between Sign-ups and Audit log, `/operator/support-requests`)
  lists the Contact support messages (ED-83) of every organisation, newest first: the reference, when it was received,
  the organisation (its name links to its row in Organisations, `?q=<slug>`), the person (name, email, roles), the
  subject, the start of the message; a drawer with the whole message, the app version and the browser, a `mailto:`
  "Reply by email" and "Only this organisation". Filters: organisation, subject, received from / to (UTC days,
  inclusive), kept in the address; 25 a page, "Load more". `GET /v1/operator/support-requests`
  (`listOperatorSupportRequests`; `organisation_id`, `category` as a comma list, `from`, `to`, cursor bound to the
  filters).
  - **The console still reads no tenant table.** The rule of this decision holds: `app_operator` has no USAGE on schema
    `app`. The page reads `identity.support_request_lookup` (migration **0700**), a control-plane copy of each message
    (the reference, the organisation's id and name when sent, the person's id, name, email and roles, the subject, the
    message, the app version, the user agent and the time). `app_operator` holds SELECT on it, nothing else; the role
    audit checks the exact set.
  - **Who writes the copy.** The api, in the request that stores the message, on the sign-in pool (`app_identity`,
    INSERT only, blind like the security log), **last inside the tenant transaction** after the row, the audit entry
    and the outbox event (ED-61 rule 4, the pattern of `identity.support_grant_lookup`): a failure rolls the message
    back; only a failure of the tenant commit itself after the copy committed can leave a copy without its row (the
    person then sees an error and sends again; the operator sees the copy). Rejected: the outbox subscriber that mails
    the message (it runs in the **worker**, which has no sign-in pool; giving the worker `app_identity` widens it for
    one table) and a grant to the runtime role `app_user` (a SQL injection in a tenant query could then forge requests
    for any organisation). Existing messages are backfilled by the migration, per organisation under its RLS context.
  - **Customer content in the control plane.** The message is what the customer chose to send to us; the same text
    already goes to the support mailbox with the same details (ED-83), so the copy adds no reader beyond our staff and
    nothing secret (no session, token, key or IP). It is deleted with the organisation (the purge's table list) and a
    person's copies with that person's erasure (DSAR, ED-62; "Delete my account", ED-80): `app_retention` SELECT,
    DELETE. The organisation's own `app.support_request`, its data export (`support_requests`) and its audit entry are
    unchanged.
  - **Not audited as a read.** No list of the console writes to the operator audit log (organisations, sign-ups,
    support grants and sessions, the audit log itself); the operator audit records actions and sign-ins. Reading a
    message the support mailbox already holds is not an action on the organisation. A support SESSION's requests stay
    audited per request (ED-82): that is a look into the organisation's data, which this page never is.

## ED-59. Switch organisation: same email, the target login's own second factor, a new sign-in, audited on both sides

- **Context** (M4-TOPS-02, Cloud beta exit criterion "a person with logins in two organisations switches between
  them on web and phone"). A login is per organisation: `identity.login_identity` (email, tenant, user), its own
  `credential` (password), its own MFA factor and recovery codes. The same email may have logins in several
  organisations (the sign-in's choose-organisation step, which lists only the organisations whose password matched).
- **Decision** (0.4.0).
  - **API.** `GET /v1/auth/organisations` (self-service): the current organisation first, then every organisation a
    switch can reach, by name, each with `mfa_required`. `POST /v1/auth/switch` (browser session; CSRF; no
    `Idempotency-Key`, the answer carries secrets): a new session cookie and `csrf_token`. `POST /v1/auth/mobile/switch`
    (the phone's access token): a new token pair (`MobileTokenResponse`) for the same device and client. Both answer
    `mfa_required` (nothing changed yet) when the target login has a factor and no code was sent. No migration.
  - **Who may switch, to what.** Only a signed-in person (session or mobile, never an API key; the browser endpoint
    refuses a phone token and the reverse), from a **full** session (a session limited by a pending MFA enrolment is
    refused by the guard), and never on an organisation's own hostname (`TENANT_HOST_SUFFIX`: a session of another
    organisation would not work there; the list then shows only the current one and a switch is `403`). The target is
    a login of the **same email** (`login_identity.email_lower`) that is `active`, whose user is active and not
    archived, whose organisation is `active` in the directory and the control plane, that **has a password**
    (`credential` exists: the person accepted the invitation or reset the password from their own mailbox; a login an
    administrator created but nobody took up is not reachable) and is not locked (`locked_until`). Anything else is
    `404 not-found`, the same answer as an organisation that does not exist (and a control-plane security event
    `other` / `organisation_switch_refused`); the current organisation is `409 conflict`.
  - **Re-authentication.** **No password** is asked: the live sign-in of the same email is the proof, and every
    password of that email can be reset from the same mailbox anyway. The **target login's own second factor** is
    asked when it has one (TOTP or one of ITS recovery codes, with the replay protection of the sign-in); passing MFA
    in the source organisation proves nothing in the target. A wrong code is `422 mfa-invalid-code` (never `401`,
    which the clients read as "signed out"), throttled on the same per-account and per-IP buckets as the sign-in's
    second step and logged `mfa_failed`. If the target organisation requires MFA and the login has not enrolled, the new
    session is limited exactly as after a sign-in (enrol first). The new sign-in keeps the **absolute end** of the one
    it replaces, so switching back and forth never keeps a person signed in longer than one sign-in.
  - **The old sign-in ends.** The target's half (checks, factor, new session or mobile session and tokens, audit) is
    one transaction of the target tenant; then the source's session is revoked in a transaction of the source tenant.
    Each half runs under its own tenant's RLS context (FORCE RLS, PgBouncer transaction pooling unchanged); the
    target's transaction passes `locationScope: null` explicitly, so a location-scoped source never narrows (or leaks
    its scope into) the target.
  - **Audit.** Each organisation's audit log gets its half: `auth.organisation.switched_out` (source; the old session
    id, the client) and `auth.organisation.switched_in` (target; the new session id, the client, whether and how MFA was
    verified). **Neither row names the other organisation**: an organisation's administrators must not learn which other
    organisations their people belong to. The two rows carry the same `request_id`, and the control-plane security log
    (`identity.security_event`, event type `other`, `detail.event = organisation_switched`) records both tenant ids,
    so the operator can link them without reading either tenant's data. A phone's switch also writes
    `session.mobile.created` (`via: organisation-switch`) in the target.
  - **Web.** **Switch organisation** in the user menu only when the list has two or more entries; the user menu now
    names the current organisation. The dialog lists only the other organisations, then the target's code when it
    asks for one. After a switch the browser forgets what it kept of the previous organisation (the query cache, the
    command palette's recent assets, the loaner desk's pool, the stocktake count plans; preferences such as the theme
    stay), writes a signal that makes **its other tabs reload** (their screens show the previous organisation and
    their CSRF token died with its session, so they could not change anything anyway), and loads the app again at the
    dashboard with `location.replace` (Back does not return to the previous organisation's page).
  - **Phone.** **Switch** on the Me tab's Organisation row only with two or more organisations. **The switch is refused
    while the retry queue holds anything** ("N actions are waiting to be sent; send them first", with Open the queue):
    a queued action belongs to the sign-in it was taken in (ED-47 binds the queue file to server + sign-in), and per
    organisation queues would mean a queue the person cannot see or send until they switch back. As a second line, the
    queue's requests go through `AuthClient.fetchFor(sessionId)`: once the phone holds another sign-in they are not
    sent (`SessionChangedError`, "no answer" to the queue), so an action can never leave with another organisation's
    token. After a switch the session wipes the memory caches (asset card hand-off, label names, scan timings, Home's
    counts), replaces the signed-in stack with a wait screen (every screen and its state of the previous organisation
    unmounts) and lands on Home; the retry queue and the stocktake memory close and reopen bound to the new sign-in
    (their files of the previous one are wiped on reopen; a stocktake itself stays on the server). A request or a
    token refresh still on its way with the old token never signs the phone out of the new sign-in nor stores the old
    sign-in's tokens over the new ones. The minimum-version header (ED-56) is sent on the switch like on every request.
- **Rationale.** Asking for the password again would be safe but clumsy (and the passwords may differ per
  organisation: the person would need to remember which). The live sign-in of the same mailbox owner is as strong as a
  password-reset link; what it cannot prove is a second factor that belongs to another login, so that is asked.
  Requiring a credential on the target stops an organisation's administrator from creating a login for someone
  else's address and having it appear as a switch target. Blocking the switch with a waiting queue keeps ED-47's
  "exactly once, to the right place" without a second queue model.
- **Consequences.** Contract: three operations, schemas `OrganisationChoice`, `OrganisationList`,
  `SwitchOrganisationRequest`, `SwitchOrganisationResponse`, `MobileSwitchOrganisationResponse` (API.md, api-client);
  web mock; no migration; no new app module (Expo Go). **Later:** when OIDC / SAML sign-in arrives (M6), a session
  that came from an organisation's identity provider must not switch without the target's own credential (an
  organisation's IdP could assert any address); the switch then needs the target's password or its own IdP. Tests:
  AUDIT B.55.
- **Milestone.** M4 (0.4.0, Cloud beta).

## ED-60. First-run onboarding: one row per organisation, activation events written once, timestamps only for the operator

- **Context** (M4-TOPS-03; plan decision 20, the beta metrics; decision 29, invite-only Cloud beta). The operator
  console (ED-58) creates an organisation and invites its first owner. That owner needs a short set-up (organisation
  details, currency, invite teammates, import, first labels), every step skippable and reachable again; and we need
  the activation events of the beta (first asset, 100 assets, first label printed) per organisation, in a form the
  operator console may show without breaking its "no tenant data" rule.
- **Decision** (0.4.0).
  - **Where the state lives.** A tenant table, `app.tenant_onboarding` (migration 0233): primary key `tenant_id`, FORCE
    RLS and the standard policy like every tenant table, so it is covered by the isolation harnesses (catalogue probe,
    route replay, scoped replay). It holds the guide (`guide_status` `open` / `completed` / `dismissed` /
    `not_offered`; `guide_started_at`, `guide_completed_at`, `guide_dismissed_at`; `steps` jsonb
    `{"<step>": {"state": "done"|"skipped", "at": ...}}`, a missing key is a step to do) and the activation timestamps
    (`first_asset_at`, `hundred_assets_at`, `first_label_printed_at`). Not `app.tenant.settings`: that row's version is
    the ETag of the custody and file settings, and an asset created on the hot path must not make an administrator's
    settings form stale.
  - **Who gets the guide.** `bootstrapTenant` (operator console, `cli tenant:create`) creates the row with the guide
    `open`, in its transaction; the demo seed passes `offerSetupGuide: false` (`not_offered`). An organisation created
    before 0233 has no row: the first activation event creates it `not_offered`, so an organisation already in use is
    never pushed into a guide; an administrator can still open it from Settings. No backfill (the owner is bound by
    FORCE RLS, and history is not a recorded event): such an organisation records its activation events from the next
    asset or label sheet on.
  - **Activation events, once.** Written in the transaction of the change that causes them: the registry facade's
    `createInTx` (every asset creation path: form, API, import, receipt units, clone, phone quick-create) and the label
    worker when a batch becomes `ready` (the "first label printed"; we cannot know when paper leaves the printer). Each
    timestamp is set only while null and only when no other open transaction holds the row (`update ... where ... is
    null and exists (select ... for update skip locked)`): the hot path never waits (that other transaction is setting
    the same timestamp; if it rolls back, the next event sets it). Once both asset milestones are set an asset creation
    costs one primary-key read. "100 assets" counts assets not archived (the operator console's "active assets") and
    includes the asset just written.
  - **Guide API** (tag Organisation): `GET /v1/onboarding`, `POST /v1/onboarding/start` (status `open` from any status,
    the first opening recorded), `POST /v1/onboarding/dismiss` (only from `open`, the first time kept),
    `PUT /v1/onboarding/steps/{step}` (`done` / `skipped` / `pending`; no step left completes the guide, the first
    completion kept; `pending` reopens a completed guide). The row is locked for each change (two administrators never
    lose a step); audited (`onboarding.step_updated`, `onboarding.dismissed`, `onboarding.opened`). The guide is shared by
    the organisation's administrators.
  - **Name and currency.** `GET/PUT /v1/settings/organisation` (`If-Match` on the tenant version, like the other
    settings; audited `tenant.updated` with an outbox event). The currency must be an ISO 4217 code the runtime knows
    (`Intl.supportedValuesOf('currency')`); amounts already recorded keep their own currency and are never converted.
  - **Permission.** New `organisation:manage`, in `ORG_ONLY_PERMISSIONS` (a location-scoped Administrator is a location
    administrator and never gets it); only the Administrator role (`*`) holds it, so no role bundle or provisioning
    changed. All six operations need it.
  - **The operator console sees timestamps only.** When the system refreshes an organisation's counts (ED-58: one tenant
    transaction under RLS as `app_user`), it also reads the onboarding row and copies the seven timestamps and the
    guide status into new columns of `identity.tenant_overview`; the console reads only that table, as before. No new
    grant, `app_operator` still has nothing in schema `app` (tested), and the role audit is unchanged. The list shows
    them in an **Activation** column; `OperatorOrganisation` gains `activation` and `setup_guide`.
  - **Web.** Settings > **Set-up guide** (a settings section, permission `organisation:manage`): five steps, each with
    Skip; the name and currency steps save through the organisation settings, **Invite your team** opens the
    invitation form of Settings > Users, the import and label steps link into the import wizard (its first screen has
    the templates) and the asset list (Print labels). The first visit records the start. The dashboard shows a card
    while the guide is `open`, with Hide; **the first time** (open, never started) the dashboard takes the administrator
    to the guide with `router.replace`: that is the invited owner's first sign-in (the invitation lands on the
    dashboard). Other roles never request the guide. Settings > Organisation lets the Administrator change the name and
    currency. The phone is unchanged (owners set up on the web).
- **Rationale.** A tenant table keeps the organisation's own facts where RLS and the isolation harnesses already guard
  them, and the operator keeps reading only control-plane tables, as ED-58 requires; the price is that the console's
  dates are up to a minute old. Recording at the source (rather than deriving dates from the assets later) gives
  "recorded once" without scanning history and survives archiving; the skip-locked update keeps the asset hot path free
  of a per-organisation lock.
- **Consequences.** Migration 0233 (tenant table, seven `tenant_overview` columns); contract: 6 operations, schemas
  `OrganisationSettings`, `OrganisationSettingsUpdate`, `Onboarding`, `OnboardingStep`, `OnboardingStepUpdate`,
  `OnboardingActivation`, and two `OperatorOrganisation` members (244 operations); the custody and file settings share
  the tenant version with the name and currency (a rename makes their ETag stale). **Later:** M6 public sign-up
  (M6-TOPS-01) reuses the same guide; funnel events of sign-up itself stay there. Tests: AUDIT B.56.
- **Milestone.** M4 (0.4.0, Cloud beta).

## ED-61. The sign-in tables get their own narrow role and pool; `app_user` keeps only the directory (closes ED-05)

- **Context** (M4-DB-01, hard gate before real partner data on the Cloud beta). Until now the runtime role `app_user`,
  which every tenant query of the api, the worker and the scheduler runs as, also read and wrote the `identity`
  tables of authentication through the same pool (ED-05, accepted for M1). A SQL-injection flaw in any tenant query
  could then read a password hash, or worse forge a row that signs somebody in to ANY organisation: a session or a
  phone token with a known hash, a new password, an email lookup pointing an attacker's address at another
  organisation's administrator (then a reset link), a reset or invitation token, an API-key lookup.
- **Decision** (0.4.0).
  - **A fourth login role, `app_identity`** (`01-roles.sql`, idempotent, dev password only; compose re-applies it on
    every `up` through `postgres-roles`, PgBouncer re-reads its user list through `pgbouncer-reload`), with its own
    pool through PgBouncer and its own variable **`IDENTITY_DATABASE_URL`**, given to the **api role only**
    (required there: the api refuses to start without it; worker and scheduler never touch these tables). NOINHERIT,
    member of nothing, owns nothing, no USAGE on schema `app`: it cannot name a tenant table.
  - **Exact grants** (migration 0240, which refuses to run without the role, like 0232):

    | `identity` table | `app_identity` | `app_user` (before -> after) |
    |---|---|---|
    | `tenant_directory` | SELECT, UPDATE (`status` only) | SELECT, INSERT, UPDATE -> **SELECT, INSERT** |
    | `login_identity` | SELECT, INSERT, UPDATE, DELETE | SIUD -> none |
    | `credential` | SELECT, INSERT, UPDATE | SIU -> **none** (42501) |
    | `mfa_factor`, `mfa_recovery_code` | SELECT, INSERT, UPDATE, DELETE | SIUD -> none |
    | `session` | SELECT, INSERT, UPDATE | SIUD -> **none** (42501) |
    | `api_key_lookup`, `invitation_token`, `external_identity` | SELECT, INSERT, DELETE | SID -> none |
    | `security_event` | INSERT only (written blind; the api never reads it) | SI -> none |
    | `password_reset_token`, `mfa_challenge`, `auth_throttle`, `mobile_auth_code`, `mobile_token` | SELECT, INSERT, UPDATE, DELETE | SIUD -> none |
    | operator tables (ED-58) | none | none |

    `app_user` keeps SELECT on the directory because every role resolves an organisation's status before serving it
    (the api's guard, the worker's skip, the scheduler's fan-out) and INSERT because `app.provision_tenant` creates the
    directory row in the tenant's own creation transaction (an INSERT cannot change an existing organisation: the
    tenant id and the slug are unique). It can no longer change a status: suspend / reactivate write the directory
    through the sign-in pool. The foreign keys from `identity` into `app` keep working for `app_identity` without any
    grant on `app`: PostgreSQL runs referential checks and ON DELETE actions as the referenced table's owner.
  - **The role audit** (`auditRoles`, run by `migrate` and `schema:lint`) checks the three narrow sets **both ways**
    (a privilege beyond the set and one missing from it, table and column level): `app_identity`, `app_operator`
    (unchanged set), and `app_user` in schema `identity`.
  - **Code.** `IdentityDb` (`src/identity/identity-db.ts`, a second `TenancyService` on the new URL, used only through
    `tx()`; its transaction type `IdentityTx` is branded so a tenant `Tx` cannot be passed where identity rows are
    written). The auth module (sessions, phone tokens, MFA, throttling, password reset, invitations, user management,
    API keys, Switch organisation), the bootstrap, the demo seed and the control plane's status change use it; the
    scan-resolve throttle too (its counters are `auth_throttle` rows). Readiness (`/readyz` on the api) checks the new
    pool, so a role missing from PgBouncer shows before the first sign-in.
  - **No transaction spans the two pools.** Each flow orders its commits so that a failure between them never grants
    access without the tenant side (status checks, audit row) having committed:
    1. single-use secrets are **spent first**, each in its own sign-in transaction (an MFA attempt and the code's time
       step or recovery code, the challenge, a reset link, a phone code, a refresh token): if anything after fails,
       they stay spent (fail closed);
    2. **revocations commit first** (sign-out, revoke one / all sessions, role change, disable, archive, password
       reset): an audit row that then fails leaves the session revoked, never alive;
    3. rows whose **secret leaves the server only with the response or a queued mail** (a session, a token pair, a
       phone code, an MFA challenge, a reset link) are written when the tenant checks passed; an orphan row whose
       secret nobody received is useless;
    4. changes that **add or remove a factor, set a password or re-point an email** are written **last**, in one
       sign-in transaction at the end of the tenant transaction, after every check and the audit row (accept an
       invitation, confirm / disable / reset MFA, edit a user's email or status);
    5. rows whose **foreign key points at a tenant row created in the same transaction** (a new user's email lookup, a
       new invitation's token, a new API key's lookup) are written **after the tenant commit** (`afterTenantCommit`,
       new in `tenancy`: it runs after the OUTERMOST tenant transaction commits, also under an Idempotency-Key
       request): the sign-in pool cannot see an uncommitted row of another connection. If that step fails the request
       answers 500 with the tenant side committed; Resend invitation (web and operator console) rewrites both the
       token and the email lookup, which repairs it.
    The remaining window is a tenant COMMIT that fails after its sign-in transaction committed (one round trip):
    accepted for the beta.
  - **Pools never wait on each other in a cycle.** An identity transaction may be opened inside a tenant transaction
    (another pool), never the reverse; identity callbacks touch only `identity`. A keyed stocktake scan (M3-STK-01)
    therefore no longer counts its throttle miss inside its own transaction: it borrows a sign-in connection for the
    moment of the call, and a miss counts even when the request fails.
- **Rationale.** A role that cannot see schema `app` cannot leak tenant data from a flaw in the sign-in code, and the
  role every tenant query runs as can no longer read or forge a credential of any organisation: the guarantee does
  not depend on every query being written correctly. A login role per concern (not `SET ROLE` from `app_user`) keeps
  the separation one-way, as for `app_operator` (ED-58). Atomicity across the two sides is given up deliberately; the
  ordering rules keep every failure on the closed side.
- **Consequences.** New role, variable and PgBouncer user (founder upgrade: `docker compose up -d --build`; elsewhere
  run `01-roles.sql` as the superuser first; runbook `engineering/database-roles.md`). `bootstrapTenant`, `addUser`,
  `seedDemoData` and `seedDemoLogins` take both pools; the CLI's `tenant:create` and `seed` need
  `IDENTITY_DATABASE_URL`. ED-05 is done. No contract change. Tests: AUDIT B.57.
- **Amendment of 2026-12-21 (founder): the scheduler gets the sign-in pool too** (released in 0.8.8, AUDIT B.139).
  Since ED-85 the billing rows are in schema `identity`, and the renewals and the refund of unfinished sign-ups run in
  the scheduler, which had no pool: both jobs always failed. `IDENTITY_DATABASE_URL` is now required on the api and the
  scheduler; the worker still never gets it. **Why this is acceptable:** the scheduler serves no requests from outside
  and already holds the owner's connection, which is stronger, so a break-in there gains nothing new; the purpose of this
  decision (a flaw in a tenant query cannot reach a credential) is unchanged, because tenant queries still run as
  `app_user`. **Rejected:** running the jobs in the api (timed payment work in the process that serves customers, and in
  every replica of it); a role of its own for billing (cleaner, but a new role, grants and password for no gain today;
  worth another look if the scheduler ever loses the owner's connection).
- **Milestone.** M4 (0.4.0, Cloud beta).

## ED-62. A retention role drops expired partitions, purges an offboarded organisation and erases a person (after ED-06)

- **Context** (M4-DB-02; DPDP Act erasure, M4-CLD-03). The runtime role `app_user` is append-only on the audit log
  and the asset history (ED-06) and can delete neither a tenant nor a partition. The Cloud beta needs three things it
  cannot do: drop audit and history months past their retention, remove every trace of an organisation that leaves
  (offboarding), and erase one person on request (a data subject request), each one recorded.
- **Decision** (0.4.0).
  - **A fifth login role, `app_retention`** (`01-roles.sql`, idempotent, dev password only; compose and PgBouncer as for
    the other roles), NOBYPASSRLS, NOINHERIT, member of nothing, with its own pool through PgBouncer and
    **`RETENTION_DATABASE_URL`**, given to the **scheduler** (the daily partition job; it already holds the owner
    credentials, which can do more) and used by the **CLI** (run in the scheduler's container); never the api or the
    worker. Every delete runs with `app.tenant_id` set: the tenant policies scope it like any other role's.
  - **Grants** (migration 0241, which refuses to run without the role or without `app_owner`'s membership in it):
    SELECT and DELETE on every tenant table (the partitioned parents only, never a partition; `apply_tenant_conventions`
    now adds the same grant to every tenant table created later), column-level UPDATE of the personal columns of
    `app.person` and `app.user_account` (anonymisation), SELECT and DELETE on the organisation's sign-in rows
    (`login_identity`, `credential`, `mfa_factor`, `mfa_recovery_code`, `mfa_challenge`, `session`, `mobile_token`,
    `mobile_auth_code`, `password_reset_token`, `invitation_token`, `api_key_lookup`, `external_identity`,
    `security_event`) and on `tenant_directory` (plus UPDATE of its `status`) and `tenant_overview`, INSERT on
    `identity.operator_audit`, EXECUTE on the model-stock trigger's two functions. **No INSERT on any tenant table,
    no UPDATE of the audit log or the asset history.** The role audit checks the set both ways (it is computed from the
    catalogue: a tenant table without the retention grant fails `schema:lint`).
  - **Partition drops by the retention role itself.** PostgreSQL lets only a table's owner drop it and SECURITY DEFINER
    is banned by the schema lint, so the **monthly partitions of `audit_log` and `asset_history` are owned by
    `app_retention`** (0241 hands the existing ones over; `app.ensure_partitions` hands each new one over right after
    creating it, which needs `app_owner` to be a member of `app_retention`: `01-roles.sql` grants it, the owner gains
    nothing it did not have; PostgreSQL also wants the new owner to hold CREATE on the schema at that moment, granted
    and revoked inside the same transaction, so no other session ever sees it and the role audit fails if it stays). The parents and the default partitions stay with `app_owner`; FORCE RLS still binds the
    new owner and nobody holds a grant on a partition (schema lint rule 3). The owner of a partition can do no more to
    its rows than the DELETE the role already holds. The scheduler's daily `maintenance.partition-rotate` job creates
    the coming months as the owner (unchanged) and then, as `app_retention`, drops every month that ended before the
    cutoff (`AUDIT_LOG_RETENTION_MONTHS`, default **36**; `ASSET_HISTORY_RETENTION_MONTHS`, default **84**; minimum
    12, whole months, UTC). The drop takes its locks up front with NOWAIT and a short `lock_timeout` and retries like
    the partition creation (ED-28: the DDL yields to writers). Per-plan retention (30 days to 3 years, plan 6.10)
    comes with billing (M6) and will need row deletes per organisation; every organisation is on the beta plan now.
  - **Offboarding purge** (`cli tenant:purge --slug <slug> --confirm <slug>`): refused unless the confirmation
    repeats the slug and the organisation is **suspended** (never an active one; a purge that failed half-way left
    it `pending_deletion` and may run again). The directory first says `pending_deletion` (no sign-in, request or job
    of it is served), then every stored file it points at is deleted through the storage port (attachments and their
    thumbnails, export files, label sheets, the full data export archives of ED-63 with their `app.data_export` rows; first, so a failure leaves the rows that name them and the purge can run
    again), then **one transaction** deletes every row of every tenant table (read from the catalogue, so a table
    added later is covered) and its sign-in, overview and directory rows in **one statement** of writable CTEs (the
    foreign keys are checked at the end of the statement: neither table order nor a cycle matters) and writes the
    operator audit row with the counts. Search needs nothing separate (it is columns of the deleted rows); queued
    background jobs of the organisation fail at the worker as poisoned (unknown organisation, ids only in their payloads) and land in the dead-letter queue: none can act on it.
  - **Person erasure** (`cli person:erase --slug <slug> --person <id or email> --confirm <same>`), one transaction
    under the organisation's RLS context:
    - **deleted:** the person's own attachments and their files; **every existing full data export archive of the
      organisation (ED-63) with its row**: each one contains the person, and a person's erasure cannot cut them out of
      a zip (an administrator can export again afterwards, without them); for a login, every sign-in row (email lookup,
      password, MFA factors and recovery codes, browser sessions and phone tokens, phone codes, reset, invitation and
      MFA-challenge tokens, external identities), the organisation's control-plane security events naming the address
      or the user, the person's notifications, deliveries and preferences, saved views, role assignments, the API keys
      they created (dead anyway once their owner is disabled), their invitations and stored Idempotency-Key responses;
    - **anonymised in place** (rows other records point at): the person (name "Erased person", first and last name,
      email, phone, employee number, department, job title and notes emptied, inactive, archived) and the login
      (address `erased-<user id>@erased.invalid`, name "Erased person", disabled, archived, MFA off, language and time
      zone cleared);
    - **kept:** custody periods, asset history, stocktake counts, stock movements, repair records, loans and the
      **audit log** unchanged: they hold ids, which now resolve to "Erased person". The audit trail's integrity is
      kept as the architecture asks (the retention role never updates the log; ADR 0004 section 2); the text of old
      audit diffs (a name or address typed into a profile change) stays until the audit retention drops its month.
      Import rows (ED-25, 30 days), list export files (their sweep) and an undelivered mail (encrypted, cleared once sent)
      expire on their own schedules;
    - **refused:** a confirmation that does not repeat the person, an unknown person, an organisation being purged,
      a full data export still queued or running (it would write the person into a new archive: erase once it ended),
      and the organisation's **last active administrator** (make someone else administrator first).
  - **Audit:** the **control-plane operator audit** (`identity.operator_audit`), written by `app_retention` in the same
    transaction as the change: `operator.organisation.purged` (slug, rows per table, files), `operator.person.erased`
    (person and user ids, rows per table, files; never a name or address), `operator.retention.partitions_dropped`
    (the months and cutoffs). Not the organisation's own audit log: the purge deletes it, an erasure is recorded where
    no tenant user can change or read it, and the operator console's Audit log lists all three (`subject`
    `cli:<user>` or `scheduler`). The role has no INSERT on the tenant audit log.
  - **Operator console:** no purge or erase button in the beta (follow-up). Suspending stays the console's action;
    the destructive steps are typed at a terminal by us, with the slug or person repeated.
- **Rationale.** One role for everything that removes data keeps `app_user` append-only and lets the role audit prove
  it; owning the partitions is the only way without SECURITY DEFINER for a non-owner role to drop them, and it gives
  the role no read or write it did not have. Anonymising instead of deleting the person and login keeps every custody
  and history record valid (their foreign keys) while removing what identifies the person. Recording in the control
  plane survives the purge.
- **Consequences.** New role, variable, PgBouncer user and two settings; `app_owner` becomes a member of
  `app_retention`; `ensure_partitions` and `apply_tenant_conventions` replaced (0241); new CLI commands
  `tenant:purge`, `person:erase`, `retention:run`; the scheduler drops expired months daily. No contract change.
  Runbook `engineering/database-roles.md`. Tests: AUDIT B.58. **Later:** per-plan audit retention (M6 billing); a
  console action for the purge; whether old audit diffs must be scrubbed on erasure is a question for the DPDP
  review (M4-CLD-03).
- **Milestone.** M4 (0.4.0, Cloud beta).
- **Amended 2026-12-11 (founder), in 0.6.9:** erasing a person also clears their Contact support messages in place
  (text "[Message erased]", user agent emptied, the row kept); migration 0720 grants `app_retention` UPDATE of those
  two columns of `app.support_request`. See the ED-83 amendment of the same date (AUDIT B.90).

## ED-63. Full data export: one zip per organisation, every table classified, read under RLS, progress beside the read

- **Context** (M4-SHA-02; plan decision 29, the Cloud beta; M4-CLD-03, the India DPDP Act). A design partner must be
  able to take all of its data out of the Cloud beta (portability, and leaving us), and we must be able to answer a
  data-protection access request without hand-written SQL. The export has to be complete, safe (no credentials, never
  another organisation's rows), usable without us (open in a spreadsheet, re-import into a new organisation) and must
  work for big organisations without loading everything in memory.
- **Decision** (0.4.0).
  - **Who.** `organisation:manage` (ED-60): the Administrator role of the whole organisation; a location-scoped
    Administrator never holds it (403), nor do the other roles. **Not with an API key** (403 even with the scope): an
    archive of everything is asked for by a person, who gets the notification and is named in the audit. The exports
    belong to the organisation: every administrator sees the history and may download a kept archive.
  - **API** (tag Organisation): `POST /v1/data-exports` (202; no options, everything is exported; one queued or
    running export per organisation, 409, enforced by a partial unique index), `GET /v1/data-exports` (history),
    `GET /v1/data-exports/{id}` (status, phase, progress, counts, size), `POST /v1/data-exports/{id}/download` (a
    signed link valid `FILES_DOWNLOAD_URL_TTL_SECONDS`, 2 minutes by default; 409 when there is no archive). Polling
    the status never issues a link (unlike the list CSV exports, whose GET does): a link is asked for explicitly, so
    the audit has one `export.downloaded` per real download, not per poll. Audited: `export.requested` and
    `export.downloaded` (both `sensitive_read`, entity `data_export`), `data_export.completed`, `data_export.failed`,
    `data_export.expired`.
  - **What is in the archive.** `README.md`, `manifest.json` (`format_version` 1, the app version, the last applied
    migration as the database schema version, created at, rows and columns of every file, the files, what is not
    exported), `data/<entity>.csv` (one per exported table, every column, references by id), `data.json` (the same
    rows as one JSON document, exact types), `import/{locations,departments,people,assets}.csv` (the importers' field
    keys as headers; names for the catalogue, full location paths, the holder of a checked-out asset by email,
    employee number or name; live records only; the department manager is left out because departments are imported
    before people) and `files/<attachment id>/<name>` (the original of every clean, live file; not pending or
    infected ones, not deleted ones, not import spreadsheets; their rows stay in `attachments.csv` with an empty
    `file`). The CSVs are written like the list exports (UTF-8 BOM, CRLF, the formula guard the importer strips again).
  - **Every table classified.** `src/data-export/catalogue.ts` lists the 36 exported tables (the organisation and its
    settings, the catalogue, locations, departments, people, users, roles and role assignments, assets and their
    history, receipts, transfers, custody and loans, loaner pools, repairs, accessories, consumables, stock movements,
    stocktakes and items, saved views, attachments, the audit log, notification rules and preferences, label and
    import templates, tag counters) and, with a reason each, the 14 that are not (API keys, invitations, the mail and
    event outboxes, idempotency records, in-app notifications and their deliveries, computed alert state, the list
    exports, the data exports themselves, import jobs and their staged rows, label PDFs). An e2e test fails when a
    table of schema `app` is in neither list. Columns: all but the **generated** ones (search keys), the attachment
    storage keys and ETag, and any column whose name looks like a secret (`password`, `secret`, `token`, `hash`,
    `recovery`, `credential`, `otp`...), whatever the table. Credentials live in schema `identity`, which is never read.
  - **Audit window.** The last **365 days** of the audit log (stated in the manifest and the README); older entries
    stay in the product until the retention role (M4-DB-02) applies a retention period. The asset history is complete.
  - **How it runs.** Job `data_export.run` (ids only; bulk; one retry; 55-minute transaction, 60-minute expiry). The
    worker's tenant transaction (RLS: only the organisation's rows exist for it) is used only to READ: every table is
    paged by its key (`id`, or `(at, id)` for the partitioned audit log and asset history; `tenant_id`, `prefix` or
    `asset_id` for the three tables without an id) as `to_jsonb(row) - excluded columns`, 1,000 rows a page, each row
    written straight into the zip (CSV) and into a temporary JSON file (the bundle, copied into the zip after the
    tables). Table and column names come only from the catalogue and are checked against an identifier pattern before
    `Prisma.raw`. The zip is fflate's streaming `Zip` (already a dependency; no new package) written to a temporary
    directory, then stored with the new `StorageAdapter.writeFile` (streamed from disk: one S3 PUT with a known length;
    the local driver copies and renames) under a tenant-prefixed key. The phase, the progress (at most every 2 s) and
    the outcome with its audit row and outbox event are written in **short separate tenant transactions**
    (`withSeparateTenantTx`, new in `src/tenancy`), so the screen sees them while the reading transaction is still
    open. No consistent snapshot: the reading transaction is READ COMMITTED (the tenant context is set before any
    statement could choose the isolation level), so rows written during an export may or may not be in it.
  - **Limits.** The zip format without zip64: an archive over 4 GiB or 65,000 entries fails with a sentence ("Ask
    support for an export in parts"). Nothing else is capped.
  - **Retention and clean-up.** `DATA_EXPORT_RETENTION_DAYS` (default 7, 1-90). `data_export.sweep` (hourly per
    organisation) deletes archives past it (the row stays as history, `expired`) and fails a run started more than 90
    minutes ago or queued for a day (its worker was lost), so the organisation can ask again.
  - **Telling the requester.** Outbox `data_export.ready` / `data_export.failed`, notification types of the same
    names, in the app and by **email immediately** by default (not re-addressable to other roles), linking to Settings
    > Data export.
  - **Round trip.** Locations, departments, people and assets (with their categories, manufacturers, models, vendors,
    status labels by name, custom field values once the field exists, the current holder) import into a fresh
    organisation through the M2 importers and export again identically (e2e). Not re-importable by the importers:
    asset history, custody history, loans, repairs, stock, stocktakes, saved views, users and roles, settings, files
    (all in the archive).
  - **Web.** Settings > **Data export** (a settings section, `organisation:manage`): what is included and what never
    is, **Export all data**, the running export's progress, the history with Download; in the web mock too.
  - **Read-only licence mode** (the M4-SHA-02 box): applies once the Self-hosted edition exists (section 7a); the
    export only reads tenant data, so it is to stay allowed there.
- **Support and DPDP (M4-CLD-03).** For a portability or access request of an organisation, its administrator runs
  the export (Settings > Data export). For a request of one person, the organisation (the data fiduciary; we are its
  processor) runs the export and gives that person their rows (`people.csv`, `users.csv`, `assignments.csv` by
  `person_id`, `audit_log.csv` by `actor_user_id`); support never exports for them from the operator console (ED-58:
  no tenant data there). Erasure is M4-DB-02.
- **Rationale.** A catalogue that must classify every table makes completeness a test, not a promise; reading rows as
  JSON from Postgres keeps one generic writer for 36 tables with exact types; reading in the job's tenant transaction
  keeps RLS the only thing that decides which rows are seen; progress beside the read (not inside it) makes a long
  export observable without a multi-step job; the import layout turns "your data" into "your data, back in a new
  organisation".
- **Consequences.** Migration 0260 (`app.data_export`); contract: 4 operations, schemas `DataExport`,
  `DataExportList`, `DataExportDownload` (248 operations); ports: `StorageAdapter.writeFile`; tenancy:
  `withSeparateTenantTx`; jobs `data_export.run`, `data_export.sweep`; config `DATA_EXPORT_RETENTION_DAYS`;
  notification types `data_export.ready`, `data_export.failed`. Tests: AUDIT B.59. **Later:** zip64 or parts for
  archives over 4 GiB; a dedicated permission if custom roles arrive; a per-person extract for DPDP requests.
- **Milestone.** M4 (0.4.0, Cloud beta).

## ED-64. Expand/contract enforced: a migration classifier in CI, markers checked against the release tags, a nightly upgrade test

- **Context** (M4-REL-03; plan 6.13, architecture 8.5; plan decision 29, the Cloud beta). A Cloud deploy runs
  `migrate` first and then replaces the api, worker and scheduler tasks one by one, so the previous release serves
  against the new schema for minutes (and is what a rollback returns to). The rule "expand only; contract in a later
  release" was written down (developer guide, ADR 0001) but nothing checked it, and nothing ran the previous release
  against a new schema. The Self-hosted parts of the story (the `upgrade.sh` backup prompt, rollback by digest,
  N-2 direct upgrades, downtime under 5 minutes) wait for that edition (backlog section 7a).
- **Decision** (0.4.0).
  - **The classifier** `apps/api/scripts/migration-classifier.mjs` (plain JavaScript, no dependency, no build, under a
    second): a SQL lexer (comments, nested block comments, strings, `E''` strings, quoted identifiers, dollar quotes)
    splits each file into statements with the comments directly above them; every migration since 0001 is replayed
    into a schema model (tables and columns with NOT NULL and default, constraints with their IN-lists and Postgres's
    own naming, indexes with uniqueness and keys, functions by argument types, views, triggers, policies, schemas,
    the tables made by `app.create_tenant_table`), and each statement is classified against the objects that
    existed **before its migration** (anything created in the same migration is new, so changing it is an expand).
    Classes: **expand**, **contract**, **data**, **unknown**; the rules are the table in the developer guide
    ("Writing migrations: expand and contract"). Postgres specifics: a constant or stable default is metadata-only
    since PostgreSQL 11 (expand), a volatile default or a stored generated column rewrites the table (fails); `NOT
    NULL` without a default, `SET NOT NULL`, type changes, `DROP DEFAULT`, renames, drops, `REVOKE`, `TRUNCATE`,
    restrictive policies, new checks / foreign keys / unique indexes on existing columns are contract; widening an
    IN-list check (drop and re-add with every old value) is an expand, removing a value a contract; a foreign key or
    unique index through a new nullable column is an expand (NULLs are not checked and never conflict); a
    `CREATE OR REPLACE FUNCTION` with the same argument types is an expand (Postgres refuses a return-type change; the
    body must keep doing what the previous release expects), a drop or a new signature of a function the code calls
    is a contract; `CREATE OR REPLACE VIEW` is an expand (Postgres only adds columns at the end); `ENABLE`/`FORCE
    ROW LEVEL SECURITY` and permissive policies are expands (`schema:lint` and the role audit stay the gate for
    isolation); `DO` blocks are unknown (opaque); `REVOKE ... FROM PUBLIC` on a function (re)declared in the same
    migration is the standard hardening idiom and an expand.
  - **Markers.** A contract step carries `-- contract: <what> (expanded in 0.x.y / migration NNNN; code stopped
    using it in 0.x.z)`. Verified: NNNN exists and is earlier; tag `v0.x.z` exists and contained NNNN; the
    migration itself is not in `v0.x.z`; "expanded in" (optional) is a tag no later than `v0.x.z` that contained
    NNNN. So the contract ships at least **one release** after the release that stopped using the old shape: the
    Cloud rule. (The Self-hosted N-2 rule, three minors, is M4-REL-05's.) A statement the classifier cannot prove
    safe and a reviewer can carries `-- compatible: <why>` (a real sentence). Whether the code really stopped using a
    column is not provable from SQL: the marker states it, review checks it.
  - **Enforcement.** CI `check` job: fetch the release tags (depth 1), run the classifier; a problem in a migration
    numbered **after 0260** fails the job with the reason and how to split the change. 0001-0260 predate the rule and
    are applied everywhere (they are checksummed and never edited): they were classified once (AUDIT B.61) and are
    only reported (`--all`). Also failing: `CONCURRENTLY` in a transactional file (the runner wraps every file without
    `-- migrate:no-transaction` in a transaction, so Postgres would refuse it at deploy).
  - **Index builds and validation scans warn, do not fail.** A plain `CREATE INDEX` blocks writes to the table while
    it builds, and `ADD CONSTRAINT` (not `NOT VALID`) scans every row under the table's lock. At the beta's sizes
    (thousands of assets per organisation) both take well under a second, so requiring `CONCURRENTLY` (one
    non-transactional file per index, no rollback of a half-done file) would cost more than it saves; the warning
    names the big-table alternative. Revisit when a table passes about a million rows (M6 load).
  - **Upgrade test.** `scripts/ci/upgrade-test.sh` with the smoke `scripts/ci/upgrade-smoke.mjs`: the previous
    release (newest `v*` tag, or `FROM_REF`) is built from `git archive`, migrates and demo-seeds, passes the smoke on
    its own schema (baseline), then this checkout's migrations are applied while it keeps running; the smoke (ready,
    health, sign in, list assets, check out to a person, check in) runs against the old api that kept running and
    against a restarted one, the old worker and scheduler must stay healthy; finally the new roles replace them and
    the smoke runs again. Own compose project and ports, `down -v` always. Nightly workflow `upgrade.yml` (and on
    demand with a `from_ref`), **not a required check**: two image builds take about 10 minutes.
- **Rationale.** A static check in the PR is fast and explains itself ("split it like this"); replaying the history
  lets it tell a new table from an existing one and a widened check from a narrowed one, which a diff of one file
  cannot. Release tags, not `main` commits, are the unit, because a release is what runs side by side with the next.
  The upgrade test catches what static rules cannot (a changed function body, a privilege the old code needs, a
  meaning change).
- **Consequences.** New CI step and `upgrade.yml`; `docs/engineering/ci.md`, the developer guide. The 0.4.0 history
  holds a real contract step: migration **0240** revokes the sign-in tables from `app_user`, which 0.3.6 uses to sign
  in, so a rolling deploy from 0.3.6 to 0.4.0 breaks sign-in on the old tasks until they are replaced (AUDIT B.61, the
  upgrade test shows it). 0.4.0 is the first Cloud deployment (nothing runs 0.3.6 in the Cloud), so this is accepted
  and noted for the release, not split. **Later (Self-hosted, section 7a):** the backup prompt, rollback by digest,
  the N-2 rule in the marker check and the N-2 upgrade test (M4-REL-05).
## ED-65. Security review before the Cloud beta: the behaviour-changing fixes

- **Context** (M4-SHA-04, AUDIT B.62, [security-review-2026-12.md](security-review-2026-12.md)). The internal review
  before real partner data reaches the hosted beta found one High, six Medium and several Low findings. The fixes
  below change what a person or a client sees; the others (log masking, linear-time parsing, XLSX caps, own-key
  lookups) only refuse what was never meant to work.
- **Decision** (0.4.0).
  - **An email changed by an administrator is not proven** (SR-01, High). `PATCH /v1/users/{id}` with a new `email`
    revokes every sign-in of that user (browser and phone; when people change their own address, their current
    session too), deletes the login's password (`identity.credential`) and its outstanding password-reset and
    invitation links. A pending invitation stays pending: **Resend invitation** mails the new address. An accepted
    user gets back in only through **Forgot password** at the new address. Reason: Switch organisation (ED-59) takes
    the live sign-in of an email as proof of that mailbox; an administrator who could set any address and keep the
    session could enter that address's logins in other organisations without a password. Migration 0280 grants
    `app_identity` DELETE on `identity.credential` (the role audit checks the new exact set).
  - **A data export never with an API key** (SR-02, Medium): `GET /v1/data-exports`, `GET /v1/data-exports/{id}`
    and `POST /v1/data-exports/{id}/download` answer `403` to an API key, as the request already did (ED-63 said
    "never an API key").
  - **An export follows its list's read permission** (SR-03, Low): `GET /v1/exports` and `GET /v1/exports/{id}` show
    only exports of resources the caller can read now (`asset:read`, `person:read`, `location:read`,
    `stocktake:read`); others look missing (`404`).
  - **A label logo is inside the caller's scope** (SR-04, Low): a location-scoped caller's `logo_attachment_id` must
    belong to a record in their scope (`422 not-found` otherwise, the same answer as an unknown id).
  - **No caching, no sniffing by default** (SR-09, Low): every API answer without its own `Cache-Control` is
    `no-store`; every answer carries `X-Content-Type-Options: nosniff`.
  - **A link or setup QR only fills in the server address** (SR-10, Medium): the phone no longer connects by itself
    from `assettracker://connect?server=...` or a scanned setup code; it shows the address with a warning (and, when
    connected elsewhere, that continuing signs out of that server); **Continue** connects, and the sign-in on the
    previous server is revoked there.
  - **The web's edge headers are written once** (SR-11, Medium): `apps/web/scripts/lib/security-headers.mjs`
    (`frame-ancestors 'none'`, `X-Frame-Options: DENY`, nosniff, referrer, permissions and opener policy); the Cloud
    edge and the Caddyfile copy it. A `script-src` with per-page hashes is deferred (the export's inline bootstrap
    scripts differ per page).
- **Rationale.** Each fix is the smallest change that closes the path found; none needs a contract change.
- **Consequences.** An administrator correcting a typo in an accepted user's email signs that user out and the user
  resets the password from the new mailbox (to be said in the Users guide). Web: an administrator who changes their
  own email is signed out after saving. Tests: AUDIT B.62.
- **Milestone.** M4 (0.4.0, Cloud beta).

## ED-66. Software licences: organisation-wide records, an encrypted key shown only on an audited reveal, seats that never exceed the licence

- **Context** (M5-LIC-01..04, release 0.5.1; plan 5.1, 5.2, 5.4; product J1, J2). An organisation must record the
  software it pays for (product, publisher, vendor, key, seats, purchase, expiry), give seats to people or devices
  without ever handing out more than it owns, and be warned before a licence expires; the same mechanism warns before
  an asset's warranty ends. A licence key is a secret: the Viewer reads licences but must never see a key.
- **Decision** (0.5.1).
  - **Data** (migration 0300, expand-only, ED-64): `app.license` (product name, optional licence-kind category,
    publisher = manufacturer, vendor, `seats` 0-1,000,000, order number, purchase date and cost, expiry date, "licensed
    to", notes, `key_secret`), `app.license_seat` (one row per seat period: a person **or** an asset,
    `assigned_at`/`unassigned_at`, notes; at most one active seat per holder and licence, unique partial indexes) and
    `app.expiry_alert` (the alert ledger). All three through `create_tenant_table` (FORCE RLS, the tenant policy; the
    retention role's SELECT and DELETE through `apply_tenant_conventions`). `seats_used` is computed per request, never
    stored.
  - **Organisation-wide.** Licences have no location: a licence's seats span every site. `license:manage` and
    `license:reveal` are **org-only permissions** (a location-scoped role assignment never grants them, 403).
    `license:read` is **not** org-only, like `catalog:read`: a reader limited to a site sees every licence (with the
    organisation-wide seat counts) but **only the seats held by people and assets inside its scope**;
    `GET /v1/people|assets/{id}/license-seats` answer 404 for a holder outside the scope. (Making `license:read`
    org-only was tried first: since every built-in role reads licences, a user manager whose roles are limited to a
    site could then no longer grant or manage the Viewer and Technician roles, an ED-26 rule; the scoped read with
    filtered seats keeps those rules and shows a site technician the licences of the devices in front of them.)
    Expiry notifications about licences go to org-wide users only; warranty notifications follow the asset's location.
  - **The key.** Encrypted by the api with the SecretBox (AES-256-GCM envelope, the data key wrapped by the master key,
    context `license-key:<tenant>:<licence>`, so a ciphertext copied to another organisation or licence cannot be
    opened). Write-only in the contract (`key` on create and update; `null` removes it); every read and list carries
    `has_key` only. `POST /v1/licenses/{id}/reveal-key` returns it with `Cache-Control: no-store` and writes the audit
    row `license.key_revealed` (`sensitive_read`) in the same transaction. Never in an audit diff (`key_changed: true`
    instead), an event, a notification, a log line, the import row reports or the data export.
  - **Permissions** (built-in roles; migration 0300 updates the existing organisations and `provision_tenant`): every
    role reads licences (`license:read` in the shared read set: Viewer, Technician, Auditor); the **Asset manager**
    manages them and may reveal keys (`license:manage`, `license:reveal`); the **Administrator** holds `*`. Reveal is
    deliberately separate from manage so a future custom role can manage seats without seeing keys.
  - **Seats.** Every assignment locks the licence row (`FOR UPDATE`) and counts the active seats; the database repeats
    the check in a BEFORE INSERT trigger, so concurrent assignments can never hold more seats than `seats` (409
    `no-free-seat`; e2e: 40 parallel requests on 7 seats, exactly 7 succeed). Unassign closes the row (history kept),
    reassign closes it and opens the new one in one transaction; a closed seat cannot be reopened and a seat keeps
    its licence and holder (AFTER UPDATE trigger, after the foreign keys). **Lowering `seats` below the seats in use
    is allowed** (a renewal with fewer seats): the licence is then `over_assigned` (filter `over_assigned=true`) and
    takes no new seat until seats are freed. Archiving a licence with seats in use is refused (409, `usage`).
  - **Alerts** (M5-LIC-03). Settings `GET/PUT /v1/settings/expiry-alerts` (`catalog:read` / `catalog:manage`, stored
    in `tenant.settings.expiry_alerts`): licence lead times default **60, 30, 7** days, warranty **30**, up to 5 each,
    0-365, an empty list turns them off. The daily per-tenant job `expiry.alerts` (scheduler producer
    `expiry-alerts`) raises, for each live licence and asset, the **smallest lead time that covers the days left**
    (25 days left with 60/30/7 is the 30-day alert, never the 60-day one too), **once** per subject, expiry date and
    lead time: the row is written to `app.expiry_alert` under a unique index first and only the inserting run emits
    `license.expiring` / `asset.warranty_expiring` (ids, dates and numbers only). A new expiry date re-arms the alerts.
    Notification types of the same names, role-configurable, default **in-app plus the daily email digest**;
    recipients the holders of `license:manage` (licences) and of `asset:update` (warranties). The tenant's day is UTC
    (ED-21; since 0.6.9 the organisation's day in its time zone, and the job runs at about 08:00 there: ED-84). `cli alerts:expiry --slug <slug> [--today YYYY-MM-DD]` runs the job for one organisation now (testing,
    support).
  - **Person erasure (ED-62): seats are kept, id only.** Like custody periods, a seat held by an erased person stays as
    it is and now reads "Erased person"; an administrator frees it when the seat is wanted back. Unassigning on
    erasure would need the retention role to UPDATE seat rows (a new grant) and would change history the erasure
    otherwise keeps. The offboarding purge removes the three tables like every other tenant table.
  - **Data export (ED-63).** `licenses.csv` (without `key_secret`, excluded by name and by the secret-column rule) and
    `license_seats.csv` are exported; `expiry_alert` is not (computed alert state). **Keys are not exported** by
    default: an export with keys would need a decrypting export path and a permission of its own; the key can be read
    in the product by those allowed to reveal it.
  - **Import** (M5-LIC-04): import types **Licences** (matched by product name; the key goes through the service,
    encrypted; the key column shows `[hidden]` in the row report and the error file, which only need `import:read`)
    and **Licence seats** (create only: licence by product name, a person by email or employee number, or an asset by
    tag or serial; a holder that already has a seat is skipped; the seat limit applies row by row in the dry run).
    Caveat: the uploaded file and the importer's stored rows hold the key in clear until the import's 30-day
    retention (or the commit) clears them (ED-25).
    **Note 2026-12-07 (AUDIT B.64): the key in no import response, for anyone.** The checklist run found the key in
    clear on **Match columns** (the job's `profile[].samples` and `samples`, returned to `import:run` holders and kept
    after the commit). Now `secretColumns` (`apps/api/src/importer/secrets.ts`) names, for a licence import, the
    column mapped to `key` **and** every column whose header names a key (the key field's own words "key", "product
    key", "licence key", "serial", "serial number", "activation key", plus "serial key", "cd key", "activation code",
    "licence code", or any header with the word "key"/"keys"), whatever it is mapped to. Those cells are `[hidden]` for
    every role (the uploader and the Administrator included: the key is read only through the audited reveal) in the
    job's samples and column examples, the row reports (and the fields they were mapped to), the error report and
    `GET /v1/imports/{id}/values` (no values listed). The stored samples are masked when the analysis stores them and
    again when the import is committed, cancelled or fails; the commit blanks every such cell in `import_row.raw`.
    A licence (seat) import is impossible for a site-limited user (`license:manage` is org-only) and a site-limited
    user sees only its own imports, so nobody without `license:reveal` gets a key from an import. **The uploaded file
    stays** for the 30-day retention (a failed import is analysed again from it, ED-25), but its download URL
    (`GET /v1/attachments/{id}`, the attachment list) is given only to holders of `license:reveal`; everyone else sees
    the attachment with `download_url: null`. The data export never contained import files.
  - **Pricing:** the Free plan allows up to 25 licences (plan 8.2); **not enforced yet**, the quota arrives with
    billing (M6).
- **Rationale.** Org-wide licences avoid a half-visible seat list for a scoped user; a separate reveal permission keeps
  "who saw the key" small and auditable; locking the licence row is the same proven pattern as accessories (ED-11) and
  the trigger makes it hold even for a code path that forgets; the ledger makes "once" a database fact, like loan alerts.
- **Consequences.** Migration 0300; contract: tag Licenses, 14 operations (CRUD, reveal, seats list / assign /
  unassign / reassign, a person's and an asset's seats, the alert settings), problem code `no-free-seat`, schemas
  `License*`, `LicenseSeat*`, `LicenseKeyReveal`, `ExpiryAlertSettings*`; importer entity types `license`,
  `license_seat`; job `expiry.alerts`; notification types `license.expiring`, `asset.warranty_expiring`; CLI
  `alerts:expiry`. Tests: AUDIT B.63. **Later:** the Free-plan quota (M6 billing); licence pools and suites (v2,
  matrix 5.12); compliance against installed software (v2, 5.3); a key export behind its own permission if asked.
- **Milestone.** M5 (0.5.1).

## ED-67. External test report of 2026-12-04: the custody, inventory and data-integrity fixes

- **Context.** An external tester ran build `94505e9` (report folder `docs/asset-tracker-report/`, not in git; triage
  [bug-report-2026-12-04-triage.md](../acceptance/bug-report-2026-12-04-triage.md)). The findings of this group were
  reproduced on `main` by tests before any change; the ones that change what a person or a client sees are recorded
  here. Findings judged by design or left to the founder are in the triage file with the decision they follow.
- **Decision** (0.5.1).
  - **A loan checked in by the ordinary check-in goes back to its pool's home** (AT-003). `POST
    /v1/assets/{id}/checkin` of an open assignment that carries a `loaner_pool_id`, with no `checkin_location_id`,
    moves the device to the pool's `home_location_id` when that location is live and inside the caller's location
    scope (the rule of `POST /v1/loans/return`, ED-20 and ED-26); a named location still wins, and an ordinary
    check-out keeps its old rule (no place = it stays where it is). The loaner return keeps its own resolution (an
    explicit `null` there still means "do not move"), so it passes the place it decided. Refusing the ordinary
    check-in of a loan was considered and rejected: the loan is closed the same way either way, the phone's pool
    screen and the asset page both offer Check in, and a refusal would only send the person to another screen. The
    web's check-in dialog leaves **Location now** empty for a loaned device and says "On loan from a pool: left empty,
    it goes back to the pool's home location."
  - **An export refuses a filter its list does not know** (AT-006). A list ignores an unknown query parameter (zod
    strips it), so `POST /v1/exports` with a misspelled filter exported every row the caller could read. The request
    is now `422` with `code: unknown-filter` at `/filters/<name>`; the known names are the list's own query
    parameters (assets also `cf[key]`, stocktake items also `stocktake_id`). Stored jobs are not re-checked. The lists
    themselves keep ignoring unknown parameters (a client that adds one keeps working).
  - **Error wording** (AT-016, AT-017). A malformed path parameter names it (`path:id`, `Path parameter "id": ...`)
    instead of a blank `path:` (the validation pipe takes the parameter's name from Nest's argument metadata). A
    duplicate tag is named as it is stored ("Asset tag ABC-1 is already used by another asset." for a typed `abc-1`);
    the casing of the stored tag is all it adds to "the value is used" (ED-26).
  - **Labels** (AT-035). A Latin letter that Helvetica's WinAnsi cannot print is printed as its base letter (`Ą` ->
    `A`, `Ł` -> `L`, `Ş` -> `S`) instead of `?`; CJK, Cyrillic, Greek and emoji stay `?` (ADR 0007: a Unicode font is
    the follow-up when a customer needs it; the QR carries the tag whatever the font).
  - **Form checks on the web** (AT-021, AT-022). The asset form warns under **Warranty ends** when it is before the
    purchase date, and saves anyway (a device bought used can be past its warranty; the API accepts the dates). The
    people form refuses a phone that is not digits with the usual separators and an optional extension (at least
    three digits); the API keeps the phone as free text, because imports carry notes such as "ext." and a person's
    record must not fail to import for its phone.
  - **Counts on screen** (AT-025, AT-026, AT-033). The loaner desk's "N devices returned, M problems" counts the
    returns of the session where they are answered (it counted every successful line of the log, lending included,
    and only the last 40 lines). The stocktake finish dialog says how the ignored number splits: "Ignored: 6 missing,
    1 found here but not expected or not known." The phone's Home tile and Assets chip "In repair" are named "Not
    deployable", as the web named them in 0.2.3: they count every `undeployable` status (`in_repair` of
    `GET /v1/assets/summary` keeps its name; its contract text already says so).
- **Consequences.** Contract text of `createExport` and `checkinAsset` (gen.mjs; `openapi.yaml` and the api-client
  regenerated; API.md unchanged); no schema change, no migration, no new endpoint or problem code (`unknown-filter`
  is a field error code). Tests: API e2e `test/registry/tester-report.e2e.test.ts` (each fixed finding failed
  before; the by-design findings AT-002, AT-013 and AT-014 are pinned so a change is deliberate), API unit (the pipe,
  the label text), web unit (desk, finish dialog, check-in dialog, asset form, people form, the phone rule), app unit
  (the chip). The mock API's check-in does not move a loan home (the web test reads the request body instead).
- **Amendment 2026-12-07: the founder's decisions** ("go with your recommendations" on the six open findings of
  this group; AUDIT B.65 note of 2026-12-07).
  - **AT-001 kept (ED-32).** A Retired or Lost status set by edit, bulk edit or import is allowed and does not
    archive; the form and bulk edit point at **Dispose**. Nothing changed.
  - **AT-013 kept (ED-35).** Imports and receipts refuse a serial a live asset has; an asset made by hand may share
    one, and the asset form warns with a link. Nothing changed; to revisit when a customer asks for unique serials.
  - **AT-014: warn, never block.** The web's Check out dialog (one asset, or a selection, which names the affected
    tags with a link to each repair) and the phone's check-out sheet show "This asset has an open repair (logged
    <date>: <title>). Check it out anyway?" when the asset has a repair in `open` or `in_progress`; the web links to
    the repair. The check-out stays allowed: a repair opened with "keep its status" (a scheduled service of a
    device in use) must not stop custody. The status rule is unchanged: an In-repair (undeployable) status refuses
    the check-out, `409 asset-not-deployable`. The clients read the existing list: one asset
    `GET /v1/repairs?asset_id=&status=open,in_progress&limit=1`, a selection the organisation's open repairs (up to
    10 pages of 200) kept for the selected assets; only for `repair:read`, and a failed read shows no warning. No new
    endpoint.
  - **AT-029: Edit and Delete on the web.** The repair drawer offers **Edit** (`PATCH /v1/repairs/{id}`, only the
    changed fields, `If-Match`) and, for a completed or cancelled repair, **Delete** (`DELETE`, the soft delete,
    after a confirmation), for `repair:manage`. The API's rules apply unchanged: every field of the update but the
    asset; a closed repair cannot change status; the status to restore only on an open repair that moved the asset
    (else `422 /restore_status_id`); an open repair is refused deletion (`409`, "cancel or complete it first"). Both
    are audited (`repair.updated`, `repair.archived`); the asset's history keeps its opening and closing events.
    `resolution_notes` and `completed_at` are not in the update and stay as the close wrote them.
  - **AT-034: no archive while stock is on hand.** `DELETE /v1/consumables/{id}` with `qty_on_hand > 0` and
    `DELETE /v1/accessories/{id}` with units on the shelf (`qty_total > 0` once nothing is out) answer `409` with
    the new problem code **`stock-on-hand`** (title "Stock still on hand", extension member `qty_on_hand`, detail
    "Still on hand: 10 box. Write off or correct the stock to 0 first, then archive."). A consumable's count or
    correction movement (the ledger keeps it) or an accessory's total of 0 comes first; units still checked out
    refuse an accessory as before (`conflict`, `usage.open_assignments`). A new problem code rather than
    `conflict` + `usage`: `usage` lists what references a record, and the stock is the record's own quantity. The
    web's archive dialog shows the refusal in place. A "Write off N and archive" button (option c) is a later
    convenience, if people find the two steps tedious.
  - **AT-036: unknown locations must exist once the organisation has one.** `POST /v1/imports` of an asset or
    people import whose options (request, preset) name no location policy stores `references.location:
    must_exist` when the organisation has a live location, and leaves it unset (`create`) otherwise, so its first
    import still builds the tree. Decided once, at creation, and stored (the dry run and the commit agree; the
    wizard shows it). A location import keeps `create` for its parents (it is the act of creating places). The
    Google Admin preset no longer forces `location: create` (its other policies are unchanged; it maps no location
    column by default). Applying a template merges its reference policies kind by kind, so a template that sets
    the location policy keeps it and one that does not keeps the import's. The value step says why ("your
    organisation already has locations, so a typo does not become a new place") next to the existing **Create all
    that are missing**.
  - **Consequences.** Problem catalogue +1 (`stock-on-hand`; gen.mjs, openapi.yaml, API.md, api-client), contract
    text of the import options and of the two archive operations; no migration, no new endpoint. Tests: API e2e
    `tester-report.e2e.test.ts` (AT-013 and AT-014 pins renamed, AT-029 and AT-034 cases),
    `importer/location-default.e2e.test.ts`, the stock e2e and contract walks; web unit (check-out dialog, repairs,
    stock view, value step, mock handlers); mock e2e `custody-decisions.spec.ts` and `imports.spec.ts`; app unit
    (the check-out sheet). Mock API parity: open repairs refuse deletion, the restore-status rule, `stock-on-hand`,
    the location default and the template merge.
- **Amendment 2026-12-08: files on a closed repair** (founder request, follow-up to AT-029; in 0.5.2, AUDIT B.65
  note of 2026-12-08). The web hid the drop zone of a completed or cancelled repair while its **Edit** was allowed,
  so "the final invoice arrived: update the cost and attach the PDF" could not be done.
  - **Adding:** a closed repair (status `completed` or `cancelled`) takes new files from a caller holding
    `attachment:write` **and** `repair:manage` (the same permission as its Edit). `POST /v1/attachments` for a
    `maintenance_record` owner reads the repair's status `FOR SHARE` in the upload's transaction and answers `403
    forbidden` ("The repair is closed: adding a file to it needs the permission to manage repairs (repair:manage).")
    without it. Before, the API checked only `attachment:write` and the scope. In the built-in roles every holder of
    `attachment:write` (Administrator, Asset manager, Technician) also holds `repair:manage`, so the Technician
    **can** add a late file; the refusal applies to an API key scoped to files without repairs (and to custom roles
    when they come). Taking the Technician out would need a permission the Technician lacks, and the Technician may
    already Edit and Delete a closed repair (AT-029), so it is kept consistent with that.
    **Founder confirmed 2026-12-08:** Technicians keep `repair:manage` (edit, delete and late files on repairs), because
    they do the repairs and receive the invoices; every change is audited and a closed repair's files are never removed.
  - **Deleting:** a file of a closed repair is **never** deleted. `DELETE /v1/attachments/{id}` reads the owning
    repair's status `FOR SHARE` after locking the attachment and answers `409 conflict` ("The repair is closed: its
    files are kept. Add a corrected file instead.") for every caller, the Administrator included; a completion or
    cancellation running at the same time waits for the delete (or the delete for it), so the check and the delete
    see one state. Nothing a closed repair records disappears; a wrong file is answered by a corrected one. An open
    repair is unchanged (add and delete with `attachment:write`).
  - **Web:** `AttachmentsPanel` gains `canDelete` (defaults to `canWrite`) and a one-line `dropNote`; the repair
    drawer passes `canWrite = attachment:write && (open || repair:manage)`, `canDelete = attachment:write && open`,
    and on a closed repair the note "Files added now are kept with the closed repair; they cannot be removed." The
    mock API mirrors both rules.
  - **Consequences.** Contract text of `createAttachment` and `archiveAttachment` (gen.mjs, openapi.yaml,
    api-client); no new problem code, no migration, no new endpoint. Tests: API e2e `repairs.e2e.test.ts` ("a closed
    repair": the late file by Asset manager, Technician and Administrator, the `403` of a files-only API key, the
    `409` for every role on a completed and a cancelled repair, the open repair unchanged, another organisation
    `404`/`422`); web unit (the drawer and the panel); mock e2e `custody-decisions.spec.ts`.
## ED-68. External bug report of 2026-12-04: security, sign-in and access fixes

- **Context** ([triage](../acceptance/bug-report-2026-12-04-triage.md), AUDIT B.66). An external tester checked build
  `94505e9`. On `main` the web's edge headers (SR-11) and `no-store` / `nosniff` (SR-09) were already there; three
  findings were still open and cheap to close without changing a product rule.
- **Decision** (0.5.1).
  - **API baseline headers** (AT-008): `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`,
    `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` on every answer that does not set its own
    (`API_SECURITY_HEADERS`, `apps/api/src/app.ts`); a file download keeps `FILE_RESPONSE_HEADERS`. The API answers
    JSON and CSV only, so nothing it sends needs a sub-resource. **No HSTS from the API:** it is the TLS edge's header
    (ADR 0002, `EDGE_HSTS`); a LAN install on plain HTTP or a self-signed certificate must not pin it.
  - **Attachment names stored sanitised** (AT-011): `POST /v1/attachments` stores and answers `sanitizeFilename()` of
    the name (the rule `Content-Disposition` already applied). The name stays readable (letters, accents, spaces);
    existing rows are not rewritten, as every reader already sanitised.
  - **Sign out all other devices** (AT-031): a button on Account > Security with a confirmation stating how many
    sessions end; `DELETE /v1/auth/sessions` existed since M1-AUTH-03 (ASVS 3.3.3) and also ends phones (ED-44).
- **Not changed (founder decisions):** the lockout's fixed window and per-account lock (AT-009), company-scoped grants
  acting organisation-wide (AT-010), the Technician's `asset:update` (AT-028), password strength rules (AT-015).
  Options and recommendations are in the triage.
- **Consequences.** A client that framed an API answer or relied on a Referer from it (none known) stops working. An
  upload named `../a.pdf` is listed as `_a.pdf`; the web shows the answer's name, so nothing else changes. Tests: AUDIT
  B.66.
- **Amendment 2026-12-07 (founder decisions on the security group: "go with your recommendations").**
  - **Sign-in lockout, sliding and per address** (AT-009, options B + C). `ThrottleService` keeps its table
    (`identity.auth_throttle`, no migration) but counts in one-second slots and decides by a sliding rule: a bucket is
    blocked when its last event and those in the window before it reach the limit, until one window after that last
    event (`slidingBlockSeconds`). No fixed boundaries, so 5 guesses always need 5 failures in one window. Every user of
    the service (MFA, reset requests, invitation and token endpoints, scan misses) slides the same way. The password
    sign-in uses three counters (`LoginThrottle`): per account (hash of the email) **and** address,
    `LOGIN_MAX_FAILURES_PER_ACCOUNT` = 5, `429 account-locked` for that address only; per account from every address,
    `LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES` = 50 (new), `429 account-locked` everywhere; per address,
    `LOGIN_MAX_FAILURES_PER_IP` = 30, `429 too-many-requests`; window `AUTH_THROTTLE_WINDOW_MINUTES` = 15 for all.
    A correct password clears only the counter of its own account and address (the account-wide count keeps sliding,
    so a guesser spread over many addresses gains nothing from the owner signing in); a password reset clears every
    counter of the account; failed re-authentication counts in the same counters. `account_locked` security events
    carry `detail.scope` `address` or `all_addresses`. Same answers as before. Kept: MFA guesses count per account from
    any address (a stranger needs the password first, so cannot lock anyone there). **Operator sign-in left as it is**
    (ED-58): it already counts sliding from the operator audit log (failures per email since the last success and per
    address in the last window); operators are few, created by the CLI and use MFA on every sign-in, so the
    per-address split brings little; its `Retry-After` is the whole window. Sign-in timing (SR-13) stays deferred to
    the M6 pen test.
  - **No new company-scoped grants** (AT-010, option B). `422 validation`, field code `company-scope-not-supported`
    at `/role_assignments/<n>/scope_type` (`/scope_type` on the one-at-a-time endpoint). A company grant the user
    already holds (same role and company) is kept and still acts like the whole organisation. Real company scoping
    (option C) waits for a customer with several companies in one organisation.
  - **Repeated patterns and plain sequences refused** (AT-015). `isRepetitivePassword`: a period repeated at least
    three times, or at most one run per three characters, a run stepping by one through the code points or along a
    keyboard row (or repeating). Field code `repetitive` after the length and breached checks; no composition rules.
  - **The Technician keeps `asset:update`** (AT-028, option A); the role matrix is in guide 07.
  - **Consequences.** A guesser at one address can no longer lock the owner out; 50 failures from many addresses still
    lock everywhere (raise the cap with care: it is the only brake on a distributed guess). An office behind one NAT
    address shares the per-address 30 as before. A client that created company grants gets a 422 (none known; the web
    never did). Users who chose a password like `abcabcabcabc` keep it until they change it. Contract: descriptions
    and `PasswordPolicy.rejection_codes` only.
- **Amendment 2026-12-16 (independent security review, authentication and sessions; AUDIT B.110).**
  - **Reserve, then check.** Every lockout counter is taken before the secret is checked, in one transaction under a
    per-bucket advisory lock (`ThrottleService.attempt`); a success hands the attempt back. Parallel guesses no longer
    get past the limit (the counters, limits and answers are unchanged).
  - **Operator sign-in now per address too** (reverses "left as it is" above): a stranger who knows an operator's email
    locked the console for that operator from any address. The operator sign-in uses the tenant sign-in's three
    counters (per email AND address 5, per email from all addresses 50, per address 30, in `identity.auth_throttle`
    under `operator-login:` buckets) plus a fourth that only the password holder can fill: wrong codes after the right
    password, 5 per email from any address. The operator audit log still records every attempt; it is no longer the
    counter.
  - **MFA after enrolment.** A sign-in that never passed the second factor is refused while the login has one, and
    confirming an enrolment ends the person's other sign-ins; the first enrolment on a limited session asks for the
    password (guide 07). The "admins" MFA policy counts role assignments at a location too (tenant-isolation review of
    the same day).
  - **One Free organisation per mailbox.** The one-Free rule (decision 30) compares the email without plus-addressing
    (`a+1@x` is `a@x`); sign-in and everything else keep the email as typed. The rule and the daily limit per email are
    checked and the organisation created one call at a time per email (`ThrottleService.lease`, up to 30 s of waiting,
    then `429`). A unique index on `tenant_plan(signup_email) where plan_key = 'free'` was considered and NOT added: the
    operator's Plan action can put an organisation created by a PAID sign-up on Free and keeps its `signup_email`, so
    a person with two Free rows is legitimate data the index would refuse (the operator's action would fail).
  - **Consequences.** A burst of attempts gets `429` sooner; an office behind one address shares the same counters as
    before. Operators locked out by a stranger before are not any more. An attacker's password-only sign-ins end when
    the real person enrols. Contract: additive (an optional request body, a deprecated member).

## ED-69. Bug report 2026-12-04, web screens: the list's address, its layout, and what the palette offers

- **Context** (external bug report of 2026-12-04, [triage](../acceptance/bug-report-2026-12-04-triage.md), AUDIT
  B.67). The tester lost the assets list's sort and page on a reload (AT-019) and its columns and density (AT-024), and
  found the command palette offering **Open asset** for tags that do not exist and nothing for people, accessories or
  consumables (AT-004). The other fixes of the group only correct what was wrong (stale page, empty prefix, wording,
  comma, breadcrumb, icon).
- **Decision** (0.5.1).
  - **The assets list's address is its state.** Search (`q`), status (`status`), category (`category`), location
    (`location`, `sublocations=0` without its sublocations), department, holder (`person`), model (`model_id`), state
    type, `assigned` (`yes` / `no`), `overdue=1`, `archived`, `receipt_id`, one custom field (`cf`, `cf_value`), sort
    (`sort`, an allowed key, `-` for descending) and page (`page`) are written with `router.replace` (Back leaves the
    list as before, it does not step through every sort), in the order of `routes.assetsFiltered`, so a link into the
    list is already its address. A cursor only holds for its sort and filters, so a linked page is reached by reading
    the pages before it for their cursors (cached, so **Previous** is instant), at most page 100; a page past the end
    shows the last one. Unknown values are ignored, as in a saved view. Columns are not in the address.
  - **Columns and density belong to this browser** (`localStorage` key `at-asset-list-layout`, read with try/catch,
    a tampered value ignored), like the sidebar and the label template choice; a saved view (M2-REG-01) still applies
    its own columns and is the way to share a layout. Custom field columns are organisation data, so the key is in
    `ORGANISATION_LOCAL_KEYS` and forgotten on Switch organisation (ED-59).
  - **The palette searches more, and guesses less.** `GET /v1/search` is asked for `asset`, `person`, `location`,
    `model`, `category` (the API leaves out what the caller may not read); accessories and consumables come from
    their lists' `q` (by `accessory:read` / `consumable:read`). **Open asset <typed text>** is offered only while the
    asset search has not answered for that text (still typing, no `search:read`, or the search failed): once it has,
    a known tag or serial is a result and an unknown one is not offered. "No results found." is never shown next to
    results; "Searching..." while a search is out.
- **Rationale.** The address is what a reload, Back and a copied link keep, and the deep links already used it; the
  layout is a personal preference without an API to keep it; a palette row must lead somewhere that exists.
- **Consequences.** A label code (`LBL...`) or another code only the resolver knows is no longer offered as **Open
  asset** once the search has answered: the top bar's **Scan or type tag** field resolves every code. A
  second browser starts with the default columns. Tests: AUDIT B.67.
- **Milestone.** M5 (0.5.1).

## ED-70. Bug report 2026-12-04, layout on phones and tablets

- **Context** (external bug report of 2026-12-04, [triage](../acceptance/bug-report-2026-12-04-triage.md), AUDIT
  B.68). The tester found the full sidebar squeezing tablet windows (AT-041), row actions off-screen (AT-038), a table
  header over the top bar (AT-039), wrapped tabs (AT-040), dialogs whose title scrolled away (AT-045) and cut
  breadcrumbs and cramped filters on phones (AT-047, AT-037). Most are shared components, so the fix is a set of
  layout rules rather than per-screen patches.
- **Decision** (0.5.1). Breakpoints are the design tokens' (`sm` 640, `md` 768, `lg` 1024, `xl` 1280 px).
  - **Sidebar.** Below `lg` the drawer (unchanged). From `lg` to below `xl` (a tablet in landscape) the 56 px rail by
    default; the user may expand it and that choice is kept for this range only (`localStorage` `at-sidebar-tablet`).
    From `xl` the full 232 px sidebar unless the user collapsed it (`at-sidebar`, unchanged).
  - **Tables (DataTable).** A trailing action column (no visible header, last) is pinned to the end edge
    (`stickyEnd`, can be set on any column); the table is its own stacking context (`isolate`), so its pinned header
    and columns never cover the app's bars; below `md` it has no height of its own and the page is the one vertical
    scroll. Long free-text columns set `maxWidth` (ellipsis, whole text as tooltip).
  - **Tabs** never shrink and keep their label on one line; the strip scrolls sideways.
  - **Dialogs.** The body scrolls inside the dialog; the header (title and description) is pinned to its top and
    the close button to its corner.
  - **Top bar below `sm`.** The breadcrumb is a back arrow to the nearest linked crumb plus the current page's name;
    the theme choices are in the user menu. The scan field shows from `md`, the palette's label from `lg`.
  - **Assets list below `sm`.** Only the search shows; the other filters fold behind **Filters**.
  - **Text.** Page titles break anywhere; a mono field's placeholder is in the UI face, and an input's over-long
    hint ends in an ellipsis.
- **Rationale.** The rail is the existing collapsed sidebar, so no new navigation pattern; pinning and isolating in
  the shared table fixes every list at once; a phone has no room for the trail, the page's own name matters most.
- **Consequences.** The assets list on a phone stays a table (no card layout; founder choice in the triage). The tablet
  and desktop sidebar choices are independent: expanding it at a tablet width does not change a desktop window.
  Tests: `apps/web/e2e/responsive.spec.ts`, AUDIT B.68.
- **Milestone.** M5 (0.5.1).

## ED-71. The Snipe-IT importer: connections, staged import through the M2 machinery, crosswalk, SSRF guard

- **Context** (M5-SNIPE-01..05, 0.5.2; product plan section 11, go-to-market item 1). Migrating from Snipe-IT is the
  primary acquisition lever: URL + API token, every object type, history last and optional, resumable, throttle-safe.
  Snipe-IT is AGPL-3.0: **no Snipe-IT code is read or copied**; the importer uses only its published REST API reference
  (snipe-it.readme.io, API 8.x). The source URL is supplied by the customer, so the outbound request is an SSRF risk.
- **Decision** (0.5.2).
  - **SSRF-safe outbound HTTP** is a reusable platform module (`apps/api/src/outbound`, also for webhooks M5-HOOK-02):
    http/https only, no credentials in the URL, redirects not followed, body size and time capped; every address the
    host resolves to is checked **in the socket's own DNS lookup** (the address checked is the address connected to:
    no DNS-rebinding window). Refused: loopback, RFC 1918, CGNAT, link-local (169.254.169.254 metadata), ULA
    (fd00:ec2::254), multicast, reserved, documentation, "this network", 6to4/Teredo/NAT64, IPv4-mapped IPv6. A
    self-hosted installation names exceptions in `OUTBOUND_PRIVATE_ALLOWLIST` (`host`, `host:port` as written in the
    URL, or CIDR ranges); Cloud leaves it empty.
  - **`integration_connection`** (tenant table, FORCE RLS): provider (`snipeit`), label, base URL, the credential
    envelope-encrypted with SECRET_BOX under the context `integration-credential:<tenant>:<connection>`, the id of the
    master key that wrapped it (`key_id`, rotation), the request budget (`rate_per_minute` default 120, `page_size`
    default 500, both raisable for self-hosted sources whose `API_THROTTLE_PER_MINUTE` / `MAX_RESULTS` are higher),
    `saved`, last test outcome. The credential is **never returned** (`has_credential`), never in an audit row or a
    log, never exported (the table is not in the data export). A new base URL needs a new token in the same request
    (a stored token is never sent to another address). Connections are deleted, not archived.
  - **One-off vs saved.** A run started with URL + token gets a one-off connection (`saved = false`) that is deleted
    with its credential when the run completes or is cancelled, and by `snipeit.sweep` a day after the run failed
    (no resume then). Saving is an explicit opt-in (`save: true` on the run, or `POST /v1/integrations/connections`).
  - **Permission `integration:manage`**, organisation-wide only (in `ORG_ONLY_PERMISSIONS`), held by the
    Administrator through `*` and by no other built-in role (no role migration): connections hold organisation
    credentials and a Snipe-IT import writes the whole registry. Every Snipe-IT route needs it, reads included.
  - **Runs** (`snipeit_run`): `fetching -> fetched -> dry_running -> dry_run_done -> committing -> completed`, plus
    `failed` (resumable into the phase it failed in, from its checkpoint) and `cancelled`. One running run per
    organisation. The worker job `snipeit.step` (ids only, with the run's step number so a duplicate or late job does
    nothing) does one step and queues the next in the same transaction; a crash repeats at most one step.
  - **Fetch.** In dependency order: fieldsets and custom fields, status labels, suppliers, companies, categories,
    manufacturers, models, departments, locations, users, assets, accessories, consumables, licences, licence seats
    (`/licenses/{id}/seats`, one request per licence), maintenances, then the activity report when history is asked.
    A step sends at most 40 requests or works 20 s, spaced at the connection's rate; a 429 is waited out with its
    `Retry-After` (else 30 s doubling, at most 10 min), transient errors (timeout, 5xx, network) are retried six
    times with growing waits, then the run fails with a plain sentence; 401, TLS, not-Snipe-IT and blocked addresses
    fail at once. A type the token may not read (403) or the instance does not have (404) is skipped with a reason.
    Objects are staged in `snipeit_record` (upsert by run, type and Snipe-IT id); a licence's product key is never in
    the staged JSON: it is envelope-encrypted per record. The staging is deleted when the run ends.
  - **Dry run through the M2 machinery.** The record types become child imports of the M2 importer (`import_job`
    source `snipeit`; locations, users -> people, assets, licences, licence seats) with fixed headers, mapping and a
    value map, so their dry run (rehearsal, ED-29), commit, row report and secret masking (ED-66) are the importer's.
    References are opaque cells (`snipeit:user:12`) the value map resolves: in the preview to the crosswalk or to
    "create it" under the source name; at commit to the ids the earlier stages created. The reference data,
    accessories, consumables, maintenances, history and files are planned by the run (create / matched / skipped with
    reasons). Child imports are run by their run only (the imports API answers 409 for them).
  - **Commit stage by stage**: each record stage builds its child import again from the current registry, dry runs
    it and commits it, so later stages resolve exactly. Failures of single objects are recorded with reasons and do
    not stop the run. The digest of the reviewed dry run (child digests + direct plan) is required to commit.
  - **Idempotent re-runs: update, never duplicate.** `external_ref` is the crosswalk (source `snipeit`, source
    instance = normalised host and path, object type, Snipe-IT id -> our record); assets also carry
    `external_source = 'snipeit'` / `external_id`. Record types (locations, people, assets, licences) are UPDATED from
    the source; reference data, accessories and consumables are matched (crosswalk, else same name) and left
    unchanged; seats, maintenances, history and files are create-only. Objects deleted in Snipe-IT are left alone.
  - **Mapping choices.** Users become people only: no logins, passwords or roles (a user without email and employee
    number is matched on later runs by its Snipe-IT user name kept as the employee number). Companies are not
    imported (one organisation per account; multi-company is v2). Snipe-IT custom fields become global asset custom
    fields (key = the db column without `_snipeit_` and the number; type from `format`/`element`); encrypted fields
    are skipped; a value that does not fit its type is dropped with a reason. A checkout to a user = a check-out to the
    person; to a location = the asset's location; to another asset = not handed over (reason). Maintenances become
    repair records written as history (completed or open, no asset status change). Licence names that repeat in
    Snipe-IT get ` (Snipe-IT #<id>)` (our licence import matches by name). Costs are read in either decimal
    convention (`2.297,10`), in the organisation's base currency (the Snipe-IT API does not name one).
  - **ChromeOS devices loaded by google2snipe** are ordinary Snipe-IT assets: serial, model (and its category), asset
    tag; the Google values (org unit path, OS version, auto update expiration, MAC...) live in Snipe-IT custom fields
    and arrive as our custom fields of the same names. The org unit path also names the asset's **department**, as in
    the Google Admin import (ED-29): `/Students/Grade 5` becomes "Students / Grade 5", created when missing, the root
    unit `/` names none; the field is found by its name or db column (`org unit`, `ou path`). The custom field value is
    kept too. Not yet checked against a real google2snipe instance (the founder run).
  - **History**: `/reports/activity` (`item_type=asset`, `action_type` checkout and `checkin from`, 500 a page) instead
    of one request per asset: about 8 requests for 5,000 assets with 3,300 events against about 42 minutes per asset
    at 120 a minute. Events go into the asset timeline (`asset_history`, actor `integration`, at their own time)
    without changing the asset's current state; skippable; the estimate is shown before starting.
  - **Files**: optional; one listing per asset (`/hardware/{id}/files`) plus one download per file through the same
    client, at most `SNIPEIT_MAX_FILE_BYTES` (25 MB) and the upload type rules; each becomes an attachment of the asset
    and goes through the virus-scan pipeline like an upload.
- **Rationale.** Reusing the M2 importer gives the migration the dry run, validation, row reports and secret handling
  that are already tested, instead of a second import path; the crosswalk makes re-runs safe for every type, not only
  assets; the activity report makes history cheap enough to offer by default.
- **Consequences.** Migrations 0360 (tables, import source widened). Jobs `snipeit.step`, `snipeit.sweep` (every 5
  minutes per tenant).
- **Amendment (founder 2026-12-08, the four open questions).**
  1. The nightly CI bench against a dockerised Snipe-IT is built only after the founder's first run against a real
     Snipe-IT, so it tests what that run shows; until then the fake server (`test/support/fake-snipeit.ts`) stands in.
  2. Two Snipe-IT instances imported into one organisation share `external_source = snipeit` on assets: accepted. An
     id seen in both would match the same asset; the case is rare and the importer does not try to tell them apart.
  3. google2snipe's org unit path names the department (above), not a location.
  4. Kept: only Administrators connect and run, one run at a time per organisation.
- **Amendment 2026-12-09 (custom field keys used by other categories; M5 run 2026-12-09, bug 2).** A Snipe-IT field
  becomes an organisation-wide field, but a key can be only one of: organisation-wide, or a field of some categories
  (one key per asset, the custom field rules). When the key is already a field of OTHER categories only (the demo's
  `mac_address` of Network equipment, a Snipe-IT laptop's MAC Address), the importer now adds the field to each
  category of the imported assets that has a value for it, with the same key, name, type, options, checks and help
  text as the field that exists; that field is left as it is. The value keeps its key, so it reads the same in every
  category (lists, reports, exports, the API). Other choices were rejected: making the field organisation-wide would
  change a field the organisation set up; a second key (`mac_address_2`) would split one value over two fields.
  The fields are added at the start of the assets stage of the import (the categories exist then) and the report
  counts them (`custom-field-added`); the dry run says it for each asset (`custom-field-added`) and plans the Snipe-IT
  field as `exists-in-categories`. A value is never dropped without a reason: one whose field could not be added is
  `custom-value-not-imported`, one that does not fit its type `custom-value-dropped` (these build reasons were lost
  from the report before: the step that read a child import's counts cleared them).
- **Milestone.** M5 (0.5.2).

## ED-72. Reports and dashboard: report framework, export formats, permissions and straight-line depreciation

- **Context** (M5-RPT-01..04, 0.5.3, AUDIT B.70). The backlog asks for ten standard reports (inventory, by location,
  by assignee, aging, warranty expiry, licence expiry, check-out history, stocktake variance, cost summary,
  loaner/overdue) implemented only through `security_invoker` views or tenant-scoped queries, each filterable,
  paginated, exportable (CSV and XLSX through a worker job, audited), permission-gated and within the 500 ms budget on
  50,000 assets; a fuller fixed-widget dashboard (p95 < 500 ms server side); and (Should) straight-line depreciation.
- **Decision** (0.5.3).
  - **One engine, eleven definitions** (`apps/api/src/reports`). A report is one SELECT over the tenant's tables and
    the report views, with a `row_key`, a `ref_id` and one column per definition column; the engine wraps it with the
    sort (empty values last in both directions, `row_key` as tiebreaker), a keyset cursor bound to the report, sort
    and filters, and the page limit. Assets are filtered with the asset list's own `assetConditions` (the location
    scope is one of them, ED-26). No per-row correlated subquery inside an aggregate (AUDIT B.49); report statements
    run with `SET LOCAL enable_nestloop = off` because under RLS the planner cannot know the tenant, estimates a few
    hundred rows and otherwise chose nested loops that ran once per asset (the depreciation report went from about
    650 to about 200 ms p95 at 50,000 assets).
  - **Endpoints.** `GET /v1/reports` (the catalogue the caller may run: columns with types and default visibility,
    filters with kinds, options and defaults), `GET /v1/reports/{key}` (one page; filters as query parameters, `sort`,
    `limit`, `cursor`, `include_total`; per-currency `totals` of the whole report on the first page). A name that is
    neither a filter of the report nor a paging parameter is refused (`400`, field code `unknown-filter`); in an
    export `422 unknown-filter` at `/filters/<name>` (the AT-006 / ED-67 rule). The eleventh report is
    **depreciation** (M5-RPT-04).
  - **Views** (migration 0380), `security_invoker = true`, SELECT to `app_user` only (nothing to `app_retention`,
    `app_identity`, `app_operator`), checked by the schema lint test: `app.v_open_custody` (the open custody of every
    asset with the holder's name and kind) and `app.v_asset_depreciation` (the asset row plus the `dep_*` columns).
    Index `assignment_checked_out_idx` (migration 0381, `CONCURRENTLY`) for the check-out history.
  - **Money** is never summed across currencies: every report row has one `currency`; the cost summary has one row
    per group AND currency (assets without a cost are a row with no currency); totals have one entry per currency
    (the repairs footer rule). Exports write a money column as a decimal in its currency and always with the
    `currency` column next to it.
  - **Export** reuses the list export job (`export.run`, M2-REG-02): `POST /v1/exports` with `resource: report`,
    `filters.report` = the key, `format: csv | xlsx` (XLSX now also allowed for the list exports) and `columns` (the
    report columns in order; empty = all). Requested, completed and downloaded exports are audited as before; the
    location scope stored with the job is the request's narrowed by `report:read` and every permission the report
    requires. **XLSX writer:** minimal Office Open XML written by hand and zipped with `fflate`, already a dependency
    (the import templates, the data export): one sheet, bold frozen header, inline strings, numbers as numbers, dates
    as Excel dates with a date style, never a formula. No new library, so no minimum-release-age question.
  - **Permissions.** New `report:read`: Administrator (`*`), Asset manager, Auditor. The Auditor also gains
    `export:run` (it already reads every list; exporting its reports is no new data). Technician and Viewer: no
    reports (founder may change). A report also needs the read permission of what it shows (`requires`: `asset:read`,
    `license:read`, `stocktake:read`, `loaner:read`, the cost summary `repair:read`); the location scope is the
    intersection of their scopes, so a site-limited user's reports cover their sites only. There is no `asset:cost`
    permission: costs are already visible to asset readers. Licences stay organisation-wide (ED-66): the licence
    expiry report lists them for a site-limited reader too.
  - **Dashboard widgets**, one request each so the page loads them lazily, permission `asset:read` (every built-in
    role): `GET /v1/dashboard/counts` (by status, the 8 largest categories and places), `/expiring?days=30`
    (warranties; licences with `license:read`), `/overdue`, `/activity` (the last 10 history events of the last 30
    days), `/low-stock` (consumables and accessories at or below their minimum inside the scope; models below their
    minimum in stock for organisation-wide readers only).
  - **Depreciation formula** (straight line, computed on read, never stored). Months = the asset's
    `depreciation_months`, else the model's `default_depreciation_months`; none = the asset does not depreciate (also
    without a purchase cost or date). Residual = the asset's `residual_value` (in the cost's currency, never above the
    cost), else `round(cost x model residual_percent / 100)`, else 0. Elapsed = whole months from the purchase date to
    today (UTC; the month difference minus one when today's day is before the purchase day), never below 0. Book
    value = residual when elapsed >= months (a period of 0 included), else
    `cost - round((cost - residual) x elapsed / months)`. `GET /v1/assets/{id}/depreciation` and the report read the
    same view.
- **Rationale.** One engine keeps paging, sorting, scope and the unknown-filter rule identical for every report and
  makes the eleventh report a definition, not a module. Reusing the export job keeps one audited download path. A
  hand-written one-sheet XLSX is a few dozen lines on a dependency we already ship.
- **Consequences.** The custom report builder and configurable dashboards stay v2; other depreciation methods v2. The
  phone app has no reports (not in scope). Every report's first page and every widget measured at most 233 ms p95 at
  50,000 assets (AUDIT B.70).
- **Milestone.** M5 (0.5.3).
- **Amendment 2026-12-08: the Reports overview and the founder's decisions** (founder request and decisions of
  2026-12-08; AUDIT B.70 note of 2026-12-08). Our own design and code; the idea of a reports landing page only.
  - **Endpoint.** `GET /v1/reports/overview?from&to&interval` (`report:read`, tag Reports): `from`/`to` UTC days
    (since 0.6.9 the organisation's days, `time_zone` its IANA zone, the buckets `date_trunc` in that zone: ED-84)
    (default the last 30 days ending today; `to` not after today; at most 731 days), `interval` `day | week | month`
    (default day up to 31 days, week up to 186, month beyond; weeks start on Monday; at most 400 buckets, so 12 months
    by day is allowed); `400` otherwise. One request returns `buckets` (the first and last cut to the period), the
    `cards` and the `charts` the caller may read. Declared before `GET /v1/reports/{key}`. No migration.
  - **Cards.** Point in time (`value` at the end of the period, now when it ends today; `previous` at its start,
    `from` 00:00 UTC): `overdue_returns` (`asset:read`: asset check-outs open at that moment with a due date before its
    day, the asset not archived then; now it equals the dashboard's overdue count), `licenses_full` (`license:read`:
    licences with seats whose seats held at that moment reach `seats`, today's seat count), `licenses_expiring`
    (`license:read`: ending within 30 days of that day), `warranties_ending` (`asset:read`: asset warranties ending
    within 30 days of that day), `open_repairs` (`repair:read`: reported before the moment and not completed by then;
    a cancelled record has no cancel time and is never counted). Period: `stocktake_missing` (`stocktake:read`: items
    marked missing in stocktakes completed in the period; `previous` the period before). The web says which is which
    in a caption and words a change from 0 neutrally ("none on ...").
  - **Series** (chart, permission): assets `checkouts`, `checkins`, `new_assets` (`asset:read`; assignment and asset
    timestamps), `repairs` (`repair:read`; reported, archived records left out); people `people_added`,
    `people_archived` (`person:read`); stock `accessories_out` (units, `accessory:read`), `consumables_out` (units
    issued) and `consumables_received` (units received, `consumable:read`; stock movements); licences `seats_given`,
    `seats_freed` (`license:read`). One statement per series: a range on the event's own timestamp over the previous
    period and the period together, grouped by `date_trunc(interval, ts at time zone 'UTC')`; an event of the previous
    period is moved forward by the length of the period first, so the dashed line lines up bucket for bucket.
  - **Scope and isolation.** Tenant by RLS; each card and series runs with the request's `report:read` scope narrowed
    to its own permission's scope (`runWithLocationScope`): assets by their place, people by theirs, accessories and
    consumables by theirs, stocktakes by the stocktake rules; licences stay organisation-wide (ED-66), the seat series
    count the seats of people and assets inside the scope (the seat list's rule). Nested loops off as for the reports.
    No new index (measured: 12 months by day 175 ms p95 at 50,000 assets, one site 304 ms; AUDIT B.70).
  - **Web.** `/reports` is the overview (period in the address like a list's filters, AT-019); the runner moved to
    `/reports/run` and `/reports?report=...` is forwarded there. Charts are hand-made SVG (no chart library): the
    design system's chart tokens in the order 1, 3, 4, 2 (adjacent pairs pass the palette check in light and dark), a
    legend with totals, the previous period dashed, a crosshair readout on hover and with the arrow keys (announced),
    a table of the numbers and a CSV download. The phone app has no overview.
  - **Founder decisions on the open questions.** (1) Technicians and Viewers get no reports: `report:read` stays with
    the Administrator, the Asset manager and the Auditor (no change). (2) The Auditor may export reports
    (`export:run`, no change). (3) The dashboard shows one overdue list: the **Overdue check-outs** panel under
    **Needs attention** keeps its place, title and tile, and now reads `GET /v1/dashboard/overdue` (holder, loan or
    check-out, due date, days late, the longest overdue first, a link to the loaners and overdue report); the
    duplicate **Overdue returns** widget of **At a glance** is removed.

## ED-73. The audit log screen: reading, redaction on read, export, and each organisation's audit retention

- **Context** (M5-AUD-01/02, 0.5.4, AUDIT B.71). The contract had `GET /v1/audit-log` since M1 but nothing served it,
  and nothing showed the log. The backlog asks for a screen with filters by actor, entity, action and date, a
  drill-through to the record, a before/after diff with redaction, a CSV export audited as a sensitive read, and a
  retention per plan tier (30 days Free, 1 year Starter, 3 years Pro, custom Enterprise) "enforced by dropping old
  partitions or a narrowly granted retention role (the `app` role still cannot delete)", the purge audited and tested
  with two organisations. Plan tiers and billing are M6.
- **Decision** (0.5.4).
  - **Reading** (`apps/api/src/audit-log`). `GET /v1/audit-log` (`audit:read`): newest first, keyset on `(at, id)`
    (the `audit_log_tenant_time_idx` order), the cursor bound to the filters (`400 invalid-cursor` otherwise); filters
    `actor_user_id`, `actor_type` (new), `entity_type`, `entity_id`, `action`, `request_id`, `from` (at or after),
    `to` (before). Each entry carries `actor_name` (the user's name or email as it is now; `null` for the system, an
    API key, an integration or a deleted user) and `entity_name` (the record's readable name as it is now, from a fixed
    query per entity type over the page's ids under RLS; `null` when the record is gone or the type has no name: the
    screen then shows no link). The `Accept: text/csv` variant of the first contract is dropped: files come from the
    export job. `audit:read` is organisation-wide (ORG_ONLY_PERMISSIONS, ED-26), so the reader applies no location
    scope; tenant isolation is RLS.
  - **Redaction on read.** The writer redacts every diff by key (M1-PLAT-04); the reader runs the same redaction
    again on every entry, so a key added to the list later also hides older entries. New key fragments `licensekey`,
    `licencekey`, `ciphertext`, `envelope` (the licence key itself is never written: the audit says `has_key` /
    `key_changed`, ED-66). The web hides a `[REDACTED]` value and any value under a secret-looking key as **Hidden**,
    a third layer.
  - **Facets.** `GET /v1/audit-log/facets` (`audit:read`) returns the distinct entity types and actions of the
    organisation's log for the filter menus. Each is a loose index scan (a recursive CTE that jumps to the next value),
    one index probe per value and partition, never a scan of the log. Entity types use `audit_log_entity_idx`; actions
    use the new `audit_log_action_idx (tenant_id, action, at desc)` (migration 0400), which also serves the action
    filter. The index is built in place, not `CONCURRENTLY`: a partitioned table would need one concurrent build per
    monthly partition (names that depend on the database's age) and then the parent; writes to the audit log wait for
    the build, a few seconds at the beta's size (the classifier warns; accepted for 0.5.4).
  - **Export.** `POST /v1/exports` takes `resource: audit_log` with the list's filters (an unknown name is
    `422 unknown-filter`, a bad value `422`), CSV or XLSX, read permission `audit:read` on top of `export:run`. The
    worker pages through the same reader (RLS, redaction again, names) and writes `at, actor, actor_type,
    actor_user_id, action, entity_type, entity_id, entity_name, ip, user_agent, request_id, changes` (the redacted
    diff as JSON); file `audit-log-<date>.<format>`. Request and download are audited with `sensitive_read: true`, as
    for every export. The Auditor already has `export:run` (ED-72); the Asset manager and the Administrator too.
  - **Retention setting.** `GET /v1/settings/audit-log` (`audit:read`) and `PUT` (`organisation:manage`, `If-Match`,
    versioned with the organisation, audited `tenant_settings.audit_log_updated`, outbox) keep
    `app.tenant.settings.audit_log.retention_months` (no column, no table). `null` (the default) = as long as the
    service keeps the log, `AUDIT_LOG_RETENTION_MONTHS` (36, the partition drop of ED-62); a number = whole months,
    1 to that maximum (above is `422`). The answer adds `effective_months`, `max_months` and `keeps_from` (the first
    day of the oldest month kept). The web offers 1, 3, 6, 12, 24 and 36 months and asks before shortening.
  - **Purge: rows, per organisation, by the retention role.** The monthly partitions are shared by every
    organisation, so dropping one removes everyone's month; a per-organisation retention can only delete that
    organisation's rows. The daily `maintenance.partition-rotate` job (and the CLI `retention:run`), as
    `app_retention`, first drops the partitions past the service maximum (ED-62, unchanged), then
    `purgeExpiredAuditEntries`: for each organisation in the directory, one transaction under ITS row-level security
    context (`set_config('app.tenant_id', id, true)`) reads its setting and, when it keeps less than the maximum,
    `DELETE FROM app.audit_log WHERE at < keeps_from` (whole months, like the partitions). RLS confines the delete to
    that organisation whatever the statement says (`app_retention` is NOBYPASSRLS and FORCE RLS binds it). In the same
    transaction it writes the organisation's own entry `audit_log.purged` (actor `system`, entity type `audit_log`,
    `meta: {deleted, before, retention_months}`) and the control-plane row `operator.retention.audit_purged`; nothing
    to remove writes nothing.
  - **Grant.** `app_retention` gains INSERT on the `app.audit_log` parent (migration 0400; the role audit expects it,
    and still refuses INSERT anywhere else and UPDATE of the log). It can only insert rows of the organisation whose
    context is set (RLS `WITH CHECK`). `app_user` still has SELECT and INSERT only: DELETE is `42501` (tested again).
  - **Web.** Settings > **Audit log** (`audit:read`: Administrator, Asset manager, Auditor): a retention panel, filters
    in the address (who, kind of actor, kind of record, action, from and to dates, a record chosen from the drawer as a
    removable chip), a table from 768 px up (when with who under it, action, record, and from where on wide screens;
    every column fits at 768 and 1024 px) and below 768 px one card per entry (the action in words in bold, the
    record, then "who · when"; the raw action code left out; a tap opens the drawer), 25 per page with cursors, a
    drawer with the details, a before/after table with **Hidden** for secrets, a link to the record while it exists
    (records without a page of their own open their Settings list) and **Show all changes to this record**; **Export
    CSV** / **Export XLSX** through the export dialog. Labels say "Licence" (British spelling) where the codes say
    `license` (codes and field names unchanged). The longest retention is offered as "36 months (the longest)".
  - **Archived is not gone.** The name lookup reads archived (soft-deleted) records like live ones (no `archived_at`
    filter), so an archived asset, person, location or licence keeps its tag and name and its link (the asset page
    shows archived assets); only a record that no longer exists (hard-deleted, purged with its organisation) has no
    name, and the screen then shows its short id and "No longer exists". Founder review of 2026-12-08.
- **Founder question, recommendation.** (Built in ED-81 as recommended.) What should the default retention be, and how should the plan tiers map to
  it in M6? Recommendation: during the Cloud beta keep everything for the service maximum (36 months, `null`), so no
  organisation loses history it did not choose to lose; in M6 the plan sets `max_months` (Free 1, Starter 12, Pro 36,
  Enterprise custom) through the entitlements, and an organisation may choose less but never more. Not blocking: the
  setting and the purge work the same either way.
- **Rationale.** Rows under RLS keep one organisation's choice away from another's data with the guarantee the rest of
  the product already relies on; partition drops stay the cheap path for the common maximum. Writing the purge entry
  in the same transaction keeps "the purge is audited" true even when it fails half-way (it then did not happen).
  Re-redacting on read costs microseconds per entry and removes a whole class of "an old entry shows a secret".
- **Consequences.** Deleting many rows is slower than dropping a partition; the first run after an organisation
  shortens its retention may delete a lot in one transaction (at the beta's size, seconds). No phone screen. The
  facets list what the log holds now (an action that only ever happened in removed months disappears from the menu).
## ED-74. Outgoing webhooks: endpoints with an encrypted secret, fan-out from the outbox relay, signed deliveries with retries, a partitioned delivery log

- **Context** (M5-HOOK-01..03, 0.5.4, AUDIT B.72). Customers want their helpdesk, chat or inventory scripts to hear
  about changes without polling: an asset created, changed, checked out or in, a status change, a licence about to
  expire, a stocktake completed, a loan overdue. The receiving address is customer-supplied, so every request is an
  SSRF risk (as for the Snipe-IT importer, ED-71), and a receiver must be able to prove an event came from us.
- **Decision** (0.5.4).
  - **Endpoints** (`app.webhook_endpoint`, tenant table, FORCE RLS; migration 0420): URL, description, the event types
    it subscribes to (at least one), `active` or `paused` (`manual` by an administrator, `failures` by the system),
    the health (`consecutive_failures`, `failing_since`, `last_delivery_*`, `last_success_at`). At most 20 per
    organisation. Deleted, not archived (the secret goes with the row; waiting deliveries are cancelled). API
    `/v1/webhooks` (tag Webhooks, 13 operations).
  - **Permission `webhook:manage`**, organisation-wide only (in `ORG_ONLY_PERMISSIONS` and the contract's org-only
    texts, where the missing `integration:manage` was added too), held by the Administrator through `*` and by no
    other built-in role (no role migration). Every route needs it, reads included: endpoints send organisation data
    out.
  - **Signing secret**: `whsec_` + 32 random bytes in base64url, envelope-encrypted with SECRET_BOX under
    `webhook-secret:<tenant>:<endpoint>` with the wrapping key's id; returned ONLY by create and rotate (both refuse an
    `Idempotency-Key`, `400 idempotency-key-invalid`, so the answer is never stored for a replay); never in a list,
    an audit row, a log or the data export (both tables are in `NOT_EXPORTED`).
  - **Signature**: `X-Signature: v1=<hex HMAC-SHA256(secret, "<X-Timestamp>.<body>")>` over the exact bytes sent (the
    key is the secret's UTF-8 bytes), `X-Timestamp` in Unix seconds, plus `X-Event-Id`, `X-Event-Type`,
    `X-Delivery-Id`, `Content-Type: application/json`, `User-Agent: AssetTracker-Webhooks/1`. Receivers should refuse
    a timestamp older than 5 minutes. **Rotation** keeps the previous secret for an overlap (`overlap_hours`, default
    WEBHOOK_SECRET_OVERLAP_HOURS = 24, at most 168, 0 = stop at once): during it every delivery carries both
    signatures, the new one first, `v1=<new>,v1=<old>`; one previous secret at a time (a second rotation ends the
    first overlap). Verification samples in Node, Python and PowerShell in guide 18.
  - **Event catalogue**: `asset.created`, `asset.updated`, `asset.checked_out`, `asset.checked_in`,
    `asset.status_changed` (a new outbox event, published next to the action's own when the status label changes: an
    edit, marked lost or found, disposed of), `license.expiring`, `stocktake.completed`, `loan.overdue`; and `ping`,
    the test event (never subscribed to). `GET /v1/webhooks/event-types`.
  - **Envelope**: `{id, type, created_at, data, context}`. `id` is the outbox event id (the same for every delivery of
    one event, a replay included, so receivers deduplicate on `X-Event-Id`); `data` is the resource exactly as the API
    returns it (`assetDto`, `licenseDto`, the stocktake DTO, `assignmentDto` for `loan.overdue`), read when the
    delivery is made (normally within seconds of the event), `null` when it no longer exists; `context` holds the
    event's own ids and numbers from an allow-list per type, renamed to snake_case (`previous_status_id`,
    `assignment_id`, `days_left`, `days_overdue`...). Nothing else: no organisation id, no payload member that is not
    on the list (unit test). The body is frozen in the delivery row: retries and replays send the same bytes.
  - **Fan-out from the outbox relay**, never from request handlers: a subscriber to every event runs in the relay's
    tenant transaction, finds the active endpoints subscribed to the type (GIN index on `events`), writes one
    `webhook_delivery` per endpoint and queues `webhook.deliver` (ids only) in the same transaction. A delivery exists
    if and only if the business change committed, and its first attempt follows the relay's commit by one worker
    poll. Measured: first attempt **p95 2.9 s** after the API's answer (relay at its default 2 s interval, pg-boss
    worker polling every second; budget 30 s).
  - **One job = one attempt**: the delivery row is locked (`SKIP LOCKED`), the endpoint read (paused or deleted ->
    the delivery is `cancelled`; a test is sent to a paused endpoint too), the secrets decrypted, the body POSTed
    through the SSRF-safe outbound client (`apps/api/src/outbound`, now with POST, a body and a truncating read) with
    WEBHOOK_TIMEOUT_MS = 10 s. A 2xx answer succeeds; anything else fails, a redirect included (**redirects are never
    followed**). The attempt is appended to `attempts` (time, outcome, HTTP status, latency, a plain error); the first
    2 KB of the answer and the request headers are kept. A failure queues the next attempt itself with **exponential
    backoff and jitter**: WEBHOOK_RETRY_BASE_SECONDS (60) x 5^(n-1), at most 7 h, +-20 %, i.e. 1 min, 5 min, 25 min,
    about 2 h, 7 h, 7 h, 7 h: WEBHOOK_MAX_ATTEMPTS = 8 attempts over about 24 hours, then `dead`. A test is sent once.
    The HTTP call runs inside the job's tenant transaction (10 s within the 30 s limit), so the attempt and its
    record commit together; `webhook.sweep` (every 5 minutes per tenant) re-queues an attempt more than a minute
    overdue (a lost job); the attempt checks the state, so a late duplicate does nothing.
  - **Auto-pause**: the endpoint pauses itself (`paused_reason = failures`) after WEBHOOK_PAUSE_AFTER_FAILURES (50)
    failed attempts in a row, or when a delivery dies and nothing was delivered to the endpoint since that delivery
    was made (about a day of failure). A failed test does not count. The pause is audited (`webhook_endpoint.paused`,
    `automatic: true`) and publishes `webhook_endpoint.paused`, a notification type for the holders of
    `webhook:manage` (in-app and an immediate e-mail by default; it links to the endpoint page). While paused, events
    are not queued for it and waiting retries are cancelled; resume starts the failure count over.
  - **SSRF**: at save, http(s) only, no credentials, **https required** unless the host is in
    OUTBOUND_PRIVATE_ALLOWLIST (self-hosted); a literal private address or a name resolving to one is refused with a
    field code at `/url` (`invalid`, `https-required`, `dns`, `blocked-address`). That check gives a clear answer;
    the protection is on every connection: the name is resolved once in the socket's own lookup, every address is
    checked, and the connection goes to the checked address (no DNS-rebinding window); loopback, RFC 1918, CGNAT,
    link-local and metadata (169.254.169.254, fd00:ec2::254), ULA, IPv4-mapped IPv6 (`::ffff:a9fe:a9fe`), NAT64,
    6to4, Teredo, decimal and hex forms are refused. Hostile fixtures in the unit and e2e tests: a resolver answering
    public then loopback (rebinding), mapped and metadata answers, a public + private answer, a redirect to the
    metadata service, literal forms.
  - **Delivery log** (`app.webhook_delivery`): partitioned monthly on `created_at` like `audit_log` and
    `asset_history` (ED-09): SELECT, INSERT, UPDATE on the parent only, partitions made by `app.ensure_partitions` (the
    monthly ones owned by `app_retention`; the schema lint widened), dropped past WEBHOOK_DELIVERY_RETENTION_MONTHS
    (3) by the retention job with the other two tables. No foreign key to the endpoint (a partitioned table that
    references another would make the partition DDL lock it; the log of a deleted endpoint stays until its months
    are dropped, unreachable through the API). Statuses `pending`, `retrying`, `succeeded`, `dead`, `cancelled`.
    **Replay** (`POST .../deliveries/{id}/replay`, active endpoints only, `409` when paused) makes a NEW delivery of
    the same event and body (`replay_of`), signed with the current secret when sent, audited
    (`webhook_delivery.replayed`).
  - **Web**: Settings > **Webhooks** (list with status, last delivery, failures in a row; add/edit dialog with the
    event checkboxes; the secret shown once with Copy), the endpoint page `/settings/webhooks/view?id=` (send test
    event, pause/resume, rotate with the overlap choice, edit, delete; the delivery log filtered by status and event,
    a delivery's request headers and body, the answer and the attempts, Send again).
- **Rationale.** The outbox already guarantees "exactly when the change commits"; fanning out from it keeps request
  handlers unaware of webhooks and gives every event type webhooks once it is in the catalogue. One job per attempt
  keeps the retry schedule in our hands (pg-boss's own retries only cover a crashed handler) and makes the log
  exact. Reusing the ED-71 outbound client keeps one SSRF policy for every customer-supplied URL.
- **Consequences.** Migration 0420. Jobs `webhook.deliver`, `webhook.sweep`. Settings WEBHOOK_TIMEOUT_MS,
  WEBHOOK_MAX_ATTEMPTS, WEBHOOK_RETRY_BASE_SECONDS, WEBHOOK_PAUSE_AFTER_FAILURES, WEBHOOK_SECRET_OVERLAP_HOURS,
  WEBHOOK_DELIVERY_RETENTION_MONTHS. Order between events is not guaranteed (a failing delivery waits out its backoff
  while later ones go); receivers use `created_at` and fetch the resource when order matters.
- **Founder questions** (each with a recommendation; built as recommended):
  1. Events that happen while an endpoint is paused are not kept for it; after a resume only new events are sent and
     older ones can be replayed one by one from the log. Recommendation: keep; add "send everything missed while
     paused" only if a customer asks.
  2. Auto-pause after 50 failures in a row, or a delivery dead after about a day with nothing delivered.
     Recommendation: keep (50 stops a flood quickly, the day rule catches a quiet endpoint).
  3. https is required unless a self-hosted installation allow-lists the host. Recommendation: keep (events carry
     names, serial numbers and people); the founder checklist uses a free https request bin.
  4. The delivery log keeps 3 months (WEBHOOK_DELIVERY_RETENTION_MONTHS). Recommendation: keep for every tier;
     revisit with the per-tier audit retention (M5-AUD-02) if a customer needs longer.
  5. `data` is the resource when the delivery is made, not a snapshot at the instant of the event (seconds apart; the
     outbox payload is ids only by design). Recommendation: keep; the guide says so.
  6. Only Administrators manage webhooks (no new role). Recommendation: keep.
- **Milestone.** M5 (0.5.4).

## ED-75. API keys and rate limits: a key acts for its owner, limits counted per organisation in PostgreSQL

- **Context** (M5-API-01, M5-API-02, M5-API-06, 0.5.5, AUDIT B.73). API keys exist since M1 (`app.api_key`,
  `identity.api_key_lookup`, the `apikey:manage` permission, `actor_type 'api_key'` in the audit log) but had no
  screen, no owner or status, and no rate limit. The backlog names Redis for the limit; the stack has no Redis, and
  infrastructure is not added without the founder.
- **Decision** (0.5.5).
  - **Owner.** A key belongs to the person who made it (`created_by`) and acts for that person. At every request its
    scopes are intersected with what the owner holds at that moment (`PolicyService.can` and
    `effectivePermissions`, as since M1) and the owner's location scope applies: a permission the owner loses answers
    `403` for the key; a deactivated or archived owner makes the key answer `401` until the owner is active again.
    The list shows this as `status` (`active`, `expired`, `revoked`, `disabled` = owner inactive) and
    `missing_scopes` (scopes the owner no longer holds; the screen says **Limited**). Keys are not moved to another
    owner; when someone leaves, an Administrator makes a new key.
  - **Scopes at creation:** each a permission of the catalogue (`PERMISSIONS`) that the creator holds (`403` naming the
    others), deduplicated and sorted; **no wildcards** for new keys (`asset:*` would silently gain every future
    `asset:` permission; existing keys keep theirs); **never `apikey:manage`**, so a leaked key cannot mint keys that
    outlive its revocation (`422 not-allowed`). Only organisation-wide Administrators manage keys (`apikey:manage` is
    org-only, no new role).
  - **Secret:** `<12-character prefix>.<43 base64url characters>`, SHA-256 in `identity.api_key_lookup`, looked up by
    prefix on the sign-in pool (ED-61), compared in constant time; returned only by `POST /v1/api-keys`, which now
    **refuses an `Idempotency-Key`** (`400 idempotency-key-invalid`; the stored replay would have kept the secret) and
    answers `Cache-Control: no-store`. Audit `api_key.created` (name, prefix, scopes, expiry) and `api_key.revoked`.
  - **Expiry:** optional, in the future; the screen offers 30, 90 (default) or 365 days, or never. **Revocation** is
    immediate (the lookup row is deleted, `revoked_at` checked on every request); revoked keys stay listed.
  - **Last use:** time and address (`last_used_at`, `last_used_ip`), written at most once a minute per key by one
    conditional `UPDATE ... WHERE last_used_at < now() - 60 s` (a busy key does not write on every request; of
    simultaneous requests only the first writes).
  - **At most 50 keys in use** (neither revoked nor expired) per organisation (`409`).
  - **Audit:** changes made with a key are `actor_type: api_key`, `actor_ref` = the key; the audit log's `actor_name`
    is now the key's name for such entries, `api_key` is a named entity type, and the screen shows "name (API key)".
  - **API:** `GET /v1/api-keys` (`status` filter `active` / `expired` / `revoked`), `GET /v1/api-keys/{id}` (new),
    `POST`, `DELETE` (contract block `[M5-API-KEYS]`).
  - **Rate limit design (founder question 1).** A **fixed one-minute window per organisation**, counted in PostgreSQL:
    `identity.api_request_window (tenant_id, window_start, hits)`, an **UNLOGGED** table (no WAL; a crash only empties
    the counters) on the sign-in pool (`app_identity`). Each counted request runs one
    `insert ... on conflict (tenant_id, window_start) do update set hits = hits + 1 returning hits` with the window
    taken from the database clock (`date_trunc('minute', now())`), so any number of api instances behind a load
    balancer share one exact count (the row lock orders increments; the e2e test sends 40 requests at once through two
    instances to a limit of 30 and gets exactly 30 answers `200` with `Remaining` 29..0 and 10 answers `429`). Old
    windows are deleted now and then by the api (about 1 in 500 counted requests). **Measured cost:** one extra round
    trip, p50 0.81 ms / p95 1.22 ms direct and p50 1.06 ms / p95 2.46 ms through PgBouncer (300 calls, dev machine).
    A fixed window lets a client burst up to twice the limit across a minute boundary; accepted for a per-minute quota.
    In-process counting was rejected (each instance would allow the full limit), Redis is not in the stack.
    `RateLimitService` is the only code that knows where counters live, so Redis can replace it without touching
    callers. **Recommendation:** keep PostgreSQL until the API traffic of all organisations together needs thousands
    of counted requests per second, then move this one service to Redis (or Valkey).
  - **Limits.** `RATE_LIMIT_PER_MINUTE` (default 120 = the planned Starter tier; `0` = unlimited: the self-hosted
    setting, documented in `.env.example` and docker-compose). An organisation's own limit or `unlimited` lives in
    `identity.tenant_api_limit`, set by our staff with `cli tenant:api-limit --slug <slug> --per-minute
    <n>|unlimited|default` as the owner role (recorded in `identity.operator_audit` as
    `operator.organisation.api_limit_set`), read by the api and cached per instance for 30 s. An unlimited organisation
    costs no counter write. Plans (M6) will give the default per tier (Free 60, Starter 120, Pro 600) through the
    entitlements source.
  - **Answers.** Every answer to a counted request carries `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`
    (seconds to the window's end, at least 1; the IETF draft's separate fields); over the limit `429
    too-many-requests` (RFC 9457) with `Retry-After` = `RateLimit-Reset`, before the permission check and before
    anything is read or written. Unlimited organisations' answers carry no `RateLimit-*` fields.
  - **What is counted.** Requests authenticated with an API key, after the key checked out (a wrong key is never
    counted: a stranger cannot use up an organisation's minute) and before authorisation. **Browser and phone
    sessions are not counted by default** (founder question 2); `RATE_LIMIT_SESSIONS=true` counts them in the same
    bucket. Public routes (sign-in has its own throttles, ED-68), `/v1/health`, readiness and `/v1/version` are never
    counted; operator routes neither.
  - **Isolation suite (M5-API-06).** The route replay and the location-scope replay gain an API-key pass (B's key with
    every permission a key may hold against A's ids; a key owned by the location administrator, planted in the
    database, keeps the owner's scope); a key gets `403` where a person would not (self-service routes, keys) and
    the route replay requires at least 90 % of answers to be exactly the cookie's. A new `m5-isolation` suite covers a
    key of A against B's ids and a tenant named in headers or the query, eleven webhook SSRF addresses sent with a key,
    every view of schema `app` (`security_invoker`, no rows without a tenant, only the tenant's own rows), the
    Snipe-IT staging, crosswalk and connection tables (no cross-tenant read or write, composite foreign key), the
    webhook delivery partitions (FORCE RLS, no grant, direct read `42501`, the parent isolates, no delete) and the
    rate limit tables (no runtime-role access; the sign-in role cannot raise a limit). Direct and through PgBouncer.
- **Rationale.** "A key never exceeds its creator" is only true if checked at the request, so the owner model makes the
  check visible (status, missing scopes) instead of adding a second permission store. A PostgreSQL counter is exact
  across instances at about a millisecond per request, which is small next to the key lookup and the tenant
  transaction every key request already does.
- **Consequences.** Migration 0440 (two identity tables; role audit, retention allow-list and tenant purge include
  them). Settings `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_SESSIONS`. CLI `tenant:api-limit`. The e2e suites run with a
  limit of 1,000,000 (the limiter runs, headers present) and the limiter has its own tests.
- **Founder questions** (each with a recommendation; built as recommended):
  1. Counters in PostgreSQL instead of Redis (backlog). Recommendation: keep PostgreSQL (exact across instances, about
     1 ms, no new infrastructure); revisit with real traffic numbers.
  2. Should people signed in on the web or the phone count against the limit? Recommendation: no (the limit is for
     scripts; a busy integration must not lock staff out of the screens; people already have sign-in and scan
     throttles). `RATE_LIMIT_SESSIONS=true` switches it on.
  3. Default limit in the Cloud beta. Recommendation: 120 a minute (the Starter tier) for everyone until plans exist;
     raise a design partner with `tenant:api-limit` on request.
  4. Keys belong to a person and stop when that person is deactivated. Recommendation: keep; "service accounts"
     (a key owned by the organisation) only if a customer asks.
  5. No wildcards and never `apikey:manage` in a key; at most 50 keys in use. Recommendation: keep.
  6. The per-organisation limit is set with the CLI, not in the operator console. Recommendation: keep until plans
     (M6) bring per-tier limits; then show the limit in the console.
- **Milestone.** M5 (0.5.5).

## ED-76. The complete API: UI-API parity, examples and developer docs, the conformance suite

- **Context** (M5-API-03..05, 0.5.5, AUDIT B.74). The Cloud beta's customers ask to script what they do on screen
  (helpdesk syncs, nightly lists, bulk changes). That is only true if every screen action is an API operation, the
  contract tells a newcomer how to call it, and the API keeps its conventions on every operation, not only on the ones
  a test happened to cover. API keys and rate limits (M5-API-01/02) are built in parallel (ED-75).
- **Decision** (0.5.5).
  - **UI-API parity is derived, not declared.** `scripts/ci/ui-api-parity.mjs` reads every typed-client call of the
    web app (`.GET('/v1/...')` and the other verbs, a path literal or a `const` of the same file; a path built at
    run time is refused) and every plain download (`download` / `fetch` of a `/v1/` literal), matches each to an
    operation of the contract and writes the manifest `apps/web/src/lib/ui-actions.ts` (operationId, method, path,
    files). CI (`check` job) fails on a call without an operation, a stale manifest or an operationId the contract
    lost; the manifest's operationIds are typed `keyof operations`, so the web typecheck catches a removed operation
    too. A hand-written manifest was rejected: it drifts. At 0.5.5 the web makes 271 distinct calls over 301
    operations and none is undocumented (the typed client already made an undocumented call impossible to compile;
    the gate adds the downloads and keeps it so). The 30 operations no screen calls are API-only by design (mobile
    sign-in, API keys until their screen, probes); `--report` lists them.
  - **Examples are generated, overridable.** The `[M5-API-DOCS]` block of `gen.mjs` builds an example for every JSON
    request body and every JSON success answer from the schemas (realistic values by property name, by the named
    schema, by format and pattern; made-up ids `0193c1a0-...`, `example.org` addresses, nothing that looks like a key
    or a secret), keeps every example already written next to an operation, and takes hand-written ones from
    `EXAMPLE_OVERRIDES` (by operationId). Every operation gets an `x-codeSamples` curl sample using `$AT_BASE_URL` and
    `$AT_API_KEY` (or the session cookie for self-service and operator operations), with the `Idempotency-Key` and
    `If-Match` headers when they are required. A unit test (`apps/api/src/openapi/examples.test.ts`) validates every
    example against its schema; Redocly's lint (CI) does too. The contract grew from 1.1 MB to 1.5 MB.
  - **Error catalogue.** Every problem code gets a `fix` in `x-problem-codes` (gen.mjs refuses a code without one);
    `docs/developers/errors.md` carries the generated table (HTTP, code, meaning, fix) under a hand-written guide to
    the problem document. The `Problem` schema's description points at it.
  - **One home for developer docs: `docs/developers/`** (getting started, authentication, pagination, ETag and
    If-Match, Idempotency-Key, errors, webhooks, the API changelog, the deprecation policy), in plain English with
    curl, PowerShell and Node examples; webhook signature samples stay in guide 18 (linked, not copied). Guide **20**
    is the short entry for the administrator who sets an integration up. Linked from `docs/API.md` and the guides
    README. The auth page describes API keys as built in M1 (bearer `<prefix>.<secret>`, scopes within the creator's
    permissions, shown once, hashed, audited as `api_key`) and marks "Scopes and expiry" and "Rate limits" as planned
    for M5-API-01/02 (`[M5-API-KEYS]` comments), to be reconciled when those merge.
  - **Generated artifacts, CI-checked.** `docs/engineering/tools/gen-dev-docs.mjs` writes the error catalogue and a
    Postman collection v2.1 (`docs/developers/asset-tracker.postman_collection.json`: a folder per tag, one request per
    operation, bearer `{{apiKey}}` at the collection, `{{$guid}}` idempotency keys, `{{etag}}`; deterministic ids);
    Insomnia imports the same file. `build-api-reference.mjs` lints the contract and builds a self-contained Redoc
    page (`--inlineBundle`, no CDN script) with the Redocly CLI pinned at 2.79.0 through `npx` (no new repository
    dependency, so pnpm's minimumReleaseAge is untouched). CI checks that `openapi.yaml`, API.md, the catalogue and
    the collection are what the generators make, and keeps the HTML page as a 7-day build artifact.
  - **TypeScript client publish-ready, not published.** `packages/api-client`: README, keywords, `files` with the
    README, `exports` of `./package.json`, `engines`, `publishConfig.access: public`, `prepublishOnly` (types match
    the contract, build, tests), `license: UNLICENSED` and `private: true` until the founder decides. New option
    `apiKey` (string or function) sends `Authorization: Bearer` on every request, so a script can use the client; the
    web and the phone do not set it.
  - **Deprecation policy** (`docs/developers/deprecation-policy.md`): `/v1` changes only additively; a breaking change
    is announced with `deprecated: true` in the contract, the changelog and the release notes, `Deprecation` /
    `Sunset` headers where possible and a mail to organisations whose keys used it, and keeps working for at least 12
    months; security fixes are the only exception. Applies from 0.5.5.
  - **Conformance suite** (`apps/api/test/conformance`, in both e2e modes): reads the contract's own metadata and
    checks, on every operation it applies to, 401 problems without a credential, 403 for a Viewer lacking
    `x-permission`, 404 for an unknown id, 422 `errors[]` pointing at a wrong-typed field, 400 for broken JSON, every
    create with its own example (ids replaced by records the suite made, unique fields made unique) and the
    Idempotency-Key replay and reuse, 400 without a required key, pagination (bounds, garbled cursor, pages of 2 to the
    end without duplicates, stable first page), weak ETags and 428/412 on PATCH and DELETE (nothing changed), bulk
    item results and summary, an audit row per successful write (by request id) and an outbox event per create, and
    that every status it provoked is documented. Exemptions are explicit (`exemptions.ts`, with the reason and the
    suite that covers it instead); a list or GET whose path cannot be pointed at a record fails instead of being
    skipped. About 10-25 s per mode.
- **Gaps found and closed.** (1) The per-row results of an import (`GET /v1/imports/{id}/rows`) page by 1-500 rows,
  default 100, while the contract said 1-200, default 50 (the suite's `limit=201` was answered): the contract now says
  what the API does (the web asks for 100). (2) The typed client could not send an API key: `apiKey` added. (3) No CI
  step checked that `openapi.yaml` and `API.md` matched their generators: added. (4) Five creates (API keys, users,
  integration connections, webhook endpoints, asset receipts) write no outbox event of their own: by design (access
  and configuration records, or events per asset received); recorded as exemptions. No web action without an
  operation was found.
- **Founder questions** (each with a recommendation; built as recommended where something had to be built):
  1. **Publish the docs site?** The HTML reference is built in CI but published nowhere (no domain). Recommendation:
     publish it with the marketing site at launch (M6-GTM), for example `docs.<domain>/api`; until then share the
     CI artifact or the Postman file with a partner who asks.
  2. **Publish the npm package?** `@assettracker/api-client` is ready. Recommendation: publish at the Cloud launch
     under an npm organisation you own (`@assettracker` must be registered first) with the MIT licence (a client
     library is easier to adopt when permissive; the server stays proprietary); keep `private: true` until then.
  3. **Deprecation promise of 12 months from 0.5.5** while the product is still `0.x`. Recommendation: keep (partners
     build on it now); the only exception is security.
  4. **Mail to organisations about a deprecation** needs per-key usage by operation, which is not recorded today
     (only `last_used_at`). Recommendation: record it when the first deprecation is planned, not before.
  5. **A Python client** (backlog "Could"). Recommendation: not now; the Postman collection and the examples cover
     scripting; generate one from the contract if a partner asks.
  6. **Contract size** (1.5 MB with the examples; `GET /v1/openapi.json` serves it, cached). Recommendation: keep; the
     examples are what newcomers read first.
- **Founder decision 2026-12-09:** questions 1, 2 and 3 accepted as recommended: the docs site and the npm package
  are published at the Cloud launch (M6; the domain and the `@assettracker` npm organisation are the founder's to
  register, MIT licence for the client), and the 12-month deprecation promise holds from 0.5.5 (security excepted).
- **Amendment of 2026-12-10 (founder): the deprecation promise is 6 months, not 12** (unreleased, in 0.6.2). A
  deprecated operation, parameter or field keeps working for at least **6 months** after the announcement in the API
  changelog (security fixes excepted, as before). Applies from 2026-12-10 to every deprecation announced from then on;
  nothing had been deprecated before. Updated: the contract's `info.description`, the deprecation policy page and the
  developer README, STATUS, the plan (6.11) and the architecture table.
- **Amendment of 2026-12-21 (founder): the npm package is `@axemtra/api-client`** (released in 0.8.8), under the npm
  organisation `axemtra`, not `@assettracker`. It is the only package customers' developers see, and a published name
  cannot be changed. It was never published, so nobody has to switch. The private workspace packages keep the scope
  `@assettracker/*` (ED-100). Still at the Cloud launch, still MIT for this package; `private: true` until then.
  - **Founder exception, two operations removed at once.** `POST /v1/signup/approval-request` and
    `POST /v1/auth/new-organisation/approval-request` (ED-78, 0.6.1) are removed in 0.6.2 without a deprecation period:
    the founder decided on 2026-12-10 that a second Free organisation must be paid (plan decision 30, amendment of
    2026-12-10). They were released in v0.6.1 on 2026-12-09, no external API users exist yet (the Cloud beta is not
    live), and the web was their only caller. They now answer `404` like any unknown route. Listed in the API changelog
    and VERSION. Later removals follow the 6-month promise.

## ED-77. Plans and entitlements: one plan table in code, a plan row per organisation, the active-asset meter, operator-set plans, a fake payment provider

- **Context** (M6-BILL-02, M6-BILL-04, M6-BILL-05, decisions 8, 29, 31; unreleased, in 0.6.1, AUDIT B.77). Until now
  every organisation was on the placeholder plan `beta` of the entitlements stub (M1-TEN-07): every module on, no limit;
  that placeholder is gone (no exemption).
  The Cloud launch needs plans (Free 250, Starter 500, Pro 2,500, Enterprise by agreement, plan 8.2), the active-asset
  meter with its enforcement (M4-LIC-02 rules: a warning at 90 %, retired and disposed assets never count, never lock
  anybody out of their data), operator-set plans for invoiced customers (decision 31) and a seam for the payment
  provider, which is still a founder decision (F-17: Stripe, Razorpay or both).
- **Decision.**
  - **One plan table, in code** (`apps/api/src/control-plane/plans.ts`): per plan its limits (active assets, users,
    licence records), modules, features, the add-ons it takes, its API rate and the "what it includes" lines of the
    billing page, and the price (`null` for every plan until the founder decides prices, F-23: no price is shown).
    From the plan docs: Free 250 active assets and 25 licences, Starter 500, Pro 2,500, Enterprise 10,000
    (by agreement, an operator override), unlimited users on every plan, every module on every plan (no add-ons for core
    asset tracking; API and webhooks on every tier), API 60 / 120 / 600 requests a minute, limiting a person to a site
    (location scoping) from Starter, SAML on Enterprise or as the `saml` add-on on Pro. **There is no unlimited plan**
    (founder decision 2026-12-09: no Beta exemption; the plan `beta` of the stub is gone).
  - **A plan row per organisation** in the control plane (`identity.tenant_plan`, migration 0510): the plan key, how it
    is paid (`card` self-service, `invoiced` by us, `none`), limit overrides (active assets, users), add-ons, contract
    start and end (inclusive) and its grace days, a note (invoice or PO number), the sign-up email (decision 30, ED-78),
    the payment provider's reference, the reminders sent. **No row = Free**: every organisation starts on the Free plan
    and an operator sets another plan with the Plan action; that includes organisations created before plans (after the
    migration every existing organisation is on Free until an operator sets its plan), by the CLI or the operator
    console. The demo seed gives the demo organisations **Pro** through the same table (their data shows site limits,
    which Free lacks, and the real-stack tests keep adding assets); the e2e fixtures give their test organisations an
    explicit Enterprise plan with an active-asset override (`setTestPlan`), and the plan suites set the plan they test;
    the nightly perf seed gives its two organisations Enterprise with an override.
  - **One rule** turns a row into entitlements (`resolveEntitlements`, pure): the plan's definition, its limits replaced
    by the overrides, its features widened by the add-ons it takes; after the contract end and its grace
    (`PLAN_GRACE_DAYS`, 14, or the organisation's own) the **Free limits and features** apply (overrides and add-ons
    dropped). Worked out on every read, against the clock, so a lapse never depends on a job having run. The same rule
    serves every source of a plan (the parity tests).
  - **The entitlement source** (`DbEntitlementSource`) reads the row through the runtime role (`app_user` holds SELECT
    of the plan columns only, never the note, the sign-up email or the provider reference), inside the caller's tenant
    transaction when there is one, and keeps it per api instance for `ENTITLEMENTS_CACHE_SECONDS` (30): a change made on
    another instance shows within that time, one made on the same instance at once.
  - **Active assets** (decision 8): not archived, not disposed, not in a status of type `archived` (Retired).
    Consumables and accessory quantities are other tables and never count. The operator console's "active assets" is
    now the same count.
  - **Enforcement** (`PlanEnforcement`), inside the transaction of the write it guards, only where something is ADDED:
    every asset creation (`createInTx`: the form, the phone's quick-create, clone (all copies or none), receipts (all
    units or none), CSV import, the Snipe-IT importer), restoring an archived asset, moving an asset out of a Retired
    status; the import and Snipe-IT commits check the dry run's planned creates first (all or nothing), and a row that
    still does not fit when it runs fails on its own. Licence records (Free: 25). Login accounts (only when an operator
    set a user limit). Near the asset limit (25 places) the additions of one organisation take a transaction advisory
    lock, so two writers cannot both take the last place. **Never blocked:** reads, exports, check-out and check-in,
    retiring, disposing of and archiving.
  - **Problems:** `403 plan-limit-reached` ("Your plan allows 250 active assets. Retire assets or upgrade.", extension
    members `limit_type`, `limit`, `current`, `plan`, `upgrade_url` = `/settings/plan`) and `403 plan-feature` (a
    module or feature the plan does not include, `feature`, `plan`), both with a `fix` text in the error catalogue.
  - **Module flags:** `@PlanModule(module)` on the controllers of a module (`x-plan-module` in the contract; a unit test
    checks that both agree), checked by a global interceptor after the guards: a module the plan leaves out answers
    `403 plan-feature` on every route of it. Every plan includes every module today, so this is the mechanism, tested
    with a source that switches modules off. The dashboard (the home page) never belongs to a module. **Features:** a NEW
    location-scoped role assignment needs `location_scoping` (Starter and higher); assignments that exist are kept on
    every plan (a downgrade never widens anybody's access).
  - **The API rate** of an organisation (ED-75): its own limit (`cli tenant:api-limit`), else its plan's (Free 60,
    Starter 120, Pro 600; Enterprise by agreement), else `RATE_LIMIT_PER_MINUTE`.
  - **`GET /v1/plan`** for every signed-in principal (the 90 % banner and the locked menu items): the plan in force, the
    payment way, the limits, the warnings (`*_near_limit` from 90 %, `*_at_limit`, `contract_ending` within 30 days,
    `in_grace`, `lapsed`), modules, features, add-ons, the API rate, the plans on offer. The usage counts and the
    contract only for organisation-wide Administrators (`null` for everybody else).
  - **The payment provider seam** (`PaymentProvider`, `PAYMENT_PROVIDER`): `fake` takes no payment and activates Starter
    or Pro at once (development and tests only; refused at start-up when `NODE_ENV=production`); `none` (the production
    default) refuses every checkout with `403 checkout-unavailable`. A card plan is a plan row like any other (`payment =
    card`, the provider and its reference): the entitlement source never asks the provider anything.
    `POST /v1/plan/checkout` (Administrators) and `POST /v1/signup/checkout` (ED-78) are the two checkouts; an invoiced
    plan has none ("Your plan is managed by your account manager"); moving to a plan smaller than the assets in use is
    `409`. Audited (`plan.changed`) and counted in the sign-up funnel.
  - **Operator console** (decision 31): `GET`/`PUT /v1/operator/organisations/{id}/plan` (the Plan action: plan,
    payment way, overrides, add-ons, contract dates, grace, note; validated combinations; audited
    `operator.organisation.plan_set` with the settings before and after, failures too); the organisation list shows the
    plan, the payment way, the contract end and a lapse. **The daily contract job** (`billing.contract-check`, a system
    job of the scheduler on the operator role's own pool, `OPERATOR_DATABASE_URL`) mails every active operator and writes
    `operator.organisation.contract_reminder` 30 and 7 days before a contract ends (`PLAN_REMINDER_DAYS`; once per day
    and end date; a new end date starts them again) and `operator.organisation.plan_lapsed` once when the grace passed.
    Invoices are never made by the product.
  - **Roles** (migration 0510; the role audit checks the exact sets): `app_user` SELECT of the plan columns;
    `app_identity` SELECT, INSERT, UPDATE (sign-up and checkout); `app_operator` SELECT, INSERT, UPDATE (the Plan
    action, the contract job) and SELECT, INSERT on `identity.free_org_approval`; `app_retention` SELECT, DELETE (the
    plan row goes with the organisation's purge).
- **Rationale.** The plan definitions are product decisions that change with the pricing; data would let them drift
  between environments and need a migration per change. A row per organisation holds only what really differs. Working
  out the lapse on every read is simpler and safer than a job that must run. Checking inside the write's own transaction
  makes a refused write leave nothing behind and keeps the check next to the code that adds.
- **Consequences.** Migrations 0510 (and 0520 of ED-78). New settings `PAYMENT_PROVIDER`, `PLAN_GRACE_DAYS`,
  `PLAN_REMINDER_DAYS`, `ENTITLEMENTS_CACHE_SECONDS` (`.env.example`, docker-compose). Contract block `[M6-PLANS]`: five
  problem codes, `x-plan-module` on 75 operations, `403` codes on the writes that add. Settings > Plan and billing in
  the web (Administrators), the banner, the limit sentence on every screen that adds, locked menu items; the operator's
  Plan dialog. Tests: unit (the plan table, the rule, the parity matrix of the three sources, warnings, the contract
  job's decisions, the settings), e2e `test/billing/plans.e2e.test.ts` (direct and through PgBouncer), the isolation
  harnesses (route replay, scope replay, m5-isolation: the runtime role reads only the plan columns and writes none).
- **Founder questions** (each with a recommendation; built as recommended):
  1. **Which features are in which plan.** The plan docs give every v1 module to every plan and differ only in active
     assets, licences (Free 25), location scoping ("site limits", Starter and higher), SAML (Pro add-on, Enterprise),
     API rate and audit retention. Recommendation: keep exactly that (built): Free 250 assets / 25 licences / no site
     limits / API 60; Starter 500 / site limits / API 120; Pro 2,500 / site limits / SAML add-on / API 600; Enterprise
     10,000 by default (set the agreed number as an override) / SAML included / API 600 (raise per contract with
     `tenant:api-limit`). Modules stay on everywhere; the module switch is ready if a later module (SAM Pro, FAM, CMMS,
     plan 13) is sold separately.
  2. **Design partners and existing organisations** (founder decision 2026-12-09: no Beta exemption). Every
     organisation is on Free until the operator sets its plan. Recommendation: before the update reaches the Cloud,
     the operator gives each design partner a plan with the Plan action (suggested: Pro, `none` or `invoiced` at a price you agree with them, a
     contract end 6-12 months out so the reminders work).
  3. **Hard or soft limit on paid plans.** The product doc promises "a soft limit with 30 days' grace and a notice
     before any price step" for paid tiers. Built: a hard limit on every plan (adding is refused at the limit; nothing
     else). Recommendation: hard on Free; on Starter and Pro switch to the soft limit with the payment provider
     (M6-BILL-03), when an over-limit can be billed. **Built in ED-79** (2026-12-10): the soft limit on Starter and Pro
     paid by card (30 days, up to 20 % over); Free and invoiced plans keep the hard limit.
  4. **Audit-log retention per plan** (30 days / 1 year / 3 years) is not tied to the plan yet (each organisation's own
     setting, ED-73). Recommendation: default the retention from the plan in M6-BILL-03; never shorten what an
     organisation already keeps without notice.
  5. **Grace and reminders:** 14 days of grace after a contract ends, reminders 30 and 7 days before. Recommendation:
     keep; both are settings.
  6. **The 14-day Pro trial for Free sign-ups** (plan 8.2) is not built. Recommendation: with the payment provider
     (a trial is a card plan with an end date).
  7. **Usage counts only for Administrators.** Recommendation: keep (a site-limited technician has no need for the
     organisation's totals).
  8. **Prices are not shown.** The prices of the plan docs are a hypothesis to validate (F-23), so the plan table
     carries `price: null` for every plan and the screens show no price (only what each plan includes and its asset
     limit). Recommendation: set the prices in `plans.ts` (or the payment provider's catalogue, M6-BILL-01) once F-23 is
     decided; until then nothing on any screen, mock or guide names a price.
- **Milestone.** M6 (unreleased, in 0.6.1).

- **Amended 2026-12-11 (founder), in 0.6.8: SAML is "coming soon" wherever a plan line names it.** SAML single
  sign-on is not built (M6-SSO), so the plan lines say so: the API catalogue's `includes` ("SAML single sign-on as a
  paid add-on (coming soon)", "SAML single sign-on included (coming soon)"), the app's plan cards (Settings > Plan and
  billing, "... as an add-on (coming soon)") and the public site, which now shows the API's own lines word for word
  (its test no longer strips a suffix). The `saml` flag, the Pro add-on and the operator's Plan action are unchanged:
  the operator's SAML checkbox keeps its label (it configures the add-on) and says "Not built yet: the add-on is
  recorded for the contract." The `403 plan-feature` sentence ("SAML single sign-on is not included in ...") is not a
  plan line and keeps its words; nothing checks the flag until SAML exists. AUDIT B.89.

## ED-78. Self-service sign-up: verify first, then create on Free; one Free organisation per person; abuse controls without a CAPTCHA

- **Context** (M6-TOPS-01, the organisation limits of M6-TOPS-03, decisions 29, 30, 31; unreleased, in 0.6.1, AUDIT
  B.78). Until now only our staff created organisations (CLI, operator console). The launch opens public sign-up.
- **Decision.**
  - **Nothing before verification.** `POST /v1/signup` (name, email, password under the sign-in's password policy,
    organisation name) records a request (`identity.signup_request`, migration 0520: the password hashed with argon2id,
    the SHA-256 of a single-use link) and mails the link (48 hours, `SIGNUP_LINK_HOURS`). The answer is always `202` with
    the same body: it never says whether the address has an account. A newer sign-up of the same email replaces one
    still waiting; `POST /v1/signup/resend` sends a new link (the old one stops working).
  - **Creation in seconds.** `POST /v1/signup/verify` claims the request (one organisation per link, even for a double
    click), creates the organisation through the tenant bootstrap (the one code path of the CLI and the console: default
    company, roles, statuses, categories, label templates, the set-up guide open), writes its plan row (Free, `none`,
    the sign-up email), accepts the owner's invitation at once with the password chosen and signs them in (cookie and
    `csrf_token`, like an accepted invitation). The first-run set-up guide (M4-TOPS-03) then runs. A failure before the
    organisation exists gives the link back.
  - **One Free organisation per person** (decision 30): a verified email that already created a Free organisation by
    sign-up gets `403 second-free-organisation` (with `email`, `organisation_name`, `approval_requested`,
    `checkout_available`); the request waits. Two ways on: a paid plan (`POST /v1/signup/checkout`, the fake provider in
    development, ED-77) or our approval: `POST /v1/signup/approval-request` puts it in the operator console
    (`GET /v1/operator/signup-approvals`, with the Free organisations the email already has), and
    `POST /v1/operator/signup-approvals` (audited `operator.signup.free_approved`) approves one more Free organisation for
    the email and mails a fresh link when a sign-up is waiting. Only organisations the email created through sign-up and
    that are still on Free count; operator-created ones and invitations never do; moving the first to a paid plan frees
    the place. Invitations into other organisations and Switch organisation are never limited.
  - **Abuse controls without a third-party CAPTCHA:** a honeypot field (`website`), a signed timing token
    (`GET /v1/signup` gives a `form_token`, the time the form was shown, encrypted with the server's secret box so any
    api instance reads it; a form sent back within `SIGNUP_MIN_FORM_SECONDS` (3) or with a token that is not ours is a
    robot's; older than a day is a field error), the password policy, and daily limits counted from the requests
    themselves: sign-ups and mails per address (`SIGNUP_MAX_PER_IP_PER_DAY`, 20) and per email
    (`SIGNUP_MAX_PER_EMAIL_PER_DAY`, 5), organisations created per email (`SIGNUP_ORGS_PER_EMAIL_PER_DAY`, 3) and per
    address (`SIGNUP_ORGS_PER_IP_PER_DAY`, 5). Robots get the normal answer and nothing is sent; robots and refusals
    (`429` with `Retry-After`) go to the control-plane security log (`identity.security_event`, `other` / `throttled`
    with the reason). Link lookups are throttled per address like invitation links.
  - **Switch:** `SIGNUP_ENABLED` (unset: on in development and tests, OFF in production until the founder opens it at
    the launch); off, every step answers `403 signup-disabled` and the web hides "Create an organisation".
  - **Mail:** sign-up mails belong to no organisation, so they cannot go through `MailSender` (a queued `mail.send` per
    organisation, ADR 0004); `ControlPlaneMailer` renders the generic `notification.message` template and hands it to the
    mail transport after the request committed. A failure is logged; the person sends the link again. The operators'
    contract reminders use the same path (ED-77).
  - **Funnel** (M6-TOPS-01): `identity.signup_funnel` (no email, no address): `signup_started`, `email_verified`,
    `organisation_created`, `checkout_completed`; the later steps (first asset, 100 assets, first label) are the
    activation timestamps the console already copies (ED-60). `GET /v1/operator/funnel?days=30` counts them; no
    third-party analytics.
  - **Data protection:** a request keeps the password hash and the link hash only while it waits; both are cleared when
    it completes or expires, and ended requests are deleted after 30 days; a completed one goes with the organisation's
    purge (ED-62). The sign-up email stays on the plan row (needed for decision 30).
  - **Roles** (migration 0520): `app_identity` reads and writes the requests and appends to the funnel (INSERT only, no
    SELECT); `app_operator` reads both; no tenant role has any grant; `app_retention` deletes an organisation's.
  - **Mobile:** no sign-up in the app (store rules and scope); the app does not know the web address, so no link either.
- **Rationale.** Verifying first keeps unverified addresses from creating organisations and from blocking the slug of
  a real customer. One code path (the bootstrap and the invitation acceptance) means a signed-up organisation is exactly
  like one the console creates. A honeypot, a signed timing token and daily limits stop the cheap bots without sending
  visitors' data to a CAPTCHA vendor (DPDP); the limits are settings.
- **Consequences.** Migration 0520. Settings `SIGNUP_ENABLED`, `SIGNUP_LINK_HOURS`, `SIGNUP_MIN_FORM_SECONDS`, the four
  daily limits (`.env.example`, docker-compose). Contract tag Sign-up (6 public operations) and 3 operator operations.
  Web: /signup, /signup/verify, "Create an organisation" on the sign-in page, the operator console's Sign-ups page.
  Tests: e2e `test/signup/signup.e2e.test.ts` (direct and through PgBouncer), isolation exemptions with reasons.
- **Founder questions** (each with a recommendation; built as recommended):
  1. **A CAPTCHA?** Recommendation: not now (honeypot, timing, daily limits, verification first). If bot sign-ups
     appear, add Cloudflare Turnstile (free, no puzzle for most people, privacy-friendlier than reCAPTCHA) on the sign-up
     form only.
  2. **The daily limits** (20 sign-ups and mails per address, 5 mails per email, 3 organisations per email, 5 per
     address). Recommendation: keep for the launch; a school's shared address (NAT) is why the per-address numbers are
     higher.
  3. **Disposable email domains** are not refused. Recommendation: add a block list only if they show up in the funnel.
  4. **Operators are not mailed about an approval request** (the console's Sign-ups page lists them). Recommendation: a
     daily mail to the operators when something waits, once the launch shows the volume.
  5. **`SIGNUP_ENABLED` stays off in production** until you switch it on at the launch. Recommendation: keep.
  6. **Who is "a person" for decision 30:** the verified email that created the organisation by sign-up; moving the
     first organisation to a paid plan frees the Free place. Recommendation: keep.
- **Amendment of 2026-12-09 (founder): sign-up in two steps, and "Create an organisation" for signed-in people.**
  Founder: "normally on other platforms a new user signs up with their own details, then gets the option to create an
  organisation".
  - **The flow.** The sign-in page says "Don't have an account? **Sign up**" (and **Finish creating your
    organisation**). `POST /v1/signup` takes only the person: name, work email, password (the password policy, the
    honeypot, the timing token and the daily limits unchanged); the answer is still always "Check your email". The
    mail's link (`/signup/verify`) confirms the email (`POST /v1/signup/verify` answers the step and creates nothing)
    and opens **Create your organisation**: first the organisations that invited the email (open invitations, by name,
    each with **Join**), so an invited person joins instead of creating a duplicate; then the organisation's name.
    `POST /v1/signup/organisation` creates it exactly as before (the bootstrap on Free, the person its Administrator,
    signed in, the set-up guide); `POST /v1/signup/join` accepts the chosen invitation with the password chosen at
    sign-up and signs the person in there. Decision 30, the approval and the paid checkout apply at the creation
    (`403 second-free-organisation` keeps the name with the request; `approval-request` and `checkout` take the name or
    use the refused one); the daily organisation limits count organisations created, never joins.
  - **Identity model kept: a login per organisation.** An account is still a login (`user_account` +
    `credential` + `login_identity`) per organisation, reached across organisations by Switch organisation (ED-59). The
    pending sign-up (`identity.signup_request`) holds the verified name, email and password hash until the person
    creates an organisation or joins one; then the request completes, both hashes are cleared, and the new login's
    credential is that hash. No cross-organisation "user" table was added: that would be a second identity model next
    to the per-organisation logins, the sign-in, MFA, the erasure and the tenant purge, for no gain in this flow.
  - **Waiting and resuming.** The first opening of a link verifies the email (counted once in the funnel) and gives
    the person `SIGNUP_FINISH_DAYS` (7) to finish; until then the same link opens the step again (a reload, a later
    visit). A new link (Send again, **Finish creating your organisation** on the sign-in page, which is the same
    `POST /v1/signup/resend`, or signing up again with the same email) resumes the same request: the old link stops,
    the new one works 48 hours until opened, and a verified request keeps the time it had left if longer. A request
    whose time ran out expires (the hashes cleared; deleted 30 days later, as before). Migration 0540 (expand-only):
    `organisation_name` may be NULL until the second step, `link_opened_at`, `source` (`public` / `in_app`), and the
    password check replaced by a wider one (an `in_app` request carries no password).
  - **Signed in: "Create an organisation"** in the user menu (web only, next to Switch organisation; shown only while
    `SIGNUP_ENABLED` is on): the same step for the email of the sign-in (`GET /v1/auth/new-organisation`: the waiting
    organisation if any, the open invitations into OTHER organisations). `POST /v1/auth/new-organisation` creates one
    (Free, or `plan` starter / pro through the placeholder checkout) with decision 30 and the daily limits applied, and
    `POST /v1/auth/new-organisation/join` joins an invitation; then the browser session **switches** there through
    the Switch organisation code (ED-59: a new session that keeps the absolute end of the current one, the current
    session revoked, `auth.organisation.switched_out` / `switched_in` in the two audit logs, the control-plane security
    event). Each creation in the app records a completed `in_app` request, so the daily limits and the funnel count it
    like a sign-up's; `POST /v1/auth/new-organisation/approval-request` puts a second Free one in the console like a
    sign-up's (approved, a mail asks the person to create it from the app again: no link, no password kept). Browser
    sessions only (not an API key, not the phone, not a session limited by MFA enrolment), never on an organisation's
    own hostname (checked before anything is created).
  - **The new login's password (signed in).** Choices: (a) copy the current login's password hash, (b) ask for a
    new password, (c) no password (the person resets it from the mailbox). Built: **(a)**, server side (the hash never
    leaves the sign-in tables). It is the safest consistent with ED-59 and ED-61: the live sign-in of the same email is
    the proof (as for a switch), the same password the person already proved opens the new organisation too (the
    sign-in's choose-organisation step then lists both), nothing secret is typed or sent again, and ED-59's rule that a
    switch target needs a credential holds. (b) would add a password the person must remember per organisation; (c)
    would leave a login no switch can reach until a reset. Passwords stay per login afterwards: changing one never
    changes the other (as today). The new login has no second factor; an organisation that requires MFA asks for
    enrolment at once (the session is limited, as after a sign-in). Joining an invitation in the app copies the hash
    the same way (the invitation went to the same mailbox). The hash is never copied into the request table (an
    `in_app` request for an approval carries none).
  - **Security.** No enumeration: the first step and Send again answer the same whatever the address; the step's
    invitations are shown only to the holder of the link (the mailbox) or the signed-in owner of the email. Every step
    stays rate-limited (the daily limits per address and email, the per-address throttle on link lookups); robots,
    refusals and dead links go to the control-plane security log as before; joins are audited in the organisation
    (`invitation.accepted`, and `auth.login.succeeded` for a sign-up's join). `SIGNUP_ENABLED` off: every public step
    and every `/v1/auth/new-organisation` route answers `403 signup-disabled`, and the web hides Sign up, Finish
    creating your organisation and the menu item.
  - **Funnel:** unchanged events: `signup_started` (the first step), `email_verified` (the first opening of the
    link), `organisation_created` (sign-up or app), `checkout_completed`; the first asset, 100 assets and the first
    label are the activation timestamps as before. A join records no `organisation_created`.
  - **Consequences.** Migration 0540; setting `SIGNUP_FINISH_DAYS` (7); contract: `POST /v1/signup/organisation`,
    `POST /v1/signup/join`, `/v1/auth/new-organisation` (GET, POST, `/join`, `/approval-request`), schemas
    `CreateOrganisationStep`, `OpenInvitation`; `POST /v1/signup/verify` answers `200` with the step (no longer `201`
    signed in); `SignupRequest` without `organisation_name`; `OperatorSignupWaiting.source`. Web: `/signup` (the
    person), `/signup/resume`, `/signup/verify` (the step), the user menu's dialog; one shared step component. Tests:
    `test/signup/signup.e2e.test.ts` (direct and through PgBouncer), the isolation exemptions, web unit and mock e2e.
    AUDIT B.78.
- **Amendment of 2026-12-09 (founder): signing in finishes a sign-up** (unreleased, in 0.6.2). Founder: "if the
  person doesn't complete it, when they try to log in the first thing is: verify email if they didn't, then create the
  organisation; without it they can't do anything." Until now a pending sign-up was not a login (no `user_account`
  until an organisation is created or joined), so signing in with its email and password answered "wrong email or
  password", and the sign-in page had a side door, **Finish creating your organisation** (`/signup/resume`).
  - **The flow.** `POST /v1/auth/login` checks the logins exactly as before. Only when NO login matches the email and
    password, it looks for the newest sign-up of the email that still waits (`source = public`, status `pending`,
    `needs_approval` or `approval_requested`, not expired) and checks the password against its hash. A match answers
    `200` with `signup_verification_required` (the link of the CURRENT password was never opened: the web shows
    **Confirm your email** with the address, **Send again** = `POST /v1/signup/resend`, unchanged and rate-limited, the
    old link stopping as before, and **Use a different email**) or `signup_organisation_required` with
    `signup.step` (the same `CreateOrganisationStep` as `POST /v1/signup/verify`: invitations first, then create) and
    `signup.token`. The web shows the step in place on the sign-in page with the same component as the link's page.
    **The password never verifies the email:** "verified" means the link of the current password was opened
    (`link_opened_at`); signing up again (a new password) or Send again clears it, so a stranger who signs up again
    with someone's verified email and a password of their own is asked to confirm the email, never handed the step.
  - **The resume token.** `rs.` + the secret box's ciphertext (context `signup:resume`, AES-256-GCM under the
    envelope keys of M1-PLAT-08) of the request's id, its end and a 16-byte fingerprint of the request's password hash. It
    works for 30 minutes (never past the request's own end) with every route that takes the link's token (`/verify`,
    `/organisation`, `/join`, `/checkout`, `/approval-request`), with the same per-address throttle and security-log
    entry for a bad one. It is bound to its sign-up (the id is inside, authenticated; no route takes an email), and stops
    working when the sign-up completes (`404 token-invalid`, like a used link), when the person signs up again (another
    hash: the fingerprint differs), when a new link is sent (the email must be confirmed again), after its 30 minutes
    (`410 token-expired`, "sign in again") and when sign-up is switched off. Stateless (no migration); a body token, not
    a cookie, so there is no ambient credential for CSRF to abuse, and it is not a session: `GET /v1/auth/me` and every
    other route stay `401` with it, nothing is signed in until an organisation is created or joined (as with the link).
    The `token` field of the step's routes widens from 256 to 1000 characters (a compatible change).
  - **No enumeration, same cost, same lockout.** A wrong password, an unknown email, a sign-up with a wrong password, an
    expired sign-up or finish window, sign-up switched off and an organisation named (`tenant_slug` or a tenant
    hostname: a sign-up belongs to none) all answer the same `401 invalid-credentials`. Every failed sign-in now runs
    exactly one more argon2 verification (the sign-up's hash, or the dummy hash when there is none), so the three cases
    cost the same: an unknown email two verifications, a pending sign-up two, a login's wrong password N + 1. Failures
    against a sign-up are counted by the same per-account+address, per-account and per-address counters (ED-68 and
    its amendment, AT-009) and logged as `login_failed`; a locked account is refused before any check. A right password clears
    this address's counter of the email, as for a sign-in.
  - **Expired: as a wrong password** (decided). An expired sign-up keeps its hash only for a day before the sweep, so
    "Your sign-up has expired" could be said for one day and then not; the same 401 is consistent and reveals nothing.
    The guide says to sign up again when the password is refused and no account was ever finished.
  - **The phone** (the PKCE sign-in, `POST /v1/auth/mobile/authorize`): the same check and cost; a match answers
    `403 signup-unfinished` ("Your sign-up is not finished. Sign in on the web ...", shown by the app as the server's
    words). The phone cannot finish a sign-up (ED-78: no sign-up in the app). API keys are never involved.
  - **`/signup/resume`** (the page) and the link are removed. No API operation was resume-only: the page called
    `POST /v1/signup/resend`, which stays (Send again uses it) with an updated description, so nothing is deprecated
    under ED-76. Decision 30, the daily limits, the funnel events, `SIGNUP_ENABLED` (off: the sign-in does not resume
    either), the mail's link and Create an organisation in the app are unchanged.
  - **Implementation.** The auth module cannot import the sign-up module (the dependency runs the other way), so a
    `SignupResumeHook` in the auth module is registered by `SignupService` at start-up; the sign-in reads the request on
    the sign-in pool (`app_identity`, ED-61, which already reads and writes it).
  - **Consequences.** Contract: `LoginResponse.status` gains `signup_verification_required` and
    `signup_organisation_required`, `LoginResponse.signup` (`LoginSignup`); problem code `signup-unfinished` (403, mobile
    sign-in); the step routes' `token` up to 1000 characters. No migration. Web: the sign-in page's two new states, no
    **Finish creating your organisation**, no `/signup/resume`. Tests: `test/signup/signup.e2e.test.ts` (enumeration,
    lockout, the token's binding, no session before create or join, the phone, switched off; direct and through
    PgBouncer), web unit and mock e2e. AUDIT B.78.
- **Amendment of 2026-12-09 (security): the password of a waiting sign-up is the mailbox owner's** (unreleased, in
  0.6.2; migration 0550). Found while building the sign-in amendment: signing up again with the email of a waiting
  sign-up replaced its password hash, and the mail's link (the mailbox) then created the organisation with whatever hash
  the request held. A takes over B's organisation: B signs up and has not clicked; A signs up with B's email and A's
  password; B gets the fresh link, opens it and creates the organisation, whose login has A's password. The same holds
  when A signs up first (B receives the mail and finishes it), and through the sign-in amendment (A signs in with A's
  password once B opened the link, gets the step, and could create, or join an invitation of B's email).
  - **Signing up again never replaces anything.** While a request of the email waits (any of `pending`,
    `needs_approval`, `approval_requested`, not expired) `POST /v1/signup` only sends a new link, like Send again (the
    old link stops working; the same daily limits; the same `202` answer, so nothing is enumerated): the password hash
    and the name stay. Before, `needs_approval` / `approval_requested` requests were not even matched, so a second
    request (with the other password) was created next to them.
  - **The request's password is used only once the holder of the link confirmed it** (`password_confirmed_at`,
    migration 0550, expand-only). The link's page asks **Enter your password** (the one chosen at sign-up,
    `POST /v1/signup/password`; `422` at `/password`, code `incorrect`; 5 wrong a window per request, then `429`, each
    a `login_failed` security event with `kind: signup_password`), or **Forgot the password you chose? Set a new one**
    (`POST /v1/signup/password/new`, the sign-in's password policy; it replaces the hash and counts as confirmed). Until
    then creating, joining and the checkout answer `403 signup-password-required`, and `CreateOrganisationStep` says
    `password_confirmed: false`. Both routes take only the link's token (the mailbox); a sign-in's `rs.` token is
    `403` there: on the sign-in path the password was just proven, so no "set a new one" is offered.
  - **The sign-in amendment follows it:** "email verified" (the step and the `rs.` token) now means
    `password_confirmed_at` is set, not merely that the link was opened. Send again and signing up again no longer
    change anything for a confirmed request (the token keeps working); a new password set from the link ends older
    tokens (the hash fingerprint changes). Requests of 0.6.1 have no confirmation: their owner confirms once at the
    link.
  - **Other paths checked.** "Create an organisation" in the app uses the live login's own hash (never a request's);
    its approval requests carry no password. The operator's approval (`resumeAfterApproval`) mails a fresh link to a
    waiting request without touching the hash or its confirmation; creating from that link needs the confirmation like
    any other. No other route writes a request's password.
  - **Consequences.** Migration 0550; contract: `POST /v1/signup/password`, `POST /v1/signup/password/new` (schema
    `SignupPassword`), `CreateOrganisationStep.password_confirmed`, problem code `signup-password-required` on
    `/organisation`, `/join`, `/checkout` (a behaviour change of released operations under ED-76's security exception);
    the signing-up-again description. Web: the password step on `/signup/verify`. Tests: the takeover in both orders,
    the limit on guesses, the sign-in path, in `test/signup/signup.e2e.test.ts` (direct and through PgBouncer); web unit
    and mock e2e. AUDIT B.78.
- **Amendment of 2026-12-10 (founder): a second Free organisation must be paid; the two approval-request operations are
  removed** (unreleased, in 0.6.2; plan decision 30 amended). "Ask us to approve" is gone for customers, in the sign-up
  step and in the user menu's Create an organisation: the refusal `403 second-free-organisation` now offers a paid plan
  (Starter or Pro through the placeholder checkout) or **Change the name**, and Joining an invitation stays unlimited.
  `POST /v1/signup/approval-request` and `POST /v1/auth/new-organisation/approval-request` are removed (they answer
  `404`; a founder exception to the deprecation promise, see ED-76's amendment of 2026-12-10), with their schemas
  (`SignupApprovalRequest`, `SignupApprovalRequested`, `NewOrganisationApprovalRequest`), the service code only they
  used, the web's calls and the mock. The problem's title and `fix` say "choose a paid plan".
  - **Kept (ED-64 expand-only, no migration):** the table `identity.free_org_approval`, the statuses `needs_approval`
    and `approval_requested`, `approval_requested_at`, the `approval_requested` field of the step and of the problem
    (always `false` for a new request now, `true` for one asked before 0.6.2), and the operator console's **Sign-ups**
    page with `GET`/`POST /v1/operator/signup-approvals`: it lists the requests already made and a refused creation
    (`needs_approval`), and **Approve second Free organisation** or **Approve an email in advance** still work. The
    operator can also create an organisation for someone and set its plan. If customer requests are needed later, they
    are added then.
  - **Consequences.** Contract: two operations and three schemas removed, `second-free-organisation` text, step
    descriptions; API.md, api-client, Postman collection, error catalogue and the web's UI-API manifest regenerated (321
    operations, 294 web actions). Tests: `test/signup` (both routes answer `404`; a pre-0.6.2 in-app request is seeded
    by SQL and still approved by the operator), the isolation exemptions and the role matrix without them; web unit and
    mock e2e (no request button; Starter, Pro and Change the name work). AUDIT B.78.
- **Amendment of 2026-12-11 (founder): no operator approval of a second Free organisation either** (unreleased, in
  0.6.7; plan decisions 30 and 31 amended). The operator console's **Approve second Free organisation** and **Approve
  an email in advance**, and the waiting list of the **Sign-ups** page, are removed. The rule is simply one Free
  organisation per verified email; any other needs a paid plan (`403 second-free-organisation`, the checkout offered),
  for customers exactly as before. A special case (an IT contractor with several schools) is handled by the operator's
  **Create organisation** (ED-58): the operator creates the organisation, invites the person as its owner (a person who
  already has a login joins it from the invitation: the sign-up step and the app's Create an organisation list it) and
  sets the plan (decision 31). Operator-created organisations were never counted by the Free rule (`signup_email` is
  only set by sign-up).
  - **Removed:** `GET /v1/operator/signup-approvals` (`listOperatorSignupApprovals`) and `POST
    /v1/operator/signup-approvals` (`approveOperatorSecondFreeOrganisation`), with the schemas `OperatorSignupWaiting`,
    `OperatorSignupWaitingList`, `OperatorFreeApprovalCreate`, `OperatorFreeApproval`; the controller routes, the
    service code (the waiting list, the approval, the mail "Your organisation ... was approved" and the fresh link) and
    the operator module's dependency on the sign-up module. `/v1/operator/*` is our internal tool: the deprecation
    promise (ED-76) covers the public tenant API only, so they are removed at once (they answer `404`).
  - **The Free check** (`SignupService.freeAllowed`) no longer reads `identity.free_org_approval`: an approval row left
    from before 0.6.7 lets nothing through, and none is marked used.
  - **Deprecated, not removed (public API):** the `approval_requested` member of `403 second-free-organisation` and of
    `CreateOrganisationStep` is `deprecated: true` in the contract and always `false` since 0.6.7 (a request asked
    before 0.6.2 no longer shows `true`); it is removed after the 6-month deprecation period (ED-76), not before
    2027-06-11. The web's banner "We were asked to approve ..." (shown only when it was `true`) is removed.
  - **Kept (ED-64 expand-only, no migration):** the table `identity.free_org_approval` (no longer written or read), its
    grants (`app_operator` SELECT, INSERT; `app_identity` SELECT, UPDATE; the role audit checks them as they are), the
    statuses `needs_approval` (a refused creation waiting for a paid plan) and `approval_requested` (rows from before
    0.6.2), and `approval_requested_at`. They are dropped in a later contract step together with the removal of the
    deprecated member. The audit action `operator.signup.free_approved` stays readable in older operator audit entries.
  - **Consequences.** Contract: 2 operations and 4 schemas removed, 340 operations (was 342); API.md, api-client,
    Postman collection, error catalogue, changelog and the web's UI-API manifest regenerated. Web: the Sign-ups page
    keeps the funnel and the paid but unfinished sign-ups only; its i18n keys, the operator API calls and the MSW
    handlers and fixtures of the approval are gone. Tests: `test/signup` (a second Free organisation is refused with
    `approval_requested: false` even with an old approval row; the operator's routes answer `404`; the operator's Create
    organisation invites the same email as owner and the person joins it from the sign-up step), the isolation
    exemptions and the role matrix without them; web unit and mock e2e. AUDIT B.86.
- **Milestone.** M6 (unreleased, in 0.6.1; the two 2026-12-09 sign-in and password amendments and the 2026-12-10 amendment in 0.6.2; the 2026-12-11 amendment in 0.6.7).

## ED-79. Razorpay payments: subscriptions behind the PaymentProvider seam, verified checkout and webhooks, dunning with grace, cancel and change plan without proration, invoices, the soft limit

- **Context** (M6-BILL-01, the card parts of M6-BILL-03, plan decision 33 of 2026-12-10, ED-77 founder question 3;
  unreleased, in 0.6.3, AUDIT B.79). ED-77 built plans with a fake payment provider behind the `PaymentProvider` seam;
  the founder chose **Razorpay** (decision 33). Card plans (Starter and Pro, monthly or yearly) must be bought,
  renewed, failed, cancelled and changed through Razorpay without the plan row (`identity.tenant_plan`) ever stopping
  being the one source of entitlements, and without trusting the browser's word that a payment happened. Prices are
  still not decided (F-23).
- **Decision.**
  - **The provider and its settings.** `PAYMENT_PROVIDER=razorpay` (besides `fake` and `none` of ED-77; unset: `fake`
    outside production, `none` in production; `fake` still refused in production). `RAZORPAY_KEY_ID` is public (Razorpay
    Checkout in the browser gets it); `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` are secrets, read through
    `readSecret` with `_FILE` forms (Docker or Cloud secrets; `_FILE` wins), never logged; all three are required at
    start-up when the provider is Razorpay. `RAZORPAY_API_BASE_URL` (default `https://api.razorpay.com`; the tests point
    it at a fake Razorpay; `https` required in production). Calls to Razorpay use the outbound timeout (at most 15 s).
  - **Plans and prices.** No price is in the code (F-23). Each card plan and interval is a Razorpay plan whose id is a
    setting: `RAZORPAY_PLAN_STARTER_MONTHLY`, `_STARTER_YEARLY`, `_PRO_MONTHLY`, `_PRO_YEARLY`; unset means that plan
    and interval has no price and cannot be bought ("Prices are not set yet"). The configured plan is fetched from
    Razorpay and sold only when its period matches the setting (monthly / yearly, interval 1), its currency is INR and
    its amount is positive; a plan id pasted into the wrong setting has no price. `GET /v1/plan` shows
    `offers[].prices` (`monthly` / `yearly`: amount in paise and `INR`, or `null`). The CLI
    `billing:razorpay-sync-plans --starter-monthly <paise> [--starter-yearly] [--pro-monthly] [--pro-yearly] [--dry-run]`
    creates the Razorpay plans from amounts the founder gives (whole paise; it refuses to run without one), keeps a
    configured plan that already has the same amount (Razorpay plans cannot be edited: a new price is a new plan, and
    existing subscriptions keep theirs) and prints the `RAZORPAY_PLAN_*=...` lines to set.
  - **Checkout and verification.** `POST /v1/plan/checkout` (`plan`, `interval`) creates a Razorpay subscription on the
    configured plan (notes: our checkout id, plan, interval, organisation), records it in
    `identity.billing_subscription` with the plan id it was created on, and answers the plan **unchanged** plus
    `checkout` (`ProviderCheckout`: the public key id, the subscription id, name, description, prefill, notes). The web
    opens Razorpay Checkout (`checkout.js` from `checkout.razorpay.com`, loaded on demand) and sends Razorpay's three
    values to `POST /v1/plan/checkout/confirm`. The plan changes only when (1) the subscription id is one **this server
    created for this organisation** (looked up in our table; another organisation's id is refused like a bad signature),
    (2) `razorpay_signature` is the HMAC-SHA256 of `payment_id|subscription_id` under the key secret, with **our** stored
    subscription id, compared in constant time, and (3) the subscription fetched from Razorpay is `authenticated` or
    `active`, on the plan id recorded at creation, with our checkout id in its notes. Otherwise `400
    payment-verification-failed` ("nothing was changed"), and the refusal goes to the security log. Razorpay
    unreachable: `502 payment-provider-error`. The fake provider keeps its immediate change for development and tests.
  - **Webhooks.** `POST /v1/billing/razorpay/webhook` (public, tag Billing, called by Razorpay only). The raw body is
    kept for this path only (256 KB at most) and its `X-Razorpay-Signature` (HMAC-SHA256 under the webhook secret, a
    different secret from the key secret) is checked in constant time **before anything is read**; a bad one is `400`
    and goes to the security log. **Replay and duplicates:** the event id (`X-Razorpay-Event-Id`, else the SHA-256 of
    the body) is recorded once in `identity.billing_event` (no payload kept: it can carry the payer's email and phone);
    a second delivery answers `200` and changes nothing. **Out of order:** the event only says which subscription to
    look at; the subscription is looked up in our table (one that is not ours is acknowledged and ignored) and its
    current state is **fetched from Razorpay**, so a late or out-of-order event reapplies the current state. A
    subscription whose plan or notes do not match our record is ignored and logged. Razorpay unreachable: `502` and
    nothing recorded, so Razorpay delivers the event again. Events acted on: `subscription.authenticated`, `.activated`,
    `.charged`, `.pending`, `.halted`, `.cancelled`, `.completed`, `.paused`, `.resumed`, `.updated` and
    `payment.failed`; any other is acknowledged and ignored. The events of one subscription are serialised by a row lock.
  - **State mapping** (the plan row stays the entitlement source; the entitlement source never asks Razorpay
    anything): `active` writes the plan paid by card (`payment = card`, `provider = razorpay`, `provider_ref` = the
    subscription, no contract end; also the recovery after a failure). `pending` / `halted` (a renewal failed) set the
    contract end to today with `BILLING_PAYMENT_GRACE_DAYS` (7) of grace, so ED-77's lapse rule (worked out on every
    read) gives `in_grace` and then the Free limits; the Administrators (holders of `organisation:manage`) get the new
    notification `plan.payment_failed` once (in the app and by mail, a link to Settings > Plan and billing), and
    `GET /v1/plan` gives them Razorpay's page to update the payment method (`update_payment_url`). `cancelled`,
    `completed`, `expired`: the contract end is the end of the paid period (or today) plus the grace. Invoiced plans are
    never touched by Razorpay events; a replaced subscription's late events change nothing.
  - **Cancel.** `POST /v1/plan/subscription/cancel` (Administrators) asks Razorpay to cancel **at the end of the
    current period** (`cancel_at_cycle_end`); the plan stays until then, then the webhook, the grace and Free.
  - **Change plan** (Starter and Pro, or the interval): a **new subscription** through the same checkout; once
    verified it replaces the current one on the plan row and the old one is cancelled at Razorpay at once (if that call
    fails, the error log says to cancel it on the dashboard; the plan row already points at the new one). **No
    proration:** the unused days of the old period are not refunded or credited, and the screens say so before paying
    (founder question 2). Choosing a plan again after a failed payment is allowed.
  - **Length.** Razorpay needs a number of charges: 120 monthly or 10 yearly (10 years); then the subscription is
    `completed` and ends like a cancellation (founder question 8).
  - **Invoices.** `GET /v1/plan/invoices` (Administrators) lists Razorpay's invoices of the organisation's
    subscriptions (status, amount in paise, paid, period, a link to Razorpay's hosted invoice page). The product still
    makes no invoice itself (M6-BILL-05). Tax on them is Razorpay's GST configuration (founder question 4).
  - **The soft limit** (ED-77 founder question 3, now built): on Starter and Pro **paid by card** and not in grace or
    lapsed, adding active assets over the limit keeps working for `PLAN_SOFT_LIMIT_DAYS` (30) from the moment the
    organisation went over (worked out from the data, no extra state), up to `PLAN_SOFT_LIMIT_PERCENT` (20 %) more
    (Starter 600, Pro 3,000); then `403 plan-limit-reached` as before. `GET /v1/plan` gives `soft_limit` (ceiling, since,
    ends at) and the warning `assets_over_limit`. Free and invoiced plans keep the hard limit; `PLAN_SOFT_LIMIT_DAYS=0`
    switches it off (the parity suite runs that way). Nothing is billed for the overage.
  - **Sign-up and Create an organisation on a paid plan: pay first.** With Razorpay, `POST /v1/signup/checkout` and
    `POST /v1/auth/new-organisation` with `plan` starter or pro answer **`202`** `PaymentRequired` (`status:
    payment_required`, `checkout`) and create nothing; the page opens Razorpay Checkout and repeats the same request
    with the three `razorpay_*` values; verified as above, the organisation is created on the plan that was paid
    (`201`, signed in or switched, as before) and the subscription attached to it. A subscription paid but whose
    organisation was never created (the browser closed, a failure) is reused by the next attempt of the same sign-up
    or email: no second charge (founder question 5).
  - **Operator view and audit.** The operator's `GET`/`PUT /v1/operator/organisations/{id}/plan` show the subscription
    read-only (status, plan, interval, verified, period end, cancel at period end, payment failure). Every plan change
    caused by Razorpay is written in **both** logs: the operator audit (subject `razorpay`, no operator, in the same
    transaction as the plan row): `operator.organisation.plan_checkout` (activated by a verified payment, sign-up
    included) and `operator.organisation.plan_payment` (`detail.change`: grace, recovered, cancel requested); the
    organisation's audit: `plan.changed` (meta provider, cause `checkout` / `webhook`, subscription),
    `plan.payment_failed`, `plan.subscription_ended`, `plan.subscription_cancelled`. The daily contract job sends no
    reminders for card rows and records their lapse (`operator.organisation.plan_lapsed`) with a card text.
  - **Roles** (migration 0560, expand-only; range 0560-0579): `app_identity` SELECT, INSERT, UPDATE on
    `identity.billing_subscription` and `identity.billing_event` and INSERT on `identity.operator_audit` (the checkouts,
    the confirmation and the webhook run on the sign-in pool, which already writes the plan row); `app_operator`
    SELECT on both; `app_retention` SELECT, DELETE (purged with the organisation); no tenant role has any grant. The role
    audit and the tenant purge list include them.
  - **Browser and edge headers.** Razorpay Checkout renders in a frame from `api.razorpay.com` and may open popups
    (3-D Secure, UPI apps): `Permissions-Policy` allows `payment=(self "https://api.razorpay.com")` and
    `Cross-Origin-Opener-Policy` is `same-origin-allow-popups`. The CSP has no `script-src` / `frame-src` yet (SR-16);
    when it gets them they must allow `script-src https://checkout.razorpay.com`, `frame-src https://api.razorpay.com`
    and `connect-src https://lumberjack.razorpay.com` (Razorpay's telemetry).
  - **Security review.** (1) Both signatures are HMAC-SHA256 compared in constant time on fixed-length hex; malformed
    input is a mismatch. (2) Replay: event ids recorded once; confirming a subscription already verified changes
    nothing. (3) No secret in logs, errors or audit: the log redaction adds `keySecret`, `key_secret`, `webhookSecret`,
    `razorpay_signature` and the `X-Razorpay-Signature` header; problems never echo Razorpay's answer; no payload is
    stored; a test proves the webhook secret reaches neither an answer nor the event table. (4) Tenant binding: a
    subscription is only ever found by its id in our own table, which says whose it is; the notes of a payment are
    checked against our record but never used to decide the organisation. (5) Amount and plan: the plan id recorded at
    creation must equal the fetched subscription's, and the configured plan's period, interval and INR are checked
    before it is sold. (6) The webhook is public but does nothing without the signature; it is not rate-limited per
    organisation (it belongs to none).
  - **Tests.** Unit: the signatures, the state decisions, the plan check, the sync CLI's amounts, the settings, the
    soft limit. E2E `test/billing/razorpay.e2e.test.ts` (14 tests, direct and through PgBouncer) against a fake
    Razorpay server (`test/support/fake-razorpay.ts`) built from the documented and recorded shapes of Razorpay's
    answers and webhooks: prices, checkout, refused confirmations, activation in both logs, webhook signature and
    replay, dunning and recovery, the lapse, cancel, change plan, Razorpay unreachable, the soft limit, sign-up and
    in-app creation on a paid plan, no secret leaked. Isolation: the route replay exempts the public webhook with its
    reason (no tenant credential; the signature is the credential; the subscription is looked up in our records, never
    by the notes) and checks another organisation's subscription id is refused; the scope replay likewise. The
    conformance suite runs over the new operations. The web: unit and mock e2e of the billing page, the checkout and
    the sign-up's pay-first step.
  - **The opt-in live check.** `RAZORPAY_LIVE_TEST=1 RAZORPAY_ENV_FILE=... node apps/api/scripts/razorpay-live-test.mjs`
    (after `pnpm build`; never in CI; refuses a key that is not a test key; prints no secret). Run on 2026-12-10
    against the founder's test account: **17 of 17 checks passed** (a "TEST ONLY" plan of 1.00 INR created and fetched,
    a subscription created and fetched with its notes, its invoices listed, the checkout signature accepted and refused
    for another subscription and a flipped character, the webhook signature accepted and refused when tampered, cancel,
    and an unknown subscription `404`).
- **Rationale.** Keeping the plan row as the only entitlement source means the parity of card, invoiced and plain plans
  (ED-77) still holds and nothing reads Razorpay on a request. Fetching the subscription on every event makes ordering
  and duplicates harmless without a state machine of events. Looking subscriptions up in our own table, never through
  notes, makes a payment impossible to attach to another organisation. Paying before creating keeps organisations
  from existing on a plan nobody paid for. No proration keeps the first version simple and honest: the screens say the
  unused days are not refunded.
- **Consequences.** Migration 0560. Settings `PAYMENT_PROVIDER=razorpay`, `RAZORPAY_KEY_ID`,
  `RAZORPAY_KEY_SECRET[_FILE]`, `RAZORPAY_WEBHOOK_SECRET[_FILE]`, `RAZORPAY_API_BASE_URL`, four `RAZORPAY_PLAN_*`,
  `BILLING_PAYMENT_GRACE_DAYS`, `PLAN_SOFT_LIMIT_DAYS`, `PLAN_SOFT_LIMIT_PERCENT` (`.env.example`, docker-compose).
  Contract block `[M6-RAZORPAY]`: four new operations (325 in all), `OrganisationPlan` gains `payment_provider`,
  `subscription`, `soft_limit`, `checkout`, `offers[].prices`, the warning `assets_over_limit`; `202 PaymentRequired`
  on the two paid creations; problem codes `payment-verification-failed` and `payment-provider-error`; the operator's
  subscription view; the notification type `plan.payment_failed`. CLI `billing:razorpay-sync-plans`. Web: Settings >
  Plan and billing with prices, Razorpay Checkout, the card subscription section and invoices; pay first on sign-up and
  Create an organisation; the operator's read-only view; the edge headers. Runbook [razorpay.md](razorpay.md); the
  founder's test-mode steps in the M6 checklist.
- **Founder decision 2026-12-10:** questions 2-8 accepted as recommended (no proration on Change plan; 7 days' grace;
  GST settings before live mode; a weekly operator check of paid but unfinished sign-ups; the soft limit 30 days and
  +20 %; ask Razorpay for international cards if wanted; 10-year subscriptions). Question 1: provisional prices set
  (plan decision 34: Starter ₹3,499 a month or ₹34,990 a year, Pro ₹10,999 a month or ₹1,09,990 a year, before GST);
  the test-mode plans are created, the live ones wait for the live keys.
- **Founder questions** (each with a recommendation; built as recommended):
  1. **Prices and live mode** (F-23). Founder question, recommendation: decide the Starter and Pro prices (monthly and
     yearly), then run `billing:razorpay-sync-plans` once with the live key and set the printed `RAZORPAY_PLAN_*`
     settings; until then the plans say "Prices are not set yet" and cannot be bought.
  2. **Proration on Change plan.** Founder question, recommendation: keep **no proration** for the launch (the screens
     say the unused days are not refunded); refund the unused part by hand from the Razorpay dashboard when a customer
     asks; later, use Razorpay's subscription update for card mandates if changes become common.
  3. **Grace after a failed payment: 7 days** (`BILLING_PAYMENT_GRACE_DAYS`). Founder question, recommendation: keep;
     Razorpay itself retries the charge during that time, and the Administrators are told at once.
  4. **GST on invoices.** Razorpay's invoices carry GST only once the account's GST settings are complete. Founder
     question, recommendation: complete the GSTIN and tax settings in the Razorpay dashboard before switching to live
     mode.
  5. **Paid but unfinished sign-ups** (a subscription paid whose organisation was never created). The next attempt of
     the same sign-up or email reuses it, so nobody pays twice. Founder question, recommendation: an operator check once
     a week in the Razorpay dashboard for now; later a sweep that cancels and refunds such a subscription after 7 days. **Built in ED-81** (0.6.6).
  6. **The soft limit numbers** (30 days, up to 20 % over). Founder question, recommendation: keep; both are settings,
     and nothing is billed for the overage.
  7. **International cards and UPI AutoPay.** International cards need Razorpay's approval of the account; UPI AutoPay
     mandates have Razorpay's and the banks' amount limits. Founder question, recommendation: ask Razorpay for
     international cards only if customers abroad should pay by card; check the UPI AutoPay limit against the yearly
     prices once they are set.
  8. **Subscriptions run 10 years** (120 monthly or 10 yearly charges) and then complete (the plan then ends like a
     cancellation). Founder question, recommendation: fine for the launch.
- **Milestone.** M6 (unreleased, in 0.6.3).
- **Superseded in part 2026-12-14 by ED-85** (founder, plan decision 36): Razorpay Subscriptions, the Razorpay plans, the `RAZORPAY_*` keys of the api and Razorpay's invoices are replaced by our own subscriptions, prices, renewals on a saved payment method and GST invoices; the providers are managed in the operator console. The verification of the browser's answer, the webhook's signature and replay rules, the grace, cancel at the period end, no proration and the soft limit carry over.

## ED-80. Delete my account: switched off at once, erased after 7 days by the scheduler, cancellable from the mail, the last Administrator refused

- **Context** (M6-MOBL-02, store readiness row 2; client requirements item 11). Apple 5.1.1(v) requires an app with
  accounts to let a person start deleting their account inside the app; Google Play requires a public web page where
  deletion can be requested; India's DPDP Act gives a right to erasure. ED-62 built the erasure of a person (CLI
  `person:erase`, as the retention role `app_retention`), but nothing let a person ask for it, and an Administrator
  could only disable and archive a login. A login is per organisation (ED-59): the same email can have logins in
  several organisations, which must not learn about each other.
- **Decision** (unreleased, in 0.6.5).
  - **What a deletion does, at once** (one transaction of the organisation; the sign-in rows last, ED-61): the user is
    `disabled` (not archived: the address stays taken until the erasure), its email lookup `disabled`, every browser
    session and phone sign-in revoked (the phone's next request is `401 device-signed-out`), every API key it created
    revoked (and its lookup row deleted), its pending invitations revoked, its password-reset links deleted. A row in
    the new control-plane table `identity.account_deletion` (ids only: organisation, login, request group, who asked,
    the earlier status, the items checked out, `erase_after`, the SHA-256 of the mailed link) schedules the erasure
    `ACCOUNT_DELETION_GRACE_DAYS` (7) later. Audited in the organisation (`user.deletion_requested`: who asked, when it
    is erased, sessions and keys revoked, items checked out; never a name or address) and in the control-plane security
    log (`other` / `account_deletion_requested`). The person gets a mail (`auth.account-deletion-scheduled`).
  - **The erasure** is exactly ED-62's person erasure, run by the **scheduler** every hour (`account.deletion-erase`, a
    system job of the scheduler role on its own short-lived retention pool; without `RETENTION_DATABASE_URL` it logs
    and does nothing): name, email, phone, employee number, department, job title and notes replaced ("Erased person"),
    the sign-in rows, notifications, saved views, role assignments, the person's files and every full data export
    archive of the organisation deleted, custody, history, stocktakes, repairs, loans and the audit log kept (they hold
    ids, which now resolve to "Erased person"; the audit log's `actor_name` shows the pseudonym, ED-73). The login's
    `account_deletion` rows go in the same transaction, `identity.operator_audit` keeps the record
    (`operator.person.erased` with `via: account_deletion`). A refusal (a full data export running, the organisation
    being purged) leaves the row for the next hour. `erasePerson` was split into a core shared by the CLI and the job;
    a login without a person record is erased too.
  - **The person** (`GET /v1/auth/me/deletion`, `POST /v1/auth/me/deletion`; self-service: a browser session or the
    phone, never an API key; a full session). The preview says whether the caller is the only active Administrator,
    whether a TOTP code is needed, the items checked out, the grace and the other organisations. The request needs the
    **password and, when the login has MFA, a current TOTP code** (the re-authentication is the recent-auth check; a
    wrong value is `403 reauth-failed`, counted on the sign-in lockout; a missing code is `422` at `/totp_code`). No
    `Idempotency-Key` (the password is in the body). A browser session gets its cookie cleared in the answer.
  - **Cancel** (`POST /v1/auth/account-deletion/cancel`, public): the mail of a person's own deletion carries a
    single-use link valid until the erasure; it switches the login on again with its earlier status (sessions and API
    keys stay revoked). An **Administrator's** deletion has no such link: an Administrator cancels it
    (`DELETE /v1/users/{id}/deletion`); a deletion the person asked for cannot be cancelled by an Administrator
    (`409`), and while one is scheduled `PATCH /v1/users/{id}` cannot change the status or email (`409`).
  - **"All my logins with this email"** (`all_organisations`): each other login of the same email that a switch could
    reach (ED-59's rules: active, taken up, not locked, organisation active; none on an organisation's own hostname)
    gets a **confirmation link by mail** (`auth.account-deletion-confirm`, `ACCOUNT_DELETION_CONFIRM_HOURS`, 72) and a
    row `awaiting_confirmation`; **nothing changes there until the link is used** (`POST
    /v1/auth/account-deletion/confirm`, public), and that login's own second factor is asked when it has one
    (`mfa_required`, then TOTP or a recovery code, throttled like the sign-in). The mailbox proves the person like a
    password reset does; the factor of another login is never taken from this one. A login that is the only
    Administrator there is reported as `last_administrator` and gets no link. **No organisation learns about
    another**: the requesting organisation's audit row says only `all_organisations: true`; each other organisation's
    row is written when its link is used; the control-plane security log links them by `group_id` and tenant ids.
  - **The last Administrator** of an organisation (an organisation-wide `*` role, active) cannot delete their account:
    `409 last-administrator` (new problem code), before the password is checked, and again inside the transaction;
    the screens say so up front from the preview and point to Users (make someone else Administrator) and Data export.
    Organisation self-deletion does not exist (the purge is CLI-only, ED-62): "contact support" (founder question 2).
  - **Items still checked out** are allowed: the custody stays recorded under "Erased person"; a person's own deletion
    notifies the Administrators (`user.account_deleted`, holders of `user:manage`, in-app and mail: "<name> deleted
    their account ... N item(s) are still checked out to them").
  - **An Administrator deletes another person's account** (`POST /v1/users/{id}/deletion`, `user:manage`; Settings >
    Users > the person's menu > Delete account): the same switch-off and erasure, the same last-Administrator rule,
    never one's own account (`409`), never a user holding permissions the caller lacks (`403`), never an invitation
    nobody took up (`409`: revoke the invitation). The person's mail has no cancel link. `GET /v1/users/{id}/deletion`
    (`user:read`) shows a scheduled deletion. The existing `DELETE /v1/users/{id}` (disable and archive) is unchanged.
  - **Web.** Account > Security has a "Delete my account" section leading to **Account > Delete account**
    (`/account/delete`): what is deleted, what is kept, when; the items checked out; the last-Administrator refusal;
    password, the authenticator code when needed, "all my logins" with the other organisations' names, the email typed
    as the final confirmation. Afterwards a full page load to the public **"Your account is being deleted"**
    (`/account-deleted`). The mailed links open `/account-deletion/confirm` and `/account-deletion/cancel` (public).
  - **Phone.** Me has a **Delete my account** row (above Sign out) opening a bottom sheet like Switch organisation: the
    same explanation, the refusal, password and code, "all my logins" (a switch); never queued (it needs an answer:
    "Deleting your account needs a connection"), and it waits while the retry queue holds anything (those actions
    would be lost with the sign-in; "Open the queue"). After the result the person taps Done and the phone signs out
    locally (the server already ended the sign-in). About has **Deleting your account**, opening the public page
    (`expo.extra.links.deleteAccount`, else `<server>/delete-account`).
  - **The public page** `/delete-account` (no sign-in, no API call; linked from the phone's Me and the
    "being deleted" page; not from the sign-in page, founder 2026-12-11): how (in the app, on the web, by email to support), what is deleted and kept, the timing.
    Its texts are a **draft for the lawyer** (marked in the source and on the page). The final public URL will be on the
    marketing site (`assettrack.com/delete-account`, F-03); until then this page is the store link.
- **Rationale.** Switching off at once satisfies the person and the stores immediately and stops any further use;
  erasing a few days later makes a mistaken or malicious deletion (a stolen session still needs the password and code)
  recoverable, and keeps the erasure in the one role and process that may delete (ED-62: the api has no retention
  credentials). The confirmation link per other organisation keeps the organisations apart and asks each login's own
  factor, as ED-59 does. Refusing the last Administrator keeps every organisation manageable.
- **Consequences.** Migration 0580 (`identity.account_deletion`; grants: `app_identity` all, `app_retention` select and
  delete; the role audit, the purge's table list and the isolation harness know it). Settings
  `ACCOUNT_DELETION_GRACE_DAYS` (7), `ACCOUNT_DELETION_CONFIRM_HOURS` (72). Job `account.deletion-erase` (hourly,
  scheduler). Contract block `[M6-MOBL-02]`: seven operations (332 in all), schemas `AccountDeletionPreview`,
  `AccountDeletionRequest`, `AccountDeletionResult`, `AccountDeletionConfirmRequest`/`Response`,
  `AccountDeletionCancelRequest`/`Response`, `AccountDeletionStatus`, the problem code `last-administrator`; the
  notification type `user.account_deleted`; mail templates `auth.account-deletion-scheduled` and
  `auth.account-deletion-confirm`. Threat model T-AUTH-14. Store readiness row 2. User guide 23. Tests: AUDIT B.81.
- **Founder questions** (each with a recommendation; built as recommended):
  1. **Grace before the erasure: 7 days**, the account switched off at once, cancellable by the person from the mail
     (and by an Administrator for an Administrator's deletion). Founder question, recommendation: keep 7 days; the
     lawyer confirms that "within 30 days" in the privacy policy covers it (the client requirement mentions 30 days).
  2. **The last Administrator and closing an organisation.** There is no self-service deletion of an organisation
     (the purge is ours, ED-62). Founder question, recommendation: "contact support" for now (support exports and
     purges after confirming with the person); build "Delete this organisation" in Settings > Organisation later
     (export offered first, suspended at once, purged after 30 days).
  3. **A person's erasure deletes the organisation's existing full data export archives** (each contains the person;
     ED-62). Founder question, recommendation: keep (the Administrators can export again); the lawyer confirms.
  4. **The Administrators' notification names the person** ("<name> deleted their account") and stays in their
     notifications after the erasure, like the text of old audit diffs (ED-62). Founder question, recommendation: keep
     (it is the organisation's own record of who must return items); revisit if the lawyer asks for scrubbing.
  5. **Support mailbox and public URL.** The page uses `support@assettrack.com` as a placeholder. Founder question,
     recommendation: name the mailbox (F-27), publish the final page at `assettrack.com/delete-account` (F-03) with
     the lawyer's text (F-11, F-31), then set `expo.extra.links.deleteAccount` and the Play Console's deletion URL.
  6. **Who may delete.** Most accounts belong to an organisation (a school or company), which keeps its business
     records. Founder question, recommendation: let the person delete their own login (the stores require it) and keep
     the organisation's records under the pseudonym, as built; the lawyer confirms the roles (data fiduciary versus
     processor) in the privacy policy.
  7. **The confirmation link of another organisation works 72 hours.** Founder question, recommendation: keep.
  8. **Backups.** Erased data remains in database backups until they expire. Founder question, recommendation: state
     the backup retention in the privacy policy (the lawyer's text) and never restore an erased person from a backup
     (the runbook says so when restores are built, M6-MON-03).
- **Milestone.** M6 (unreleased, in 0.6.5).
- **Amended 2026-12-11 (founder), in 0.6.9:** the erasure after the grace is the same code as ED-62, so it now also
  clears the login's Contact support messages (text "[Message erased]", user agent emptied, the row kept); see the
  ED-83 amendment of the same date (AUDIT B.90).

## ED-81. Per-plan limits: stored files, the audit retention a plan allows (with a notice before a shorter one), fair import and export quotas, and the sweep of paid but unfinished sign-ups

- **Context** (M6-TOPS-03 remainder, M6-BILL-03; plan 8.2 and decisions 30-34; ED-73 founder question, ED-77 founder
  question 4, ED-79 founder question 5; unreleased, in 0.6.6, AUDIT B.82). The plans of ED-77 limit active assets,
  users and licences. The plan docs also give each tier an audit log retention (Free 30 days, Starter 1 year, Pro 3
  years, Enterprise custom) and "fair use" storage, and the backlog asks for per-tenant job concurrency, import and
  export quotas and storage quotas by tier, so that one organisation cannot fill the disks or the job queues of every
  other one. ED-73 left each organisation's audit retention free up to the service maximum (36 months), and ED-79 left
  paid but unfinished sign-ups to a weekly operator check. The founder said "do it to your recommendation": each
  choice below is built as recommended and noted as a founder question.
- **Decision** (unreleased, in 0.6.6).
  - **One plan table, again.** The quotas sit with the other limits in `apps/api/src/control-plane/plans.ts`
    (`PlanQuotas`): storage, the longest audit retention, imports at a time, list exports at a time, rows per import
    file. Free 1 GB / 1 month / 1 import / 3 exports / 5,000 rows; Starter 10 GB / 12 months / 2 / 5 / 25,000; Pro 50 GB /
    36 months / 3 / 8 / 100,000; Enterprise 250 GB to start / 36 months or as agreed / 4 / 12 / 100,000. Each plan's "what
    it includes" lines name the storage and the retention. `resolveEntitlements` gives them as `quotas`, with the
    operator's overrides (below); a lapsed contract falls back to Free's like every other limit.
  - **Operator overrides** (Enterprise "by agreement"): `identity.tenant_plan` gains `storage_limit_bytes` and
    `audit_retention_months` (migration 0600; null = the plan's own; the runtime role reads both with the other plan
    columns). The Plan action of the operator console sets them (GB and months in the dialog), audited with the rest in
    `operator.organisation.plan_set`.
  - **Stored files.** What counts: every attachment whose file exists (photos, documents, signatures, import files),
    by its declared size, which is exactly what the presigned upload allows; a file counts from the upload's start
    until its object is purged (deleted files a few minutes later; infected ones at once). List exports, label sheets
    and **full data-export archives never count**: they expire within hours or days, and counting them would let an
    export push an organisation over its limit. Thumbnails (a few KB) are not counted. The counter is
    `app.plan_usage.storage_bytes` (a new tenant table, FORCE RLS, one row per organisation), kept by an `AFTER` trigger
    on `app.attachment` (insert, delete, size, scan result, purge) in the transaction of the change, and recounted from
    the rows by the daily `plan.limits-check` job (a drift is logged); an organisation that existed before 0600 is
    recounted the first time an upload checks it, so no backfill is needed (the owner is bound by FORCE RLS anyway). The
    recount locks the counter row first and sums in a later statement, so a concurrent upload is never counted twice or
    lost.
  - **At the limit** a new upload (`POST /v1/attachments`, which every upload of the web, the phone, the importer and
    the Snipe-IT importer goes through) is refused with `403 storage-limit-reached`: "Your plan includes 1 GB of files.
    Delete files or upgrade." (the use and the file's size after it), extension members `limit_type: storage`, `limit`
    and `current` in bytes, `plan`, `upgrade_url`, a `fix` text in the catalogue. The check runs inside the upload's
    transaction after the organisation's usage row is locked (the trigger takes that lock anyway), so two uploads cannot
    both take the last space. **Never refused:** downloads, deleting files, list and full data exports, reads. `GET
    /v1/plan` adds `limits.storage_bytes`, `usage.storage_bytes` (Administrators) and the warnings `storage_near_limit`
    (90 %) and `storage_at_limit`, which the banner shows like the asset meter; Settings > Plan and billing shows the
    bar; the operator console shows use and limit in the Plan dialog.
  - **Audit retention by plan.** The plan sets the LONGEST retention; the organisation's own setting (ED-73) may choose
    less, never more: `PUT /v1/settings/audit-log` above the plan's maximum is `422` (code `plan-maximum`, naming the
    cheapest plan that keeps it that long). `GET /v1/settings/audit-log` adds `max_months` (now the plan's),
    `service_max_months`, `plan`, `in_force_months`, `pending` and `options` (1, 3, 6, 12, 24, 36 and the plan's own
    maximum, each `available` or with `available_on`: the screen greys the longer ones out with "Available on Pro").
    Whole months as before, so Free's "30 days" is one whole month (between 30 and 61 days kept).
  - **Never shortened at once.** `app.plan_usage` records the plan maximum the purge applies (`audit_max_months`;
    null = never evaluated = the service maximum) and a reduction announced but not applied (`audit_pending_months`,
    `audit_notice_at`, `audit_purge_from`). The daily per-tenant job `plan.limits-check` (worker, the organisation's
    own transaction) decides (`decideAuditRetention`, pure): a bigger or equal plan applies at once and ends a notice;
    a smaller one applies at once only when it would delete nothing (the organisation's own setting is already as
    short, or no entry is older than the new cutoff: every new organisation); otherwise the Administrators get a
    **notice** (the notification `plan.audit_retention_reduced`, in the app and by mail, the organisation's audit entry
    `plan.audit_retention_notice`, the warning `audit_retention_reducing` on the banner, `pending` on both screens) and the
    shorter retention applies `AUDIT_RETENTION_NOTICE_DAYS` (30) later (`plan.audit_retention_applied`). A further plan
    change during the notice starts a new one (never an earlier purge than announced). The purge of the retention role
    (`purgeExpiredAuditEntries`, ED-73) keeps `min(the organisation's choice, max(the applied maximum, the plan now))`:
    an upgrade counts at once even before the daily job ran; a downgrade only after its notice. The purge entry's meta
    names whose limit it was (`set_by: organisation | plan`).
  - **Existing organisations.** All of them start from the service maximum (36 months, what they kept). On the first
    daily run after the release one on Free with entries older than a month gets the 30-day notice and is purged to a
    month after it; Starter ones to 12 months the same way; Pro and Enterprise keep 36; a new organisation gets its
    plan's maximum at once (nothing to delete). So nobody loses history without 30 days' warning.
  - **Fair job quotas.** Imports at a time per organisation are its plan's (`429 import-quota-exceeded`, now naming the
    plan, `limit`, `current`), never above the server's `IMPORT_MAX_CONCURRENT`, whose default rises from 2 to 4 (a
    ceiling over every plan); list exports waiting or being written per organisation are its plan's (new `429
    export-quota-exceeded` with `Retry-After`; an export older than 2 hours no longer counts, so a stuck one cannot block
    an organisation for good), on top of the per-person 5 of M2. Both checks take an organisation-wide transaction lock,
    so two requests cannot both take the last place. **Fairness:** pg-boss serves its queue in priority and arrival
    order; with at most a few jobs of one organisation in the queue at any time, one organisation can never hold up the
    others' imports or exports, which is what "queued fairly" needs without a per-tenant scheduler. Rows per import file
    are the plan's (below the server's `IMPORT_MAX_ROWS`); a bigger file fails its analysis with "...the most one import
    takes on the Free plan. Split the file and import it in parts, or upgrade." Full data exports keep their own rule
    (one at a time, ED-63) and no plan quota: an organisation's own data always leaves.
  - **Paid but unfinished sign-ups** (ED-79 founder question 5). A Razorpay subscription paid (verified) for a sign-up
    or an in-app Create an organisation whose organisation was never created is swept by the daily system job
    `billing.unfinished-signups` (scheduler role, sign-in pool) after `BILLING_UNFINISHED_SIGNUP_DAYS` (7, the life of
    a sign-up link): cancelled at Razorpay at once and its payment **refunded in full** through Razorpay's refund API
    (`BILLING_UNFINISHED_REFUND=auto`); when the refund fails, no payment id was recorded, or the setting is `manual`,
    the refund becomes an operator's task (`refund_status = manual`). The payer gets a mail ("We cancelled your Asset
    Tracker subscription", refunded or "will refund within a few working days", Sign up again); the operator audit log
    gets `operator.billing.unfinished_signup_swept`. **Replay-safe:** a row is claimed first (`abandoned_at`, only while
    unset and still without an organisation), so a second run or a second scheduler skips it and no later sign-up can
    reuse it; a failed cancel gives the claim back for the next day; a refund is never attempted twice (a failure after
    the cancel waits for an operator). The operator console's Sign-ups page lists them (`GET
    /v1/operator/unfinished-signups`: waiting, cancelling, refund to do, done; no payer email) with **Mark refunded**
    (`POST .../{id}/resolve`, audited `operator.billing.unfinished_signup_resolved`). `identity.billing_subscription`
    gains `abandoned_at`, `refund_status`, `refund_id`, `refund_note`, `resolved_at`, `resolved_by`; the operator role
    may update only the last two and `refund_status`.
  - **Storage over the plan: reminders now, a clean-up later (amendment 2026-12-10, founder).** An organisation can
    stay over its plan's storage without uploading anything (10 GB used after Starter moves to Free with 1 GB, a
    lapse, a lowered agreed quota). The founder's rule: **keep the files and refuse new uploads** (above, built), **plus
    reminders now**, **plus a long-term rule**: after **12 months continuously over the limit**, with warnings **30 and 7
    days before**, the **oldest files are removed down to the limit**, **after offering a full data export**. Built now:
    the date and the reminders. **The removal itself is NOT built**: it is the backlog story M6-TOPS-05 "Over-storage
    clean-up after 12 months" ([05_backlog.md](../05_backlog.md)), and the Terms of Service (the lawyer, F-11) must state
    the rule before the story is built or switched on.
    - **Built now (migration 0640, expand-only).** `app.plan_usage` gains `storage_over_since` and
      `storage_reminded_at`. The daily `plan.limits-check` job (after the recount; pure `decideStorageOver`) sets
      `storage_over_since` the first time the counted bytes are **above** the plan's storage (exactly at the limit is not
      over), clears both columns the first time they are at or under it (or the plan has no limit), and a later overage
      starts a new period. Plan changes are picked up by the next daily run, not at once (cheap and enough for a rule
      measured in months; `GET /v1/plan` shows the date only while the usage is over the limit now, so deleting files
      is never shown as still over). The first run that finds the organisation over writes the audit entry
      `plan.storage_over_limit`, ending writes `plan.storage_back_under_limit`.
    - **Reminders.** The notification type `plan.storage_over_limit` (in the app and by mail, Administrators = holders
      of `organisation:manage`, the usual preferences; not role-configurable, like the audit retention notice) is sent
      when the organisation first goes over, then **at most once a month** (the same day of the next month, not
      before) while it stays over; `storage_reminded_at` makes a second run the same month change nothing. The text is
      plain: what is used against the plan's limit and since when, that **nothing is deleted** now, that new files
      cannot be uploaded until it is back under, how to fix it (delete files, or upgrade in Settings > Plan and
      billing) and, **without a date yet**, that "if your organisation stays over the limit for a long time, older files
      may be removed after advance warning; you can always download everything with Settings > Data export".
    - **Web.** `GET /v1/plan` adds `storage_over_since` (everybody; null when not over) and the warning
      `storage_over_limit`, which replaces `storage_at_limit` once the day is recorded. The banner and the storage
      meter say "Over your plan's file storage since <date>: 9.4 GB of the 1 GB the Free plan includes. Nothing is
      deleted, but new files cannot be uploaded. Delete files or upgrade." with links to **Data export** and **Plan and
      billing** (Administrators); people who are not administrators get the sentence without the counts.
    - **The long-term rule (decided, not built; M6-TOPS-05).** The details the founder left open, decided here so the
      Terms of Service and the story agree:
      1. **The clock** is `storage_over_since`: 12 months **continuously** over. Any run that finds the organisation at
         or under its limit resets it; going over again starts again from zero. An upgrade that covers the usage ends it.
      2. **Warnings** to the Administrators (in the app, by mail and on the banner) **30 days and 7 days before** the
         removal day, each saying the exact day, how much would be removed (files and bytes, from the oldest) and the
         ways out (delete files, upgrade, download everything); the monthly reminder says the day too from month 11. A
         warning is never skipped: if the job was down, the removal day moves back until both warnings were sent at the
         right distance.
      3. **Offering the data export.** At the 30-day warning the system starts a full data export of the organisation
         (ED-63; it never counts against storage) and keeps the archive downloadable until 30 days after the removal;
         the removal job refuses to run unless that export finished. The Administrators may download it at any time.
      4. **What goes, in what order.** The oldest files first by upload date (`attachment.created_at`) until the stored
         bytes are **at or under the plan's limit** (never further). Only the file's stored object is removed: the
         record stays with its name, size and the note "File removed on <date>: the organisation was over its plan's file
         storage", and every removal is audited (`attachment.removed_over_storage`, in the organisation's audit log).
         Assets, people, custody, repairs and the history are never touched.
      5. **Never removed:** files of an **open repair**, of an **unfinished stocktake**, the **signature of a check-out
         that is still open**, an **import file of an import that has not finished**, a file with a **legal hold**
         (an operator flag, to be built with the story), and a file uploaded in the **last 30 days** (so a recent upload is
         never the first to go). If the files that may be removed do not bring the organisation under the limit, nothing
         more is removed and the operator is told; the organisation stays over (and keeps being reminded).
      6. **Enterprise and invoiced plans** (an agreed quota): nothing is removed automatically; the operator console
         gets a task to speak to the customer. A cancelled or suspended organisation follows the tenant lifecycle
         (M6-TOPS-02), not this rule.
      7. **A switch.** `STORAGE_CLEANUP_ENABLED` (default off) until the Terms of Service state the rule. Since the
         date starts to be recorded only with migration 0640, no organisation can reach 12 months before 12 months after
         this release.
  - **Roles** (migration 0600; the role audit checks the exact sets): `app_user` SELECT, INSERT, UPDATE on
    `app.plan_usage` and SELECT of the two new plan columns; `app_retention` SELECT, DELETE on the new table (every tenant
    table) and UPDATE of `storage_bytes` and `updated_at` only (the trigger runs when the organisation purge or a
    person's erasure deletes attachments); `app_operator` UPDATE of `refund_status`, `resolved_at`, `resolved_by` on
    `identity.billing_subscription`. The table is classified "not exported" in the full data export (counters, counted
    again from the data).
- **Rationale.** Limits that are product decisions stay in the one plan table; only what differs per organisation is
  data. A trigger keeps the counter exact in the transaction of every change without touching each of the call sites
  that add, purge or delete a file, and the daily recount guards it. Storage checks only the one thing that grows
  storage (a new upload) so the rule "never lock anybody out of their data" of M4-LIC-02 still holds. Shortening an
  audit trail is irreversible, so it never happens without notice; lengthening it is harmless, so it is immediate.
  Per-organisation job caps at the door are simpler and fairer than a weighted scheduler for the beta's volume.
  Refunding a customer we cannot serve is cheaper than a support case, and a person's task is kept for whatever the
  API cannot do.
- **Consequences.** Migration 0600 (range 0600-0619). New settings `AUDIT_RETENTION_NOTICE_DAYS`,
  `BILLING_UNFINISHED_SIGNUP_DAYS`, `BILLING_UNFINISHED_REFUND` (`.env.example`, docker-compose);
  `IMPORT_MAX_CONCURRENT` now defaults to 4. Contract block `[M6-LIMITS]` (two operator operations, 334 in all; schemas `PlanQuotas`,
  `PlanAuditRetention`, `AuditRetentionPending`, `OperatorUnfinishedSignup(List)`, `OperatorUnfinishedResolve`; new
  fields on `OrganisationPlan`, `PlanOffer`, `PlanLimits`, `PlanUsage`, `AuditLogSettings`, `OperatorPlanDetail`,
  `OperatorPlanUpdate`; problem codes `storage-limit-reached` and `export-quota-exceeded`). New jobs
  `plan.limits-check` (daily per tenant) and `billing.unfinished-signups` (daily, scheduler). Notification type
  `plan.audit_retention_reduced`. The 2026-12-10 amendment adds migration 0640 (range 0640-0649), the notification
  type `plan.storage_over_limit`, `storage_over_since` and the warning `storage_over_limit` on `GET /v1/plan`, and the
  audit actions `plan.storage_over_limit` and `plan.storage_back_under_limit`. Settings > Plan and billing redesigned with the founder's review of 2026-12-10 (one
  width, a summary card, a usage card with the storage bar and the audit retention, no "What your plan includes", prices
  without ".00" in Indian grouping); the audit retention panel, the upload refusal and the operator console's Plan
  dialog and unfinished sign-ups. Tests: AUDIT B.82.
- **Founder questions** (each with a recommendation; built as recommended):
  1. **Storage per plan.** Recommendation: Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement (250 GB to
     start), an operator override per organisation; values in the plan table (built).
  2. **Do full data-export archives count?** Recommendation: no, and neither list exports nor label sheets: they expire,
     and an organisation's own data must always be able to leave (built).
  3. **Audit retention per plan.** Recommendation: the plan sets the maximum (Free 1 month, Starter 12, Pro 36,
     Enterprise 36 or by agreement through the override), the organisation may choose less (built; closes ED-73's and
     ED-77's question 4).
  4. **Moving down a plan.** Recommendation: 30 days' warning to the Administrators (in the app, by mail, the banner),
     then the purge; an upgrade within the notice cancels it (built; `AUDIT_RETENTION_NOTICE_DAYS`).
  5. **Existing organisations.** Recommendation: everyone starts from 36 months; Free and Starter organisations get the
     30-day notice from the first daily run after this release (built). Before the release reaches the Cloud, give the
     design partners their plan (ED-77 question 2) so that none of them gets a notice by mistake.
  6. **Import and export quotas.** Recommendation: imports at a time 1 / 2 / 3 / 4, list exports waiting 3 / 5 / 8 / 12,
     rows per import 5,000 / 25,000 / 100,000 / 100,000 (Free's 5,000: twenty times its asset limit, enough for people,
     locations and a full register with room for updates, while a 100,000-row file is a paid customer's migration);
     generous so normal use never meets them (built).
  7. **Paid but unfinished sign-ups.** Recommendation: after 7 days cancel and refund in full automatically through
     Razorpay, mail the person, an operator's task only when the refund fails (built; `BILLING_UNFINISHED_REFUND=manual`
     if you prefer to approve every refund by hand). This replaces the weekly dashboard check of ED-79 question 5.
  8. **Storage of a plan below what is stored** (a downgrade, a lapse). Recommendation: nothing is deleted; only new
     uploads are refused until files are deleted or the plan is raised (built). **Answered by the founder on
     2026-12-10** (see "Storage over the plan" above): keep the files and refuse new uploads, send reminders now (built),
     and after 12 months continuously over the limit, with warnings at 30 and 7 days, remove the oldest files down to
     the limit after offering a full data export (decided; **not built**, M6-TOPS-05; the Terms of Service must say so).
- **Milestone.** M6 (unreleased, in 0.6.6).

## ED-82. The support console: the customer grants, the operator looks in through a separate support session, everything audited, no standing access

- **Context** (M6-TOPS-04, backlog "Time-boxed, tenant-approved, fully audited impersonation; staff access protected by
  SSO + MFA; no standing production access"; the founder: "a support console: with the customer's permission, our
  staff can look in to help", built to our recommendation). Until now an operator (ED-58) saw counts only and had no
  way into an organisation's data at all; helping a customer meant screenshots, a call, or asking for their password
  (never acceptable). The rule of ED-58 stays: **without the customer's permission there is still no way in**.
- **Decision** (unreleased, in 0.6.6).
  - **The customer grants first.** An organisation-wide Administrator (`organisation:manage`; never a location
    administrator, never a support session) opens **Settings > Support access** and grants support access: a
    **duration** (`1h`, `24h` (default) or `7d`), a **level** (`read_only` by default; `allow_changes` only when chosen,
    with a warning) and an optional note or ticket reference (up to 500 characters). One grant at a time: a new grant
    **replaces** the one in force (its sessions end, `grant_replaced`). The Administrator **revokes** it at any time
    (`DELETE /v1/settings/support-access`; every session ends at once, `grant_revoked`); it **expires** by itself. The
    page lists the grant in force, the latest grants (20) and the latest support sessions (50: who from our side, when,
    why, until when, how it ended), each with its **activity** (`GET .../sessions/{id}/activity`: every audit entry the
    session made). Contract: `GET`/`POST`/`DELETE /v1/settings/support-access`,
    `GET /v1/settings/support-access/sessions/{id}/activity`.
  - **Where it is stored** (migration 0620, expand-only). Two halves, as for every credential since ED-61:
    - tenant tables `app.support_grant` (level, duration, note, `granted_by`, `granted_at`, `expires_at`, `ended_at`,
      `end_reason` `revoked` / `replaced` / `expired`, `ended_by`) and `app.support_session` (the grant, the operator's
      name, level, reason, start, end, `end_reason` `ended` / `grant_revoked` / `grant_replaced` / `expired` /
      `operator_signed_out`), FORCE RLS and the standard policy like every tenant table (so the catalogue probe and the
      route-replay harness cover them); written by the runtime role (the Administrator's own requests, and the system for
      an operator's steps: ED-58's "fixed operations, never queries shaped by operator input"). Not in the full data
      export (`NOT_EXPORTED`, with reasons: the audit log has the same facts);
    - control-plane tables `identity.support_grant_lookup` (the tenant grant's id, organisation, level, note,
      `granted_by`, times, `revoked_at`: what the operator console and the authentication read) and
      `identity.support_session_lookup` (the SHA-256 of the session cookie, the operator's id, name and email, level,
      reason, start, end, last seen, ended), named `*_lookup` like `api_key_lookup`;
    - grants (the role audit checks them both ways): `app_identity` grant lookup SELECT, INSERT, UPDATE and session
      lookup SELECT, UPDATE; `app_operator` grant lookup SELECT and session lookup SELECT, INSERT, UPDATE; `app_retention`
      SELECT, DELETE on both (the organisation purge deletes them); `app_user` nothing in schema `identity`, so a SQL
      injection in a tenant query can neither read a support token's hash nor forge a grant. `app_operator` still has
      nothing in schema `app`.
  - **The operator starts a session.** The console shows "Support access granted until ..." (level and note) on an
    organisation with a grant in force (`GET /v1/operator/support-grants`). **Start support session**
    (`POST /v1/operator/organisations/{id}/support-sessions`) asks for the operator's **authenticator code again** (a
    wrong or replayed code is `422 mfa-invalid-code`, recorded as a failed `operator.support.session_started` and counted:
    over `LOGIN_MAX_FAILURES_PER_ACCOUNT` failures in `AUTH_THROTTLE_WINDOW_MINUTES` it is `429`) and a **reason**
    (1-500 characters, required). No grant in force is `403 support-access-not-granted`; an organisation that is not
    active is `409`. The session lasts `SUPPORT_SESSION_MINUTES` (new setting, default 60, 5-240) and **never past the
    grant**; there is no idle timeout. The answer sets the **support cookie** `__Host-at_support` (`at_support` with
    `SESSION_COOKIE_SECURE=false`): HttpOnly, Secure, `SameSite=Strict`, `Max-Age` up to the session's end, an opaque
    256-bit token stored as SHA-256 only. The console then loads the customer's web app (`location.assign('/')`).
    `GET /v1/operator/support-sessions` lists the latest sessions; `POST /v1/operator/support-sessions/{id}/end` ends
    one and clears the cookie of that browser.
  - **A separate principal, never the customer's login.** A request carrying the support cookie is authenticated as
    `auth.method: support` (`actor_type: support`; principal id = the support session's id, so the idempotency scope
    and `app.actor_id` are the session's). It **acts for the Administrator who granted access**, as an API key acts for
    its owner (ED-75): that Administrator's role grants are the ceiling (it never sees more than an Administrator: no
    secret an Administrator cannot see), cut down by a fixed scope list (the permission catalogue minus the deny-list)
    through the same `keyScopes` intersection as API keys. Columns that name a person (created by, requested by, started
    by) name that Administrator; the audit log and the asset history name the operator, marked support ("<operator>
    (support)", from `app.support_session`). If that Administrator is archived or disabled or no longer holds
    `organisation:manage` organisation-wide, the grant stops working (`401 support-session-ended`). The support cookie
    **wins over a tenant session cookie** in the same browser; a bearer credential (API key, phone token) is never a
    support credential. Mutations need the session's own CSRF token (its own derivation from the token), returned by
    `GET /v1/auth/me`, which also answers `support` (session, operator, organisation, level, reason, end) and, for
    `user`, the operator ("<name> (support)", the operator's email). Each request checks the session, the grant (not
    revoked, not expired), the organisation (active) and the Administrator; anything else is
    `401 support-session-ended`, whose answer also clears the support cookie.
  - **What a support session may do.** In the guard, after the credential: CSRF, then **read-only** (a `read_only`
    session is refused every POST, PUT, PATCH and DELETE with `403 support-read-only`, also the few POSTs that only
    check, such as the receipt check; only `POST /v1/auth/logout` passes, it ends the session), then the **deny-list**
    (`403 support-not-allowed`, at every level, `allow_changes` included), then the rate limit and the permission as
    for anyone. The deny-list: the permissions `apikey:manage`, `audit:read`, `export:run`, `integration:manage`,
    `license:reveal`, `notification:manage` (since ED-108), `organisation:manage`, `user:manage`, `webhook:manage`
    (API keys, the audit log screen, list
    exports and the full data export, Snipe-IT connections, licence keys, plan and billing, the organisation's settings
    and support access itself, users, roles, MFA resets and account deletions, webhooks, Slack and Teams channels with
    the notification rules and deliveries), and **every self-service
    route** (password, two-factor, sessions, notifications and their preferences, saved views, switch or create an
    organisation, delete my account). Besides the permission routes a support session reaches `GET /v1/auth/me`,
    `POST /v1/auth/logout` and `GET /v1/plan`. `user:read` and `role:read` stay (support can see who holds which role).
    The phone app has **no support mode**: support is web only.
  - **The session ends** with **End session** in the banner (`POST /v1/auth/logout`), **End** in the operator console,
    the Administrator's revocation (every session at once), a new grant replacing the old one, the grant's or the
    session's end, the operator signing out of the console (their sessions end, `operator_signed_out`) and the CLI's
    `operator:disable` (their sessions end). The end time is checked on every request, whatever the scheduler does.
  - **Commit order** (ED-61, no transaction spans two pools): a **grant** writes the tenant rows and the audit entry
    first, then, last inside the tenant transaction, one sign-in transaction that revokes a replaced grant's lookup and
    its sessions and inserts the new lookup row (the row that grants access is written last); a **revocation** commits
    the sign-in side first (lookup revoked, sessions ended), then the tenant rows and the audit entry; a **start**
    writes the session lookup on the operator pool, then the tenant half re-checks the tenant grant (in force, the same
    id), writes the mirror `app.support_session`, the audit entry and the notification event, and ends the lookup row if
    it fails; then the operator audit, then the cookie. A failure between the halves never leaves access without its
    tenant side committed, except a tenant COMMIT failing after its sign-in transaction (one round trip, accepted as in
    ED-61).
  - **Audit.** In the organisation's audit log: `support.access.granted` (level, duration, note, the replaced grant),
    `support.access.revoked`, `support.access.expired`, `support.session.started` (as the operator, marked support),
    `support.session.ended` (with `end_reason`), `support.session.expired`, and **`support.request` for every request of a
    support session, reads included** (method, the path with ids and without the query, the status, the problem code of
    a refusal); changes made in an `allow_changes` session carry `actor_type: support` with the session's id in
    `actor_ref` (the audit log's and the asset history's CHECK on `actor_type` widened with `support` in 0620). In the
    operator audit log: `operator.support.session_started` (also a failed start: no grant, a wrong code),
    `operator.support.session_ended`, `operator.support.request` (every request: method, path, status). The
    Administrators are notified when a session starts: notification type `support.session_started` (holders of
    `organisation:manage`, in the app and by email at once). The expiry of grants and sessions is recorded by a
    per-organisation worker job `support.expiry` every 5 minutes (`end_reason: expired`, an audit entry each).
  - **No standing access, staff sign-in.** There is still no route by which an operator reads an organisation without a
    grant in force (isolation suite); grants and sessions are time-boxed; the console's own data stays counts only. SSO
    for our staff is **not available yet** (no SSO vendor chosen): every operator sign-in needs a TOTP code (ED-58) and
    every support session asks for one again.
  - **Contract.** Block `[M6-TOPS-04]`: 8 operations (342 in all with ED-81), schemas `SupportGrant`, `SupportGrantCreate`,
    `SupportSessionSummary`, `SupportAccess`, `SupportActivity`(`List`), `SupportPrincipal`, `OperatorSupportGrant`(`List`),
    `OperatorSupportSessionStart`, `OperatorSupportSession`(`List`); `Me.support` and `auth.method: support`;
    `actor_type: support` in `AuditEntry`, `HistoryEvent` and the audit log filter; the security scheme `supportSession`;
    problem codes `support-read-only` (403), `support-not-allowed` (403), `support-session-ended` (401) and
    `support-access-not-granted` (403), each with its fix (76 codes).
  - **Web.** Settings > **Support access** (grant form, the grant in force with Revoke, earlier grants, sessions and their
    activity); the operator console's **Support access** column with **Start support session** (reason and code) and a
    **Support sessions** list with End; in the customer's app a permanent **support banner** in the top bar ("Support
    session for <organisation> by <operator> — read-only — ends at ...", the reason, **End session**); "The support
    session ended" page (back to the console, never the tenant sign-in); the personal features hidden in support mode
    (notifications, saved views, Security, switch or create an organisation); a **Support** badge and filter in the
    audit log.
- **Founder questions** (each with a recommendation; built as recommended):
  1. **Default duration.** Recommendation: 24 hours (1 hour and 7 days on offer); long enough for a ticket that crosses
     a working day, short enough to lapse unnoticed without harm.
  2. **Level.** Recommendation: read-only by default; "Allow changes" as an explicit choice with a warning, never the
     default.
  3. **Reason at the start.** Recommendation: required (a ticket reference or a sentence), shown to the customer and in
     both audit logs.
  4. **Tell the customer.** Recommendation: yes, the Administrators get a notification and an email when a session
     starts.
  5. **Session length.** Recommendation: at most 1 hour per session (`SUPPORT_SESSION_MINUTES`), never past the grant;
     start another for longer work.
  6. **Impersonation or a separate principal.** Recommendation: a separate principal (`actor_type: support`, acting
     for the Administrator who granted access) rather than signing in as one of the customer's logins: the customer
     always sees that it was support, the person's own sessions and settings are untouched, and the ceiling is the
     granting Administrator.
  7. **The deny-list.** Recommendation: the list above, at every level including "allow changes": nothing that touches
     credentials, keys, secrets, money, users and roles, exports or support access itself.
  8. **The audit log screen.** Recommendation: denied to support (it holds IP addresses and personal data); the asset
     history stays visible, which answers most "what happened to this asset" questions.
  9. **One grant or several.** Recommendation: one at a time; a new grant replaces the old one.
  10. **SSO for staff.** Recommendation: not now (no vendor); TOTP at every operator sign-in and again at every session
      start; SSO through a staff identity provider when one is chosen (Later).
  11. **The phone app.** Recommendation: no support mode; support is web only.
- **Rationale.** The customer's consent is a row only the customer can write, and every way in checks it on every
  request, so "no standing access" holds by construction, not by policy. A separate principal keeps the customer's
  logins untouched and makes every action attributable to a named member of our staff; acting for the granting
  Administrator reuses the API key's ceiling (ED-75) instead of a second permission model. The deny-list is fixed in
  code so no grant, however wide, reaches credentials, money or the grant itself. Writing every request to both audit
  logs costs one small row per request and answers the question a customer will ask ("what did you look at?").
- **Consequences.** Migration 0620 (four tables, grants, the two widened CHECKs; the role audit, the purge's table
  list, the data export classification and the isolation harnesses know them). Setting `SUPPORT_SESSION_MINUTES` (60).
  Job `support.expiry` (every 5 minutes per organisation, worker). Notification type `support.session_started`.
  Contract block `[M6-TOPS-04]` (8 operations, 342 in all with ED-81; 4 problem codes). Threat model T-SUP-1 to T-SUP-10; security
  review section 6a. Runbook [operator-console.md](operator-console.md) section 9; user guide 24. Tests: AUDIT B.83.
- **Later.** SSO (OIDC or SAML) for our staff through a staff identity provider once a vendor is chosen, with the TOTP
  step kept at session start; per-session allow-lists (for example one module or one record) if customers ask for a
  narrower grant; a "Request support" button for the customer that opens a ticket and proposes a grant.
- **Milestone.** M6 (unreleased, in 0.6.6).

- **Amended 2026-12-11, in 0.6.8.** Unchanged by the operator console's Support requests page (ED-58 amendment of
  2026-12-11, ED-83): reading a Contact support message never starts a support session and never reads the
  organisation's data; the page links to the organisation's row, from which a session starts as before.

## ED-83. Help and support: Contact support from the app, stored in the organisation, mailed through the outbox, one support address

- **Context** (founder decision 2026-12-11: customers need a way to reach the Asset Tracker team from inside the app,
  which also leads into the Support access flow). Until now the only contact was the placeholder address on the public
  "Delete your account" page; a customer with a question had no way to us from the app, and support access (ED-82)
  could only be granted, never explained where a customer would look for help.
- **Decision** (unreleased, in 0.6.7).
  - **Where.** Web: **Help and support** in the user menu (next to Security and Notification settings; also in the
    command palette), the page `/help`. Phone: a **Help and support** row on the Me tab opening its own screen. The web
    menu item is not offered in a support session (ED-82), and the route refuses one.
  - **What the page shows.** A short intro; **Contact support** (below); **Email us** with the support address (a
    `mailto:` link); **If we need to look into your data** (support may ask an Administrator to grant support access in
    Settings > Support access; an Administrator gets the link to that page, anybody else reads "ask your
    Administrator"; support looks in through the web app only); **Guides** by title (the user guides of docs/guides are
    not served by the app or any site yet: the titles only, with "ask us and we send the one you need"; STATUS tracks
    publishing them).
  - **Contact support.** A subject (Question, Something is not working, Billing, Other; Question by default) and a
    message (required, 10-5000 characters after trimming); "You may reply to" shows the signed-in person's email,
    read-only. Sent with `POST /v1/support/requests` (operationId `createSupportRequest`, tag Support): **self-service**
    (a browser session or the phone app; never an API key, never a support session: `403`), an optional
    `Idempotency-Key` like every create, `422 validation` with a pointer, and at most `SUPPORT_REQUESTS_PER_HOUR` (new
    setting, default 5) messages per person in the last hour (`429 too-many-requests` with `Retry-After`; counted from
    the stored rows under a per-person advisory lock, so two tabs cannot both pass). The answer: the id, the
    **reference** (`SR-` and eight Crockford base-32 characters of the id's random bits), the category, `reply_to` and
    the time; the page shows "We received your message SR-...; we reply by email" and a toast.
  - **Stored in the organisation.** Migration **0660** (expand-only): tenant table `app.support_request` (`user_id`,
    `reference` unique per organisation, `category`, `message`, `app_version`, `user_agent`), made by
    `app.create_tenant_table` (FORCE RLS, the standard policy, `app_user` SELECT and INSERT only: a message is never
    changed by the app). It is the organisation's own record: exported with the full data export (`support_requests`),
    erased with the organisation, covered by the catalogue probe and the route-replay harnesses.
  - **Audit and outbox.** In the same transaction: the audit entry `support.request.created` (the reference, the
    category, the length of the message and the app version; never the text) and the outbox event
    `support_request.created` (ids only; not a webhook event). The relay's subscriber then sends two emails through the
    mail port (stored encrypted, sent by the `mail.send` job, so they exist if and only if the message was stored, and a
    redelivered event never mails twice):
    - to the **support address** (`SUPPORT_EMAIL`): the reference and category in the subject, the organisation (name,
      slug, id), the person (name, email, roles), the plan (name, payment, lapsed or in grace), the app version, the
      server version, the user agent, the time and the message as written; never a session, token, key or IP address;
    - to the **person**: "We received your message SR-...; we reply by email", with a copy of the message.
  - **One support address.** `SUPPORT_EMAIL` in `packages/schemas/src/support.ts` (`support@assettrack.com`, a
    placeholder until the domain is decided) is the one place it is written: the web's Help and support page and the
    public "Delete your account" page (the address moved out of its i18n catalogue), the phone app's screen, and the
    default of the API's `SUPPORT_EMAIL` setting (where messages go; set it only if the receiving mailbox differs). The
    shared schema `supportRequestCreateSchema` (categories, 10-5000) is used by the API, the web and the phone alike.
- **Founder questions** (each answered by our recommendation; built as recommended):
  1. **Help desk or a mailbox.** Recommendation: a shared mailbox first (the emails carry the reference in the subject,
     so replies thread); move to a help desk (Zoho Desk or Freshdesk, both take mail in) when the volume needs
     assignment and response times. FOUNDER-TODO.
  2. **The address.** Recommendation: `support@<the product domain>` once the domain is decided; until then the
     placeholder, changed in one file.
  3. **Who may write.** Recommendation: every signed-in person of an organisation, every role; not an API key (a script
     should not open tickets) and not a support session (our own staff).
  4. **Subjects.** Recommendation: four (Question, Something is not working, Billing, Other); the team triages from
     the subject line.
  5. **Limit.** Recommendation: 5 messages per person per hour; enough for a real conversation, too few for a flood.
  6. **What the email to support contains.** Recommendation: everything needed to answer without asking back (the
     organisation, the person and their roles, the plan, app and server versions, the user agent) and nothing secret.
  7. **A confirmation to the person.** Recommendation: yes, with the reference, so they can quote it and know it
     arrived.
  8. **Keep the messages.** Recommendation: yes, in the organisation (its own data: exported with it, erased with it);
     no screen lists them yet.
  9. **Operator console list.** Recommendation: not now; the mailbox is the list. A read-only "Support requests" list in
     the operator console is a follow-up (Later).
  10. **Guides.** Recommendation: titles on the page now; link them once they are published (a docs site or pages of
      the web app).
- **Rationale.** Storing the message before mailing it, and mailing through the outbox, means a message is never lost
  to an SMTP hiccup and never mailed twice; it also leaves the organisation a record of what its people asked. Making
  the route self-service reuses the existing rule (a person only, never a key or support) instead of a new permission.
  One constant for the address removes the copies that would otherwise drift.
- **Consequences.** Migration 0660. Settings `SUPPORT_EMAIL`, `SUPPORT_REQUESTS_PER_HOUR`. Mail templates
  `support.request`, `support.request-received`. Contract block `[M6-TOPS-06]` (1 operation, 343 in all; tag Support;
  schemas `SupportRequestCreate`, `SupportRequest`). Web `/help`; phone Help and support. User guide 25. Tests: AUDIT
  B.85.
- **Later.** The operator console's read-only "Support requests" list; publishing the guides and linking them; a
  "Request support access" step that proposes a grant from a message (ED-82 Later); a screenshot attached to a message.
- **Milestone.** M6 (unreleased, in 0.6.7).
- **Amended 2026-12-11 (founder), in 0.6.8: the follow-ups** (AUDIT B.89).
  - **Guides linked.** The public website (apps/site) renders every customer guide at `/help/<slug>/` (guide 10, the
    Expo Go test guide, excluded). The web's Help page now lists **every** customer guide (24) by its title, each a link
    to `${NEXT_PUBLIC_SITE_URL}/help/<slug>/` opening in a new tab (an icon, and "(opens in a new tab)" for screen
    readers), and "All guides on the website" to `/help/`. `NEXT_PUBLIC_SITE_URL` is a new build-time setting of the
    web app (default `http://localhost:3005`, the local site; the compose web profile passes it; set it for the
    production export). The list is `GUIDES` of `@assettracker/schemas` (slug and title), kept by hand: its unit test
    fails when a guide file in docs/guides has no entry, an entry has no file, or a title differs from the guide's
    heading. The phone app's Help and support has a **Guides** row opening `${site}/help/` in the browser (`CLOUD_SITE_URL`
    beside `CLOUD_API_URL` in its config; `EXPO_PUBLIC_SITE_URL` in development). The site's Contact page ("Open Help and
    support in the app") and Help page link `${appUrl}/help` (`appLinks.help`); a visitor who is not signed in signs in
    first and comes back (the app's `?next=`).
  - **The operator console's Support requests** (question 9 above, done): ED-58 amendment of 2026-12-11. Migration
    **0700**, `identity.support_request_lookup`, written by the api with each message; the console reads only it.
  - **Fixed: the worker mailed nothing.** The relay's subscriber read the organisation's slug on the sign-in pool, which
    only the api role has: in the worker every `support_request.created` failed and was retried until dead-lettered.
    It now reads `identity.tenant_directory` in the relay's own tenant transaction (the runtime role may SELECT it,
    ED-61), and the e2e suite runs the subscriber without a sign-in pool.
- **Amended 2026-12-11 (founder), in 0.6.9: an erased person's messages lose their content** (AUDIT B.90).
  - **Decision.** When a person is erased (ED-62 `person:erase`, and the erasure 7 days after "Delete my account",
    ED-80, which runs the same code), each of their Contact support messages in `app.support_request` keeps its row:
    the reference, the category (subject), the app version, the time, the organisation and `user_id`, which points at
    the erased login (now "Erased person") as custody and history do. The `message` becomes the fixed marker
    **`[Message erased]`** (the column is NOT NULL with a 10-5000 check; the marker fits, so the change is
    expand-only) and the `user_agent` is emptied. The operator console's copies (`identity.support_request_lookup`)
    are still deleted (0700). The update runs only on rows not yet cleared, so a second run changes nothing.
  - **Why keep the row.** The per-person hourly limit, the organisation's history of what it asked and the audit
    entry (`support.request.created`, which holds the length of the message, never its text) stay whole; the text,
    which can name anyone or anything, is what identifies the person.
  - **Grants.** Migration **0720**: `app_retention` may UPDATE exactly `message` and `user_agent` of
    `app.support_request` (column grant, like the person and the login in 0241); the tenant policy scopes it; the role
    audit (`RETENTION_COLUMNS`) checks the set. The operator audit row `operator.person.erased` counts the cleared
    rows (`detail.cleared`, `{"app.support_request": n}`), never their text.
  - **Export.** The full data export (`support_requests`) shows the marker and an empty user agent for the erased
    person; nothing else changes. Mails already sent to the support mailbox are outside the database (they follow the
    mailbox's own retention).

## ED-84. Time zones: the organisation's day, mails at 08:00 local, a person's own zone for showing times

- **Context** (founder decision 2026-12-11, the recommendation approved). Until 0.6.8 the tenant day was UTC (ED-21):
  for customers in India (UTC+05:30) a loan became overdue and "due today" moved at 05:30 local time, the daily
  reminder and digest mails went out at a UTC hour, report days ended at 05:30, and `user_account.timezone` existed
  with no screen and no effect.
- **Decision** (unreleased, in 0.6.9; backlog M6-TOPS-07; AUDIT B.91).
  - **The organisation's time zone.** `app.tenant.time_zone`, an IANA name, migration **0740** (expand-only: a column
    with the constant default `Asia/Kolkata`, so every existing organisation starts on India time). Shown and changed by
    Administrators in **Settings > Organisation** (a searchable list, each entry like "(UTC+05:30) Asia/Kolkata") and in
    the first step of the set-up guide; `GET`/`PUT /v1/settings/organisation` carry `time_zone` (optional in the `PUT`:
    left out = unchanged, so a client from before keeps working); a change is audited as `tenant.updated` with the
    other organisation settings and applies at once. A **new organisation** (public sign-up, Create an organisation in
    the app, the operator's Create organisation) takes the creating browser's zone
    (`Intl.DateTimeFormat().resolvedOptions().timeZone`, sent as `time_zone`) when it is one of the list, else
    `Asia/Kolkata`; a creation is never refused for its zone.
  - **One list of zones.** `TIME_ZONES` in `@assettracker/schemas` (`packages/schemas/src/time-zones.ts`), shared by
    the API, the web and the phone: the zones of the ICU data of Node 24 under their **current** IANA names (ICU still
    says `Asia/Calcutta`, `Europe/Kiev`: 18 such names are mapped) plus `UTC`, 419 names. A fixed list, because the
    phone's JavaScript engine (Hermes) has no `Intl.supportedValuesOf`, and so all three accept exactly the same names.
    Older names and another letter case are accepted and stored under the current name (`normaliseTimeZone`); anything
    else is `422` at `/time_zone` (`/timezone` for a person). An API e2e test checks that Postgres (`pg_timezone_names`)
    knows every name of the list, so `at time zone` can never fail on a stored zone.
  - **The tenant day follows the zone.** In SQL, `app.tenant_today()` and `app.tenant_time_zone()` (migration 0740)
    read the organisation of the transaction (`app.tenant_id`) through the tenant row's RLS policy; queries use them as
    sub-selects (`TENANT_TODAY` = `(select app.tenant_today())`, evaluated once per statement, never per row) where they
    used `(now() at time zone 'UTC')::date`. Outside a tenant transaction both are null (fail closed). In TypeScript,
    `tenantTimeZone(tx)` / `tenantToday(tx)` (`apps/api/src/tenancy/tenant-clock.ts`). Changed: overdue and due today of
    custody, loans and the loaner dashboard counts, the asset list's `overdue` filter and the Home counts and trend,
    the "must not be in the past" checks of due dates (still one day of slack, now against the organisation's day; the
    message names the day and the zone), the loan due date defaults and the longest loan, licence `expired` and the
    expiring filters, stocktake rows' overdue, the disposal date default, the standard reports and the dashboard
    widgets, the depreciation view (`app.v_asset_depreciation` re-created with the same columns), the report filters
    "from/to day" on timestamps (`dayStartSql`: the instant the organisation's day begins), the Reports overview (its
    days, weeks and months and its point-in-time moments), the audit retention notice's dates, the storage reminder's
    "since" date and the erase date of a deleted account in the notification to the Administrators.
  - **Dates without a time are calendar days.** `expected_return`, `warranty_end`, `purchase_date`, `expiration_date`
    and the like are the organisation's calendar days, stored as `date` and never shifted by any zone (the clients
    show them as they are). Stored instants stay `timestamptz` (UTC); only how they are read as days and hours
    changes.
  - **Daily mails at about 08:00 local.** The four per-tenant jobs that send reminders or notices,
    `loan.alerts`, `expiry.alerts`, `notification.digest` and `plan.limits-check` (storage reminders, audit retention
    notices), are now produced **every hour** for every active organisation (was every 24 hours, UTC-aligned). The
    registered handler is wrapped by `dailyAtLocalHour` (`apps/api/src/jobs/daily.ts`): `claimDailyRun` reads the
    organisation's zone; before 08:00 there it returns at once; from 08:00 on it inserts the row
    (organisation, job, local date) into the new tenant table `app.daily_job_run` (unique; RLS; `app_user` SELECT and
    INSERT) **in the job's own transaction**, and only the run whose insert won does the work. So each organisation
    gets each daily job once per local day at the first hourly run at or after 08:00 there; a run missed (downtime) is
    caught up later the same local day; a failed run rolls its ledger row back and is retried at the next hour; a
    retry, a second scheduler or a duplicate enqueue cannot send twice. The jobs' own ledgers (`app.loan_alert`,
    `app.expiry_alert`, the digest's `email_state`) stay as they were. `contract-check` and `unfinished-signups`
    (operator-facing, global) and the sweeps are unchanged.
  - **A person's own zone.** `user_account.timezone` (null = the organisation's) is set by the person on **Account >
    Security** ("Time zone": "Same as the organisation (Asia/Kolkata)" or a zone) and on the phone's **Me** tab, with
    the new self-service `PATCH /v1/auth/me` (`updateMe`; a browser session or the phone app only, `403` for an API
    key or a support session; audited as `user.updated`; answers the new `Me`). Administrators still set it with
    `POST`/`PATCH /v1/users` (now validated: `422` where any text was taken before). `GET /v1/auth/me` returns
    `tenant.time_zone` and `effective_time_zone` (the person's own, else the organisation's; the organisation's in a
    support session), both required.
  - **Clients.** The web formats every time (`formatDateTime`) in the session's `effective_time_zone`, not the
    browser's, and computes "today" (overdue badges, default and minimum dates, report periods) as the organisation's
    day; the phone app does the same. The operator console has no organisation and keeps the browser's zone.
  - **Mails.** Times in a mail are written in the **recipient's** effective zone, with the zone named
    (`mailTime`: "11 Dec 2026, 23:30 (Asia/Kolkata)"): the invitation's expiry, the MFA-enabled time, the
    account-deletion confirmation's expiry; the erase date of "your account will be erased" is the recipient's day.
    Calendar days in notifications (due dates, expiry dates) are shown as they are.
  - **Reports and exports.** `ReportOverview.time_zone` is the organisation's zone. It was an enum of the one value
    `UTC`; it is now a string holding an IANA name: a widening that a client reading it does not notice, and an
    additive change under the [deprecation policy](../developers/deprecation-policy.md) (no deprecation period);
    listed in the API changelog. CSV exports (lists, reports, the audit log, stocktake items) write instants as ISO 8601
    local times with the organisation's offset (`2026-12-11T23:30:00.000+05:30`, the same instant as the former
    `...18:00:00.000Z`); XLSX exports write the organisation's wall clock (an Excel date-time has no zone); the file
    name's date is the organisation's day. The full data export (ED-63) keeps the raw UTC instants of the tables.
- **Founder questions** (each answered by our recommendation; built as recommended):
  1. **The default zone of existing organisations.** Recommendation: `Asia/Kolkata` (the first customers are in India);
     an Administrator changes it in one place.
  2. **The zone of a new organisation.** Recommendation: the creating browser's, else `Asia/Kolkata`; never ask during
     sign-up (one field less), show it in the set-up guide's first step.
  3. **The hour of the daily mails.** Recommendation: 08:00 in the organisation's zone, fixed (not a setting): early
     enough to act on the same day, never at night. A setting can come when someone asks.
  4. **Daylight saving.** Recommendation: a day starts at local midnight (on a day without one, the first instant
     after the gap); the 08:00 run is the first hourly run at or after 08:00 local, so a DST change moves nothing.
  5. **Changing the zone.** Recommendation: at once, no confirmation: the ledger is per local date, so on the day of a
     change an organisation gets at most one extra run (when the new zone's date is already the next day), never a
     lost day; stored times never change.
  6. **A person's own zone.** Recommendation: for showing times only (the apps and their own mails); "today", overdue
     and the mail hour stay the organisation's, so everybody in an organisation sees the same overdue list.
  7. **The operator console.** Recommendation: the operator's browser zone (operators look at many organisations);
     the support-request mails to the support team keep UTC (`sentAt`).
  8. **Billing.** Recommendation: contract and grace dates stay calendar dates as recorded (they are agreed dates, not
     instants); the billing jobs stay global.
  9. **Exports.** Recommendation: CSV with the offset (exact and readable), XLSX in local wall clock, the full data
     export raw UTC (it is for machines and migration).
- **Rationale.** One zone per organisation keeps "overdue" one fact for everybody in it, while a person's own zone
  only changes how instants are displayed. Reading the zone in SQL through the RLS-protected tenant row means no
  caller has to pass it and no query can use another organisation's zone. The hourly producer with a per-local-date
  ledger needs no per-zone scheduling and survives restarts, replicas and retries the same way the alert ledgers do.
- **Consequences.** Migration 0740 (column, two functions, `app.daily_job_run`, the depreciation view). Scheduler:
  four producers hourly; the cost is up to 24 jobs per organisation and daily queue per day, 23 of them a single
  lookup and return (an optimisation, when the number of organisations needs it: the scheduler enqueues only the
  organisations whose local hour is 8 or later and whose day has no ledger row). Contract: `PATCH /v1/auth/me`
  (345 operations with the operator Support requests list), `MeUpdate`, `Me.effective_time_zone`,
  `Me.tenant.time_zone`, `OrganisationSettings(.Update).time_zone`, `time_zone` on the sign-up, new-organisation and
  operator create bodies, `ReportOverview.time_zone` a string. ED-21 amended. User guides 4, 7, 12, 14, 16.
- **Later.** A configurable mail hour; per-location zones (an organisation spread over zones); the scheduler
  filtering organisations by zone.
- **Milestone.** M6 (unreleased, in 0.6.9).

## ED-85. Several payment providers that only receive payments: operator-managed providers and routing, our own subscriptions, renewals on a saved payment method (RBI e-mandates), GST invoices and credit notes

- **Context** (M6-BILL-01/03/05; founder decision 2026-12-14, plan decision 36, amending decision 33; unreleased, in
  0.7.0, AUDIT B.93). ED-79 let **Razorpay Subscriptions** do the billing: plans and prices lived in Razorpay, Razorpay
  charged the renewals, made the invoices and retried. The founder decided on 2026-12-14: (1) several providers
  (Razorpay now; Stripe, Cashfree and PayU in phase 2), (2) the **operator** manages them in the console, (3) the
  operator sets **routing rules** (the customer sees one checkout), (4) providers **only receive payments**: plans,
  prices, subscriptions, renewals, the grace and dunning are ours, (5) renewals are **charged by us on a saved payment
  method** within India's e-mandate rules, (6) **our own GST invoices**, (7) refunds go through the provider that took
  the payment, (8) the test-mode Razorpay subscriptions are simply cancelled (no live customer exists).
- **Decision.**
  - **The adapter** (`apps/api/src/billing/adapters/adapter.ts`, `PaymentProviderAdapter`): `createCheckout` (a payment
    the customer makes in the browser, with the terms of a mandate for the renewals), `verifyCheckout` (the browser's
    answer, checked against OUR order and amount; the payment fetched from the provider), `chargeMandate` (a renewal),
    `fetchPayment`, `parseWebhook` (signature over the raw body first, then a neutral fact: payment, mandate, refund),
    `refund`, `cancelMandate`, `testConnection`, `autoDebitLimit(currency)`. Built: **Razorpay** (recurring payments) and
    the **fake** provider (development, tests, the mock; takes no money; refused in production). Phase 2 stubs with
    their TODOs: `adapters/phase2.ts` (Stripe SetupIntent/off-session PaymentIntents, Cashfree, PayU standing
    instructions) and their credential fields.
  - **Razorpay through recurring payments, no Subscriptions or Plans** ([razorpay.md](razorpay.md)): the first payment
    is the authorisation transaction: a Razorpay customer (`POST /v1/customers`, with the payer's mobile number), an
    order with a `token` object (`max_amount` = the renewal amount, `expire_at` 10 years, `frequency` monthly or
    yearly, `payment_capture: true`), Razorpay Checkout with `order_id`, `customer_id`, `recurring`. The handler's
    `razorpay_signature` is HMAC-SHA256 of `order_id|payment_id` under the key secret, compared with OUR order id;
    the payment is fetched (captured or authorised, our order, our amount) and its `token_id` is the mandate. A
    renewal is an order plus `POST /v1/payments/create/recurring` on the token; Razorpay sends the pre-debit
    notification and debits after it; the result comes by the `payment.captured` / `payment.failed` webhook or by our
    polling of the order. Found by the live check against test mode: **a card mandate needs the customer's contact
    number** ("The contact field is required for recurring links"): the billing details and the checkouts take a
    mobile number (migration 0790); without one the order is limited to UPI AutoPay.
  - **Providers in the operator console** (`identity.payment_provider`, migration 0780): kind, label, mode (from the
    key id: `rzp_test_` / `rzp_live_`), status, the public key id, the secrets as EnvelopeSecretBox ciphertext (context
    `payment-provider:<id>`), only their last 4 characters kept in clear, settings (Razorpay: restrict the first
    payment to card or UPI), the last connection test. **No provider key in the environment any more**: the api reads
    providers from the database only; `RAZORPAY_KEY_ID` / `_SECRET` / `_WEBHOOK_SECRET` remain for development only
    (`cli billing:provider-import-env` copies them into a disabled console provider; the live check reads them).
    `PAYMENT_PROVIDER` is a switch: `none` (no online checkout), `fake` or unset outside production (the built-in
    fake provider when no console provider routes), `razorpay` (0.6.x: now the same as unset in production).
    Operations: list, add (DISABLED; asks the operator's **authenticator code again**, as a support session does,
    ED-82; wrong codes count like failed sign-ins), get, change (label, settings; new keys need the code again and
    clear the last test), test (a harmless authenticated read), enable (only after a passing test), disable, remove.
    **Remove** only when no subscription, mandate or pending payment uses it (`409 provider-in-use` with the counts),
    otherwise disable. **Disable**: no new checkout; subscriptions on it keep renewing on their mandates (founder
    question 1). Every change is in the operator audit log (`operator.billing.provider_*`,
    `operator.billing.routing_updated`; the last 4 characters only). Each provider has its own webhook URL
    `/v1/billing/webhooks/{providerId}` (shown with a copy button; `API_PUBLIC_URL`, else `WEB_BASE_URL`).
  - **Routing** (`identity.payment_route`): an ordered list; a new checkout goes through the first ENABLED provider
    whose currency and country match (`null` = any); no rule at all = the oldest enabled provider. The customer's
    country is its billing details', else `BILLING_DEFAULT_COUNTRY` (IN, the cell's). Existing subscriptions are
    always charged by their own provider.
  - **Prices are ours** (`apps/api/src/billing/catalogue.ts`, plan decision 34, before GST, minor units): Starter INR
    3,499 / 34,990, Pro INR 10,999 / 1,09,990. A currency without prices (USD today) cannot be bought. Editable in code
    (founder question 2), not yet by the operator.
  - **Our subscription** (`identity.plan_subscription`, reference `sub_` + 32 hex digits): plan, interval, currency,
    price, provider, mandate, status `incomplete` / `active` / `pending_approval` / `past_due` / `grace` /
    `cancelled` / `lapsed` / `replaced` / `abandoned`, the current period, `next_charge_at`, attempts, grace end. The
    plan row (`identity.tenant_plan`) stays the one entitlement source (ED-77): a paid first payment writes it
    (`payment = card`, the provider kind, the reference); the end of an unpaid period sets its contract end and
    grace, so ED-77's rule moves the organisation to the Free limits after the grace even if no job runs. The soft
    limit (ED-79/ED-81) is unchanged.
  - **Payments** (`identity.billing_payment`): taxable, tax and total in minor units; at most one open or paid payment
    per subscription and period (a partial unique index): the renewal is idempotent per period. **Mandates**
    (`identity.payment_mandate`): customer and token ids, method, label (e.g. "Visa ending 1111"), the maximum amount.
  - **Renewal timing vs RBI** (`billing.renewals`, every hour, on the sign-in pool; `runRenewals(now)` takes the
    clock): a charge on the mandate is requested `BILLING_DEBIT_LEAD_HOURS` (48) before the renewal date. RBI's
    e-mandate framework needs a pre-debit notification at least 24 hours before each debit; Razorpay sends it when the
    recurring payment is created and debits after it (24 to 36 hours for cards, T+1 for UPI), so 48 hours lets the debit
    land before the period ends. We also mail our own notice ("Your plan renews on ..."). **Above the limit of automatic
    debits** (RBI: INR 15,000 a debit without additional authentication, `BILLING_AFA_LIMIT_MINOR`; a yearly plan with
    GST is above it), or without an active mandate, **we never debit automatically**: `BILLING_APPROVAL_LEAD_DAYS` (7)
    before the renewal date the subscription is `pending_approval`, the payer gets "Approve your renewal", and
    `POST /v1/plan/subscription/approve-renewal` opens a Checkout for the renewal (the customer authenticates it and
    the mandate is renewed). Claims are made by clearing `next_charge_at` in the statement that selects the row, so two
    schedulers never charge twice.
  - **Dunning and grace**: a failed charge = `past_due`, new attempts after `BILLING_RETRY_HOURS` (48, 72) while the
    grace lasts; at the period end unpaid = `grace` for `BILLING_PAYMENT_GRACE_DAYS` (7; the Administrators'
    `plan.payment_failed` notification and a mail); "Pay now" works during the grace; at its end `lapsed` (mail). Cancel
    = at the period end (no renewal asked; the mandate cancelled at the end). Change plan = a new subscription that
    replaces the current one once paid (no proration, as ED-79; the old mandate is cancelled).
  - **Invoices and GST** (`identity.billing_invoice`, `identity.invoice_series`): one GST tax invoice per paid payment,
    issued in the SAME transaction (its number taken from the series row of the kind and financial year, April to
    March, India time; the row stays locked until commit, so a rolled-back payment gives its number back: unique and
    consecutive, rule 46). Numbers `AT/2627/00001`, credit notes `CN/2627/00001` (16 characters at most). Supplier from
    configuration (`BILLING_SUPPLIER_LEGAL_NAME`, `_ADDRESS`, `_GSTIN`, `_STATE_CODE`; placeholders until the founder
    gives them), the customer's billing details (legal name, address, GST state, optional GSTIN checked with its check
    character, invoice email, mobile), SAC `BILLING_SAC_CODE` (998314), 18 % (`BILLING_GST_RATE_BP`): the customer's
    state = the supplier's → CGST + SGST (half each, the odd paisa on SGST); another state → IGST; no address on
    record → the supplier's state; outside India → an export without tax (LUT, founder question 6). The details are
    copied onto the invoice as issued. The PDF (pdfkit, standard fonts; ADR 0007's boundary now allows this one file)
    is stored under a reserved owner id of the storage key scheme, mailed, listed in Settings > Plan and billing >
    Invoices and downloadable (`GET /v1/plan/invoices/{id}/pdf`). Invoices are **not** deleted with the organisation
    (statutory retention; their own copy of the details; no foreign key to it).
  - **Refunds** go through the provider that took the payment (receiving a payment includes giving it back): the sweep
    of paid but unfinished sign-ups (ED-81) cancels the mandate, refunds the first payment in full and issues a credit
    note. No other automatic refund (Change plan has no proration).
  - **Webhooks** (`POST /v1/billing/webhooks/{providerId}`, public): the provider's signature over the raw body first;
    event ids recorded once **per provider** (`identity.payment_event`, no payload); the payment looked up in OUR table
    by the provider's ids and its state fetched from the provider; provider unreachable = `502`, nothing recorded. The
    0.6.x URL `/v1/billing/razorpay/webhook` is deprecated and goes to the oldest console Razorpay provider.
  - **Public API, compatible** (ED-76): `ProviderCheckout` gains `provider_id`, `checkout_id`, `order_id`,
    `customer_id`, `recurring`, `amount`, `currency`, `prefill.contact`; its `subscription_id` is deprecated (now our
    reference). `CardSubscription` gains the renewal fields and new status values; `update_payment_url` is
    deprecated (always `null`). The confirmation and the paid creations take `checkout_id`, `razorpay_order_id`,
    `provider_response` and `phone`; `razorpay_subscription_id` is deprecated and ignored. `PlanInvoice` is now our
    invoice (number, kind, taxes); its `url` the PDF. New: `approveOrganisationRenewal`, billing details (get, set),
    `downloadOrganisationInvoice`, `receivePaymentWebhook`; ten operator operations. Deprecated members are removed
    not before 2027-06-14.
  - **Roles** (migrations 0780, 0790; the role audit checks the exact sets): `app_identity` SELECT on providers and
    routes (never writes them) and SELECT, INSERT, UPDATE on the rest; `app_operator` writes providers and routes and
    reads subscriptions, mandates and payments (which provider an organisation uses; the counts of a removal; the
    unfinished sign-ups), column UPDATE of the manual refund's resolution; `app_retention` deletes the organisation's
    subscriptions, mandates, payments, events and billing details, never invoices. No tenant role has any grant.
  - **Migration of test data** (founder point 8): the `identity.billing_subscription` rows of 0.6.x (Razorpay
    Subscriptions, test mode only) are left as they are and no longer read; the founder cancels them on the Razorpay
    test dashboard (m6-checklist). The table is dropped in a later contract step.
- **Rationale.** Owning the subscription makes several providers possible without each one's billing model, keeps one
  entitlement source, and lets us issue GST invoices with our own numbering. Charging a saved mandate early enough
  for the pre-debit notice, and asking the customer above INR 15,000 instead of attempting a debit that needs
  authentication, follows RBI's e-mandate framework without depending on bank-side links. Taking the invoice number
  inside the payment's transaction is the simplest way to a gap-free series under concurrency.
- **Consequences.** Migrations 0780, 0790. Settings `BILLING_DEBIT_LEAD_HOURS`, `BILLING_APPROVAL_LEAD_DAYS`,
  `BILLING_AFA_LIMIT_MINOR`, `BILLING_RETRY_HOURS`, `BILLING_DEFAULT_COUNTRY`, `BILLING_SUPPLIER_*`, `BILLING_SAC_CODE`,
  `BILLING_GST_RATE_BP`, `BILLING_INVOICE_PREFIX`, `BILLING_CREDIT_NOTE_PREFIX`, `API_PUBLIC_URL`; the
  `RAZORPAY_PLAN_*` settings and `cli billing:razorpay-sync-plans` are removed; `cli billing:provider-import-env`
  (development). Scheduler job `billing.renewals` (hourly). Contract block `[M6-PAYMENTS]` (360 operations), problem
  codes `provider-in-use` (409) and `provider-not-available` (422). Web: operator Payment providers page (add with
  the code step, test, enable, disable, change keys, remove, routing rules), the provider in the Plan dialog;
  Settings > Plan and billing: renewal state, Approve your renewal / Pay now, billing details, invoices with PDFs.
  Tests: e2e `test/billing/payments.e2e.test.ts` (16) and `test/billing/razorpay.e2e.test.ts` (12), direct and
  through PgBouncer; unit tests of the adapter on recorded fixtures, GST, numbering, timing; isolation harness
  registrations; web unit and mock e2e. The live check against Razorpay test mode: 10 of 10 (2026-12-14). Proposed
  version **0.7.0** (a new billing model; founder question 7).
- **Founder questions** (each with a recommendation; built as recommended):
  1. **A disabled provider's existing mandates** keep renewing until the operator moves them. Recommendation: keep;
     to move a customer, the customer pays once through the new provider (Change plan or Approve), which replaces the
     old mandate. An operator "migrate" action is phase 2.
  2. **Price changes** are made in `catalogue.ts` (a release). A renewal is charged at the catalogue's price of the
     renewal day. Recommendation: before any increase, mail the customers 30 days ahead (and an increase above the
     mandate's maximum makes the next renewal an approval anyway); an operator price editor when prices change often.
  3. **48 hours ahead** for card and UPI debits, **7 days** ahead for approvals, retries after 48 and 72 hours, 7
     days' grace. Recommendation: keep; all are settings.
  4. **The supplier's details** (legal name, address, GSTIN, state) and the **SAC 998314** for the invoices.
     Recommendation: confirm the SAC and the 18 % with the accountant (FOUNDER-TODO) before live mode; invoices are
     not issued with placeholders in production (set the settings first).
  5. **A digital signature on the PDF**: a GST invoice issued electronically needs a signature or a digital
     signature (rule 46(q)). Recommendation: "Authorised signatory" text now; add a DSC-signed PDF or e-invoicing (IRN,
     mandatory above INR 5 crore turnover) when the turnover nears it.
  6. **Customers abroad**: exports of services are zero-rated; invoiced without IGST under a Letter of Undertaking.
     Recommendation: file the LUT (yearly) before selling abroad; USD prices when wanted (the routing is ready).
  7. **Version 0.7.0** for this change. Recommendation: yes (a new billing model and migrations).
  8. **Refunds by hand** (partial, goodwill) are done on the provider's dashboard and need a credit note.
     Recommendation: add an operator "Refund" action with the credit note in phase 2.
- **Milestone.** M6 (unreleased, in 0.7.0).
- **Note 2026-12-15 (0.8.1, AUDIT B.103): who is an export of services.** Founder decision after the independent
  payments security review found that a billing country typed outside India removed GST (self-declared). A payment is
  an export only when the payment provider reports the payer's card or account as issued outside India (Razorpay
  `international`, Cashfree `card_country`, PayU `cardCategory`; nothing reported: Indian), or when it is not in INR.
  An Indian card or UPI always pays GST, whatever billing country was typed: CGST + SGST when the billing details' GST
  state is the supplier's, else IGST. The tax is known before the charge, and no provider reports the card's country
  before the payment, so a payment in INR is charged as domestic; when the verified payment shows a foreign card, the
  invoice is issued as an export of the whole amount charged and the GST part is refunded at once with a credit note
  (chosen over a separate pre-check: simplest correct with all three providers). Renewals follow the card country
  recorded on the mandate at the first payment. Code `supplyForPayment` (`gst.ts`), `markPaid`; payments.md section 6.
  The same review's other fixes (abandoned paid creations claimed atomically, unsigned webhooks, cancel in the debit
  window, earlier orders, mandate revival, mode change, checkout expiry, Razorpay statuses) are in AUDIT B.103.

## ED-86. The organisation's country and its defaults; billing details for any country (who pays, not where the organisation is)

- **Context** (founder decision 2026-12-15, plan decision 37, [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) 2.4-2.6).
  Asset Tracker is sold worldwide. Until 0.7.2 everything assumed India: a new organisation was in USD whatever its
  country, the weekly report buckets were ISO weeks (Monday), nothing knew a financial year, and the billing details
  had a GST state and a GSTIN and nothing for anybody else. The research of 2.6 (Paddle, Stripe, Zoho, SmartSuite;
  web.dev and W3C on international addresses) found the same pattern everywhere: **how the organisation works** (used
  every day, by everybody) and **who pays** (used only for billing and tax) are two separate sets of details.
- **Decision** (unreleased, in 0.8.0; AUDIT B.100; migration **0815**, expand-only).
  - **The organisation's country** (`app.tenant.country`, ISO 3166-1 alpha-2): where it works. The starting point of
    its defaults and shown to the operator; it never decides a price, a tax or a provider. Settings > Organisation and
    the set-up guide's first step (a searchable list of the 249 codes, each named by `Intl.DisplayNames` in the
    reader's language; names are never stored). `GET/PUT /v1/settings/organisation` and `Me.tenant` carry it (optional
    in the `PUT`: left out = unchanged). An unassigned code is `422` at `/country`.
  - **First day of the week** (`first_day_of_week`, ISO day 1 Monday ... 7 Sunday) and **financial year start**
    (`financial_year_start_month`, 1-12), next to it. Changing the country in the web form sets both to the new
    country's defaults at once (a note says so; nothing is saved until **Save**) and offers its currency (**Use EUR**;
    in the guide the next step proposes it). The API never changes one setting because another changed.
  - **Where they are used.** The weeks of the Reports overview (`date - ((isodow - first_day + 7) % 7)` in SQL, the
    same in TypeScript; `first_day_of_week` in `ReportOverview`). The financial year: **Depreciated this financial year**
    on an asset (`AssetDepreciation.financial_year_start`, `depreciated_this_financial_year`) and as an optional column
    of the Depreciation report with its total (`app.straight_line_value()` at `app.tenant_financial_year_start()`
    minus today's book value; the book value itself is unchanged), and the **This financial year** / **Last financial
    year** periods of the Reports overview. No code used a financial year before (our own GST invoice series stay
    April-March, India's, unrelated to this setting). Date pickers are the browser's own (`<input type="date">`): the
    browser decides their first day. Changing any of these never changes stored data.
  - **New organisations** take the country hint of the creating browser (the region of `navigator.languages`, sent as
    `country` by the sign-up, Create an organisation and the operator's Create organisation; else the request's
    `Accept-Language`: its first tag with a region, a bare language's same-language tag with a region, else the
    language's likely region; else **IN**, the same choice as the default time zone, ED-84), and from it the **currency**
    (before 0.8.0: always USD), the first day of the week and the financial year. A hint is never refused.
  - **Existing organisations** (migration 0815): the country of their billing details when entered (one pass per
    organisation under its own RLS context, only those outside India), else **IN**; the financial year of that country
    (India: April); the first day of the week stays **Monday**, what their weekly buckets always were (an existing
    customer's reports do not move; a new Indian organisation gets CLDR's Sunday).
  - **Who pays** (`identity.billing_profile`, Settings > Plan and billing > Billing details): the payer's **country**
    (may differ from the organisation's: a school paid by its head office abroad; it is what decides the plan's
    currency, tax and providers), the address in that country's shape and a tax ID with its kind:
    - **India unchanged** (ED-85): `state_code` (GST state, required, CGST+SGST or IGST), `gstin` (shape, mod-36 check
      character, its state), the PIN code optional and unchecked. `region` mirrors `state_code` and `tax_id` /
      `tax_id_type` `in_gstin` mirror `gstin` in the answer and may be sent instead; the old members are kept, not
      deprecated (they are India's, not replaced).
    - **Elsewhere:** `region` from the ISO 3166-2 list where the country's addresses need one (US 50 states + DC + 5
      inhabited territories, CA 13, AU 8, BR 27, MX 32, JP 47; required), else optional free text; the postal code with
      the country's word (ZIP code, postcode, CEP, Eircode, postal code) required and checked where the format is
      published (US, CA, AU, BR, MX, JP, GB, DE, FR, ES, IT, NL, BE, AT, CH, DK, NO, SE, FI, PL, PT, NZ, SG, ZA), else
      optional; any script (no Latin-only check). Tightening: a payer outside India now needs the state and postal code
      where the country has them (`422` naming the member); India's rules did not change.
    - **Tax IDs** (optional; `tax_id_type` + `tax_id`, normalised): `eu_vat` (EU-27 with the country prefix, Greece EL;
      VIES formats), `gb_vat` (GB + 9/12 digits, GD/HA; HMRC VAT Notice 700/1), `au_abn` (11 digits with the ABN mod-89
      check; ATO), `ca_gst_hst` (9-digit BN + RT + 4; CRA), `ch_vat` (CHE + 9 digits, optional MWST/TVA/IVA/TPV; CH and
      LI), `no_vat` (9 digits + MVA), `sg_gst` (9-10 letters and digits only, the formats vary; IRAS), `ae_trn` (15
      digits; FTA), `sa_vat` (15 digits, first and last 3; ZATCA), `us_ein` (9 digits, 12-3456789; IRS), `other` (any
      1-50 characters). A kind of another country is `422` at `/tax_id_type`. Checksums only for the GSTIN (as before)
      and the ABN; everything else is format only. The Merchant of Record (0.9.0) verifies VAT numbers.
    - **Invoices unchanged:** India gets our GST tax invoice exactly as before; a payer outside India with an Indian
      provider stays an export of services (no GST, `supplyOf`), until the Merchant of Record.
  - **The operator** sees each organisation's country (copied into `identity.tenant_overview` with the counts) and its
    paying country (a column grant `select (tenant_id, country)` on `identity.billing_profile` to `app_operator`,
    in the schema lint's expected privileges; nothing else of the billing details), with filters `country` and
    `paying_country` (`none`: no billing details).
- **Defaults table and sources.**

  | Setting | Default | Source |
  | --- | --- | --- |
  | First day of the week | Sunday: AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN IS JM JP KE KH KR LA MH MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW; Saturday: AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY; Friday: MV; else Monday | Unicode CLDR 48 `supplementalData.xml` `weekData/firstDay`, as Node 24's ICU 78 reports it (`Intl.Locale.getWeekInfo()`); a unit test compares every country |
  | Financial year start | April: IN (Income-tax Act 1961 s.3), GB (HMRC corporation tax financial year), JP (Public Finance Act art. 11), NZ (IRD standard income year), HK (Cap. 112 year of assessment), LK (Inland Revenue Act 2017); March: ZA (SARS tax year); July: AU (ATO income year), PK (Income Tax Ordinance 2001 s.74), BD (Income Tax Act 2023); else January | The tax or fiscal year most organisations there keep accounts for; US and CA file on the calendar year by default |
  | Currency | ISO 4217 currency in general use (euro area incl. HR 2023 and BG 2026; CW/SX XCG 2025; ZW ZWG 2024; EC PA SV TL USD); AQ none: USD | ISO 4217; a unit test checks that the runtime knows every code |
  | Country of a new organisation | browser hint, else `Accept-Language`, else IN | CLDR likely subtags (`Intl.Locale.maximize`) for a bare language |
  | Address shape | `ADDRESS_FORMATS` (labels, required, formats, region lists) | Google's libaddressinput metadata (chromium-i18n.appspot.com/ssl-address), UPU addressing, ISO 3166-2 |

- **Code.** `packages/schemas/src/countries.ts` (codes, defaults, `countryOfLanguages`, `financialYearOf`,
  `weekStartOf`) and `billing-address.ts` (the GST states and the GSTIN check as in `apps/api/src/billing/gst.ts`, which is
  unchanged; a test proves them equal; address formats; `normaliseTaxId`), shared by the API, the web and the mocks;
  `apps/api/src/billing/billing-details.ts` (the update's checks), `organisation-settings.service.ts`,
  `bootstrap-tenant.ts`, `reports/overview.ts`, `reports/definitions.ts`; web `components/onboarding/
  organisation-intl-fields.tsx`, `components/country-select.tsx`, `settings/billing-details-card.tsx`.
- **Rejected.** Deriving the country from the time zone (no reliable mapping; a zone spans countries); storing country
  names (they are translations); making the first day of the week follow the country automatically (an organisation's
  choice must stay); one combined "country" for the organisation and the payer (the plan's research: they differ for
  head offices, groups and foundations); checking tax IDs against registries now (VIES, ABN Lookup: the Merchant of
  Record does it from 0.9.0).
- **Founder questions.** (1) New organisations without any browser hint fall back to **India** (as the time zone):
  keep, or prefer no country ("choose your country" in the guide)? (2) Existing organisations keep **Monday** weeks
  although CLDR says Sunday for India: keep (nothing moves for today's customers) or switch them to Sunday? (3) The
  ED number may collide with the sibling 0.8.0 branches (language, prices): renumber at merge.
- **Milestone.** 0.8.0 step 1 (unreleased).
## ED-87. Language and regional format: the organisation's and each person's, languages switched on by the operator, every text through a catalogue

- **Context** (founder decision 2026-12-15, plan decision 37, [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) 2.1
  and 2.6). Asset Tracker is sold worldwide in six languages. Step 1 (0.8.0) builds the foundations with everything
  still in English, so that adding a language afterwards is adding translation files and switching it on.
- **Decision** (unreleased, in 0.8.0; AUDIT B.101).
  - **Two settings, kept apart.** The **language** of the texts (`en`, `hi`, `es`, `fr`, `de`, `ar`) and the
    **regional format** of dates and numbers (a BCP 47 tag of a fixed list, `REGIONAL_FORMATS` in
    `@assettracker/schemas`: `en-IN`, `en-US`, `en-GB`, `de-DE`... 47 tags), because a person may read English with
    German dates. Each is kept by the organisation (`app.tenant.language`, `app.tenant.locale`, migration **0830**,
    defaults `en` and `en-IN` for existing organisations) and by each person (`app.user_account.language`, new; their
    own format is the existing `user_account.locale`), `null` = the organisation's, like the time zone (ED-84).
    `Me` answers `effective_language` and `effective_locale`; the web and the phone use them as they are.
  - **The operator switches languages on.** `identity.platform_language` (0830; `app_user` SELECT, `app_operator`
    SELECT and UPDATE of the switches; the role audit checks both): per language `available` and `beta`. The operator
    console's **Languages** page changes them (audited, `operator.language.updated`); `GET /v1/languages` (public,
    cached 5 minutes) tells the clients. English is always on and never beta. A language that is off is never offered
    and never used: a person's or an organisation's choice of it is kept but the effective language falls back (own,
    organisation, English). Choosing a language that is off is `422 language-not-available`. So a translation ships
    first (hidden) and is switched on later, without a release.
  - **Defaults of a new organisation.** The sign-up page's choice (`language`, `locale` in the body), else the request's
    `Accept-Language` (the first available language it names, the first listed format it names, else that language's
    usual format); never refused, a value not of the lists gives `en` / `en-IN`. The same for Create an organisation and
    the operator's Create organisation.
  - **A country suggests its format** (with ED-86): choosing another country in Settings > Organisation or the set-up
    guide shows its usual regional format (`suggestedLocale`: the person's language with that country when the list
    has the pair, else the country's first format) with a **Use** button, as the country suggests its currency; never
    applied silently. The server never derives the format from the country.
  - **The web.** `apps/web/src/i18n`: English is the source catalogue (`messages/en.ts`); another language is ONE file
    `locales/<code>.json`, nested like it, loaded on demand (`import()` of the file: its own chunk); a key it lacks is
    shown in English (plural forms by the language's own `Intl.PluralRules`, then its `_other`, then English). The
    translator takes the language (texts, plurals) and the locale (formatting) separately. `<html lang dir>` follow the
    effective language (`rtl` for Arabic; the mirrored layout is step 3). Before sign-in: the language chosen on the
    sign-in page (localStorage), else the browser's, if available; the language list sits next to the theme switch on
    every page before sign-in. Hard-coded `'en'` in the currency names of the import, the list format of the import
    review and the file sizes replaced by the person's language or format. Exception kept: rupee prices keep the
    Indian grouping whatever the format (ED-81's founder decision).
  - **E-mails and PDFs.** Every mailer resolves the recipient: their own language and format, else the organisation's,
    else `en` (`recipientRegional` in `apps/api/src/languages`): the auth mails, notifications and the digest, Contact
    support's confirmation, the operator's invitation, and the control-plane mails (billing: the organisation's; the
    sign-up confirmation: the browser's `Accept-Language`). The language picks the catalogue (`mail/i18n.ts`,
    `notifications/templates.ts`, `billing/invoice-texts.ts`; English only), the format writes the dates and amounts
    (`mailTime`, `mailDate`, `mailMoney`). The billing mails' and the invoice PDF's texts moved from code into those
    catalogues, words unchanged. The PDF takes the organisation's language and format when it is first rendered (then
    stored, as before).
  - **Imports.** The date and number parsers moved to `@assettracker/schemas` (`parseDate`, `parseNumber`), used by the
    API's dry run and commit and by the web's preview, so the preview is exactly what the import does. A new import
    (mapping not saved yet) starts its job-level date format and decimal sign from the organisation's format
    (`importFormatsFor`: en-US month first, de-DE day first with a comma, zh-CN year first); the API's own default stays
    `auto`, where an ambiguous `03/04` is an error, never a guess.
  - **Exports.** `ExportCreate.value_format`: `iso` (the API's default, so scripts see no change) or `regional` (the
    web's default): the organisation's day order and separator, its decimal sign WITHOUT thousands separators (every
    spreadsheet reads it as a number and the importer reads it back without doubt), Latin digits, `;` as the CSV
    delimiter when the decimal sign is a comma, datetimes `15.12.2026 23:30` in the organisation's zone. Text cells never
    change (a serial `10.5` stays). XLSX (typed cells) and the full data export (ISO, UTC) are unaffected.
  - **The CI check.** `scripts/ci/i18n-check.mjs` (a CI step and the web's `lint`) compares every translation file of
    the web, the mails, the notifications and the invoice with its English source (loaded with Node's type stripping):
    a missing or empty key, an extra key, a lost or invented placeholder, a plural form the language does not use or
    lacks, and ICU syntax fail; English alone passes. `docs/engineering/translations.md` is the translator's guide.
- **Consequences.** Adding a web language is a file and a switch; an API catalogue needs one line registering it (the
  API build does not copy loose JSON files). Hindi and Arabic invoices need an embedded PDF font first. API error
  messages stay English with their codes.
- **For the founder.** (1) The API keeps `iso` as the export default and the web defaults to the regional format:
  confirm, or make `regional` the API default too (a change scripts would notice). (2) Rupee prices keep the Indian
  grouping in every format (as decided for the plan page); confirm for readers abroad. (3) The 47 regional formats of
  the list; more are one line each.
- **Milestone.** International step 1 (unreleased, in 0.8.0).

## ED-88. The price list per currency in the operator console, and the customer chooses the payment provider (amends ED-85's routing)

- **Context** (plan decision 37, founder 2026-12-15; [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) 2.2 and 2.3, step
  1 part C; unreleased, in 0.8.0, AUDIT B.99). Asset Tracker is sold worldwide. Until 0.7.2 the prices were written in
  `catalogue.ts` (INR only, plan decision 34; a change needed a release, ED-85 founder question 2) and the operator's
  routing rules sent a checkout to the FIRST matching provider ("the customer never chooses"). The founder decided: a
  price list per plan, billing period and currency kept in the console; the customer pays in the currency of the
  paying country; the customer chooses the provider from those the operator enabled for the country and currency,
  the operator's preferred one first and preselected. The number ED-88 was taken because sibling changes of the same
  step (the organisation's country, the language, the phone's texts) were written in parallel.
- **Decision.**
  - **The price list in the database** (`identity.plan_price`, migration 0798, expand-only, seeded with plan decision
    34's INR prices so nothing changes for existing customers): plan (Starter, Pro), billing period, ISO 4217 currency,
    the amount in minor units **before tax**. `PriceList` (`billing/prices.ts`) reads it on the sign-in pool for each
    checkout, plan page, sign-up step and renewal (no cache: a change applies at once). `catalogue.ts` keeps only the
    shapes and the calendar arithmetic. Operator operations: `GET /v1/operator/prices`,
    `PUT /v1/operator/prices/{currency}` (the four prices of a currency; `null` removes one; the authenticator code
    again, like provider keys; audited `operator.billing.prices_updated`).
  - **The currency of a checkout** (`resolveCurrency`, pure): the paying country (the billing details' country, which
    the sibling change keeps in `billing_profile.country`; else `BILLING_DEFAULT_COUNTRY`) maps to the operator's
    exception (`identity.billing_currency_rule`, `PUT /v1/operator/country-currencies`, audited
    `operator.billing.currency_rules_updated`), else to the default: India INR, the euro area (21 members since
    Bulgaria joined on 2026-01-01) and the four states using the euro by agreement EUR, the United Kingdom GBP,
    everyone else USD. **While that currency has no price at all, the customer pays in INR** (`FALLBACK_CURRENCY`, as in
    0.7.x). Once it has some prices, a plan or period without one is "not available in your currency"
    (`checkout-unavailable` before anything is recorded; the operator's pages warn). This fallback is our choice, not
    the founder's: it keeps every existing customer abroad able to pay exactly as before until the operator prices
    their currency, and keeps the e2e suites (which share one database and use made-up countries) independent; the
    founder may prefer "not available" instead (FOUNDER-TODO).
  - **Price changes** (`priceChange`, `renewalAmount`, pure; the clock injected in the tests). New checkouts pay the
    list price at once. Against what existing subscriptions pay today: a **decrease** applies at each subscription's
    next renewal; an **increase** reaches them only for renewals whose period starts on or after `existing_from` (the
    change + 30 days): until then they pay `previous_amount`, and the payers of every live subscription it reaches
    (not cancelled at the period end) are mailed the notice after the change committed
    (`BillingEngine.noticePriceIncrease`). A subscription bought after the notice (`notice_at`) pays the new price. A
    further increase during a notice starts a new 30 days; going back to or below the price in force ends the notice.
    A price **removed** from the list: the subscription renews at the price it was bought at.
  - **The availability list** (amends ED-85's routing): the rows of `identity.payment_route` are unchanged (no data
    migration; only the table's comment). A new checkout offers every **enabled** provider whose rule matches the
    currency and the country, in the order of the rules, each once (`ProviderRegistry.eligible`); no rule at all =
    every enabled provider, oldest first; nothing = the built-in fake outside production. The first offered is
    preselected and is what 0.7.x's "first match" chose, so customers see no change until the operator lists a second
    provider for them. `route()` stays (the first offered).
  - **The customer's choice in the API** (additive, contract block `[PRICES-CHOICE]`): `payment_providers`
    (`id`, `kind`, the **public name** from `PROVIDER_NAMES`, never the operator's own label; `methods`;
    `phone_required`) on `GET /v1/plan` (with its `currency`), on the subscription (for "Approve your renewal" and "Pay
    now") and on the sign-up step; an optional `provider_id` on `POST /v1/plan/checkout`,
    `POST /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout` and `POST /v1/auth/new-organisation`.
    Left out: the first. One not offered for this checkout: `422` at `/provider_id` (`provider-unavailable`), before
    anything is recorded (`chooseProvider`). The card or UPI choice (AUDIT B.95) and the mobile number (`requiresPhone`)
    follow the chosen provider. `payment_methods` and `phone_required` stay, describing the first provider. No logos
    yet: the page shows the name and the methods.
  - **Renewals and refunds stay with the provider that holds the mandate.** "Approve your renewal" and "Pay now" offer
    the subscription's own provider first (enabled or not, as before), then the others offered for its currency and
    the paying country. A renewal paid through another provider moves the subscription there when it is paid
    (`markPaid`: `provider_id`, `provider_kind`, the new mandate); the old mandate is cancelled at ITS provider
    (`stopMandate` now reads the mandate's own provider, not the subscription's). An approval started through another
    provider and left unpaid goes back to the subscription's provider in the next run of the renewals.
- **Rationale.** Keeping the routing rows and reading them as an ordered offer migrates every operator's set-up with
  its meaning intact (the preselected provider is the old routed one). A price list in the database, read each time,
  removes the release from a price change; the 30-day notice for increases follows common SaaS and consumer-law
  practice, and measuring "increase" against what existing subscriptions pay (not the list price) makes repeated edits
  during a notice safe.
- **Consequences.** Migration 0798 (`identity.plan_price`, `identity.billing_currency_rule`; `app_identity` SELECT,
  `app_operator` SELECT, INSERT, UPDATE, DELETE; the role audit and the table count updated). Contract: three operator
  operations (365), two audit actions, `PaymentProviderOption`, `payment_providers`, `currency`, `provider_id`.
  **Found by the e2e test:** a saved card or UPI AutoPay is set up for at most the first payment's amount, so after an
  increase the first renewal above it waits for the customer's approval ("Approve your renewal", a new mandate for the
  new amount); automatic debits resume after it. Tests: unit `prices.test.ts` (currency resolution, notice timing,
  the provider chosen); e2e `test/billing/prices.e2e.test.ts` (direct and through PgBouncer; it prices only XTS, ISO
  4217's test code, and its own countries). Web: the operator's Prices page and the availability list's wording and
  warnings; the provider choice in Settings > Plan and billing, Approve your renewal / Pay now, the paid sign-up and
  Create an organisation.
- **Founder questions** (each with a recommendation; built as recommended):
  1. **USD, EUR and GBP prices**: none are set; customers abroad keep paying INR until the operator sets them.
     Recommendation: the proposal in AUDIT B.99 and FOUNDER-TODO, set in the console before the Merchant of Record
     (step 4) goes live.
  2. **The INR fallback** for a currency without prices. Recommendation: keep until USD, EUR and GBP are priced; then
     it no longer applies to those countries.
  3. **The mandate's maximum** after an increase. Recommendation: accept the one approval for now; later set up new
     mandates with a higher maximum (for example 1.5 times the amount, within the RBI and NPCI limits) so a modest
     increase is debited automatically.
  4. **Provider logos** at checkout. Recommendation: names only until the providers' brand guidelines are checked.
- **Milestone.** International plan step 1 (unreleased, in 0.8.0).
- **Amendment 2026-12-15 (0.8.1): the website shows the price list.** The founder saw the web app charge ₹3,491 (the
  console's price) while the website said ₹3,499 (its own `PRICES_INR`). The website (a static export with no server)
  now reads the same list in the visitor's browser: `GET /v1/public/prices` (tag Billing, public, read-only; every
  priced currency with its list prices before tax and `tax` `gst` or `local`, and the currency of `?country=` by the
  checkout's own `resolveCurrency`, the INR fallback included; `Cache-Control: public, max-age=300`, a weak ETag,
  CORS only for `SITE_URL`'s origins, `BILLING_PUBLIC_MAX_PER_IP` per address). The visitor's country is the region of
  the browser language (`en-IN` IN, `de-DE` DE); a currency switcher offers every priced currency and is remembered in
  the browser; "+ GST" only for INR, a neutral "local taxes are added at checkout" otherwise. `PRICES_INR` stays as the
  fallback in the static HTML (shown first, kept when the API cannot be reached). Rejected: fetching at build time
  only (prices would lag the console until the next deploy) and a website server (the site stays static). AUDIT B.105.
- **Amendment 2026-12-16 (0.8.2): payers outside India; methods and providers by currency.** The founder set the
  billing country to United States with USD prices: the plan page showed "$100 a month" correctly, but also the fixed
  "18% GST is added for organisations in India", the "Pay by card / UPI AutoPay" choice for a USD payment, and in
  Billing details "Outside India no GST is charged", which contradicts the GST rule of 2026-12-15 (ED-85 note, AUDIT
  B.103: an Indian card or UPI always pays GST; only a card from abroad is an export). Decided:
  - **Why this currency** (founder approved): `GET /v1/plan` answers `currency_reason` (`billing_country`,
    `default_country` without billing details, `fallback` for the INR fallback), `paying_country` and
    `wanted_currency`; the page says it above the plans ("Prices in USD because your billing country is United
    States. Change it in Billing details.", "Prices in INR: prices in USD are not available yet.").
  - **The tax sentence by situation** (`tax_note`): INR prices "Prices are before GST; 18% GST is added." (the rate
    from `GST_RATE_BP`), plus, for a payer outside India, that a card issued abroad gets the GST back at once (B.103);
    another currency "Prices are before tax." with the rule as it is built: a payment in another currency is taken
    from a card issued outside India without GST (`supplyForPayment`), so an Indian card or UPI pays in rupees with GST
    (the page says to choose India in Billing details). Not built: GST on a non-INR payment by an Indian card (the
    amount is fixed before the payment and cannot be raised afterwards; India's providers take other currencies from
    foreign cards; FOUNDER-TODO). Billing details: "GST is added when you pay with a card or UPI from India. If you pay
    with a card issued outside India, the invoice is an export of services without GST." The website's non-INR note
    no longer says "local taxes are added at checkout" (nothing is added outside India until a Merchant of Record).
  - **UPI AutoPay only for INR**: `payment_methods` and `payment_providers[].methods` hold `card` alone in another
    currency (no choice shown); `method: upi` outside INR is `422` at `/method` (`checkMandateMethod` takes the
    currency); a checkout without a method outside INR is a card (Razorpay would otherwise make an order without a
    mobile number UPI AutoPay), so `phone_required` is true where a card needs the number.
  - **Providers by currency**: each adapter declares the currencies it takes for recurring payments
    (`supportedCurrencies()`, `PROVIDER_CURRENCY_SUPPORT`): Razorpay any (cards in its international currencies once
    International payments is activated on the account; UPI and e-mandates INR only), Cashfree INR, PayU INR, the fake
    any; sources in [payments.md](payments.md) section 2b. The operator sets **Currencies accepted** per provider
    (`settings.currencies`, INR by default, only currencies of the kind's list, audited with
    `operator.billing.provider_updated`). The availability list and the checkout skip a provider that cannot take the
    payer's currency (also one restricted to UPI outside INR); when none takes it, `no_payment_option` and "There is no
    way to pay in USD online yet" (the prices are still shown). The console warns about a rule for a currency its
    provider does not accept and about a priced currency no enabled provider accepts. Renewals of existing
    subscriptions are not affected (they are charged by their own provider whatever its currencies).
  - **Consequence for operators:** a provider added before 0.8.2 accepts INR only until its Currencies accepted are
    set: an operator who sells in USD through Razorpay ticks USD after activating International payments. AUDIT B.112.
- **Amendment 2026-12-16 (0.8.3): the customer's location from evidence.** The founder decided that the typed billing
  country is not enough evidence of where the customer is: anybody can type United States and pay in USD with an
  Indian card, which 0.8.2 treated as an export without GST. Each payment now records three pieces of evidence: the
  billing details' country (when the checkout, renewal or approval is created), the country of the client IP address
  when the checkout or approval starts (the trusted-proxy address looked up in an offline DB-IP "IP to Country Lite"
  file, CC BY 4.0, `IP_COUNTRY_DB`; unknown without it) and the card's country as the provider reports it after the
  payment (Cashfree `card_country`; Razorpay `international`; PayU `cardCategory`; UPI is Indian). Decided
  (`decideLocation`, `billing/location.ts`), in this order:
  - **(a) a card or UPI issued in India: the customer is in India.** In INR: GST, as before. In another currency: the
    payment is **refused** (`card_issued_in_india`): refunded in full, no invoice, nothing activated, and the customer
    told to set India in Billing details and pay in rupees with GST (`409 payment-location-mismatch`).
  - **(b) a card issued outside India: an export.** In INR the GST charged is refunded with a credit note (as in 0.8.1,
    AUDIT B.103).
  - **(c) no card country reported.** In INR: India, as before. In another currency: when the billing country or the IP
    country is India the customer is treated as in India (conservative for GST) and the payment is refused
    (`located_in_india`); otherwise an export.
  - **Renewals:** a saved card reported Indian on a subscription not in INR is never charged; the renewal waits for the
    customer's approval and the mail says why (`location_action: card_issued_in_india`). A renewal or approval paid
    with an Indian card in another currency is refused like a first payment.
  - **Kept:** the evidence and the decision with the payment, and on the invoice for the statutory period
    (`location_evidence`, migration 0860); a disagreement of the evidence (and every refusal) is a mismatch, logged,
    shown in the console's Payments... and counted on its Sign-ups page; a refusal is in the operator audit with the
    evidence.
  - **Rationale:** an export of services needs the recipient outside India and payment in convertible foreign exchange
    (IGST Act 2017 s.2(6); CBIC circulars 161/17/2021-GST and 202/14/2023-GST); the EU decides the customer's place
    from two non-contradictory pieces of evidence (Implementing Regulation 282/2011 art. 24b and 24f, as amended by
    1042/2013), and Stripe Tax, Paddle and Intuit collect the same kinds of evidence. Refusing (instead of charging GST
    afterwards) because the amount is fixed before the payment and cannot be raised. This closes the founder question
    of 0.8.2 ("GST on a USD payment from an Indian card"). Rejected: the typed country alone (no evidence); the IP
    country alone (VPNs, travel); asking the provider for the card's country before the payment (none of ours reports
    it then). To be confirmed by the chartered accountant (FOUNDER-TODO). Details:
    [payments.md](payments.md) section 6b. AUDIT B.114.

## ED-89. Paddle (Paddle Billing) as the Merchant of Record for customers outside India: an externally billed subscription that follows Paddle's webhooks

- **Context** (plan decision 37, INTERNATIONAL-PLAN step 4, sections 2.3 and 2.4; founder 2026-12-16; unreleased, in
  0.8.4, AUDIT B.116). Outside India a **Merchant of Record** sells to the customer on our behalf: it charges the
  customer's VAT or sales tax, files it and issues the invoice. Paddle is the first one (Stripe stays "Coming soon":
  it would make us the seller, INTERNATIONAL-PLAN 2.4). ED-85's engine owns the subscription and charges a saved
  mandate; a Merchant of Record runs the subscription itself. Built without credentials (the client cannot open a
  Paddle account yet): from Paddle Billing's current API reference (developer.paddle.com, read 2026-12-16, API version
  1), a fake Paddle server answering its documented shapes, and an opt-in sandbox check.
- **Decision.**
  - **The kind `paddle`, a Merchant of Record** (`MERCHANT_OF_RECORD_KINDS`, `adapters/paddle.ts`,
    `billing/paddle/`). Credentials: the **client-side token** as the public key id (`test_...` sandbox, `live_...`
    production: it sets the mode; "Limited to opening checkouts"), the **API key** (`api_key`, Bearer,
    `pdl_sdbx_apikey_...` / `pdl_live_apikey_...`) and the notification destination's **secret key**
    (`webhook_secret`, `pdl_ntfset_...`), encrypted like every provider secret. Base URL by mode:
    `https://sandbox-api.paddle.com` or `https://api.paddle.com`, header `Paddle-Version: 1`
    (https://developer.paddle.com/api-reference/about/authentication, /versioning). Test connection: `GET /event-types`.
  - **Prices: non-catalog prices on each transaction, products prepared once.** Paddle's catalog prices carry one
    base price plus per-COUNTRY overrides, while ours is a list per CURRENCY (ED-88). Paddle lets a transaction carry
    a non-catalog price ("Charge for an item without adding it to your product catalog by passing price or product
    attributes", https://developer.paddle.com/build/transactions/bill-create-custom-items-prices-products), so each
    checkout sends our price list's amount in its currency (`unit_price`, `billing_cycle` month or year, `tax_mode:
    external`: our prices are before tax, Paddle adds the local tax) for the plan's PRODUCT. The two products (Starter,
    Pro; tax category `saas` by default, a setting) are found by our `custom_data.asset_tracker_plan` or created by the
    operator's **Test connection**, and kept in the provider's settings (`product_ids`). Nothing to synchronise when a
    price changes; a change of plan needs the product ("Non-catalog price for an existing product",
    https://developer.paddle.com/api-reference/subscriptions/update-subscription).
  - **Checkout.** `POST /transactions` with the item, `currency_code`, `collection_mode: automatic` and OUR references
    in `custom_data` (`at_subscription`, `at_payment`; "If a transaction is for recurring items, custom data is copied
    to the related subscription", https://developer.paddle.com/paddlejs/methods/paddle-checkout-open). No customer or
    address: the transaction is `draft` and Paddle's checkout collects them
    (https://developer.paddle.com/api-reference/transactions/create-transaction). The API answers the transaction as
    `order_id`, the client-side token as `key_id` and `environment`; the web loads Paddle.js
    (`https://cdn.paddle.com/paddle/v2/paddle.js`), `Paddle.Environment.set('sandbox')` for a test account,
    `Paddle.Initialize({ token })`, `Paddle.Checkout.open({ transactionId })` (overlay); after `checkout.completed`
    it confirms with our checkout id. Verification fetches the transaction (`include=address`): `paid` or
    `completed`, our currency, the `subtotal` = our amount before tax.
  - **Our records.** The subscription is `billed_externally` (migration 0870): our renewal job never charges it
    (`next_charge_at` null), the scheduler gives Paddle's renewal 24 hours after the period end before our grace
    starts, and no GST invoice of ours is issued for its payments. Paddle's subscription id (`sub_...`, created when
    the transaction completes) is its "mandate" token. Each payment keeps Paddle's invoice number, its total with
    Paddle's tax (`provider_amount_total`) and the customer's country Paddle collected (`payer_country`).
  - **Renewals, dunning and cancellation follow Paddle.** Webhooks (signed, the event id once per provider, the state
    always FETCHED): `transaction.completed` / `.paid` of a renewal (no payment of ours yet) is recorded as the renewal
    payment of the period Paddle bills (`billing_period`), then marked paid like any payment (the period moves, the plan
    row); `transaction.payment_failed` records nothing (Paddle retries); `subscription.past_due` starts our grace (as
    our own unpaid period end: the Administrators' notice, the mail); `subscription.canceled` / `.paused` or a scheduled
    cancellation or pause ends ours at the period end (Free after the grace, ED-77's rule); a cancellation removed at
    Paddle is removed here; in the grace ours runs out whatever Paddle does; when the grace lapses, Paddle's
    subscription is cancelled at once (it must not collect for a plan that is Free). Cancel from our page calls
    `POST /subscriptions/{id}/cancel` with `effective_from: next_billing_period` FIRST (a refusal or an outage: `502`,
    nothing changed). "Approve your renewal" and "Pay now" do not apply: after a failed renewal the plan page links
    Paddle's page to update the payment method (`management_urls.update_payment_method`, fetched each time).
  - **Change of plan** on a live Paddle subscription changes the SAME subscription: `PATCH /subscriptions/{id}` with
    the complete item list (our price in its currency for the new plan's product) and `proration_billing_mode:
    prorated_next_billing_period`: Paddle works out the difference now and bills it with the next renewal, so nothing
    can fail now; ours and the plan row change at once. Refused while past due (Paddle: "You can't update a
    subscription that's past_due") and when it ends at the period end. A customer who leaves Paddle (another provider
    or currency) buys anew, which replaces the Paddle subscription (cancelled at once) as for every provider.
  - **Refunds** by the operator are Paddle adjustments (`POST /adjustments`, `action: refund`,
    https://developer.paddle.com/api-reference/adjustments/create-adjustment): the whole payment `type: full` (Paddle
    gives back the grand total, its tax included); a part `type: partial` on the line item with its tax in proportion
    (our amount x grand total / subtotal). "Must be approved by Paddle in most cases": `pending` until
    `adjustment.updated` says `approved` (processed) or `rejected` (failed, the amount released). Paddle issues the
    credit note; none of ours.
  - **Invoices.** `GET /v1/plan/invoices` lists Paddle's invoices beside ours (`issuer: paddle`: its number, its total
    with tax, our price before tax, our GST columns 0, `supply_type` `export`: for us the sale to the Merchant of
    Record is an export of services). Its PDF is fetched through our API (`GET /transactions/{id}/invoice`, a link that
    "expires after an hour", downloaded at once), so the web downloads it like ours.
  - **Webhook signature** (https://developer.paddle.com/webhooks/signature-verification): `Paddle-Signature:
    ts=...;h1=...`, `h1` the hex HMAC-SHA256 of `ts:raw body` under the secret key, compared in constant time; any
    `h1` may match (secret rotation). `ts` within **5 minutes** of our clock: Paddle's SDKs default to 5 seconds; we
    allow clock skew because a replay inside the window is harmless (the event id is recorded once, the state fetched).
  - **Routing and India.** Paddle's currencies are its supported list WITHOUT INR (32; "Currencies accepted" defaults
    to USD, EUR, GBP). For a paying country outside India it is offered FIRST (preselected); in India never. A customer
    the evidence already places in India (the billing country, the client address's country, the card country of the
    organisation's last payment) is refused before anything is recorded (`409 payment-location-mismatch`, "Nothing was
    charged"). After the payment, Paddle's collected country is evidence like the billing country (ED-88 amendment,
    payments.md 6b): India refuses the payment, refunds it in full through Paddle and ends Paddle's subscription at once;
    the plan page says why.
- **Rationale.** A Merchant of Record exists so that we never register for VAT or sales tax abroad; letting it run the
  subscription (instead of charging a token ourselves) is how Paddle works and keeps its tax, invoices and dunning
  consistent. Following its webhooks with the state fetched each time is the engine's existing rule (ED-85) and makes
  late, repeated and out-of-order deliveries harmless ("We can't guarantee the order of delivery",
  https://developer.paddle.com/webhooks/about/respond-to-webhooks). Non-catalog prices keep ONE price list (ED-88)
  without a per-currency catalogue sync.
- **Rejected.** A catalog price per plan, period and currency synchronised by an operator action (Paddle's overrides
  are per country, not per currency; a sync job could drift from the list); charging Paddle-saved payment methods from
  our scheduler (Paddle renews itself; we would be the seller again); Paddle's own invoice numbers in our GST series
  (they are its invoices); immediate proration (`prorated_immediately` creates a charge that can fail mid-change).
- **Consequences.** Migration 0870 (expand-only: the kind in five checks and the plan row's, three nullable columns,
  one with a constant default). Contract additive (block `[PADDLE]`): the kind `paddle` in every enum of provider
  kinds, `CardSubscription.merchant_of_record` and its `update_payment_url`, `PlanInvoice.issuer`, the provider
  settings `tax_category` and `product_ids` (Paddle only), `502` on Cancel. Setting `PADDLE_API_BASE_URL` (tests and
  the fake only). Web: the Paddle.js overlay, the plan page's Paddle lines and invoice marks, the operator's Paddle
  fields (texts in six languages); the edge's `payment=` permission for Paddle's checkout frames. Tests: unit
  `billing/paddle/paddle.test.ts` on Paddle-shaped fixtures; e2e `test/billing/paddle.e2e.test.ts` against
  `test/support/fake-paddle.ts`; `scripts/paddle-live-test.mjs` (opt-in, sandbox keys from the environment).
- **Not verified until the sandbox exists** (FOUNDER-TODO): that a transaction with a non-catalog price and a product
  id is accepted as sent and its subscription renews at that price; `tax_mode: external` on a non-catalog price;
  that an API-created transaction's `custom_data` is copied to the subscription (documented for Paddle.js checkouts);
  the exact `payments[].method_details` shape; that the transaction answers `subscription_id` when it completes (the
  `subscription.created` event links it otherwise); Paddle.js's hosts for a future script policy; the partial
  adjustment amount (tax included or not); the error code of cancelling a cancelled subscription (we fetch first).
- **Founder questions** (each with a recommendation; built as recommended):
  1. **Proration** of a plan change: Paddle's `prorated_next_billing_period`. Recommendation: keep (nothing charged
     mid-change; an upgrade is billed with the next renewal).
  2. **Webhook tolerance** 5 minutes. Recommendation: keep.
  3. **Tax category** `saas`. Recommendation: confirm it is enabled on the Paddle account (else choose `standard`).
  4. **Version**: INTERNATIONAL-PLAN step 4 named 0.9.0; this is built as unreleased in 0.8.4. Recommendation: release
     it as 0.9.0 once the sandbox check passed.
- **Milestone.** International plan step 4 (unreleased, in 0.8.4).

## ED-92. An enforcing Content Security Policy for the three static sites, hardened containers and a nightly DAST

- **Context** (security review 2026-12 SR-16 and the ASVS L2 re-walk; M6-SEC-03; released in 0.8.5, AUDIT B.119).
  The web app, the website and the docs are Next.js static exports. Each page carries its own inline bootstrap
  scripts (the theme snippet, the chunk list and the page's data), so a script policy needs per-page hashes: 77
  different inline scripts in the web export, 125 on the website, 886 in the docs. One header listing all of them
  would grow with every page and allow every page's scripts everywhere. The containers ran as `node` but with a
  writable root filesystem and Docker's default capabilities. No dynamic scan (DAST) existed.
- **Decision.**
  - **The policy is built with the export.** `pnpm build` of each app (`scripts/apply-csp.mjs`, shared code in
    `scripts/lib/export-csp.mjs`) hashes every runnable inline script of every HTML file (SHA-256) and writes a
    `<meta http-equiv="Content-Security-Policy">` right after `<meta charset>`: `script-src` with `'self'`, the
    page's hashes and (web only) the payment providers' script hosts; the website's meta also names the API origin
    in `connect-src` (its live prices). A meta CSP cannot carry `frame-ancestors`, `report-uri` or `sandbox`; those
    stay in the header.
  - **The header is the rest.** Our static servers (and the production web image) send `default-src 'none'` and
    every other directive explicitly, and for an HTML page add the page's meta directives to the header
    (`pageCsp`): the browser then enforces one complete policy. A page without a meta tag gets no `script-src` at all
    (scripts blocked: fails closed); a non-HTML answer gets a fallback `script-src` without hashes (workers,
    WebAssembly). An edge that cannot send per-page headers (Caddy, CloudFront) sends the header without
    `default-src` and leaves `script-src` to the meta (`webCsp({ defaultSrc: false })`, ADR 0002 amendment
    2026-12-17).
  - **Web app.** `script-src 'self' 'wasm-unsafe-eval'` (the ZXing WebAssembly fallback of camera scanning)
    `https://checkout.razorpay.com https://sdk.cashfree.com https://cdn.paddle.com` + hashes; `frame-src
    https://api.razorpay.com https://buy.paddle.com https://sandbox-buy.paddle.com`; `connect-src 'self'` + the files
    origin and API origin from configuration (`--files-origin`/`WEB_FILES_ORIGIN`, `--api-origin`/`WEB_API_ORIGIN`)
    + the providers' API hosts; `img-src 'self' data: blob:` + files origin + the providers' image hosts;
    `form-action 'self' https://sandbox.cashfree.com https://api.cashfree.com https://*.payu.in` (PayU is a form
    post, Cashfree's redirect fallback); `object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;
    `upgrade-insecure-requests` and HSTS only over HTTPS. Zod runs without its `Function` probe
    (`z.config({ jitless: true })`, `validateWithoutEval` in `@assettracker/schemas`), so no `'unsafe-eval'`.
  - **`style-src 'unsafe-inline'` stays** for the web app and the docs (React and the UI library write style
    attributes into the exported HTML; Redoc uses styled-components). Scripts are the injection risk and are locked;
    the website needs no inline style and sends `style-src 'self'`.
  - **More headers**: `Cross-Origin-Resource-Policy: same-origin`, `Origin-Agent-Cluster: ?1`,
    `X-Permitted-Cross-Domain-Policies: none` on all three sites (CORP and the last one also on the API);
    `Permissions-Policy` also denies usb, serial, hid, bluetooth, midi and display-capture. **Not sent**:
    `Cross-Origin-Embedder-Policy` (would block the providers' scripts and frames; no cross-origin isolation is
    needed); COOP stays `same-origin-allow-popups` (provider popups report to the opener).
  - **A production web image** (`apps/web/Dockerfile` target `runtime`): Node's static server with the export, the
    headers and the per-page policy, `/v1` proxied to the API, as user `node` on port 8080. It is what the DAST scans
    and the candidate web edge on Coolify (plan decision 35); compose service `web-static` (profile `static`).
  - **Containers** (`docker-compose.yml` anchors `x-locked-down` and `x-hardened`): migrate, api, worker, scheduler
    and web-static run read-only (`read_only`, `API_READ_ONLY=false` to switch off), with every capability dropped
    and `no-new-privileges`; `/tmp` is a 256 MB tmpfs for api, migrate and scheduler, and a named volume for the
    worker (data exports and imports can be larger than memory). `scripts/ci/compose-smoke.sh` asserts all of it.
  - **DAST**: `scripts/ci/dast.sh` (OWASP ZAP 2.17.1 pinned by digest) starts its own stack, runs the baseline scan
    of `web-static` and the API scan of `docs/engineering/openapi.yaml` with an API key of the demo Owner, and fails
    on any finding not triaged in `docker/zap/baseline.conf` or `docker/zap/api.conf`. Nightly and on demand
    (`.github/workflows/dast.yml`), never on pull requests, no secrets.
- **Founder decisions** (recommendations taken; change any of them):
  1. CSP is **enforcing** from the start, not report-only. Recommendation: keep (every mock and real e2e run reports
     violations and fails, so a regression is caught before release).
  2. The Cloud web edge: the Node image `web-static` behind Coolify's proxy, or Caddy/CloudFront with the meta-only
     variant. Recommendation: the Node image (one tested header path).
  3. The providers' real sandboxes were not opened under the policy (no accounts here; stand-ins with the providers'
     hosts in the mocks). Recommendation: open each real checkout once on staging and watch the console (FOUNDER-TODO).
- **Milestone.** M6-SEC-03 (released in 0.8.5).

## ED-93. Retention periods for the records kept forever, and the "New sign-in" email's device rule

- **Context** (lawyer brief F-1, F-2, F-3, F-6, F-7, F-8, F-9; released in 0.8.5, AUDIT B.121). Ended sessions
  (IP, user agent), the security log, the operator audit and operator sessions, notifications and Contact support
  messages had no expiry; ended sign-ups were swept only by about 1 in 100 later sign-ups. The `auth.new-login`
  template existed but was never sent. Erasure left the organisation's sign-up email in `tenant_plan`. Administrators
  could not erase a person without a login, and sign-up recorded no acceptance of the Terms.
- **Decision.**
  - **Record retention** (`src/retention/record-retention.ts`): the scheduler's daily `maintenance.partition-rotate`
    job (after the audit retention) and `cli retention:run` delete, as `app_retention`, sessions and operator sessions
    90 days after they ENDED (`least(expires_at, idle_expires_at, revoked_at)`), `security_event` older than 12
    months, `operator_audit` older than 24 months except `operator.organisation.purged`, `operator.person.erased` and
    `operator.billing.*`, notifications and their deliveries older than 12 months, Contact support messages (and the
    console's copy) 24 months after their last change, and sign-ups: secrets cleared (status `expired`) one day after
    expiry, the row deleted 30 days after it ended. Each period is an environment variable (`RETENTION_SESSION_DAYS`,
    `RETENTION_SECURITY_EVENT_MONTHS`, `RETENTION_OPERATOR_AUDIT_MONTHS`, `RETENTION_NOTIFICATION_MONTHS`,
    `RETENTION_SUPPORT_REQUEST_MONTHS`, `RETENTION_SIGNUP_DAYS`) and a PROPOSAL to confirm with the lawyer. Batches of
    `RETENTION_BATCH_SIZE` (5000), one transaction each with an operator audit row
    `operator.retention.records_purged` (table, count, cutoff); idempotent. The sign-up service's inline 1 % sweep is
    removed. Request logs are not the application's: the Cloud set-up keeps them 30 days at most (runbook
    `request-log-retention.md`). Migration 0880 gives the retention role exactly the columns it needs (role audit
    updated both ways).
  - **New sign-in email** (`src/auth/new-device.service.ts`): a device key is the SHA-256 of `device-v1:<kind>:<id>`,
    where the id is a random 32-byte cookie `__Host-at_device` (HttpOnly, SameSite=Lax, 400 days; set at the first
    browser sign-in) or the phone app's own random device id. No IP address, user agent or fingerprint is a key.
    Stored on `identity.session.device_key` (copied on rotation). After a sign-in completes (password, or the second
    factor; browser and phone), the email is sent inside the sign-in's tenant transaction when: the login already has
    a keyed session (accounts from before 0.8.5, and the first sign-in of a new account, are recorded quietly); no
    session of the login with that key was created in the last `NEW_LOGIN_KNOWN_DEVICE_DAYS` (90); and fewer than
    `NEW_LOGIN_MAILS_PER_HOUR` (3; 0 = off) sessions of the login mailed in the last hour
    (`session.new_login_mailed_at`). Support sessions and organisation switches never mail. The email names the time,
    the phone's name or the browser and system, and a "This wasn't me: secure my account" link to Account >
    Security; no IP address and no place (no location lookup).
  - **Erasure from the web app**: `POST /v1/people/{id}/erase` (Administrator, `organisation:manage`; never an API
    key) writes `app.person_erasure` and wakes the scheduler (`person.erasure-requested`); the api never holds the
    retention role. The scheduler (and the hourly `account.deletion-erase` run) erases with the same code as
    `person:erase`, refusing a person with a login and the operator-only cases (the only Administrator, a running full
    export, an organisation being purged). Erasure now also clears `tenant_plan.signup_email`,
    `tenant_overview.owner_email` and the sign-ups and organisation-less security events of the address.
  - **Terms acceptance**: `accept_terms: true` is required by `POST /v1/signup` (422 otherwise); the time and
    `LEGAL_TERMS_VERSION` (a date, default `2026-12-17`; `2026-12-29` since the published texts of that day) are stored on the sign-up and copied to the login.
- **Founder decisions** (recommendations taken; change any of them):
  1. The periods above (proposals). Recommendation: keep until the lawyer answers (lawyer brief section 7 question 6).
  2. No forced re-acceptance of the Terms for existing accounts and invited people. Recommendation: ask the lawyer
     (question 14) and build a re-acceptance only if required.
  3. Clearing the sign-up email at erasure frees that address for a new Free organisation. Recommendation: accept.
- **Milestone.** Lawyer brief F-items (released in 0.8.5).

## ED-94. Cancelling an organisation (purge after a window, legal hold, tombstone) and the storage clean-up after 12 months over the plan

- **Context** (M6-TOPS-02 and M6-TOPS-05; released in 0.8.5, AUDIT B.122). An organisation could only be suspended
  (data kept forever) or purged by hand with the CLI `tenant:purge`. Nothing remembered that a customer had left,
  nothing deleted the data after a while, and nothing protected an organisation whose data must be kept for a legal
  matter. Separately, ED-81 (amended 2026-12-10) promised that an organisation 12 months continuously over its plan's
  file storage has its oldest files removed down to the limit, after warnings and a data export; it was not built.
- **Decision (cancel).**
  - **Cancelled is a suspension with a date.** Cancel organisation... (operator console, `POST
    /v1/operator/organisations/{id}/cancel`, reason required, `retention_days` 7 to 365, default
    `ORGANISATION_CANCEL_RETENTION_DAYS` = 30) sets the directory status to `suspended` and writes
    `identity.tenant_lifecycle` (`cancelled_at`, `purge_after`, `cancelled_from`, `cancel_reason`, `cancelled_by`). No
    new status value: every refusal of a suspension applies unchanged (sign-in, sessions, phone tokens, API keys:
    `403 tenant-inactive`; jobs skipped; the scheduler fans out to active organisations only). Its data is kept until
    `purge_after`. Reactivate is refused while cancelled (`409`).
    *Amended 2026-12-30 (B.162):* `retention_days` is 30 to 365, the setting at least 30, and the purge never runs less
    than 30 days after the cancellation (the Privacy policy and Terms say 30); the `export.sweep` and `data_export.sweep`
    jobs also run while an organisation is suspended.
  - **Undo cancel** (`POST .../undo-cancel`) clears the cancellation and returns to the status before it (`active`,
    or still `suspended`), until the purge has started (`pending_deletion`: `409`). Both actions are audited in the
    operator audit (`operator.organisation.cancel`, `operator.organisation.cancel_undone`), refusals too.
  - **Mails.** The Administrators (holders of `organisation:manage`, organisation-wide) are mailed at once in their
    own language (six languages) with the deletion day and how to get their data; 7 days before the purge
    (`ORGANISATION_PURGE_NOTICE_DAYS`) the daily job mails the last notice (`operator.organisation.purge_notice`). The
    purge never runs before that notice went out; a notice that went out late moves `purge_after` to 7 days after it;
    a notice no mail could be delivered for is not recorded and is tried again the next day.
  - **How the customer gets the data.** A cancelled organisation cannot sign in, so it cannot use Settings > Data
    export. The mails tell the Administrators to write to support (`SUPPORT_EMAIL`) before the deletion day; the
    operator runs `tenant:export --slug <slug> --out <file.zip>` (the same archive as Settings > Data export) and
    sends it over a secure channel. Cheaper than a special read-only sign-in, and the volume is small at this stage.
    (Founder question below.)
  - **The purge** (daily scheduler job `tenant.lifecycle`, as the retention role, on its own pool from
    `RETENTION_DATABASE_URL`): a cancelled organisation past `purge_after`, notified, not on legal hold, is claimed
    (its lifecycle row locked `FOR UPDATE`, conditions checked again, status `pending_deletion`) and purged by the
    existing `purgeTenant` (every row, file, sign-in and the directory; operator audit `operator.organisation.purged`
    with subject `scheduler`). A failed purge leaves the organisation `pending_deletion` (refused everywhere) and is
    run again the next day. It never touches an organisation that is not cancelled. Idempotent.
  - **Tombstone** (`identity.tenant_tombstone`, written in the purge's own transaction, also by the CLI
    `tenant:purge`): the organisation id, SHA-256 of the lower-cased slug and of the name (so "did organisation X
    exist and when was it deleted" can be answered for someone who knows the name, without storing it), the plan,
    created / cancelled / purge-due / purged times, who purged (`scheduler` or `cli`) and the counts of rows and files
    deleted. No personal data. Kept indefinitely (to confirm with the lawyer).
  - **Legal hold** (`PUT .../legal-hold`, reason required to set): an organisation-wide flag on
    `identity.tenant_lifecycle`. While set, the daily job neither notifies nor purges, `tenant:purge` refuses, and the
    storage clean-up removes none of the organisation's files. Organisation-wide, not per file: the operator console
    never sees an organisation's files (ED-58), so a per-file hold could not be set by anyone who may set it.
    Audited (`operator.organisation.legal_hold`).
- **Decision (storage clean-up)**, exactly the M6-TOPS-05 rules, built **switched off** (`STORAGE_CLEANUP_ENABLED`,
  default `false`; then nothing is warned about and nothing is removed, and the plan and mails say nothing about it):
  - Daily per-organisation worker job `plan.storage-cleanup`, as the runtime role in the organisation's own short
    transactions (RLS: it can only see and remove that organisation's files). The rules are a pure function
    (`decideCleanup`): the earliest removal day is 12 months after `storage_over_since`; the first warning 30 days
    before, the second 7 days before (`plan.storage_cleanup_warning`, in the app and by mail, with the day and how many
    files and bytes would go); a warning that goes out late moves the day so that each warning keeps its full
    distance. The state lives on `app.plan_usage` and the event commits with it: a replay never warns twice.
  - **Export first**: the first warning starts a full data export (in the first Administrator's name; an export
    already running is used) and keeps its archive until 30 days after the removal day. The removal waits until it
    succeeded; a failed one is started again.
  - **Removal**: the oldest file first (by upload time), one at a time: its stored object and thumbnail are deleted,
    then the row is marked `removed_at` / `removed_reason = 'over_storage'` / `purged_at` (the counter drops) with the
    audit entry `attachment.removed_over_storage`, until the stored bytes are at or under the limit, never further.
    The record stays listed with its name and "removed" (`Attachment.removed`), no download. A run that stopped half
    way resumes: a file whose object went but whose row was not marked is the oldest again, its delete is a no-op and
    it is marked once.
  - **Never removed**: a file of an open or in-progress repair; a file of an asset counted by an open or in-progress
    stocktake; the signature of a check-out not returned; the file of an import that has not finished; a file
    uploaded in the last 30 days; and nothing of an organisation on legal hold. Asset and model pictures are files
    like the others (the spec names no exception; founder question below).
  - **Reset**: at or under the limit at any time (files deleted, a bigger plan or quota) ends the period; the state is
    cleared (`plan.storage_cleanup_cancelled`) and a later overage starts from zero.
  - **Skipped**: invoiced plans and Enterprise (an operator task), a legal hold, and a cancelled or suspended
    organisation (its jobs never run).
  - **Blocked**: when only never-removed files are left and it is still over, it stops, audits
    `plan.storage_cleanup_blocked` once, counts `storage_cleanup_total{result="blocked"}` (alert
    `StorageCleanupBlocked`) and tries again the next day.
- **Roles.** `app_operator`: SELECT, INSERT, UPDATE on `identity.tenant_lifecycle`. `app_retention`: SELECT, DELETE
  and UPDATE of `purge_after`, `purge_notice_at`, `updated_at` on it; SELECT, INSERT on `identity.tenant_tombstone`.
  `app_user`: SELECT of `tenant_id`, `legal_hold` only. Nobody updates or deletes a tombstone. The role audit checks
  all of it both ways.
- **Founder / lawyer questions** (recommendations taken; change any of them):
  1. The 30-day window after cancelling and the tombstone kept indefinitely: **to confirm with the lawyer** (Terms of
     Service and the privacy notice must state them). Recommendation: 30 days.
  2. The storage clean-up rule: **to confirm with the lawyer** before `STORAGE_CLEANUP_ENABLED=true` (F-11).
  3. Data export of a cancelled organisation by support (`tenant:export`) instead of an export-only sign-in.
     Recommendation: keep until the volume grows.
  4. Asset and model pictures may be removed by the clean-up like any file. Recommendation: keep (they are often the
     oldest and biggest; the record stays). Alternative: exclude pictures in use.
- **Milestone.** M6-TOPS-02, M6-TOPS-05 (released in 0.8.5).

## ED-95. Push notifications on the phone through Expo, and the App Review demo organisation

- **Context** (M6-MOBL-03 push notifications, Should, Cloud only; M6-MOBL-01 App Review demo tenant; unreleased, in
  0.8.5, AUDIT B.123). The phone app is built with Expo (ED-44) and runs in Expo Go until there is an Expo account; the
  stores' reviewers need a working account in a real organisation (Apple 2.1, Play "App access").
- **Decision: push.**
  - **Expo's push service** (`https://exp.host/--/api/v2/push/send` and `/getReceipts`), not FCM and APNs directly:
    one HTTP API for both platforms, no Firebase or Apple key on our servers (Expo holds the FCM and APNs credentials of
    the EAS project). `EXPO_ACCESS_TOKEN` (optional) when Expo's enhanced security is on. A new subprocessor
    (docs/legal/subprocessors.md): it receives the push token, a generic title, a fixed text and ids.
  - **Opt-in per phone, then per type.** The setting "Notifications on this phone" (Me) is off by default and explained
    first; the operating system's permission is asked only when it is turned on (never at start). The types follow the
    per-user preferences with a new **Phone** channel (`notification_preference.push`, null = the type's default).
    Defaults: **on** for what needs attention soon (attachment blocked, asset checked out to you, loan due soon and
    overdue, webhook paused, the plan notices (the storage clean-up warning of ED-94 included), account deleted and deletion cancelled, support session started),
    **off** for reports and digests (exports, data exports, label sheets, imports, low stock, licences and warranties
    expiring). The web shows the column only when the server sends push (`push_available`).
  - **The token belongs to one phone sign-in** (`app.push_device`, FORCE RLS: tenant, user, session, platform; the token
    encrypted with the SecretBox under `<tenant>:push:<row id>`, its SHA-256 for uniqueness; one token, one row: a
    token registered by another sign-in moves). It is deleted with the sign-in: every revocation path of
    `SessionService` (sign-out, revoke one or all, a new sign-in replacing the same device, password and MFA changes,
    disabling and deleting a user, an unverified MFA sign-in) registers an after-commit hook of the identity
    transaction (`afterIdentityCommit`) that deletes the rows in the tenant's own transaction (ED-61: an identity
    callback never opens a tenant transaction inside it). The row also carries the sign-in's absolute end, so a missed
    hook only leaves a row that is never used and is deleted by the next send. An erased person's rows go in the
    person erasure (retention role); a purge deletes the organisation's tables. Expo's `DeviceNotRegistered` (ticket or
    receipt) deletes the device at once.
  - **The worker sends, outside any transaction.** The notifier inserts `app.push_message` (one per notification and
    user, only for users with a live phone and the type on) and queues `push.send` in the same transaction. The job
    claims up to 100 due messages (`FOR UPDATE SKIP LOCKED`, so runs in parallel share them), builds one Expo message
    per phone (at most 10 per person), packs a message's phones into the same request (at most 100 per request), sends
    with no transaction open, then records the tickets. The client retries a network error, 429 and 5xx (3 attempts,
    1 s then 2 s); a batch still failing waits 1, 2, 4, 8 minutes and is given up after 5 attempts; a 4xx refusal fails
    at once. `push.receipts` every 15 minutes per organisation reads the receipts of tickets older than 15 minutes,
    forgets tickets after a day and pushes after 7 days, and requeues `push.send` for waiting messages. Each outcome is
    in the delivery log (channel `push`).
  - **Payloads**: a generic title per type in the user's language (`push.<type>` in the notification catalogues) and
    the fixed body "Open Asset Tracker to see it."; `data` holds `notification_id`, `type`, `entity_type`, `entity_id`
    only. A lock screen shows no asset, person or organisation detail. A tap opens the asset card (the app reads the
    asset by id to get its label code) or Home.
  - **Off unless `PUSH_ENABLED=true`** (Cloud). Self-hosted has no Expo project of its own; its phones get no setting.
  - **Expo Go**: the app loads `expo-notifications` lazily and only once the setting is on; on Android Expo Go cannot
    receive remote notifications since SDK 53, and a token needs the EAS project id: the setting says why it is not
    available. Real delivery needs an EAS build, so the Expo account (FOUNDER-TODO).
- **Decision: the App Review demo organisation.**
  - **A real Cloud organisation**, marked `tenant.settings.app_review = true` (only the CLI sets it), created and reset
    by `cli demo:review-tenant` with the demo seed's fake data (`seedTenantData` without its demo logins and webhooks)
    on Pro, plus an open stocktake and six label codes derived from the slug (the printed sheet stays valid).
  - **One reviewer login, Asset manager**: everything the app does, nothing of users, roles, API keys, webhooks,
    integrations, the plan, billing or the organisation's settings. On top of the role (`AppReviewPolicy`): MFA
    enrolment refused and the organisation's MFA policy ignored (the next reviewer must get in), Create an organisation
    and Join refused. Delete my account stays allowed (Apple tests it); the reset restores the login.
  - **The password** is generated and printed once (only the hash stored), kept across resets, renewed only by
    `--new-password` (which ends the old sign-ins and removes their phone tokens).
  - **The reset** deletes, as the retention role in one writable-CTE statement under the organisation's RLS context,
    every tenant table but the organisation's skeleton and the login (tenant, company, roles and tenant-wide
    assignments, the user, status labels, label templates, notification choices, plan usage, onboarding, job ledgers,
    mail queue, support access, phones) and the login's identity side rows a reviewer could add (MFA, API keys,
    invitations, reset links, deletion requests, external identities), plus the stored files; then writes the demo data
    in one tenant transaction. Idempotent. Nightly at 03:00 UTC with `APP_REVIEW_NIGHTLY_RESET` and
    `APP_REVIEW_TENANT_SLUG` (scheduler, system job `app_review.reset`).
  - **Refused** for any organisation not marked `app_review`: a typo never wipes a customer.
- **Alternatives rejected.** FCM and APNs directly (two credentials on our servers, two APIs; Expo's service is free
  and already what the Expo toolchain expects). A push on by default (Apple and Android 13 require a prompt; the client
  asked for opt-in). Asset tags or names in the payload (visible on a locked phone). A reviewer with the Administrator
  role (could change billing or delete users). A local seed file of fixed passwords (secrets in the repository).
- **Consequences.** Expo becomes a subprocessor once switched on. Real delivery is untested until the EAS build;
  everything up to Expo is tested against a fake of its API (`test/support/fake-expo-push.ts`).

## ED-96. Usage and errors per organisation: counted in memory, stored per hour by the operator role

- **Context** (M6-TOPS-03, the last open item; released in 0.8.5, AUDIT B.124). The operator needs to see which
  organisation is noisy (many requests, errors, 429s, slow) without reading logs: the request logs hold IP addresses
  and user agents and are not kept by us, and Prometheus must not carry `tenant_id` labels (cardinality). Writing a row
  per request would double the database work of every request.
- **Decision.**
  - **Count in memory, flush every minute.** Each process (api, worker, scheduler) keeps a map of organisation x UTC
    hour (requests, 4xx, 5xx, 429, total ms, 12 latency buckets 5 ms .. 10 s plus overflow for p95, per route pattern
    requests/errors/ms, per queue completed/failed/skipped/ms). Every `USAGE_FLUSH_SECONDS` (60) it is added to
    `identity.tenant_usage_hourly` in ONE transaction: missing rows inserted (`on conflict do nothing`), the rows
    locked in key order (`for update`, no deadlock between processes), counts added, JSON maps merged in code and
    capped (25 route patterns per organisation-hour ranked by total time, the rest summed as "(other)"; 40 queues). A
    failed flush puts the counts back (at most 20,000 pending organisation-hours per process). The last flush runs at
    shutdown (5 s at most). Only the route PATTERN (`/v1/assets/:id`), never the URL; no user, IP or email.
  - **The operator role writes, in every process.** Each process opens a pool of 2 on `OPERATOR_DATABASE_URL`
    (app_operator). Not app_user: the runtime role never writes control-plane tables; not app_identity: the worker
    has none. Without `OPERATOR_DATABASE_URL`, or with `USAGE_RECORDING=false`, nothing is recorded.
  - **No RLS, schema `identity`.** The tables are control-plane data read across organisations by the console (like
    `tenant_overview`): app_operator select/insert/update/delete, app_retention select/delete; app_user has no grant.
    No foreign key to the directory (a purge deletes the rows explicitly, `IDENTITY_TENANT_TABLES`).
  - **Retention without partitions.** The scheduler's hourly `usage.rollup` writes the last two complete UTC days into
    `tenant_usage_daily` (idempotent), then deletes hours older than 30 days and days older than 13 months in batches
    of 10,000. Size: one row per active organisation-hour (about 1 KB with routes): 250 organisations x 720 hours =
    180,000 rows, small enough for plain deletes; partitions can come later without an API change.
  - **The list reads a summary.** `usage.summary` (every 5 minutes) recomputes `tenant_usage_summary` (24 h and 7 d:
    requests, 4xx, 5xx, 429, p95), which `GET /v1/operator/organisations` joins for the Usage column, its sorts and
    the `usage` filter; "errors" sorts by 5xx.
  - **Reading one organisation is audited** (`operator.organisation.usage_viewed`), the list is not (no console list
    is).
  - **Prometheus stays tenant-free by default.** `USAGE_METRICS_TOP_N` (0 = off, at most 50) adds two gauges with
    `tenant_id` for the top N organisations of the summary, api role only, refreshed at most every 60 s and reset
    each time, so the series count is bounded by N.
- **Consequences.** A process that crashes loses at most a minute of counts. Per-hour numbers are exact sums across
  processes; p95 is interpolated within a bucket (good to about a bucket's width). Overhead measured: about 0.45 µs
  per request; a flush of 200 organisation-hours 15 to 18 ms. Each process holds up to 2 more database connections
  (opened when it first flushes): 6 more for api, worker and scheduler, inside the capacity model's margin. The
  e2e apps start with `USAGE_RECORDING=false` (a pool per test app exhausted a 100-connection test server); only
  `test/operator/usage` turns it on.
- **Milestone.** M6-TOPS-03 (released in 0.8.5).

## ED-97. The server set-up for Coolify: one compose file, our own web image and PgBouncer, a managed PostgreSQL (amended 2026-12-18: PostgreSQL on the server)

- **Context** (F-16, plan decisions 32 and 35, M4-CLD-01, M6-INF-03 in its Coolify form; released in 0.8.6, AUDIT
  B.126). The beta runs on one server in India under Coolify with a managed PostgreSQL, the files in Cloudflare R2 and
  an SMTP provider (FOUNDER-TODO "Choose the cloud set-up"). Until now only the development stack existed
  (`docker-compose.yml`, dummy credentials, published ports, MinIO and Mailpit). ED-92 left the web edge open (the
  production web image, or Caddy).
- **Decision.**
  - **One production compose file**, `deploy/coolify/docker-compose.yml`, deployed by Coolify's Docker Compose build
    pack from the Git commit: pgbouncer, clamav, the one-shot `migrate`, api, worker, scheduler, web, site, docs. Every
    setting from the environment (`${VAR}`; required ones `${VAR:?...}`, so a missing value stops the deploy with its
    name); the explained list is `deploy/coolify/.env.example`; no secret in any file. The master key is a
    file on the server (`MASTER_KEY_FILE_PATH`, uid 1000, mode 0400; plan decision 35), mounted read-only as a compose
    secret; it never goes into Coolify's variables. Compose secrets made from a variable were tried first: compose
    copies them into the container, which a read-only container refuses (found by the local test).
  - **The web edge is the production web image** (ED-92 founder decision 2, as recommended): web, site and docs are
    Node static servers with their headers and each page's CSP; `apps/site/Dockerfile` and `apps/docs/Dockerfile` are
    new, the web image takes its `NEXT_PUBLIC_*` build settings as build arguments. Coolify's Traefik routes by labels
    in the file: `app.<domain>` `/v1`, `/healthz`, `/readyz` straight to the api (HSTS added by a Traefik middleware,
    since the API leaves HSTS to the edge), everything else of `app.<domain>` to web, `<domain>` to site,
    `docs.<domain>` to docs, port 80 redirected to HTTPS. No container publishes a port.
  - **Our own PgBouncer** in front of the managed database (not the provider's pooler): transaction pooling with
    `max_prepared_statements = 100`, an empty reset query and `ignore_startup_parameters`, as the isolation suite
    validated; pool 24 per role (capacity.md) and `max_db_connections` 80 in all. Its config and user list are written
    to a RAM disk from the environment at each start (read-only container, nothing mounted). TLS to the database:
    `require` (encrypted), `verify-full` once the provider's CA file is mounted.
  - **Migrations are a one-shot service** every deploy waits for (`service_completed_successfully`), DIRECT to the
    database as `app_owner`; expand-only migrations keep the running release working meanwhile. The roles are created
    once by the founder with `docker/postgres/init/01-roles.sql` and generated passwords (runbook section 5).
  - **Locked down as in development** (AUDIT B.119): our containers non-root, read-only, no capabilities,
    no-new-privileges, `/tmp` a RAM disk (the worker's on a volume); ClamAV keeps its own user switching (third-party
    image) with no-new-privileges. **Resource limits** for 4 vCPU / 8 GB with the database elsewhere: api 3 CPUs /
    1.5 GB, worker 2 / 768 MB, scheduler 1 / 512 MB, ClamAV 1 / 2 GB, PgBouncer 128 MB, each static site 128-256 MB
    (about 5.4 GB, leaving Coolify and the page cache the rest); limits, not reservations.
  - **`TRUST_PROXY=1`**: Coolify's Traefik is the one hop (it replaces any `X-Forwarded-For` from an untrusted client);
    DNS records stay "DNS only" at Cloudflare.
  - **`files.<domain>` is not used yet**: R2's signed links work only on its `r2.cloudflarestorage.com` address, which
    is already cookie-less and apart from the app; the name is kept for a CDN later.
  - **Tested on one machine** (`deploy/coolify/local-test.sh`): the same file with stand-ins (PostgreSQL, MinIO,
    Mailpit, Traefik v3.5.3 with Coolify's entry point names), fake domains through `curl --resolve`, the container
    checks and `deploy/coolify/smoke.sh` (also the after-deploy check against the real server).
- **Consequences.** A deploy recreates changed containers: the api is away 10-30 seconds per deploy (about 12 seconds measured locally) (Coolify does not
  roll compose services); zero downtime waits for the launch server (two api containers, or the api as its own
  Coolify application). Images are built on the server (CPU for some minutes per deploy; a Coolify build server or
  CI-built images later). The web, site and docs images carry the domain, so a domain change is a rebuild.
- **Open questions for the founder.**
  1. Decision 35 as amended (2026-12-10) puts PostgreSQL **on the server**; FOUNDER-TODO and this task assume a
     **managed** PostgreSQL. The file supports both (the runbook's section 5 has the on-server variant with
     pgBackRest). Recommendation: managed (backups and point-in-time restore are the provider's; less to run alone).
     **Answered 2026-12-18: on the server** (amendment below).
  2. With a managed database, the nightly logical dump to R2 (the second line of backups) needs a role that can read
     past row-level security; whether the provider's admin user may is to check with the chosen provider.
     **Moot with the database on the server** (the superuser dumps; amendment below).
  3. `POSTGRES_SSLMODE=no-verify` on the provider's private network for the beta, `verify-full` with the CA file
     before the launch. Recommendation: accept for the beta. **2026-12-18:** `disable` with the database on the server
     (amendment below); the question returns with a managed database.
- **Milestone.** M4 Cloud beta (F-16); released in 0.8.6.
- **Amended 2026-12-18 (founder: "Database: on the server itself for now; we will think later about a managed
  database"; AUDIT B.128; released in 0.8.6).** Open question 1 is answered: PostgreSQL runs on the Coolify
  server, as plan decision 35 amended on 2026-12-10 already said.
  - **Its own Coolify resource**, `deploy/coolify/database.yml`, not a service of the app's file. Considered: a
    `postgres` service in the app's compose file (one resource, no network setting). Chosen against it because Coolify
    redeploys a compose resource as a whole (each deploy rebuilds its images and recreates changed containers, and
    "Include Source Commit" changes every container's environment), so every app deploy or rollback would also restart
    the database; a separate resource has its own deploys, its own scheduled tasks (the backups) and its own volumes,
    and the move to a managed database stays one variable (`POSTGRES_HOST`) with no edit to the app's file. The cost:
    both resources turn on Coolify's "Connect to predefined network", and the app names the database by its container
    name `postgres-<resource id>`. Coolify's one-click PostgreSQL was not used: its backups are `pg_dump`s (no WAL
    archiving, RPO a day instead of a minute) and its image has no pgBackRest. (The predefined network and the name
    `postgres-<resource id>` are replaced: ED-104.)
  - **The image is the restore drill's** (`docker/backup/Dockerfile`, B.117: the pinned `postgres:18` digest of the
    whole repository, built 2026-11-12, PostgreSQL 18.7, with pgBackRest 2.60.1 of 2026-11-17), now built from the
    repository root so that it also carries `docker/postgres/init/01-roles.sql`, a `pg_hba.conf` and `at-roles`; the
    drill and `compose.backup.yml` build it the same way.
  - **Locked down as far as PostgreSQL allows:** runs as `postgres` from the start (no root step, no capability; the
    named volumes take the image's ownership), read-only root filesystem, RAM disks for the socket directory and
    `/tmp`, `no-new-privileges`, `init: true` (pgBackRest's asynchronous archiver), no published port. Its own
    `pg_hba.conf` (`hba_file`): the superuser only through the Unix socket as the OS user `postgres` (peer, so
    `docker exec`), the five application roles only to the database `app` from the server's Docker networks
    (`samenet`) with SCRAM, everything else (replication included) refused. The superuser's password is set at the first
    start but cannot be used over the network (tested).
  - **The roles** are made on the first start of an empty data directory (`docker-entrypoint-initdb.d` runs `at-roles`:
    `01-roles.sql` with the passwords from the environment through psql's `\getenv`, never on a command line); after a
    password change, `docker exec <database> at-roles`.
  - **No TLS between the app and the database** (`POSTGRES_SSLMODE=disable`, `PGBOUNCER_SERVER_TLS_SSLMODE=disable`, the
    new defaults; `ssl=off`): the traffic stays on a Docker network inside one kernel; anyone who could read it is root
    on the server, where the data files and the master key are anyway. A managed database later sets `require` /
    `no-verify` or `verify-full` again.
  - **Backups as B.117 designed them:** WAL archived to R2 (amended 2026-12-21, below) at least every minute
    (`archive_timeout=60`), encrypted before upload; Coolify Scheduled Tasks of the database resource: the nightly
    `at-backup` (full, expiry past 35 days, the encrypted logical dump, the metrics, the heartbeat), a midday
    `at-backup diff` (half a day of WAL at most to replay) and `at-backup-metrics` every 5 minutes into a
    `backup-metrics` volume Grafana Alloy reads. Open question 2 disappears: the on-server superuser dumps past
    row-level security.
  - **Restore on the server: `deploy/coolify/db-restore.sh`** (new): from the database container's own image, settings
    and volumes, it stops the database, moves the data directory aside (never deletes it), runs `at-restore`, starts the
    database and waits until it accepts writes, with the time of each step. The local test runs it after deleting the
    database's volume.
  - **Sizes.** PostgreSQL's settings and every container's memory limit come from variables. The defaults fit
    4 vCPU / 8 GB (PostgreSQL 1.75 GB with `shared_buffers` 512 MB, `effective_cache_size` 1.5 GB, `max_connections`
    120, `work_mem` 8 MB, `max_parallel_workers_per_gather` 1, `random_page_cost` 1.1, `wal_compression` zstd,
    `max_wal_size` 2 GB; ClamAV 1.5 GB with its signatures reloaded in place; api 1 GB; worker 512 MB; scheduler
    512 MB; PgBouncer 64 MB; web 128 MB; site and docs 96 MB each: 5.6 GB), the values for 8 vCPU / 16 GB are in the
    two `.env.example` files (PostgreSQL 5 GB with 1.5 GB of shared buffers; 11.1 GB in all). With Coolify, GlitchTip
    and Alloy the 8 GB server is full before Coolify builds an image (2-3 GB per deploy), so the **recommended server
    becomes 8 vCPU / 16 GB / 320 GB** (about $96 a month, less than the earlier 8 GB server plus a managed database;
    **decided by the founder 2026-12-18**, with the midday differential backup kept);
    4 vCPU / 8 GB stays possible with GlitchTip outside and a swap file (deploy-coolify.md section 3, capacity.md
    section 7).
  - **The managed database stays the later path** (deploy-coolify.md section 16): a dump and restore in three sections
    with the forced row-level security switched off for the data load only, then `POSTGRES_HOST` and the TLS variables;
    minutes of downtime at the beta's size.
  - **Tested locally** (B.128): `local-test.sh` with the production database file itself: the roles made on the first start, the superuser refused over the network, a full backup and the logical dump in 3.4 s, a change only the WAL held, the database's volume deleted and restored into a new one by `db-restore.sh` (19.2 s for the database, 50.2 s until the app answered `/readyz` through the proxy), the change there, `smoke.sh` passing before and after; 135 checks, none failed.
  - **Amended 2026-12-21: one R2 bucket** (the client can only use one; two were recommended). The bucket is `axemtra`:
    the files under `tenants/` (the storage keys, unchanged), the backups under `db-backups/pgbackrest/`
    (`PGBACKREST_REPO1_PATH`) and `db-backups/logical/` (`LOGICAL_DUMP_PREFIX`, new in `at-dump`). **Accepted risk:** an
    R2 token reaches a whole bucket, so the app's key could delete the backups. Reduced by the server provider's
    automatic backups (a copy outside Cloudflare, now required) and two tokens (each replaceable alone). Not used:
    R2 bucket locks (untested with pgBackRest). Going back to two buckets is `BACKUP_S3_BUCKET` and copying the folder.
  - **Only the real server can show:** Coolify's predefined network between the two resources and the
    `postgres-<id>` name, its scheduled tasks as the container's user, R2 as pgBackRest's repository and the restore's
    speed from it, the memory numbers on the real machine.

## ED-98. Sign in with Google and Sign in with Microsoft: OpenID Connect with PKCE, linking only on a verified email, our second factor still asked

- **Context** (M4-SHA-01 in its Cloud form, launch checklist P6; AUDIT B.130; released in 0.8.7). The Cloud is
  international (plan decision 37) and most of its customers already have a Google Workspace or Microsoft 365 account.
  "Sign in with Google / Microsoft" was planned as a self-hosted feature (FEATURES "Built-in OIDC login") and moves to
  the Cloud. The table `identity.external_identity` exists since migration 0007 (provider, subject, tenant, login) and
  is already covered by person erasure, the tenant purge and retention; nothing used it. Constraints: no new package
  (no `jose`/`openid-client` in the dependencies; the checks are small enough for `node:crypto`), the founder only
  registers the two apps and sets their keys later, every part testable without Google or Microsoft.
- **Decision.**
  - **The flow is OpenID Connect's authorization code flow with PKCE, state and nonce** (OAuth 2.0 Security BCP,
    [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) sections 2.1 and 4.5-4.7; PKCE
    [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636) with `S256`). `POST /v1/auth/federated/{provider}/start` makes
    a random `state`, `nonce` and PKCE verifier, seals them (with the provider, the intent and the time) through the
    secret box (`auth:oidc-flow`) into the cookie **`__Host-at_oidc`** (`at_oidc` without HTTPS): HttpOnly,
    `SameSite=Lax` (it must come back on the provider's top-level redirect), `Path=/`, 10 minutes; the answer is the
    provider's authorization URL (`scope=openid email profile`, `prompt=select_account`, `response_mode=query` at
    Microsoft). The provider sends the browser back to the web page `<WEB_BASE_URL>/auth/callback/{provider}/` (a
    static page, the API stays same-origin under `/v1`), which posts `code` and `state` to
    `POST /v1/auth/federated/callback`. The cookie is cleared on every answer (one use); the state is compared in
    constant time; a missing, forged, expired or other-provider cookie is `400 federated-state-invalid` before anything
    reaches the provider.
  - **The ID token is checked on the server** (OpenID Connect Core 1.0
    [section 3.1.3.7](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation)), even though it comes
    straight from the token endpoint over TLS: the code is exchanged with the client secret and the PKCE verifier
    (`client_secret_post`); the token's `alg` must be **RS256** (`none`, `HS256` and any other are refused) with a `kid`
    found in the provider's JWKS; the signature is verified with `node:crypto`; `aud` must be our client id (and `azp`
    too when present); `exp`, `iat` and `nbf` are checked with **120 seconds** of clock skew; the `nonce` must be the
    flow's. **JWKS cache:** one hour per provider; a `kid` it does not know forces one fresh download, at most once a
    minute (the providers rotate their keys and publish the new one first). **No provider token is kept:** the access
    and ID tokens are dropped after the check; only the provider, the subject, the email at link time and how the link
    was made are stored (`identity.external_identity`).
  - **Google** ([OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect),
    [Authenticate with a backend server](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)):
    `iss` is `accounts.google.com` or `https://accounts.google.com`; the identity is `sub` (stable; the email can
    change); the email is trusted only when `email_verified` is true.
  - **Microsoft** (the Microsoft identity platform,
    [ID token claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference),
    [claims validation](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation),
    [multi-tenant apps: validate the issuer](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant)):
    one multi-tenant app registration, `MICROSOFT_OIDC_TENANT` = `common` (work, school and personal accounts; the
    default), `organizations`, `consumers` or one directory's id. The token's `tid` must be a GUID and `iss` must equal
    **`https://login.microsoftonline.com/{tid}/v2.0` for that same `tid`** (the `{tenantid}` template of the common
    discovery document filled with the token's own tenant, never accepted as a pattern); the configured tenant must
    allow it (`organizations` refuses the personal-account tenant `9188040d-6c67-4c5b-b112-36a304b66dad`, `consumers`
    refuses every other, a GUID only itself). The identity is **`tid:oid`** (the object id within its tenant; `sub` is
    per application and `email` is not unique). The email is trusted **only when the optional claim `xms_edov` is
    true** (the email's domain is verified by the tenant's owner): Microsoft warns that the `email` claim of a
    multi-tenant app can be set by any tenant administrator to any address
    ([Migrate away from using email claims for user identification or authorization](https://learn.microsoft.com/en-us/entra/identity-platform/migrate-off-email-claim-authorization)).
    Without `xms_edov` a Microsoft email never links and never signs up; the founder adds the optional claim at
    registration (FOUNDER-TODO).
  - **Linking.** A provider account signs in to the login it is linked to, whatever its email later. A link is made in
    three ways only:
    1. **The first sign-in with a verified email** links the login with that email in each organisation (`linked_via:
       verified_email`), unless that login already has another account of the same provider (then that one stays and
       the new one is refused: `401 federated-not-linked`). An unverified email (Google without `email_verified`,
       Microsoft without `xms_edov`) never links.
    2. **Account > Security** (`POST /v1/auth/federated-identities/{provider}/start` with the password, then the
       callback in the same browser session: the flow cookie carries the session id): `linked_via: account`, whatever
       the provider's email. An account linked elsewhere in the organisation is `409 federated-already-linked`.
    3. **Sign-up with the provider** (`linked_via: signup`).
    Every link is audited `auth.federated_identity.linked` (provider, how), every unlink
    `auth.federated_identity.unlinked`. **Unlinking is always allowed** because every login keeps a password: the
    product relies on it (re-authentication before sensitive changes, an open invitation is recognised by a login
    without a credential, creating an organisation inside the app copies the password hash), so a sign-up with a
    provider still asks for one. An Administrator changing a login's email drops its links (the new address is not
    proven by the provider).
  - **The second factor is still asked.** The provider sign-in is only the first factor and goes through the same
    `signInLogin` as a password: a login with two-step verification gets our MFA challenge (it remembers the first
    factor, so the audit says `google+mfa`), an organisation's MFA policy still gives a limited session until the
    person enrols, the H1 rule of the security review of 2026-12-16 (a sign-in that never passed the second factor is
    refused once the login has one) applies unchanged, and the provider's own MFA never replaces ours (we cannot see
    or require it, and `amr` claims are not reliable across tenants).
  - **Sign-up.** A provider sign-in whose verified email matches no login offers the sign-up (`signup_details_required`
    with a sealed 30-minute ticket) when sign-up is open: `POST /v1/signup/federated` with the ticket, the name, a
    password and `accept_terms: true` makes a sign-up that is already email-verified (no mail; our verification would
    prove nothing more), then the usual Create your organisation step (ED-78). The new login is linked
    (`linked_via: signup`). An unverified email answers `403 federated-email-unverified` on the sign-up page.
  - **Several organisations:** as for a password, `tenant_selection_required` with the person's organisations and a
    sealed 10-minute ticket that only `POST /v1/auth/federated/continue` with one of them accepts. The ticket holds the
    verified identity, never a session.
  - **Throttling and logs.** Starting is limited to 60 a window per address (`federated-start:ip:`); every refused
    callback counts in the per-address failure budget of the password sign-in (`LOGIN_MAX_FAILURES_PER_IP`), and the
    security log has `login_failed` with `method` (the provider) and `reason` (`no-flow`, `state`, `nonce`,
    `audience`, `expired`, `signature`, `issuer`, ...). A successful sign-in is audited `auth.federated_signin`
    (provider, method, session); the session's `auth_method` is `oidc`; the device cookie and the "New sign-in" email
    (ED-93) work as for a password.
  - **Settings: environment variables only** (each provider off until both its id and secret are set; the web shows a
    button only for an enabled provider, from `GET /v1/auth/federated/providers`): `GOOGLE_OIDC_CLIENT_ID`,
    `GOOGLE_OIDC_CLIENT_SECRET` (or `_FILE`), `MICROSOFT_OIDC_CLIENT_ID`, `MICROSOFT_OIDC_CLIENT_SECRET` (or `_FILE`),
    `MICROSOFT_OIDC_TENANT`. The secrets are Coolify variables marked **Locked**. The operator-console form (keys
    encrypted in the database like the payment providers') is deferred: two providers, set once, rotated every 24 months
    at most, do not need it. `GOOGLE_OIDC_ENDPOINT_BASE` and `MICROSOFT_OIDC_ENDPOINT_BASE` point at the stand-in
    provider in tests and are refused when `NODE_ENV=production`.
  - **Errors** (new problem codes): `federated-state-invalid` 400, `federated-token-invalid` 401,
    `federated-not-linked` 401, `federated-email-unverified` 403, `federated-already-linked` 409,
    `federated-provider-error` 502 (the provider's token or key endpoint is down).
  - **Database:** migration `0980_federated_signin.sql` (expand only): `external_identity.email` and `linked_via`
    (`account`, `verified_email`, `signup`), `mfa_challenge.first_factor` (`password`, `google`, `microsoft`; default
    `password`), `signup_request.federated_provider` and `federated_subject` (both or neither). No new grant: the
    sign-in role already had SELECT, INSERT and DELETE on `external_identity`.
  - **Tested against a stand-in provider** (as the Paddle fake of ED-89): `apps/api/test/support/fake-oidc.ts` makes
    RSA keys at run time, publishes its own JWKS, issues real RS256 ID tokens with Google-style and Microsoft-style
    issuers, exchanges codes once with the client secret and the PKCE verifier, and can rotate keys, fail, or tamper
    (a foreign key, `HS256`, `none`).
- **Not built (later).** An organisation's "only sign in with Google / Microsoft" rule (needs its own policy, the
  password invariant above and an admin screen; noted for M6-SSO). ~~The phone app's buttons: they need
  `expo-auth-session` and `expo-web-browser`, which are not dependencies; the phone keeps email and password.~~
  Amended 2026-12-22: the phone has the buttons since ED-105 (only `expo-web-browser`, the same registrations).
  SAML and SCIM stay M6-SSO-01..03. Generic OIDC providers (self-hosted) stay with the self-hosted edition.
- **Consequences.** Two more external services in the sign-in path (subprocessors list: identity providers the person
  chooses). A login can be reached by its password or a linked account, so "Sign out everywhere" and a password change
  do not unlink; unlinking is the person's (or the email change's). The founder must renew the Microsoft client secret
  before it expires (24 months at most), or Microsoft sign-in answers `502 federated-provider-error`.
- **Milestone.** M4 Cloud beta (M4-SHA-01, launch checklist P6); released in 0.8.7.

## ED-99. Stripe for customers outside India: Stripe Billing runs the subscription, we stay the seller with our own invoices

- **Context** (founder 2026-12-18: "we have to add Stripe as a payment provider", then "for now Stripe is planned as the
  payment provider for customers OUTSIDE India only"; INTERNATIONAL-PLAN 2.4 amended the same day; released in 0.8.7,
  AUDIT B.132). Stripe was "Coming soon" since ED-85 and "an option for later" since 2026-12-16 (INTERNATIONAL-PLAN
  2.4): with Stripe we are the seller, and a Stripe account from India is by invitation. The founder now wants it next
  to Paddle for customers abroad. Built without a Stripe account, from Stripe's API reference (docs.stripe.com, read
  2026-12-18), a fake Stripe server answering its documented shapes, and an opt-in test-mode check (like ED-89).
  ED-98 is taken by a parallel branch; this record is ED-99.
- **Decision.**
  - **Customers outside India only, enforced in code** (founder decision 2026-12-18, point 1). `ABROAD_ONLY_KINDS =
    ['paddle', 'stripe']`: the availability list never offers them for a paying country of India
    (`preferMerchantOfRecord`), and the checkout refuses them before anything is recorded when the billing country, the
    client address's country, the card of the organisation's last payment or the currency says India (`409
    payment-location-mismatch`, `located_in_india` / `card_issued_in_india`). After the payment, Stripe's card country
    (`charge.payment_method_details.card.country`) is the evidence of 0.8.3: an Indian card on a Stripe payment is
    refunded in full and its subscription cancelled, no invoice. The operator's configuration cannot override it.
  - **Next to Paddle; the operator chooses per country and currency** (point 2), with the existing availability list:
    Paddle, Stripe, or both (the customer picks in "Pay with"; Paddle stays preselected as the Merchant of Record).
    When to choose which: **Paddle** where we do not want to register for the local tax (Paddle sells, charges and
    files VAT or sales tax itself; fees about 5% + 50 cents); **Stripe** where we are, or choose to be, the seller
    (B2B customers who reverse-charge VAT, countries without a registration threshold reached, customers asking for
    Stripe or for our own invoice; fees about 2.9-4.3% per card payment plus Stripe Billing about 0.7%, to check against the account's own prices); Stripe Tax can calculate and
    collect the local tax where the company registers, the filings stay ours. Written for the operator in
    payments.md section 12 and the operator console guide.
  - **Currencies** (point 3): `STRIPE_CURRENCIES` (USD, EUR, GBP, AUD, CAD, CHF, SGD, AED, JPY, NZD, HKD, SEK, NOK, DKK,
    PLN, CZK, HUF, RON, ZAR, MXN, BRL, MYR, THB, SAR, QAR, ILS, TRY and the test currency XDR), never INR; USD, EUR and
    GBP when the operator ticks nothing. No INR means no RBI e-mandate handling for Indian cards through Stripe (the
    refusal above is all); written as "later, if ever".
  - **The account** (point 4): either **Stripe India by invitation** with international (export) payments, or an
    **entity abroad** (for example a US company through Stripe Atlas, or a UK / EU company). Nothing in the code
    depends on which: the account's country and default currency are read by Test connection and shown in the
    console; the Search API (not available in India) is not used; payouts are Stripe's business. The founder asks
    Stripe (FOUNDER-TODO): international card payments on the account, the presentment currencies wanted, how payouts
    in foreign currency reach the bank (conversion to INR, the export purpose code and FIRC / e-BRC for each payout),
    Stripe Billing and Stripe Tax availability for the account.
  - **The model: externally billed, not a Merchant of Record.** `EXTERNALLY_BILLED_KINDS = ['paddle', 'stripe']`:
    Stripe Billing runs the subscription (Stripe Checkout in `subscription` mode takes the first payment and saves the
    card; Stripe charges the renewals and retries them), our subscription is `billed_externally` and follows Stripe's
    webhooks, our renewal job never charges it. `MERCHANT_OF_RECORD_KINDS = ['paddle']` only: for Stripe **we** are
    the seller. The adapter's interface `merchantOfRecord` became `externalBilling` (its `invoicePdf` optional).
  - **Invoices: ours, for every Stripe payment** (founder question 2026-12-18, "will we generate invoice for Stripe?").
    Our existing invoice system issues the tax invoice of the first payment and of each renewal, numbered in our
    series, in the organisation's language and the payment's currency, listed in Settings > Plan and billing like the
    Razorpay ones (`issuer: asset_tracker`, never "Issued by Stripe"), and our credit note for each refund. For a
    customer outside India billed by the Indian company it is an **export of services** (IGST Act s.2(6): the recipient
    outside India, paid in convertible foreign exchange): zero-rated, "IGST @ 0% (export of services under LUT, without
    payment of IGST)", place of supply "Outside India", SAC 998314 (`BILLING_SAC_CODE`), the GST rule of 2026-12-15
    reused (`supplyForPayment`). Without a Letter of Undertaking for the financial year the accountant sets
    `BILLING_EXPORT_UNDER_LUT=false` (new, default true; it also applies to Razorpay's foreign-card exports): the IGST
    is taken out of the price paid, which does not change (`exportWithIgst`), and printed as "IGST @ 18% (export of
    services with payment of IGST)", for the refund claim. Our records keep the foreign-currency amounts; an INR value
    for the return is the accountant's conversion at the CBIC rate (a later field if needed).
  - **Stripe's invoices are payment records only.** Stripe Billing creates Invoice objects; we read them (the amount,
    the charge, the period, Stripe Tax's amounts) and never show or send them. The founder turns off Stripe's customer
    emails (Settings > Customer emails; Billing > Subscriptions and emails) so customers never receive two different
    invoices; the subscription's description, printed on Stripe's hosted invoice page (the only Stripe page with an
    invoice a customer may see: paying a failed renewal), says our invoice is the tax invoice.
  - **Stripe Tax, optional and clear** (`settings.stripe_tax`, off by default; a checkbox with its explanation in the
    console). On: `automatic_tax[enabled]=true` (not for INR, which Stripe never takes anyway), prices
    `tax_behavior: exclusive`, products `tax_code: txcd_10103001` (SaaS, business use); Stripe adds the local tax where
    the account has a registration. Our invoice keeps our price as its taxable amount and total, and shows Stripe Tax's
    amount apart with its label and the "Total charged" (migration 0990: `billing_invoice.foreign_tax_amount`,
    `foreign_tax_label`; credit notes take their share). The product never says we file foreign taxes; registering
    and filing abroad stay the company's, with its accountant.
  - **Prices**: inline `price_data` on each Checkout Session (our price list's amount and currency, the plan's product,
    `recurring[interval]`), like Paddle's non-catalog prices; the two products found by metadata or created by Test
    connection.
  - **Webhooks**: `Stripe-Signature` (HMAC-SHA256 of `t.body`, any of several `v1`, `v0` ignored, 5 minutes of
    tolerance), each event id once per provider, the state always fetched again; the events and what they do in
    payments.md section 12. The first invoice may arrive before the session's event: our references ride on the
    subscription's metadata, so it finds our payment.
  - **Cancel, change, refund**: cancel at the period end through Stripe (`cancel_at_period_end`); a change of plan
    within the same billing period updates the subscription's item (`proration_behavior: create_prorations`, the
    difference on the next invoice); monthly <-> yearly is a new checkout that replaces it (Stripe would bill a new
    period at once). The operator's refund is a Stripe refund of the invoice's charge (our share and Stripe Tax's in
    proportion) with our credit note; a lapse cancels Stripe's subscription.
  - **API version pinned** to `2024-06-20` (`Stripe-Version` on every call: the shapes we read), the newer `parent`
    shape of invoices also read; form-encoded requests, an `Idempotency-Key` on every POST, reads retried. No `stripe`
    npm package (our outbound client with its allowlist and deadlines).
- **Stripe Managed Payments (Stripe's own Merchant of Record), researched, not built.** Generally available since API
  version `2026-04-22.dahlia` for Checkout Sessions and Payment Links (`managed_payments[enabled]=true`; it needs
  an API version of `basil` or later)
  ([changelog](https://docs.stripe.com/changelog/dahlia/2026-04-22/managed-payments)): Stripe (with Link) becomes the
  merchant of record, calculates, collects and files the tax in 80+ countries, handles disputes and the customer's
  receipts ([how it works](https://docs.stripe.com/payments/managed-payments/how-it-works)). **Eligibility**: the
  business must be located in the US, Canada, an EU country, the UK, Switzerland, Liechtenstein, Norway, Australia,
  Hong Kong, Japan or Singapore; **India is not listed**; products need an eligible tax code (for example
  `txcd_10103001`) ([eligibility](https://docs.stripe.com/payments/managed-payments/eligibility),
  [set-up](https://docs.stripe.com/payments/managed-payments/set-up)). Stripe's roadmap lists Managed Payments for
  existing Billing subscriptions (Invoicing) in private preview. So it is only open to an entity abroad. If the company
  opens one: a Stripe provider with a "Managed Payments" setting could send `managed_payments[enabled]=true` on the
  session and treat the kind as a Merchant of Record (no invoice of ours, like Paddle); the API version would move to
  `basil` or later. Not built until then.
- **Consequences.** Customers abroad can pay through Paddle, Stripe or both, as the operator sets per country and
  currency; a customer in India never through either. Every Stripe payment has our invoice; the accountant confirms
  the LUT, the export wording and where (if anywhere) Stripe Tax should collect. Stripe's invoice emails must be off in
  the Dashboard (not checkable through the API). New: migration 0990 (expand-only: two nullable columns), the setting
  `BILLING_EXPORT_UNDER_LUT`, `STRIPE_API_BASE_URL` (tests and the fake only).
- **Tested** (AUDIT B.132): the fake Stripe server in the API e2e suite (directly and through PgBouncer): Test
  connection, the checkout and its session's request, the payment by webhook and by the page, out-of-order and
  replayed events, renewals with our invoice, a failed renewal to grace to Free, cancel (also at Stripe), a change of
  plan (same and other period), refunds with our credit notes, Stripe Tax on, the signature (wrong secret, stale,
  tampered, missing, two `v1`), the India refusals, another organisation; unit tests of the pure parts; the web's
  console and plan page tests.
- **Only a real Stripe account can verify**: listed at the end of payments.md section 12.

## ED-100. Product name Axemtra, domain axemtra.com, store id com.axemtra.app: what customers see says Axemtra, internal names stay `assettracker`

- **Context** (founder 2026-12-18; released in 0.8.7, AUDIT B.133 and B.134). Until 0.8.6 every screen, mail,
  invoice and guide said "Asset Tracker", a placeholder since the first design draft (F-30); an earlier brand draft
  spelled a new name "Trackrova" (only in examples of the site and docs settings). In the morning of 2026-12-18 the
  client chose **Trackora** ("TRACKORA is the final name based on what the client said") and main was renamed to it
  (B.133); **the same day, before anything was pushed or released, the client changed it again**: "the name is
  axemtra and the domain is axemtra.com: it's final". This decision first said Trackora and was rewritten for Axemtra
  the same day; no customer, reviewer or store ever saw Trackora.
- **Decision.**
  - **Axemtra everywhere a customer, a reviewer or a visitor sees the product name**: the web app (title, logo text,
    every text in the six languages), the phone app (`app.json` `name`, the iOS display name and the Android label of
    every language, permission texts, launch screen), mails (subjects, texts, footer, the default sender of
    `MAIL_FROM`), invoices, credit notes and label PDFs (`Producer`/`Creator`), the checkout's merchant name and the
    product names created at Paddle and Stripe, push notifications, the authenticator issuer (`TOTP_ISSUER` default),
    the App Review demo organisation ("Axemtra Demo") and its sheet, the webhook `User-Agent` (`Axemtra-Webhooks/1`)
    and the Snipe-IT importer's (`Axemtra-SnipeIT-Importer/1`), the recovery codes file
    (`axemtra-recovery-codes.txt`), the website's and the docs site's default `productName`, the guides, the developer
    docs, the contract's `info.title` ("Axemtra API"), the Postman collection's name and its file
    (`axemtra.postman_collection.json`; nothing was released under the old file name, so the download address changes
    safely).
  - **Written "Axemtra"** in running text; a logo may use capitals (AXEMTRA). Never translated: Latin letters in all
    six languages, Arabic and Hindi included. The grammar around it is each language's: it starts with a vowel, so
    French elides « d'Axemtra » (never « de Axemtra »; « l'équipe Axemtra »), English says "an Axemtra label" (not "a
    ..."), German compounds take a hyphen (Axemtra-Konto, Axemtra-App), English uses no article before the name
    ("Axemtra keeps ...", not "the Axemtra"); the glossaries in docs/translations say so.
  - **The domain is axemtra.com** (decided with the name, final). The addresses: the website `https://axemtra.com`,
    the app and the API `https://app.axemtra.com` (one shared address for every organisation, plan decision 32; it is
    in every label's QR code and is built into the phone app as `CLOUD_API_URL`), the documentation
    `https://docs.axemtra.com`, the status page `status.axemtra.com`, and only two mailboxes (founder 2026-12-18):
    `support@axemtra.com` (the apps' support address, also the contact for privacy requests, grievances and security
    reports) and `noreply@axemtra.com` (send-only, the sender, `MAIL_FROM` in the Coolify settings). `files.axemtra.com`
    is reserved (no DNS record yet); `status.` comes at launch. The one R2 bucket is `axemtra` (2026-12-21,
    ED-97). The defaults of the website (`domain`, `supportEmail`) and the docs site (`docsUrl`, `siteUrl`,
    `supportEmail`), the contract's server host, the Postman `baseUrl`, the Coolify example settings, the runbook's
    R2 CORS rule, the developer docs and the guides use them. Unchanged: the sites' `appUrl` default stays the local
    `http://localhost:3001` (the Coolify build sets the real one), the website's `docsUrl` stays empty until the
    docs are published, `WEB_BASE_URL` and the local `MAIL_FROM` keep their development values, test fixtures keep
    their `example.com` / `.test` / `.example` addresses, and documents that explain the pattern keep `<domain>`.
  - **Still configurable where it was**: `NEXT_PUBLIC_SITE_PRODUCT_NAME`, `NEXT_PUBLIC_DOCS_PRODUCT_NAME` (the guides
    and the contract are written with "Axemtra", the name the docs and the site replace), `TOTP_ISSUER`,
    `MAIL_FROM`, the `NEXT_PUBLIC_SITE_*` / `NEXT_PUBLIC_DOCS_*` addresses. The web app, the phone app and the API's
    texts carry the name in their catalogues (no new setting).
  - **Internal names stay**: the npm scope `@assettracker/*` (except the API client, `@axemtra/api-client` since
    2026-12-21, ED-76), folders, the Compose project, database names and roles,
    `application_name`s, log `service`, environment variable names and prefixes, Docker images, cookie names
    (`__Host-at_*`), Prisma models, the problem `type` base URL, the data export's `format`
    (`asset-tracker-data-export`), the invoice issuer value `asset_tracker`, the `asset_tracker_plan` metadata at
    Paddle and Stripe (it finds the products already created), the Expo `slug` and URL `scheme` (`assettracker://`)
    and the migrations' comments. Engineering history (STATUS, AUDIT, VERSION, decisions) keeps the old names where
    they were the name at the time.
  - **The store id is `com.axemtra.app`** (founder 2026-12-18: "okay for phone app's store ID: com.axemtra.app"):
    the iOS bundle identifier and the Android package in `apps/mobile/app.json` (were `app.assettracker.mobile`, never
    in a store). It becomes **permanent with the first store upload** (the Android package is visible in the Play
    Store address). A phone with an old development build (`app.assettracker.mobile`) sees the new build as a
    different app: uninstall the old one and install again; Expo Go is not affected. Store-readiness item 18.
- **Risk: the trademark is not checked yet** (FOUNDER-TODO section 2): a web search on 2026-12-18 found no other
  product named Axemtra; a trademark search (India and the main markets) is the lawyer's. The store name can be
  "Axemtra" (30 characters). The earlier note about Trackora (an App Store app "Trackora: Family GPS Tracker" and
  other products using that name, so longer store names) **no longer applies**. The domain must be bought or
  confirmed in the company's name and its DNS moved to Cloudflare before the first deploy (FOUNDER-TODO).
- **Consequences.** A customer's authenticator app keeps "Asset Tracker" on an existing entry (the issuer is fixed at
  enrolment); a webhook receiver that filters on the user agent must accept `Axemtra-Webhooks/1` (developer
  changelog). Tests assert the default name in each app's configuration (API, web, mobile, site, docs) and the
  default domain of the website and the docs site.

## ED-101. Settings in the operator console: values that override the server's environment

- **Context** (founder 2026-12-21: the client wants to manage the logo, the e-mail account and other settings from the
  operator console; design approved the same day,
  `docs/superpowers/specs/2026-12-21-operator-settings-design.md`; step 1, released in 0.8.8, AUDIT B.137). Until now
  every such value was an environment variable read once at start: a change needed Coolify and a redeploy. No product
  name setting (founder) and no storage settings (step 2).
- **Decision.**
  - **The environment stays the base; the console overrides it.** Three rows in `identity.service_setting` (general,
    branding, email). A row that is not active, or a value left empty, means the environment applies. An installation
    that never opens Settings behaves exactly as before.
  - **One place answers "what is in force"**: `ServiceSettings` (`apps/api/src/service-settings`). Every reader of an
    overridable value asks it; the environment values are read nowhere else. The list is in the
    [developer guide](developer-guide.md) section 3.
  - **Polling, not a message.** Each process reads the three rows every 20 seconds
    (`SERVICE_SETTINGS_REFRESH_SECONDS`); the api that made a change applies it at once. LISTEN/NOTIFY does not work
    through PgBouncer's transaction pooling, and three small rows every 20 seconds cost nothing. 0 (never read) exists
    for the tests and is refused in production.
  - **Only the operator role reads the secrets.** Each process opens one connection as `app_operator`, which api,
    worker and scheduler already have for the usage counts (ED-96). Considered: granting the ciphertexts to
    `app_user` (every tenant query runs as it, so one SQL injection would reach the SMTP password) or `app_identity`
    (not on the worker, which sends the mail). Rejected: both widen a role that serves customers.
    `app_user` may read only `section`, `active` and `version`: a process without the operator connection then
    knows that settings exist and stops, instead of quietly using the wrong account.
  - **Secrets** are `EnvelopeSecretBox` ciphertexts bound to their tab, like the payment provider keys (ED-85), with the
    last 4 characters kept for the page. The API never returns one; audit entries hold field names; an SMTP error is
    redacted of the password in every form SMTP sends it before it is stored or logged. A stored password goes only to
    the host and user name it was entered for; a client secret belongs to its client id.
  - **Unreadable is not empty.** A value that was set but cannot be read stops what depends on it: mail is retried and
    then dead-lettered, no document is issued, the sign-in button is not offered, sign-up is closed. Sending customers'
    mail from another account or issuing an invoice in another company's name is worse than waiting. The support address
    and the logo fall back, because a wrong one does no harm. The process always starts.
  - **E-mail: draft, test, switch on.** The account is saved as a draft; the switch is refused unless a test mail went
    through exactly this draft. The test goes only to the operator's own address and asks for no code (it changes no
    setting). The host is checked by the outbound policy when saved and again when each socket connects (DNS can
    change); encryption is required (STARTTLS is never skipped).
  - **Images in the database, not in the file storage**: storage keys belong to organisations, and step 2 moves the
    storage. The file is decoded and encoded again as PNG, its pixels counted before decoding, so a file that is not the
    image it claims to be, a decompression bomb or hidden content does not get through. Addressed by the SHA-256 of the
    bytes, append-only, so a cached page, a sent mail and an issued invoice keep their picture and the CSP needs no
    change (same origin). In e-mails the logo is an inline attachment (`cid:`), not a remote picture, which mail
    clients block by default; the plain-text part is unchanged.
  - **The logo never replaces the product's name** (founder 2026-12-21): it takes the place of our mark, and "Axemtra"
    stays next to it, also for a wide logo.
  - **An issued document is a snapshot**: `billing_invoice.logo_image_id` next to the company details that were already
    kept. A credit note takes the company details of its invoice and the logo in force on its own day.
  - **The company details are one group**: our name with another company's GSTIN would be a wrong invoice, so either all
    come from the console or all from the server.
  - **The apps** read `GET /v1/public/settings` and keep a copy; offline or before the first answer they show the
    built-in address. The website and the documentation are static and keep the address they were built with.
- **Alternatives rejected.** Writing the values into Coolify through its API (a key with power over the whole server
  inside the app, and a redeploy for each change). A settings table read on every use (a query per mail and per page).
- **Consequences.** `OPERATOR_DATABASE_URL` now matters on the worker and the scheduler too (both Compose files already
  set it), one more connection per process. The master key also protects these secrets: with another key they must be
  entered again. Migration **1000**, the first of the 1000s.

## ED-102. The file storage as a setting of the operator console, keys only (0.8.9)

Status: decided 2026-12-21 (design approved by the founder the same day,
[design](../superpowers/specs/2026-12-21-operator-storage-settings-design.md); released in 0.8.9). Builds on ED-101.

- **Context.** The client keeps customers' files in Cloudflare R2 and may want Amazon S3 later. They want to enter and
  replace the keys without access to the server. The storage came from the environment of four processes, several jobs and
  commands built a storage client of their own from it, and the web server's security policy named one storage address,
  fixed at its start.
- **Decision.** A fourth tab, **Storage**: R2 or S3, one bucket. The console stores and switches the account; a developer
  copies the files (founder's choice C, "keys only").
  - **The address is built, never typed.** From the provider, the bucket, and the account id and jurisdiction (R2) or the
    region (S3), each checked by its shape. So nobody, not even an operator, can point the server or the browsers'
    security policy at another host.
  - **Draft, test, switch on**, as for e-mail. The test has three steps: the server lists, writes, reads and deletes a
    file; the operator's own browser uploads and downloads one (only a browser proves the CORS rule); the files are there.
  - **Files that would disappear refuse the switch.** Up to 200 files of the storage in use, first one of every
    organisation, then spread by organisation, year and place, are looked for in the new one with the same size. Missing
    ones refuse it, with no way around. The look is repeated at the switch, after the code, and on the way back to the
    server's storage. A test counts for one hour from its start.
  - **One storage for everything.** The `STORAGE_ADAPTER` port follows the setting; the erasure jobs, the organisation
    purge and the command line, which built their own client, use the same one. A test fails on any other place that
    builds one. A replaced client is closed after 15 minutes, so work under way can finish.
  - **Unreadable is not the server's bucket.** An account that cannot be read answers 503 with "try again", jobs try again
    and commands are refused. Falling back would split the files over two places.
  - **The web server follows.** `GET /v1/public/settings` names the origins (`file_origins`): the server's, the one in use,
    and the draft's from the moment it is saved, so pages opened during the copy work through the switch. The web server
    asks at its start and every 20 seconds, accepts at most ten plain `https` origins, always keeps `WEB_FILES_ORIGIN`,
    and keeps the last list when there is no answer or the api itself does not know (`null`).
  - **The console's own page** has the policy it was opened with, from before the draft. On a test it asks for its own
    headers until they name the new address (at most two minutes), loads itself again and runs the test by itself, once.
  - **The secret key** goes only to the account it was entered for: it is asked again when anything else changes. Provider
    messages are never shown or stored, because they can repeat a key or a signature; plain texts of our own take their place.
  - **Old files stay 35 days**, as long as the database backups go back; the old bucket is never deleted, because the
    backups are in it.
- **Alternatives rejected.** **A**, copy, check and switch inside the app (Claude's recommendation): no developer and no
  quiet hour, but the most work; it can be added on the same tab and test. **B**, switch at once and read from both
  storages: both providers have to be kept for good. A free-text address or other S3-compatible providers: an open door in
  the security policy for a case nobody has. Allowing `*.amazonaws.com` in the policy: any bucket of anybody.
- **Consequences.** A move needs a developer, `rclone` and a quiet hour ([move-files.md](runbooks/move-files.md)). An upload
  started in the minutes around the switch can fail and has to be repeated. The commands that touch files need
  `OPERATOR_DATABASE_URL` and the master key. The three processes read the setting every 20 seconds, as in ED-101; for that
  long two of them can use different buckets, which is why the runbook compares once more after the switch. Migration
  **1020**.

## ED-103. The operator's logo and tab icon on the website and the documentation site: the sites' own servers fetch them

- **Context** (founder 2026-12-21, amends ED-101; released in 0.8.9, AUDIT B.143). The logo and the browser tab icon
  of Settings > Branding showed in the web app only. The website and the documentation are static exports: their pages
  are made once, at build time, and never ask the API.
- **Decision.**
  - **The site's own server asks the API**, not the browser (`scripts/lib/service-branding.mjs`, used by both
    `serve-static.mjs`). It reads `GET /v1/public/settings` once a minute, keeps the two pictures in memory and serves
    them from its own address under `/brand/`. So no script in the page, no CORS on the API, no wider Content Security
    Policy, and visitors' browsers never contact the API for it.
  - **Nobody waits for the API.** Requests are answered from memory; the reading runs on a timer with a 5-second limit.
    When the API is down, slow or answers something else, the last good logo and icon stay; before the first good answer
    the built-in look shows, and the server asks again every 10 seconds instead of every minute, because after a deploy
    the site is up before the api.
  - **The answer is not trusted.** Only addresses of the form `/v1/public/images/<sha256>.png` are fetched, redirects are
    refused, sizes are bounded (16 KB of settings, 512 KB a picture), and the bytes must be a PNG whose SHA-256 is its
    name. At most four pictures are kept: the current two and the two before them.
  - **The logo by a style sheet.** Every page links `/brand/brand.css`, an empty file in the export. With a logo the
    server answers a style that hides our mark and shows the logo in its place with its own proportions, so the page does
    not jump and React has nothing to disagree with. It is asked again with every page load (`no-cache`, usually a `304`).
  - **The tab icon by its content's address, written into the page.** One link, put into the finished HTML after the
    build and swapped by the server. A single unchanging icon address was the first plan and proved wrong: Chrome and
    Edge remember the icon of an address and do not fetch it again on normal visits, so a changed icon stayed hidden.
  - **The name Axemtra is always next to the logo**, on phones too. The website and the documentation used to hide the
    name on narrow phones; now a long "Start free" takes two lines instead, and in the documentation the word "Docs" is
    left out where the three do not fit.
  - **`BRANDING_API_URL`** is the API's address as the server reaches it: `http://api:3000` in the Coolify file,
    `http://localhost:3000` for `pnpm serve`; empty = off. The sites do not depend on the api container.
- **Alternatives rejected.** The browser asks the API (CORS for the documentation, a flash of our logo on each page). A
  rebuild after each change (minutes, and a key to Coolify inside the app). The reverse proxy forwards `/brand/` to the
  API (nothing to show when the API is down, and a second place to configure).
- **Consequences.** A change shows on the sites within about a minute and a half (up to 20 seconds in the api, up to 60 in
  the site's server), at the next page load. A host that serves only the files, without our server, shows the built-in
  look. The support address, the preview picture for social media and the pages' texts still come from the build.

## ED-104. A small shared Coolify server for testing: ready images, small limits, no shared network

- **Context** (founder 2026-12-21: "for testing we have only this server", "we have live like a full version"; AUDIT B.145;
  released in 0.8.10). A small group of invited testers gets the full product on a Coolify server with 4 CPUs and
  7.8 GB of memory (about 4.2 GB free) that runs other people's live projects.
- **Decision.**
  - **GitHub builds, the server pulls.** CI publishes the web, site, docs and database images next to the api, named by
    commit. The tags are required: no `latest`, so a deploy and a way back are always a chosen commit.
  - **A second pair of compose files, made by a program.** `deploy/coolify/small-server.mjs` writes `small-server.yml`,
    `small-server-database.yml` and their env examples from the normal files: no `build:`, `image:` with a required tag,
    other default sizes. CI fails when they are not current. Rejected: one file with both `build:` and `image:` (Coolify runs
    `docker compose build` and would build on the server); an override file (Coolify's build pack takes one file); `extends`
    or `include` (Coolify reads and rewrites the one file it is given); Coolify's custom build and start commands
    (settings in the panel that nobody reviews).
  - **Limits of 3.9 GiB together**, a Node heap limit below each container's limit, so that Node collects garbage before
    the kernel stops it, and `shared_buffers` of a quarter of PostgreSQL's limit.
  - **The neighbours come first**: `cpu_shares` 512 (half of Docker's default when the CPUs are busy, no effect when they
    are free), a CPU limit on every container, and a higher `oom_score_adj` (500, the database 250), so that on a server
    without memory the kernel stops ours first.
  - **No "Connect to predefined network", on any server** (amends ED-97). Coolify puts every container there under
    its short name. Tested: with another project's `api` on it both answered in turn, in both directions; another project
    could use our virus scanner and read `/metrics` of the api and the worker without a password. Now `pgbouncer`, `migrate`
    and `scheduler` join the database resource's own network (`DATABASE_NETWORK`, required) and nothing of ours is on a
    shared one except behind Coolify's proxy.
  - **`SEARCH_NOINDEX`**, off by default: the header `X-Robots-Tag: noindex, nofollow` on every answer of web, site and docs.
    Not a `Disallow` in `robots.txt`, which would stop a crawler from ever reading the header.
  - **ClamAV's updater does not test-load the signatures** (`TestDatabases no`, on every server). It loaded them in a second
    process, 1.6 GB together; without swap the scanner was killed and stayed dead. The price: a broken signature file
    (they are signed, and checked for that) would be noticed by the scanner itself. A health check that finds the
    scanner's process gone now ends the container, and Docker starts it again.
- **Consequences.** **Upgrade:** an existing Coolify set-up must set `DATABASE_NETWORK` and `POSTGRES_HOST=postgres` and turn
  the predefined network off in both resources. Another address for the test server needs its own images, because the
  addresses are built in. The shared server has no spare capacity: the first paying customer needs the own server of
  ED-97.

## ED-105. Sign in with Google and Microsoft in the phone app: the system browser window, our hand-off and PKCE

- **Context** (founder 2026-12-22: "start google and microsoft sign in in phone app"; design
  [2026-12-22-mobile-federated-sign-in-design.md](../superpowers/specs/2026-12-22-mobile-federated-sign-in-design.md),
  approved the same day; V1-REMAINING A8; AUDIT B.148; released in 0.8.11). The website has Google and Microsoft since
  0.8.7 (ED-98); the phone kept the email and password. People who sign in with Google or Microsoft on the website must
  be able to do the same on the phone before version 1.
- **Decision.**
  - **The system browser window, as RFC 8252 ("OAuth 2.0 for Native Apps") says.** The app opens the provider's page with
    `expo-web-browser` `openAuthSessionAsync` (ASWebAuthenticationSession on iOS, Custom Tabs on Android), never a web
    view inside the app: the app never sees the provider's page, password or cookies. **The same registrations as the
    website:** the provider sends the person back to `<WEB_BASE_URL>/auth/callback/{provider}/`. Nothing new to register
    at Google or Microsoft, and the client secret stays on the server.
  - **Start:** `POST /v1/auth/mobile/federated/{provider}/start` (public) with the phone's request of
    `POST /v1/auth/mobile/authorize` without the email and the password (`client_id`, `redirect_uri`, the app's PKCE
    `code_challenge` with `S256`, `device`; optional `tenant_slug`). `assertClient` first (`400 invalid-client`), then
    the website's start: the provider must be offered, 60 starts a window per address. The answer is
    `{ authorization_url, provider, flow, expires_in: 600 }` and **no cookie**: `flow` is what the browser's cookie
    holds (state, nonce, the server's own PKCE verifier for the provider, provider, 10 minutes, the organisation named)
    plus the phone's request, sealed with the secret box under **its own purpose** `auth:oidc-flow-mobile`, so a
    browser's cookie never opens as a phone's flow and the other way round. The `state` starts with **`m.`**
    (`MOBILE_FEDERATED_STATE_PREFIX` in `@assettracker/schemas`).
  - **Two PKCE pairs, each in its place.** The server's pair protects the provider's code (the verifier never leaves the
    server). The app's pair protects our one-time code, exactly as for the password sign-in: whoever finishes without
    the app's verifier gets a code nobody can redeem.
  - **The web callback page hands over.** When `state` starts with `m.` the page does not call the API: it removes the
    code from the address bar, replaces the location with `assettracker://auth/federated?` plus `code` and `state` (or
    `error` and `error_description`; nothing else of the address) and shows **Return to the app** with that link in
    case the phone did not switch. The browser's own flow in that tab is left alone. The app's window closes on that
    address (`MOBILE_FEDERATED_RETURN_URL`).
  - **Finish:** `POST /v1/auth/mobile/federated/callback` (public) with `{ flow, code, state }`. The browser callback's
    checks (ED-98) unchanged, in one function: the flow must open under the phone's purpose and carry a phone request,
    same provider, not expired, the state compared in constant time, the code exchanged with the client secret and the
    flow's verifier, the ID token verified, the linking rules. Failures count in the per-address budget and are in the
    security log (`reason`: `no-flow`, `state`, `replay`, the token checks).
  - **One use of a flow.** The browser's cookie is cleared by the answer; a body cannot be. Once the state checked out,
    the flow is recorded as used **before** the provider is asked: a lease of `identity.auth_throttle`
    (`ThrottleService.lease`, bucket `federated-flow:` plus 32 hex characters of the SHA-256 of the state, so the table
    holds no secret) that lasts 11 minutes, longer than the flow. A second callback with the same flow, whatever the
    first one's outcome, is `400 federated-state-invalid` (`reason: replay`). **No migration:** the table and its
    clean-up exist (rows older than 3 days are deleted). Rejected: a new table (migration 1040) for a record that lives
    11 minutes.
  - **The answers are the phone's.** The sign-in goes through `AuthService.signInLogin(login, client, provider,
    mobile)`, the path of `POST /v1/auth/mobile/authorize`: `authorization_code` (60 s, bound to the client, the
    redirect URI, the app's challenge and the device), `mfa_required` (then the existing
    `POST /v1/auth/mobile/authorize/mfa`; the challenge carries the phone's request and remembers the provider, so the
    audit says `google+mfa`), or `tenant_selection_required` with `federated.ticket`. Audited
    `auth.federated_signin` with `client: mobile` and the device's platform.
  - **The organisation choice: a twin endpoint**, `POST /v1/auth/mobile/federated/continue` (public), with the body of
    `POST /v1/auth/federated/continue`. The ticket (10 minutes) carries the phone's request. A phone's ticket is refused
    by the website's continue and a website's ticket by the phone's (`400 federated-state-invalid`): a ticket never turns
    into the other kind of sign-in (a browser session, or a phone code bound to another request). Rejected: a field on
    the website's endpoint (one operation with two kinds of answer and a cookie only sometimes).
  - **No sign-up and no linking on the phone.** A verified email without an account is `401 federated-not-linked` on the
    phone (the website offers the sign-up); linking and unlinking stay in the website's Account > Security.
  - **The app.** Under the password form, after **or**, a button **Sign in with Google** / **Sign in with Microsoft** for
    each provider of `GET /v1/auth/federated/providers`; none when the list is empty or the server cannot be reached.
    Each button has an accessibility hint ("Opens Google in a secure browser window..."). A closed window, or **Cancel**
    at the provider (`error=access_denied`), goes back to the form without a message; any other refusal shows the
    problem's `detail`. Then the existing steps: the 6-digit code (it names "Your Google account" instead of an email), the
    organisation list (sent with the ticket), the token. Six languages. New dependency **`expo-web-browser` 58.1.0**
    (the version Expo SDK 58 expects, `~58.1.0`; published 2026-11-17, five weeks old; no dependencies of its own, so no
    new transitive package); it is in Expo Go.
  - **Contract:** 3 operations (`mobileStartFederatedSignIn`, `mobileCompleteFederatedSignIn`,
    `mobileContinueFederatedSignIn`), schemas `MobileFederatedStartRequest`, `MobileFederatedStartResponse`,
    `MobileFederatedCallbackRequest`, the optional `federated` member on `MobileAuthorizeResponse`. Additive.
    `GET /v1/capabilities` is unchanged: its `sign_in_methods` stays `password` (older apps validate that list strictly;
    the providers come from `GET /v1/auth/federated/providers`).
- **Limits.** In **Expo Go on Android** the window cannot come back: Expo Go does not own the `assettracker://` address, so
  Android has no app to give it to (close the window: back to the form). A development build or the store app owns it;
  on iOS the system window catches the address itself. A real test needs a server whose web address is registered at
  the provider (the test server), so it is not possible against a laptop. As for every custom address on Android
  (RFC 8252 section 8.1), another app could also claim `assettracker://`; it would get the provider's code and state,
  but not the sealed flow that only our app holds, and without the flow the code is useless.
- **Consequences.** Nothing new for the founder to register or configure: the buttons appear on the phone when they appear
  on the website. The founder's real-account test (FOUNDER-TODO) now includes the phone.
- **Milestone.** V1 (V1-REMAINING A8); released in 0.8.11.

## ED-106. Bengali as the seventh language: everywhere, Latin digits, live with the deploy

- **Context** (founder 2026-12-22; design
  [2026-12-22-bengali-language-design.md](../superpowers/specs/2026-12-22-bengali-language-design.md) and plan
  [2026-12-22-bengali-language.md](../superpowers/plans/2026-12-22-bengali-language.md), approved the same day; AUDIT
  B.149; released in 0.8.12). The first customers are in India, and Kolkata is a Bengali-speaking market: a person who
  chooses Bengali should not meet an English website, English mails or an English invoice.
- **Decision.**
  - **Bengali (`bn`, বাংলা) everywhere the other five languages are** (founder's choice "a"): the web app, the e-mails,
    notifications, invoice and credit note texts, the phone app with its iOS permission texts, the public website with
    its legal drafts, the documentation site's menus and labels, and a glossary
    ([glossary-bn.md](../translations/glossary-bn.md)). The help guides stay English, as for every language.
  - **A machine draft, beta, off in the app.** Migration **1040** inserts `('bn', false, true)` into
    `identity.platform_language`: not offered, shown as beta. The operator ticks **Offered** in the operator console's
    **Languages** page (a seventh row, nothing to build there); until a native speaker has reviewed the texts it stays
    beta. A missing text is shown in English.
  - **The website's and the documentation site's Bengali pages go live with the deploy**, with the beta note and a link to
    the English page, as the other languages' did (founder 2026-12-22). The founder ticks **Offered** on the day of the
    deploy, so a visitor who signs up from a Bengali page finds Bengali in the app.
  - **Latin digits (0-9) in every Bengali date and number** (founder's choice "a"), never the Bengali digits ০-৯ that
    `Intl` writes for `bn-IN`. One list (`LATIN_DIGIT_LANGUAGES`) and one helper (`intlLocale`, which adds `-u-nu-latn`)
    in `packages/schemas`, and every `Intl` call that shows a value to a person goes through it. Typed Bengali digits are
    read as 0-9 (`toLatinDigits`). The phone converts the output again because Hermes may ignore `-u-nu-latn`. Why Latin
    digits: amounts, dates, tags and serial numbers read the same in every language, can be compared and copied, and an
    invoice stays readable for an accountant who does not read Bengali. Arabic keeps what it does today (no change for the
    other five languages).
  - **Regional formats** `bn-IN` and `bn-BD` are added; **English (India) stays the default for India** (`bn-IN` is the
    default of the language, suggested only to a person who writes Bengali, and `bn-BD` for Bangladesh).
  - **Invoice PDFs embed Noto Sans Bengali** 3.011 (Regular and Bold, SIL OFL, release of 2026-01-09), with a script run
    for U+0980-U+09FF. fontkit shapes it like Chrome for our own texts; for names typed by customers it has limits (ra-phala
    after a conjunct, u-kar under a stacked conjunct), and a worked-around state bug with the nukta letters
    (`fontkitText`). Rejected: harfbuzzjs (a new package, not wanted for the limit of typed names).
  - **Contract (additive):** the language enums (`language`, `effective_language`, the `code` of the language operations)
    gain `bn`; the client and API.md are regenerated; developer changelog entry. Adding an enum value is additive under
    the [deprecation policy](../developers/deprecation-policy.md). **Paddle's checkout has no Bengali**: it shows English
    (`PADDLE_LOCALES` unchanged).
  - **Hindi's phone plural fallback** for 0 < n < 1 was fixed to CLDR (`one`), the same rule as Bengali's; found while
    adding Bengali's.
- **Not in this change:** no human translation and no review (Bengali ships as a draft, beta); no Bangladesh-specific
  product (no BDT prices, tax or payment provider: `bn-BD` is only a regional format); no change to how the other five
  languages show digits.
- **Native review.** The agents flagged literal choices for the reviewer: the webhook "Health" is স্বাস্থ্য, the Loaners
  tab ধারের অ্যাসেট, "approx." is অপ্র., the "{count}টি" wording, "Total charged" is "মোট নেওয়া হয়েছে", "Original for
  recipient" is "প্রাপকের জন্য মূল কপি" and read-only is "শুধু দেখা".
- **Consequences.** The founder ticks **Offered** on the deploy day, finds a native Bengali reviewer, and checks the
  digits on a real phone after the next store build (FOUNDER-TODO). The phone's Bengali texts reach phones only with a new
  app build; the web, the API, the website and the documentation site with a deploy.
- **Milestone.** V1 (plan decision 37, more languages as translation files); released in 0.8.12.

## ED-107. Over-the-air fixes for the phone app: EAS Update, unsigned, on Expo's free plan

- **Context** (founder 2026-12-23; V1 item A12, founder account item F-08). A fix that changes only the app's JavaScript
  (texts, screens, logic) otherwise waits for a new store version and 1 to 3 days of review, and then for each person to
  update. FOUNDER-TODO listed four options: unsigned EAS Update on the free or Starter plan, signed EAS Update on the
  Production plan (about $199/month), our own signed update server, or none.
- **Decision.**
  - **EAS Update, unsigned, on Expo's free plan** (option 1). Delivered over HTTPS from Expo's servers to the builds of
    the same runtime version only; a bad update is rolled back by republishing the previous one.
  - Not signed for now: code signing protects against someone who takes over our Expo account or Expo's servers, and
    costs the Production plan. Revisit before the user count or the risk justifies it (a later decision, not a launch
    blocker).
  - Native changes (permissions, native libraries, an Expo SDK upgrade) still go through a store version; the "please
    update" screen (ED-56) stays the fallback.
  - Reversible: `updates.enabled: false` in the next store build turns it off; older builds simply receive no more
    updates.
- **Consequences.** Built with the store builds (A10), once the Expo account exists (C1 in the client report): the
  `expo-updates` package, the update URL and runtime version in `app.json`, the channels (preview, production), and a
  release runbook with the rollback steps. Two-step login on the Expo account matters more, since it can now change the
  app on people's phones.
- **Milestone.** V1 (A12).

## ED-108. Slack and Microsoft Teams alerts: the team alerts only, through a pasted webhook link

- **Context** (V1.1-3; founder 2026-12-23; design
  [2026-12-23-slack-teams-alerts-design.md](../superpowers/specs/2026-12-23-slack-teams-alerts-design.md)). The IT team
  lives in Slack or Teams. The founder chose team alerts only, urgent ones at once and slow ones in one morning summary.
- **Decision.**
  - A channel is an organisation-level recipient on the notification engine: a name, the app, a webhook link and the
    alerts it gets (`app.notification_channel`, `_item` for the waiting alerts, `_post` for what is sent; migrations
    1060, 1061). No Slack or Teams app to install.
  - **Eight alerts.** At once: `loan.overdue`, `attachment.infected`, `webhook_endpoint.paused`. In the morning summary
    (at the e-mail summary's hour, at most 20 lines): the three low-stock types, `license.expiring`,
    `asset.warranty_expiring`.
  - **One post per overdue loan** and channel (`channelDedupe`), although the alert repeats daily for people.
  - **No person's name, no file name and no asset name** in a channel: of an asset only its tag. Names of stock items,
    models and licences are shown as entered.
  - Plan feature `chat_alerts`: Starter and higher. Free keeps its channels and posts nothing; waiting alerts are
    dropped, so an upgrade does not post old news. The exception is overdue loans: `loan.overdue` is raised every day
    while the loan is out, so the next daily check after an upgrade, a resume or a new channel posts each loan still
    overdue that the channel has no post for.
  - **Retries:** 6 attempts. `400`, `403`, `404`, `410` are not retried. `429` (and `503` with `Retry-After`) honours
    `Retry-After`, up to 5 minutes, and does not count toward the pause.
  - **Pause** (the ED-74 rule): after 10 failed attempts in a row, or when a post dies and nothing was delivered since
    it was made. The Administrators are told by e-mail and bell.
  - **A support session may not use `notification:manage`**, also with "allow changes": channels send the
    organisation's alerts to outside addresses and hold a secret link. Accepted side effect: support also loses the
    notification rules and deliveries routes.
  - **A rate limit does not use up the attempts:** while the app answers "too many requests" a post has up to 20
    attempts; one that dies of it counts as a failure.
  - A post that died or was cancelled does not block its key: a loan whose post failed or was cancelled is posted again
    at the next daily check while still overdue.
  - A post queued before the organisation moved to Free is cancelled, not sent.
  - A manual pause, like a pause after failures, drops what waited for the morning summary; an alert unticked since it
    was queued is left out of the summary.
  - At most 20 channels per organisation. Posts and summarised items are kept 30 days; the post of a loan still out
    stays, so it is not posted again.
  - A **disabled notification rule** silences channels too.
  - **Send a test** is synchronous (the person waits for the answer), also for a link not yet saved. It does not count
    toward the pause.
  - **Links:** retired Office 365 connector links are refused, with a sentence that says to use Teams Workflows. A
    pasted link is trimmed of spaces and line breaks. The link is envelope-encrypted and never returned.
  - The settings menu keeps the name **Notification rules**; Channels is a section on that screen
    (`/settings/notifications`).
  - Slack has no escape for formatting characters, so a zero-width space is put after `*`, `_`, `~` and the backtick
    in names. **Not yet verified on a live Slack channel**, nor are the Teams backslash escapes on a live Teams one.
- **Not in this change:** everyday activity in channels, replies or buttons in the chat, a Slack Directory app.
- **Consequences.** A pasted link needs no review by Slack or Microsoft. Whoever holds the link can post to the channel;
  that is the apps' design, and why we treat it as a secret. The six non-English message texts are machine drafts.
- **Milestone.** v1.1 (M7); released in 0.8.13.

## ED-109. The receiver's confirmation: a one-time link or the staff member's screen, stored on the hand-over

- **Context** (V1.1-6; founder 2026-12-23; design
  [2026-12-23-receiver-confirmation-design.md](../superpowers/specs/2026-12-23-receiver-confirmation-design.md)). The
  founder chose both ways (e-mail link and on the spot), and that "This isn't right" alerts people and changes nothing.
  The rest was left to the builder.
- **Decision.**
  - **Data** (migration 1080, expand-only). On `app.assignment`, next to `acceptance_state`: `acceptance_answered_at`,
    `acceptance_via` (`email`, `on_the_spot`), `acceptance_device` (`web`, `phone`), `acceptance_typed_name`,
    `acceptance_staff_user_id`, `acceptance_comment` (500), `acceptance_link_sent_at`, `acceptance_sorted_at`,
    `acceptance_sorted_by`. The link is a row of `identity.receipt_token` (SHA-256 of the token, tenant, assignment,
    expiry, used at, answer), because it is resolved before the tenant is known. The sign-in role reads and writes it,
    the retention role may only read and delete (the daily retention job, erasure, purge), and the runtime role has no
    access.
  - **Six endpoints:** `GET /v1/assignments/{id}/receipt`; `POST .../receipt/confirm-here`, `.../send-link`, `.../sorted`;
    `GET /v1/receipt-links/{token}`; `POST /v1/receipt-links/answer`.
  - **The setting** `receiver_confirmation` sits in `tenant.settings.custody` (no category column). A `PUT` that leaves
    it out keeps it, unlike the two older members, so an older client cannot switch it off.
  - **Screens apply the setting** and send `acceptance_required`. A check-out without the flag asks nobody. A target that
    is not a person ignores the flag. Loans send `acceptance_from_setting` instead, because the desk does not know each
    device's category before the scan. Scan mode applies the setting too.
  - **Bulk** sends one mail per asset. The "confirm now" view follows a single check-out or transfer only.
  - **States:** waiting, confirmed, reported. A report can still be confirmed. **Sorted is final.**
  - **The words of a report stay** (founder, 2026-12-24): a later confirmation keeps `acceptance_comment` and writes no
    comment of its own. The asset page and the phone's asset card show it as "Earlier report". Erasing the person
    clears it.
  - **Who reads the setting:** `GET /v1/settings/custody` takes `catalog:read` **or** `asset:checkout` (contract:
    `x-or-permission`), so a role or API key that only hands out still gets the tick box right. `PUT` is unchanged.
  - **Phone without a connection:** it remembers the setting it read last (secure store, removed on sign-out and on a
    switch of organisation). Under "categories" with an unknown category (offline card) the box starts ticked; with
    nothing remembered it starts unticked with a hint.
  - **History, audit and outbox** carry how it was answered, never the typed name or the words.
  - **Undo** of a check-in or transfer copies the answer to the re-opened hand-over, not the link or when it was sent.
    Receipt events are ignored by the "newest event" rule of undo, and an answer does not bump the asset's version.
  - **Throttle** (the password-reset numbers): 60 failed lookups per client address, and 3 **Send the link again** per
    receiver's address, per `AUTH_THROTTLE_WINDOW_MINUTES` (15). The mail of a check-out itself is not throttled.
  - **Replay:** a repeated `POST` with the same answer, while the hand-over stands as that answer left it, returns the
    stored answer and writes nothing. The answer is written first and the token spent after, in one go under the asset's
    lock, so a failure never leaves a used link without an answer.
  - **No Referer.** `/confirm-receipt` sets `no-referrer` and its two calls use `referrerPolicy: 'no-referrer'`, and the
    API masks the token in `/v1/receipt-links/{token}`: the link's token does not reach API logs.
- **Consequences.** A link dies as soon as its hand-over is answered on screen or a newer one is sent: the old mail then
  says "not valid", not "already answered". The daily retention job deletes
  rows 30 days after they expired (storing a later link does the same).
- **Milestone.** v1.1 (M7); released in 0.8.13.

## ED-110. The sales demo organisation: a marked organisation, reset from the operator console by the scheduler

- **Context** (founder 2026-12-24; design
  [2026-12-24-sales-demo-organisation-design.md](../superpowers/specs/2026-12-24-sales-demo-organisation-design.md)).
  The founder shows the product on the live service and needs realistic data that one press puts back. The founder chose
  a separate organisation with a button, and mail only to his own address; the plan with the non-atomic reset was
  approved the same day.
- **Decision.**
  - **Shared core.** The App Review wipe moved to `src/demo/` and both demos use it. App Review behaves as before (its
    keep lists, nightly reset and tests are unchanged); it now also refuses an organisation marked `sales_demo`.
  - **The mark** is `tenant.settings.sales_demo = true` with `sales_demo_owner` (the Owner's user id), written by the
    CLI in the organisation's creation transaction. No endpoint writes it. A reset is refused without both, with
    `app_review`, or when the Owner is not a login of that organisation.
  - **Kept:** the organisation, its company, built-in roles, the plan and plan usage, the onboarding and daily-job
    ledgers, the mail queue, the Owner's support grants, and the Owner's login with its role, notification choices,
    phones, password, sessions, two-step sign-in and federated (Google, Microsoft) links. **Deleted:** every other table
    of the organisation, every other login, every API key and invitation, reset and receipt links, deletion requests,
    custom roles, scoped role assignments, the billing details, and other logins' support grants with their sessions and
    sign-in copies. Then stored files.
  - **Restored:** name `Axemtra Sales Demo`; `settings` exactly `{sales_demo, sales_demo_owner}`; base currency `USD`,
    language `en`, locale `en-US`, time zone `UTC`, country `US`, with that country's first day of the week and financial
    year; the default company (name, no code, not archived); the Owner active with one organisation-wide `tenant_admin`
    role. Status labels, categories and label templates are written again. Labels are deleted rather than kept because
    the seed looks them up by name: one renamed or archived label would otherwise break every later reset. **Not
    restored:** the Owner's own display name, email, language, regional format and time zone (the refill only sets the
    Owner's status and archive date); they are changed back by hand.
  - **Data:** the same generator as the local demo (`seedTenantData`, no logins, no webhooks) plus an open stocktake:
    210 assets (200 and the 10 loaner-pool Chromebooks), dates relative to the reset.
  - **Atomicity.** The wipe (retention role) and the refill (runtime role) cannot share one transaction: each role is a
    member of nothing under the role audit (ED-62) and the server runs without prepared transactions. The wipe is one
    statement; the refill is one all-or-nothing transaction, tried up to 3 times from the same wiped state; files are
    deleted only after the wipe commits. A failure that survives the tries is shown as Failed, and the next press
    repairs it.
  - **Where it runs.** The internet-facing api has no retention role. `POST /v1/operator/organisations/{id}/demo-reset`
    checks and queues `sales_demo.reset` and answers `202`; the scheduler checks the mark again and resets. The status
    lives in the two operator audit rows (`demo_reset_requested`, `demo_reset`), joined by a request id.
  - **Concurrency.** An advisory lock per organisation around the request; `409` while one is running; a `stately` queue
    with the organisation as singleton key; a request with no result after 15 minutes counts as failed. If the queue
    then still holds the old job, the answer is `409` "waiting for the scheduler". The queue is the last step before the
    commit; it cannot join the operator transaction (ED-58), so a failed commit leaves a run with no request row.
    The work itself is serialised in `resetSalesDemoTenant`, for the job and the CLI alike: a second advisory lock
    (`sales_demo.reset.run:<id>`), held by an open transaction on the retention pool (a session lock does not survive
    PgBouncer's transaction mode). A reset that finds it taken is refused with "A reset of this organisation is already
    running." and changes nothing; a console job then shows Failed with that sentence. The key differs from the request's
    lock so that a request never waits for a running reset and a job is never refused by its own request.
  - **Badge.** `identity.tenant_overview.demo_kind` (migration 1100) is a copy of the mark for the operator console. It
    is never used to authorise.
  - **Mail.** In the demo, only mail to the Owner's current address is sent; any other is marked `dropped` in
    `app.mail_outbox` (new status) and its content removed, before rendering; no address is logged. Organisation
    lifecycle mails, which skip the mail job, apply the same rule. This includes Contact support messages.
  - **Refused inside the demo** (`403`): the plan and payment operations; creating or joining another organisation;
    account deletion; and, by anyone but the Owner, changing the Owner's email, status or roles, archiving or deleting
    that login or removing its two-step sign-in. "Delete all my logins" from another organisation skips it. The
    operator's Cancel stays, to retire the demo.
  - **CLI.** `demo:sales-tenant` needs `--email` at creation; a later `--email` changes the one login (refused if
    another login of the organisation uses the address); `--new-password` also ends the Owner's sessions and push
    devices and keeps two-step sign-in.
- **Consequences.** A reset takes seconds and can be repeated at will. Between a failed refill and the next press the
  demo is empty. Accepted: another Administrator added during a demo can sign the Owner out, and the Owner's person
  record is not guarded (a reset restores it). Channels and webhooks added during a demo are real until the next reset.
- **Milestone.** v1.1 (M7); released in 0.8.13.

## ED-111. Billing of suspended and cancelled organisations, and what the purge does with a live subscription

- **Context** (deep audit 2026-12-30, finding H1; AUDIT B.159). Cancel organisation (ED-94) and Suspend changed only
  the organisation's status. The renewal job never looked at that status, so a cancelled organisation, which can no
  longer sign in to cancel anything itself, was still charged on its saved card or UPI mandate. The purge deleted the
  subscription and mandate rows without telling the provider, so a Merchant of Record's subscription (Paddle, Stripe)
  kept charging with no record left on our side.
- **Decision.**
  - **Suspended (and cancelled) organisations are never charged.** The renewal claim takes only subscriptions whose
    organisation is `active` (or that have none yet: an unfinished sign-up). A suspended organisation's renewal waits
    (`next_charge_at` kept). Its period ends as usual: the grace, then Free. If it is reactivated in time, the waiting
    renewal is charged at the next run, exactly like a renewal retried in the grace. A Merchant of Record bills by
    itself and is not stopped by a suspension: suspension is meant to be temporary.
  - **Cancel organisation cancels the card subscription** after the cancellation commits
    (`BillingEngine.cancelForOrganisation`). It goes through the same path as the customer's own Cancel: at the period
    end, the Merchant of Record's subscription cancelled at the provider first, a debit already under way stopped or
    refunded when it comes. It also applies in the grace (no more attempts). A provider's refusal or outage is logged;
    the cancellation stands, and the purge deals with it.
  - **Undo cancel does not restart the subscription.** It stays cancelled at the period end; the plan works until then,
    and an Administrator chooses a plan again in Plan and billing. Restarting it silently would charge a customer who
    was told the service had ended.
  - **The purge ends billing first.** `purgeTenant` refuses (`RetentionRefusedError`) while a subscription of the
    organisation is live (`active`, `pending_approval`, `past_due`, `grace`) or a Merchant of Record's mandate is not
    cancelled. The scheduler's `tenant.lifecycle` job first calls `BillingEngine.endForPurge`: every live subscription
    becomes `cancelled` now, every mandate is cancelled at its provider (best effort for ours, since only we ask for
    our debits), and a Merchant of Record's subscription is cancelled there at once. If that fails, the purge waits for
    the next day. The CLI `tenant:purge` has no payments engine: it refuses with a message that says what to do.
- **Consequences.** A yearly subscription cancelled with its organisation is ended at the purge, not at its period end;
  the customer was already told the organisation and its data are deleted on that day. A suspended organisation's
  Administrators can still get the grace mails (they cannot sign in to pay until it is reactivated).
- **Milestone.** M6 (billing); in 0.8.14.

## ED-112. Payment records kept 8 years after an organisation's deletion, without the payer's personal data

- **Context** (deep audit 2026-12-30, finding M6; AUDIT B.163). The organisation purge (`purgeTenant`, from the
  scheduler's `tenant.lifecycle` job and `cli tenant:purge`) kept the invoices and credit notes but deleted the
  subscriptions, payments, refunds, webhook event ids and billing details. The published Privacy policy says "Invoices
  and billing records are kept for 8 years, as Indian tax and company law requires": GST law keeps the accounts and
  invoices 72 months from the due date of the year's annual return (Section 36 CGST Act, Rule 56), the Companies Act
  the books of account for 8 financial years (Section 128(5)). Nothing ever deleted an invoice either, so invoices were
  kept forever. Deleting the payment rows also lost money in flight: an owed refund or a renewal debit already under
  way had no row left to refund it from.
- **Decision.** Founder, 2026-12-30: **"keep payment records for 8 years"**.
  - **The purge keeps** `plan_subscription`, `billing_payment`, `billing_refund` and `payment_event` (with the
    invoices and credit notes it never touched), and in its transaction makes them impersonal and inert, field by
    field:
    - cleared: the subscription's `customer_name`, `customer_email`, `customer_phone` (the payer); `created_by`
      becomes `administrator` (it held the Administrator's address), `in_app` (it held `in_app:<address>`) or stays
      `signup`; `refund_note` (the operator's free text about a manual refund);
    - never charged again: `mandate_id`, `next_charge_at` cleared, `cancel_at_period_end` set, `ended_at` set; an
      `incomplete` checkout becomes `abandoned`; a payment still `created` or `requires_approval` becomes `cancelled`;
      a renewal debit still `pending` gets the engine's mark "refunded when it is debited" (the same as the customer's
      Cancel during a debit, AUDIT B.102). A payment the provider reports later is therefore refunded in full by the
      existing paths, never activated; an owed refund is still sent by the renewals job;
    - kept as they are: plan, interval, price, currency, period, status and its dates; per payment the amounts with
      the tax split, currency, kind, period, status, all dates, the failure reason, the provider (id and kind), its
      order, payment and invoice ids, the earlier orders, the location evidence (countries only: billing, IP, card,
      payer; never an IP address); per refund the amount, currency, status, the provider's refund id, the reason, who
      asked (an operator or the system), the credit note link. The organisation's id stays on the rows (ids are UUIDv7
      generated by us and never reused); its name, address and GSTIN are not copied anywhere new: the invoices and
      credit notes already carry them as issued, which GST law requires;
    - deleted: the billing details (`billing_profile`), the saved payment methods (`payment_mandate`: the provider's
      customer and token ids, the card label with its last four digits) and the price notices.
    The operator audit row `operator.organisation.purged` gains `kept` (the numbers kept per table).
  - **The billing retention** (`purgeExpiredBillingRecords`, `src/retention/billing-retention.ts`) runs daily in the
    scheduler's partition job after the record retention, and in `cli retention:run`, as `app_retention`, for every
    organisation (purged or not). A payment, its refunds, its webhook event ids, its invoices and credit notes and
    their stored PDFs are one group, deleted together once the group's LAST date is before 1 April (Indian time) of
    the financial year 8 years before the current one: **8 whole financial years after the year of the last record**.
    That is always at least 8 years after the record and meets both laws above (the Companies Act counts financial
    years). Not configurable: the period is the law's. Then the subscriptions that are over, with no payment left,
    ended before the same cutoff, whose organisation is gone (purged) or never existed (a sign-up never finished),
    with their mandates and price notices; a live organisation's subscriptions stay with it. Then webhook event ids
    and our operator audit's `operator.billing.*` records older than the cutoff (the record retention kept those
    "with the invoices" without an end). Each batch is one transaction with an `operator.retention.records_purged` row
    per table (table, number, cutoff). PDFs are deleted first (idempotent), then the rows selected again under a lock.
  - **Roles** (migration 1140): `app_retention` gains UPDATE of the subscription columns above and of
    `billing_payment` (`status`, `failure_reason`, `updated_at`; also what lets it lock the rows it deletes), and
    SELECT, DELETE on `billing_invoice`. The runtime and the sign-in roles are unchanged; a new organisation sees only
    rows with its own id (the billing pages and the operator console query by organisation id).
- **Rejected.** Moving the payments to an archive table: two copies of the same schema to keep in step, for no gain
  (the rows are control-plane rows without RLS either way). Keeping the billing details too: the invoices already
  carry the customer's details as issued, the rest is personal data without a legal need. Counting 8 years from the
  payment date: a payment in March would go before the Companies Act's 8 financial years have passed.
- **Consequences.** The Privacy policy's sentence is now what the product does. Payments and invoices of live
  organisations also go after 8 financial years. The refund reason (`billing_refund.reason`) is kept: it is the ground
  of the credit note, written by an operator or the system; operators should not put a person's name in it. A debit
  reported after the purge is refunded and its invoice issued from the cleared subscription (no customer address).
- **Milestone.** M6 (billing); in 0.8.14.

## ED-113. The long CI suites run on a push to `main` while the repository is public

- **Context** (deep audit 2026-12-30; AUDIT B.165). Since 2026-12-24 (B.154) a pull request and a push to `main` ran
  only the quick checks, to fit the minutes of a private repository on the Free plan; isolation, real-stack browser,
  phone, image and scan jobs ran only on a tag or by hand. The repository is in fact public, where minutes are free, so
  a fault could sit on `main` until the release tag.
- **Decision:** a push to `main` runs the long jobs when `github.event.repository.private` is false. If the repository
  is made private, they fall back to tags and manual runs by themselves. Pull requests run the quick checks and the
  website's browser tests (a few minutes). Publishing stays with tags and "Run workflow".
- **Not chosen:** the long suites on every pull request (about 40 minutes of waiting per push); on `main` whatever the
  visibility (would use up a private repository's monthly minutes in about ten pushes).

