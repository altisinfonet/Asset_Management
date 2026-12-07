# Triage of the external test report of 2026-12-04

The report tested build `94505e9` (4 December 2026, 48 findings AT-001 to AT-048). It is not in git: the founder's
checkout keeps it in `docs/asset-tracker-report/` (README.md, BUGS.md, MATERIAL-FLOW.md, COVERAGE.md, SECURITY.md,
RESPONSIVE.md, screenshots); the founder decides whether it is committed. Every finding below was first reproduced on
`main` (newer than `94505e9`: security review ED-65, licences ED-66) with a test that failed, or shown to be already
fixed or by design with the evidence named.

Verdicts: **fixed** (a test that failed before passes now), **already fixed** (does not reproduce on `main`, with the
commit or decision), **by design** (a recorded decision says so; at most the words were improved), **founder
decision** (changing it changes a product rule: the options and a recommendation are below, nothing was changed).

## Security, sign-in, accounts and access

Re-checked on `main` `1e7332b`. AUDIT B.66; ED-68 for the behaviour changes.

| ID | Title | Verdict | Commit | Test | Note |
| --- | --- | --- | --- | --- | --- |
| AT-008 | API and web responses have no security headers | **fixed** (API); **already fixed** (web, SR-11 `e18c0e3`; `no-store` / `nosniff` SR-09 `60e6cd0`) | `ff85cf3` | `api-conventions.e2e.test.ts` "every API answer forbids framing, sub-resources and a Referer (AT-008)" (failed before: no CSP) | The web's edge set (`apps/web/scripts/lib/security-headers.mjs`: CSP `frame-ancestors 'none'`, `X-Frame-Options`, nosniff, `Referrer-Policy`, `Permissions-Policy`, COOP; HSTS over HTTPS) is sent by the static server and copied into the Caddyfile / CloudFront notes since SR-11. The API sent only SR-09's `no-store` and `nosniff`; it now adds `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer` to every answer without its own (files keep their stricter set). HSTS stays with the TLS edge (ADR 0002): a LAN install on plain HTTP must not pin it. Open: the Cloud edge must carry the headers (SR-11 founder/infra step, M4-CLD-01); `script-src` deferred (SR-16). |
| AT-009 | Login lockout uses fixed windows and can be used to lock an account | **founder decision** | - | - | Reproduced from the code: `ThrottleService.window()` floors to `AUTH_THROTTLE_WINDOW_MINUTES` (15) boundaries, so up to 2 x 5 guesses fit around a boundary, and 5 failures for anyone's email give `429 account-locked` until the window ends. Built as specified (M1-AUTH-02: "throttling and lockout per account and per IP"). Options and recommendation below. |
| AT-010 | Company-scoped roles are not restricted to that company | **founder decision** | - | - | As documented (`policy.service.ts`, OpenAPI `RoleAssignment`, ED-26): a `company` grant acts like the whole organisation until company scoping ships. The web never offers it for a new grant (only an existing one is shown, as "Whole company"); only the API can create one. Options and recommendation below. |
| AT-011 | Attachment filenames are stored as uploaded | **fixed** | `a3c06e6` | `attachments.e2e.test.ts` "stores the filename sanitised, the way downloads send it (AT-011)" (failed before: `../../etc/passwd.csv` stored) | `POST /v1/attachments` stores `sanitizeFilename()` of the name, the rule downloads already used (control characters, path separators, `:*?"<>\|`, bidi overrides become `_`, leading dots removed; letters, accents and spaces kept), and answers it. Existing rows are not rewritten: every reader already sanitises (downloads, the data export's `safeName`). Contract: description of `AttachmentCreate.filename`. |
| AT-012 | `GET /v1/audit-log` returns 404 | **planned** (M5-AUD-01) | - | - | The read side of the audit log (filters, screen, CSV export) is story M5-AUD-01; the write side and asset history work. The path stays in the contract as the agreed design (AUDIT C "No audit-log read endpoint"). |
| AT-015 | Weak but long passwords such as `Aa1!Aa1!Aa1!` pass the policy | **by design** (M1-AUTH-02, ASVS 2.1.9) | - | - | 12 to 128 characters after NFKC, no composition rules, breached-password list (`auth-security.md`; `password.service.test.ts`). Option for the founder: a repetition/sequence check or a strength meter (see below); no change made. |
| AT-018 | The admin account cannot edit users | **by design** (built-in roles, `permissions.ts`; README and getting-started: `admin@` is an Asset manager, the full Administrator is the Owner) | `e00d341` | `users.spec.ts` "a manager can read users but every control is gone" | The Asset manager holds `user:read`, not `user:manage` (ED-26 keeps user management organisation-wide). The read-only notice now says who can change users: "... needs a role that manages users, such as Administrator." |
| AT-023 | A viewer can open the Imports pages | **by design** (the built-in `READ` set gives every role `import:read`) | - | `imports.test.tsx` "a viewer cannot reach it: the list has no New import", "without import:run it shows the file but offers nothing to change"; e2e `imports.spec.ts` "import wizard as a viewer" | The API lets a Viewer list and read imports (`import:read`) and refuses starting one (`import:run`, 403); the web matches: `/imports` read-only, `/imports/new` the 403 screen. Imports is not in the Viewer's menu only because its link sits in Settings, which a Viewer cannot open. |
| AT-028 | Technicians can edit assets and open loaner pools | **founder decision** (as built: Technician = `asset:update` without create/delete, `loaner:read` + `loaner:checkout`, no `loaner:manage`) | - | - | The loaner pools open read-only (no `loaner:manage`); editing an asset is the bundle's `asset:update`. Options and recommendation below. |
| AT-030 | There is no screen for API keys | **planned** (M5-API-01) | - | - | `GET/POST/DELETE /v1/api-keys` exist (hashed, scoped, `apikey:manage`); the screen, expiry and last-used tracking are story M5-API-01 ("... revocation and last-used tracking; UI"). |
| AT-031 | Security page lists many sessions and has no "sign out all other sessions" | **fixed** | `e00d341` | `security-screen.test.tsx` "signs out every other device at once after a confirmation (AT-031)"; e2e `auth.spec.ts` "signs out every other device at once (AT-031)"; axe `a11y-auth.spec.ts` "security: sign out all other devices dialog" (light and dark) | **Sign out all other devices** on Account > Security, with a confirmation that says how many devices it ends, calls the existing `DELETE /v1/auth/sessions` (ASVS 3.3.3; browsers and phones, ED-44); shown only when another session exists. The ~23 rows the tester saw were the test harness's own sign-ins (each `python-requests` login is a session until its 30-minute idle timeout); no paging needed for real use. |

### SECURITY.md items without an AT number

| Item | Verdict | Note |
| --- | --- | --- |
| Session idle 30 min / absolute 12 h, `Me.session` expiries | as designed (M1-AUTH-03) | Informational. |
| Master key file, HTTPS in production, `SESSION_COOKIE_SECURE` | already enforced | `SESSION_COOKIE_SECURE=false` is refused when `NODE_ENV=production` (`config/env.ts`, test `session-cookie-insecure.e2e.test.ts`); production without a master key refuses to start. The tester's box ran development settings, as documented. |
| `TRUST_PROXY` default `false` | as designed | Correct for a directly reached API; behind a proxy the addresses must be set (`.env.example`, developer guide; test `trust-proxy.e2e.test.ts`). The Cloud configuration is M4-CLD-01. |
| `STORAGE_DRIVER=local`, `SCAN_REQUIRED=false`, SMTP sink on the box | already tracked (SR-17, founder decision) | The Cloud configuration must set `SCAN_REQUIRED=true` with clamd and real mail. |
| `pnpm audit`: 4 moderate (minimatch 9.0.9 / 10.2.6, glob 10.5.0 / 13.0.7), reported as production-reachable | no change (dev tooling only) | Re-run on `1e7332b`: the same packages (plus glob 7.2.3 GHSA-c6wh-w8c3-cv3g, moderate, and minimatch 11.0.8 GHSA-3924-r96c-gp9w, low, through `eslint-config-next`), every path ends in Jest's `babel-plugin-istanbul > test-exclude` (the mobile app's tests) or ESLint; `pnpm why minimatch --prod` in `apps/api` and `apps/web` and `pnpm why test-exclude --prod` in `apps/mobile` find nothing. The CI gate (`AUDIT_LEVEL=high`) passes; they go away with the next Jest / Expo upgrade. |

### Founder decisions (security group)

Nothing was changed for these; each changes a product rule.

**AT-009, the sign-in lockout.** Today: per account 5 failures and per IP 30 failures in a fixed 15-minute window;
the lock lasts until the window ends (`ThrottleService`, M1-AUTH-02). Two weaknesses: up to 10 guesses around a window
boundary, and anyone who knows an email can lock that person out for up to 15 minutes, again and again.

| Option | Effect | Cost |
| --- | --- | --- |
| A. Keep | Both weaknesses stay; argon2 plus the breached-password list keep online guessing slow | none |
| B. Sliding count | Failures counted over the last 15 minutes (this window plus the weighted rest of the previous one), the lock ends 15 minutes after the last failure: no boundary gap | small, no migration (the rows are already per bucket and window) |
| C. Lock per account **and address** | 5 failures lock the account only for that IP; a higher account-wide cap (for example 50 per window) still stops guessing from many addresses; the per-IP 30 stays | small, no migration; a stranger can no longer lock a victim from one address |
| D. Slow down instead of locking | an increasing delay per account (for example 1, 2, 4 ... 60 s) and never a hard lock | medium; the sign-in answer changes (a wait instead of `429 account-locked`) |

**Recommendation: B + C** together (about a day with tests, same API answers). Captcha is out (no third party in
the self-hosted design).

**AT-010, a role limited to a company.** Today a `company` grant acts like the whole organisation; the web never
creates one, the API accepts it.

| Option | Effect |
| --- | --- |
| A. Keep, document | Status quo; an API client can still create a grant that looks narrower than it is |
| B. Refuse new company grants (`422` at `/role_assignments/n/scope_type`) until company scoping ships | Nobody can create a misleading grant; existing ones keep working and are shown as "Whole company"; a contract change (one more 422 reason) |
| C. Build company scoping | Assets, people, licences ... filtered by `company_id` like the location scope (ED-26); a story of its own (M) |

**Recommendation: B now, C** only when a customer with several companies in one organisation asks for it.

**AT-028, what a Technician may do.** Today the Technician edits assets (`asset:update`, no create or delete), checks
out, in and transfers, labels, logs repairs, runs stocktakes and lends from a loaner pool (`loaner:checkout`); pools
open read-only (no `loaner:manage`). There are no custom roles yet.

| Option | Effect |
| --- | --- |
| A. Keep | Field staff fix a serial, status, location or notes on the spot (the phone app's technician flows assume it) |
| B. Remove `asset:update` from the Technician | Only an Asset manager edits asset records; a migration updates the built-in role of every organisation; technicians lose quick fixes on the phone |
| C. Field-level edit rights | Technician edits only some fields; needs a new permission model (larger) |

**Recommendation: A**, and state the role matrix in the users guide so testers and customers can check it.

**AT-015, password strength (optional).** By design today (NIST SP 800-63B, ASVS 2.1.9: length and a breached list,
no composition rules). If wanted: reject passwords made of one short repeated block or a plain sequence (NIST lists
"repetitive or sequential characters" among blocklist examples), or show a strength meter on the password forms.
**Recommendation:** the repetition/sequence check, a small server-side rule with the same `422` answer; no
composition rules.

## Custody, inventory and data integrity

Decision ED-67, verification [AUDIT.md](../AUDIT.md) B.65. Tests: API e2e
`apps/api/test/registry/tester-report.e2e.test.ts` (named `tester-report` below), API and web unit tests as named.
Commits: `beb3426` (API, contract text, labels), `9d12536` (web and app).

| ID     | Title                                                                    | Verdict                       | Commit         | Test                                                                                                                    | Note                                                                                                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------------------------------------------------ | ----------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AT-001 | Retired and archived flags get out of sync                               | by design (founder may change) | -              | -                                                                                                                       | ED-32: a Retired (or Lost) status set by edit, bulk edit or import is allowed and does not archive; the form and bulk edit say so and offer **Dispose**, which archives. Delete is the soft delete (archive): it keeps the status so **Restore** brings the asset back as it was; archived assets are out of the list and the dashboard alike. Options below.          |
| AT-002 | Transfer of a not-checked-out asset quietly checks it out                | by design                     | -              | `tester-report` "AT-002 (by design)"                                                                                    | The action table (`registry/asset-actions.ts`, ED-13): transfer of a deployable asset in stock "hands it out"; the undo of ED-21 handles "transfer out of stock: like a check-out" and the history says "Transferred to ..." with the status change. The web offers Transfer only for a held asset (a ready asset gets Check out alone), so only API clients reach it.        |
| AT-003 | Ordinary check-in accepts a loaned asset and skips the loaner return     | fixed                         | `beb3426`, `9d12536` | `tester-report` "AT-003"; web `custody-dialog.test.tsx` "a loaned device goes back to its pool home"                    | The check-in already closed the loan (it is the same assignment); what it skipped was the pool's home location. A check-in of a loan without a place now goes home (live, in scope), as `POST /v1/loans/return`; the web's check-in leaves the place empty for a loan and says so (ED-67).                                                                                  |
| AT-006 | A misspelled export filter is ignored, so the CSV contains every row    | fixed                         | `beb3426`         | `tester-report` "AT-006"                                                                                                | `POST /v1/exports` refuses a filter the list does not know: `422`, `code: unknown-filter` at `/filters/<name>` (ED-67). The lists keep ignoring unknown parameters.                                                                                                                                                                                                          |
| AT-013 | Two assets can share a serial number                                     | founder decision              | -              | `tester-report` "AT-013 (by design, ED-35)"                                                                             | ED-35: equal serials are refused by imports (`serial-taken`) and receipts, allowed for assets made by hand; the asset form already warns "already used" with a link to the other asset. Options below.                                                                                                                                                                       |
| AT-014 | An asset with an open repair can still be checked out                    | founder decision              | -              | `tester-report` "AT-014 (by design, 0.2.3)"                                                                             | Founder review 0.2.3 (2026-11-24): only the status blocks a check-out; the repair dialog preselects an In repair status, and with it the check-out is refused (`409 asset-not-deployable`, the report's A9). A repair opened with "keep its status" leaves the asset deployable. Options below.                                                                              |
| AT-016 | Invalid IDs report a blank parameter name                                | fixed                         | `beb3426`         | `tester-report` "AT-016"; unit `zod-validation.pipe.test.ts`                                                            | A pipe bound to one parameter (`@Param('id', pipe)`) validated a bare value with no issue path; it now takes the name from Nest's metadata: `path:id`, `Path parameter "id": ...`. The route parameter is named `id` in the contract, so that is the name given (not `asset_id`).                                                                                             |
| AT-017 | Duplicate-tag error shows the tag in lower case                          | fixed                         | `beb3426`         | `tester-report` "AT-017"                                                                                                | The message echoed the typed tag; it now names the stored one ("Asset tag ABC-1 is already used by another asset." for a typed `abc-1`).                                                                                                                                                                                                                                     |
| AT-021 | Forms accept a warranty end before the purchase date                     | fixed (warning)               | `9d12536`         | web `asset-form.test.tsx` "warns, without blocking"; `lib/registry/asset-form.test.ts`                                  | The asset form warns under **Warranty ends** and still saves: a device bought used can be past its maker's warranty, so the API keeps accepting the dates (ED-67).                                                                                                                                                                                                         |
| AT-022 | People form accepts a phone number like "abc"                           | fixed (web form)              | `9d12536`         | web `people.test.tsx` "refuses a phone like abc"; `lib/registry/phone.test.ts`                                          | The people form refuses what is not digits with the usual separators and an optional extension (at least three digits). The API keeps phone as free text (imports carry "ext." notes; a person must not fail to import for a phone).                                                                                                                                      |
| AT-025 | Loaner desk reported 2 returns after a single return                     | fixed                         | `9d12536`         | web `desk.test.tsx` "counts only returns" (failed with "2 devices returned")                                            | The summary counted every successful line of the desk's log, so a loan made before switching to Return counted as a return (and only the last 40 lines counted). The returns are now counted where they are answered.                                                                                                                                                       |
| AT-026 | Stocktake finish dialog said "ignore 7" when 6 items were missing       | fixed (wording)               | `9d12536`         | web `stocktakes.test.tsx` (the split adds up), `helpers.test.ts` (`ignore_missing`)                                     | The number was right: "ignore" covers the 6 missing assets and the 1 unknown code (unexpected assets and unknown codes are ignored too). The dialog now says "Ignored: 6 missing, 1 found here but not expected or not known."                                                                                                                                              |
| AT-029 | Logged repairs cannot be edited or deleted                               | founder decision              | -              | -                                                                                                                       | The API already has `PATCH /v1/repairs/{id}` (every field, `If-Match`, audited) and `DELETE` (archive, audited); the web offers Start work, Cancel and Close only. Options below.                                                                                                                                                                                             |
| AT-033 | The "in repair" count includes every undeployable status                 | by design (label fixed)       | `9d12536`         | app `assets-screens.test.tsx`                                                                                           | ED-55 defines `in_repair` as `state_type=undeployable` (the contract says "Not deployable ... Broken counts too"); the web renamed the tile "Not deployable" in 0.2.3. The phone's Home tile and Assets chip now say "Not deployable" too. The API field keeps its name (renaming it is a contract change for no gain).                                                     |
| AT-034 | A consumable can be archived while it still has stock                   | founder decision              | -              | -                                                                                                                       | Archive is "stop tracking", as for accessories, which may be archived with units on the shelf (only units out refuse it). There is no restore for consumables, so the stock on hand disappears from every list. Options below.                                                                                                                                           |
| AT-035 | Labels print some special characters as "?"                              | by design (improved)          | `beb3426`         | unit `render.test.ts` "a Latin letter outside WinAnsi"                                                                  | ADR 0007: the standard PDF fonts are WinAnsi; a Unicode font is the follow-up when a customer needs CJK or Cyrillic (the QR carries the tag whatever the font). Latin letters outside WinAnsi now print as their base letter (`ĄŁ` -> `AL`, "Łódź" -> "Lodz"); CJK, Cyrillic, Greek and emoji stay `?`. `Ünï` and `SN-ü` always printed.                         |
| AT-036 | Imports create unknown locations automatically by default                | founder decision              | -              | -                                                                                                                       | ED-19 / ED-37: the reference policy of a location is `create` unless set to `must_exist`; the value step lists every new location ("will be created") with the policy select, and the dry run counts them. Options below.                                                                                                                                                  |

MATERIAL-FLOW.md has no further open defect in this area: its flow failures are AT-001, AT-002, AT-003, AT-006,
AT-025, AT-026, AT-033, AT-034, AT-035 and AT-036 above; A1 (model stock "+3") and A14 (undo without `If-Match`, `428`)
are harness errors, as the report says (the undo requires the action's ETag, ED-21).

### Founder decisions (custody, inventory and data integrity)

- **AT-001 Retired without Dispose.** (a) Keep ED-32 (today: the status is allowed, the form points at Dispose).
  (b) A status of the archived type set by edit, bulk edit or import runs Dispose (archives; refused while checked
  out); the Google Admin preset's disabled devices would then leave the list. (c) Keep the data, and leave assets with
  an archived-type status out of the default list and the dashboard "All assets" the way archived ones are.
  **Recommendation: (a)**; the dashboard and the list already agree with each other.
- **AT-013 Unique serials.** (a) Keep ED-35 (refused by imports and receipts, warned in the form). (b) Refuse a serial
  that a live asset already has on create and edit (`409 duplicate` at `/serial`; existing duplicates stay; no
  database constraint, because existing organisations may hold duplicates). **Recommendation: (a)**: makers reuse
  serial formats across product lines and the warning with its link already stops the mistake made by hand; choose
  (b) when a customer asks for it.
- **AT-014 Check-out with an open repair.** (a) Keep the 0.2.3 rule (the status alone blocks). (b) Refuse a check-out
  while any repair is open (`409`, a new code), whatever the status. (c) Warn in the check-out dialog when the asset
  has an open repair, never block. **Recommendation: (c)**: it keeps "a repair that keeps the status" useful (a
  scheduled service of a device still in use) and makes the open repair visible where it matters.
- **AT-029 Editing and deleting a repair.** (a) Append-only on the web as now (Cancel covers a repair logged by
  mistake). (b) An **Edit** in the repair drawer over the existing `PATCH` (what happened, details, vendor, who,
  ticket, dates, cost), audited, for open and closed repairs; **Delete** (archive) only for a repair logged by
  mistake, for `repair:manage`. **Recommendation: (b)**: the API and the audit trail already support it; only the
  screen is missing.
- **AT-034 Archiving a consumable with stock.** (a) Keep (archive stops tracking). (b) Refuse while stock is on hand
  (`409 in-use`, `usage.qty_on_hand`): record a correction to 0 first. (c) The archive dialog offers "Write off N and
  archive" (one correction movement to 0 with the note, then the archive). **Recommendation: (b)** now (the ledger
  stays truthful, one rule), (c) later if people find it tedious.
- **AT-036 Unknown locations in imports.** (a) Keep `create` as the default (convenient for the first import). (b)
  Default `must_exist` for locations once the organisation has any location; the first import keeps `create`. (c)
  Default `must_exist` always, with "Create all that are missing" one click away in the value step. **Recommendation:
  (b)**: a first load stays one step, a later import cannot turn a typo into a place without a click.
