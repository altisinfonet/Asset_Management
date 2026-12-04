# M4 checklist: automated run, 2026-12-04 (0.4.0)

Every section of the [0.4.0 checklist](m4-checklist.md) run end to end without the founder, as close to the real app
as possible, by the method of the [M3 runs](m3-checklist-run-2026-12-03.md) (AUDIT B.50), in the order "Before you
start" gives. It does not replace the checklist on a real phone: what only the phone can show is listed per section
and at the end.

| Where          | What                                                                                                                                                                                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code           | `main` `a98fffd` (0.4.0 unreleased: operator console, switch organisation, set-up guide, the two database roles, data export)                                                                                                                                                    |
| Stack          | compose project `atm4run` with its own env file (API 61000, Postgres 61433, PgBouncer 61432, Mailpit 61025/61825, MinIO 61900/61901, clamd 61310; `SESSION_COOKIE_SECURE=false`), ClamAV on; every command with `-p atm4run --env-file`; removed afterwards (`down -v --rmi local`) |
| Upgrade path   | the stack first built from `1f85655` (before migration 0232: no operator console, no new roles), demo seed, an owner's and the technician's browser sessions made; then the worktree switched to `main` and `docker compose up -d --build` run once, as the founder will            |
| Web            | the production export served by `apps/web/scripts/serve-static.mjs --proxy` on `:61001`; Playwright with Chrome (`channel: 'chrome'`), TOTP codes computed from the setup keys (demo owners' key, the operator key printed by the CLI, the technician's Globex key read from the enrolment screen) |
| Mail           | Mailpit's HTTP API (invitations, the data-export mail)                                                                                                                                                                                                                              |
| The app's code | a new walk `apps/mobile/src/integration/live-checklist-m4.test.tsx` (`live-screens`): the real expo-router app rendered with React Native Testing Library, both fetch variants, its requests through the chaos proxy of `live-kit.ts` (airplane mode = `down` plus the phone's network event) |
| Hand-off       | the walk stops at switch step 23 and database steps 10-11 (`CHECKLIST_HANDOFF_DIR`); a Playwright run reads the technician's **Signed-in devices** and, at step 11, presses **Sign out** on the phone's row                                                                        |
| Metro          | not started (no change to the app's bundle)                                                                                                                                                                                                                                         |

**Results.** Database roles and retention **21 OK**; operator console **23 OK, 1 Not OK** (step 17); switch organisation
**29 OK** (A-E, 1-13 on the web, 14-24 through the app's code); first-run set-up **19 OK**; data export **17 OK**. The
phone walk on the final run: **3 passed** (steps 14-24 with Node's fetch and with the Expo-like fetch, database steps
8-11). Two app bugs (the same story: a suspended organisation's people see wrong words), one minor one, 17 checklist
lines corrected.

## Bugs found

Not fixed by this run (no app code changed); the line numbers are those of `main` `a98fffd`.

1. **Operator console step 17: signing in to a suspended organisation says "You do not have access to this.",
   not "This workspace is not active".** Steps: suspend an organisation in the console, then sign in to it on the
   web (a fresh window). Expected: "This workspace is not active" (the checklist, the runbook section 5 and the API
   agree: `POST /v1/auth/login` answers `403` with `detail` "This workspace is not active. Contact your
   administrator."). Actual: "You do not have access to this." and a request id
   ([screenshot](m4-checklist-run-2026-12-04/op-17-signin-refused.png)). Cause: the sign-in screen
   (`apps/web/src/app/login/login-screen.tsx`) shows the generic message of `toUiError`
   (`apps/web/src/lib/api.ts`, `KIND_BY_STATUS[403]` = `error.forbidden`) and drops the problem's `detail`.
   Suggested fix: on the sign-in screen show the `detail` of a `403` (or map the API's tenant-inactive answer, best
   with its own `code`, to a sentence of its own).
2. **Operator console step 17: an open session of a suspended organisation shows "We could not check your session.
   The server did not answer. Your work is safe. Try again."** Steps: the owner accepts the invitation (the session
   of the acceptance), the operator suspends the organisation, the owner reloads. `GET /v1/auth/me` answers `403`
   "This workspace is not active."; the page claims the server did not answer and offers only **Try again**, which
   repeats it ([screenshot](m4-checklist-run-2026-12-04/op-17-reload-after-accept.png)). Expected: the session is
   refused with words that say so (and a way to the sign-in page). Cause: the auth context turns any `/me` failure
   other than `401` into `state.status = 'error'`, and `apps/web/src/components/auth/require-auth.tsx` (lines 44-59)
   renders `session.failedTitle` / `failedDescription` for it. Suggested fix: treat a `403` of `/me` as a signed-out
   state with the API's sentence. Note: a session made by signing in (not by accepting an invitation) got `401` on
   the same reload in a second try and went to the sign-in page, so the two kinds of session end differently.
3. **Data export step 6 (minor): the size differs between the screen and the mail.** The archive of 150,233 bytes
   reads "150 KB" on Settings > Data export (`formatBytes` of `apps/web/src/components/files/file-parts.tsx`) and
   "147 KB" in the ready mail and the bell (`apps/api/src/notifications/subscriptions.ts` line 63 divides by 1024).
   Suggested fix: one unit on both sides.

Observations (not bugs; for the founder to decide):

- **Users and People have no "show archived"**, so an erased login and person (archived by `person:erase`) cannot be
  seen on the web at all; only the database showed "Erased person" and `erased-<id>@erased.invalid`. The checklist
  step was rewritten to what the screens do.
- The README of an export says "Asset Tracker 0.3.6": the package version is not bumped yet (0.4.0 is unreleased).
- Round trip: select fields made in **Settings > Custom fields** get option values derived from the label
  (`3840x2160` → `f_3840x2160`, `Windows 11` → `windows_11`), so the imported assets hold the same options by label
  but the export of the new organisation has other stored values in `cf:os`, `cf:resolution`, `cf:carrier` (161 of
  198 rows). Every other column of the four import files came back identical.
- Right after the upgrade the console lists Acme and Globex with **Activation** "Set-up: not counted yet" (the
  runbook says organisations created before 0.4.0 show "not offered").

## Checklist text corrected

In [m4-checklist.md](m4-checklist.md) (the app works; the text did not match it):

- Before you start: database step 9 needs the technician's Globex login, so it runs after the Switch organisation
  set-up (steps A-E), not with steps 1-12.
- Switch E: the control is **Two-step verification**: **Set up**, then **Setup key**, **Verify and turn on**, **I have
  saved these codes**, **Continue**.
- Switch 16-17: the app sends a waiting action by itself as soon as the connection is back (it listens for the
  network), so "1 action is waiting to be sent" is seen **while still in airplane mode**; after airplane mode the
  queue is usually already empty. Steps 16 and 17 now say so.
- Operator 5 and 23: the message is "Email, password or authenticator code is incorrect." (not "The email or password
  is incorrect.").
- Operator 10 (and first-run 1, data export 12 follow it): the button is **Create organisation**; first-run 1: the field
  is **Base currency**, already `USD`.
- Operator 12: the slug error reads "This slug is already used by another organisation." (**Cancel** closes the dialog).
- Operator 14: the invitation asks **Your name**, **Password**, **Confirm password**, **Create account**; the owner of a
  new organisation lands on **Settings**, **Set-up guide**.
- First-run 14: with one asset ticked the button is **Print label (1)**; then **Generate PDF**, **Download PDF** / **Open PDF**.
- Data export 3: with the demo data the screen may go from **Waiting to start** straight to the ready message (the
  export takes 0.2 s, the screen polls every 2 s).
- Data export 5: the notification opens with its **View** button.
- Data export 10: "password" also appears in `data/audit_log.csv` and `data.json` as the sign-in method of audit
  entries (`"method":"password"`); no password, no `argon2` anywhere.
- Database 17: the purge's audit row is by `cli:node` on the local stack, its organisation reads `-`, and it is the
  newest row only until the next console sign-in.
- Database 21: Users and People have no "show archived"; the erased login and person disappear from both lists.

## Steps

**OK** = verified as the step says (with the corrected text where the text was wrong); **Not OK** = the app does not
do what the step expects (a bug above). "Code" = the real app's screens in the walk; "web" = Playwright with Chrome.

### Database roles and retention, steps 1-12 (the upgrade)

| #   | Result              | How it was checked                                                                                                                                                                                                             |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **OK**              | From the `1f85655` stack: `up -d --build` exit 0, no error; `ps -a`: postgres-roles, pgbouncer-reload, migrate `Exited (0)`, api `healthy`. The two browser sessions made before the upgrade still answered `/v1/auth/me` 200 |
| 2   | **OK**              | `logs migrate`: "migrations applied" with `0232_operator_console`, `0233_onboarding`, `0240_identity_role`, `0241_retention_role`, `0260_data_export`; demo data "already seeded, left unchanged"                            |
| 3   | **OK**              | `ERROR:  permission denied for table credential`                                                                                                                                                                               |
| 4   | **OK**              | `ERROR:  permission denied for schema app`                                                                                                                                                                                     |
| 5   | **OK**              | `schema lint OK (0 violations); role audit OK`                                                                                                                                                                                 |
| 6   | **OK**              | Web: owner@acme with the code: **Dashboard**, sidebar Acme                                                                                                                                                                     |
| 7   | **OK**              | Web: **Signed-in devices** with this browser **This device** (and the pre-upgrade `node` session)                                                                                                                             |
| 8   | **OK** (code)       | Walk: connect, technician with the demo password: Home                                                                                                                                                                         |
| 9   | **OK** (code)       | Run after the switch set-up (text fixed): **Switch** to Globex with the Globex code ("Switching organisation" seen), Me "Globex"; back to Acme, Me "Acme"                                                                      |
| 10  | **OK** (code + web) | Web, the technician: one **Test Phone · Mobile app** row under the sessions                                                                                                                                                    |
| 11  | **OK** (code + web) | Web: **Sign out Test Phone**, "Device signed out.", no phone left; the phone, next touch of a tab: the sign-in screen                                                                                                          |
| 12  | **OK**              | Web: the console's **Organisations** with Acme and Globex (made with step 1 of the operator console first: this stack had no operator)                                                                                       |

### Operator console

| #   | Result              | How it was checked                                                                                                                                                                                                                                                  |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | `operator:create`: `operator:`, `password:` (32 characters), `TOTP key:`, `TOTP URI:` and "Shown ONCE: ..."                                                                                                                                                         |
| 2   | **OK**              | The 6-digit code computed from the TOTP key (RFC 6238), accepted in step 6                                                                                                                                                                                          |
| 3   | **OK**              | `operator@example.com  Run Operator  active  created ...  last sign-in never`                                                                                                                                                                                       |
| 4   | **OK**              | `/operator` → `/operator/login/`, h1 **Operator console**                                                                                                                                                                                                          |
| 5   | **OK** (text fixed) | `000000`: "Email, password or authenticator code is incorrect." ([screenshot](m4-checklist-run-2026-12-04/op-05-wrong-code.png))                                                                                                                                   |
| 6   | **OK**              | "Signed in as Run Operator"; Globex and Acme: Active, Beta, 197 active assets, 4 users, owner Active, created Dec 4, 2026 ([screenshot](m4-checklist-run-2026-12-04/op-06-organisations.png))                                                                     |
| 7   | **OK**              | A new tab of the same browser on `/`: the normal **Sign in**                                                                                                                                                                                                       |
| 8   | **OK**              | owner@acme signed in and the console in another tab of the same browser; signing out of the app left the console signed in                                                                                                                                       |
| 9   | **OK**              | `acme`: only Acme                                                                                                                                                                                                                                                   |
| 10  | **OK** (text fixed) | **Create organisation**: Beta Partner One, slug `beta-partner-one`, Active, Beta, 0, 1, owner **Invitation pending**                                                                                                                                              |
| 11  | **OK**              | "You are invited to join Beta Partner One on Asset Tracker" to partner@beta-one.example with the link                                                                                                                                                              |
| 12  | **OK** (text fixed) | "This slug is already used by another organisation." on **Slug**; still one Beta Partner One                                                                                                                                                                      |
| 13  | **OK**              | "Invitation sent again to partner@beta-one.example."; a second mail; the first link: "This invitation is not valid"                                                                                                                                                |
| 14  | **OK** (text fixed) | Private window, the second link: signed in to Beta Partner One (on Settings, Set-up guide). The first attempt of the run left **Confirm password** empty and was repeated with a third invitation                                                                  |
| 15  | **OK**              | After 65 s and a reload: owner **Active**, no **Resend invitation**                                                                                                                                                                                                |
| 16  | **OK**              | Confirmation "Suspend Beta Partner One? Nobody in a suspended organisation can sign in ...", reason `checklist test`: **Suspended**                                                                                                                                 |
| 17  | **Not OK**          | The partner's reload: "We could not check your session. The server did not answer..." (bug 2); signing in again: "You do not have access to this." (bug 1). The API itself refused both with "This workspace is not active."                                       |
| 18  | **OK**              | **Reactivate**: Active; the partner signs in again to Beta Partner One                                                                                                                                                                                             |
| 19  | **OK**              | Newest first: Reactivate organisation, Suspend organisation, Resend owner invitation, Create organisation (and one failed create: step 12), Sign-in Succeeded / Failed; each with operator@example.com, the organisation, the time, `172.19.0.1`                   |
| 20  | **OK**              | Beta Partner One's **Audit log**: only its own events (7 rows, the run did steps 13-18 twice)                                                                                                                                                                       |
| 21  | **OK**              | Waited for real: signed in, 15 min 40 s untouched (no request in that time), a click on **Audit log**: `/operator/login/?reason=expired`, "Your operator session ended. Sign in again to continue." ([screenshot](m4-checklist-run-2026-12-04/op-21-after-idle.png)) |
| 22  | **OK**              | **Sign out**: "You have been signed out of the operator console."; `/operator` asks to sign in                                                                                                                                                                     |
| 23  | **OK** (text fixed) | `operator:disable`: "operator@example.com: disabled, sessions ended"; sign-in: "Email, password or authenticator code is incorrect."                                                                                                                              |
| 24  | **OK**              | `operator:reset` printed a new password and key; signed in with them: **Organisations**                                                                                                                                                                            |

### Switch organisation

| #   | Result              | How it was checked                                                                                                                                                                                                                                                                                                                                         | Still needs the phone          |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| A   | **OK**              | owner@globex: dashboard, sidebar Globex                                                                                                                                                                                                                                                                                                                   | -                              |
| B   | **OK**              | "Invitation sent to technician@acme.example."; **Pending invitations**: Tech (Globex), Technician                                                                                                                                                                                                                                                         | -                              |
| C   | **OK**              | "You are invited to join Globex on Asset Tracker"; **Accept your invitation** ... Globex, Role: Technician                                                                                                                                                                                                                                                 | -                              |
| D   | **OK**              | `Globex-Tech-2026!` (and Confirm password): signed in to Globex as Tech (Globex)                                                                                                                                                                                                                                                                         | -                              |
| E   | **OK** (text fixed) | **Set up**, the **Setup key** read from the screen, **Verify and turn on**: ten recovery codes, then On                                                                                                                                                                                                                                                  | -                              |
| 1   | **OK**              | Demo password: straight to Acme's dashboard                                                                                                                                                                                                                                                                                                                | -                              |
| 2   | **OK**              | "Demo Technician technician@acme.example Organisation: Acme Switch organisation Security ..."                                                                                                                                                                                                                                                             | -                              |
| 3   | **OK**              | "You are signed in to Acme. Choose the organisation to open. ...", one choice: Globex "Asks for your authenticator code" ([screenshot](m4-checklist-run-2026-12-04/switch-03-dialog.png))                                                                                                                                                                | -                              |
| 4   | **OK**              | **Verify for Globex**, Authentication code                                                                                                                                                                                                                                                                                                                | -                              |
| 5   | **OK**              | "That code is not right, or it was already used. Enter the current code."; still Acme                                                                                                                                                                                                                                                                     | -                              |
| 6   | **OK**              | Globex's dashboard; the People tab reloaded and shows Globex                                                                                                                                                                                                                                                                                              | -                              |
| 7   | **OK**              | **Back**: the Acme asset page's address, now in Globex: "Asset not found" (no Acme data)                                                                                                                                                                                                                                                                  | -                              |
| 8   | **OK**              | An Acme asset opened from the palette first (**Recent** "Open asset MON00001"); after the switch the palette has no **Recent**                                                                                                                                                                                                                            | -                              |
| 9   | **OK**              | **Acme**, **Switch**: Acme, no code                                                                                                                                                                                                                                                                                                                       | -                              |
| 10  | **OK**              | **Recovery code** tab and the first code: Globex; the same code again later: "That code is not right ...", still Acme                                                                                                                                                                                                                                     | -                              |
| 11  | **OK**              | One row, **This device** ([screenshot](m4-checklist-run-2026-12-04/switch-11-devices.png))                                                                                                                                                                                                                                                                | -                              |
| 12  | **OK**              | viewer@acme: "Organisation: Acme", no **Switch organisation**                                                                                                                                                                                                                                                                                             | -                              |
| 13  | **OK**              | Deactivated in Globex: the technician's Acme menu has no **Switch organisation**; re-activated afterwards                                                                                                                                                                                                                                                 | -                              |
| 14  | **OK** (code)       | Connect, sign in, a label shown to the camera stand-in: the card; **Me**: "Scan timings Last 1: 115 ms ..."                                                                                                                                                                                                                                               | The camera                     |
| 15  | **OK** (code)       | "Organisation Acme Switch"                                                                                                                                                                                                                                                                                                                                | -                              |
| 16  | **OK** (text fixed) | Proxy `down`, **Check in** an asset of a person: "Could not reach the server. Saved, will retry: Check in LAP00112 ..."; still offline: "1 action is waiting to be sent", **Open the queue**, no organisations. With the connection back the app had already sent it (the checklist expected it still waiting)                                           | Real airplane mode             |
| 17  | **OK** (text fixed) | The queue was empty; **Globex** "Asks for your authenticator code"; the server: the asset checked in once                                                                                                                                                                                                                                                  | -                              |
| 18  | **OK** (code)       | "This phone signs in to Globex. What it shows and keeps of Acme (the scan timings, Home's counts, the stocktake you were in) is cleared; nothing is lost on the server.", **Verify for Globex with** Authenticator code / Recovery code, the code field, **Switch to Globex**                                                                               | -                              |
| 19  | **OK** (code)       | "That code is not right, or it was already used. Enter the current code."; still Acme                                                                                                                                                                                                                                                                     | -                              |
| 20  | **OK** (code)       | "Switching organisation" seen, Globex's Home; Me "Globex", "No scans yet"                                                                                                                                                                                                                                                                                  | -                              |
| 21  | **OK** (code)       | **Assets**: 10 rows, all Globex tags; an Acme label: "No asset with that label"                                                                                                                                                                                                                                                                           | The camera                     |
| 22  | **OK** (code)       | **Acme**: no code field, **Switch to Acme**: Home, Me "Acme"                                                                                                                                                                                                                                                                                              | -                              |
| 23  | **OK** (code + web) | The technician's **Signed-in devices** in Acme: one **Test Phone** row (leftover phones of earlier attempts of this run were signed out first)                                                                                                                                                                                                            | -                              |
| 24  | **OK** (code)       | The app unmounted and started again from `/` with the same secure store: Home, Me "Acme"                                                                                                                                                                                                                                                                  | A real restart of Expo Go      |

### First-run set-up

| #   | Result              | How it was checked                                                                                                                                                                       |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK** (text fixed) | Riverside School: Active, Beta, Invitation pending, "Set-up: in progress", "No activity yet"                                                                                            |
| 2   | **OK**              | **Accept your invitation** ... Riverside School, Role: Administrator                                                                                                                     |
| 3   | **OK**              | `/settings/setup/`: "0 of 5 steps finished", five steps, **Organisation details** open                                                                                                   |
| 4   | **OK**              | **Done**; sidebar "Riverside Primary School"; **Currency** open                                                                                                                          |
| 5   | **OK**              | "INR - Indian Rupee": **Done**; **Invite your team** open                                                                                                                                |
| 6   | **OK**              | **Skipped**; "3 of 5 steps finished"; **Import your spreadsheet** open                                                                                                                  |
| 7   | **OK**              | Dashboard (no jump back): **Finish setting up Riverside Primary School**, "3 of 5 steps finished", **Continue set-up**, **Hide**                                                       |
| 8   | **OK**              | "Guide hidden. You can open it again from Settings, Set-up guide."; the card gone                                                                                                        |
| 9   | **OK**              | "The set-up guide is hidden from your dashboard." with **Show it on the dashboard again**; Done, Done, Skipped kept                                                                     |
| 10  | **OK**              | **Hide the guide**; the card back                                                                                                                                                         |
| 11  | **OK**              | **Put back on the list**, **Invite a teammate** Tom Teacher: step 3 Done; the mail to tom@riverside.example                                                                              |
| 12  | **OK**              | **Start an import**: `/imports/new/` "What do you want to import? ... download a template ..."                                                                                          |
| 13  | **OK**              | **Mark as done**: "4 of 5 steps finished"; **Print your first labels** open                                                                                                             |
| 14  | **OK** (text fixed) | **New asset** DSK00001, **Print label (1)**, **Generate PDF**: "1 label on 1 sheet", the PDF (`%PDF-`)                                                                                  |
| 15  | **OK**              | "Your first labels were printed on ..." (Dec 4, 2026); **Mark as done**                                                                                                                  |
| 16  | **OK**              | **Your organisation is set up**, "5 of 5 steps finished", **Go to the dashboard**; no card                                                                                              |
| 17  | **OK**              | Name and currency (INR) editable; **Save**: "Organisation saved"                                                                                                                        |
| 18  | **OK**              | Technician: no card, no **Set-up guide**; Acme's owner: no card (Settings lists the guide for Acme's Administrator, as the browser tests say)                                            |
| 19  | **OK**              | After 65 s: "Set-up: finished", "First asset Dec 4, 2026", "First labels Dec 4, 2026" ([screenshot](m4-checklist-run-2026-12-04/setup-19-console.png))                                  |

### Data export

| #   | Result              | How it was checked                                                                                                                                                                                                                                                                  |
| --- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OK**              | **Data export** in Settings' list                                                                                                                                                                                                                                                  |
| 2   | **OK**              | The six parts (README.md, manifest.json, data/, data.json, import/, files/), **Never in the file** with the six kinds, "The file is kept for 7 days", **Export all data**, "No exports yet."                                                                                        |
| 3   | **OK** (text fixed) | "Export started. ..."; **Current export** "Waiting to start · 0% done" with the bar, **Export all data** greyed; **Making the file** never shown (0.2 s export)                                                                                                                  |
| 4   | **OK**              | "Your data export is ready data-export-2026-12-04.zip (150 KB)"; History: Ready, Acme Owner, 150 KB, 876 rows, 0 files, available until Dec 11 ([screenshot](m4-checklist-run-2026-12-04/export-04-ready-first.png))                                                             |
| 5   | **OK** (text fixed) | "Notifications, 1 unread": **Your data export is ready**; **View**: `/settings/data-export/`                                                                                                                                                                                      |
| 6   | **OK**              | "Your data export is ready" to owner@acme.example: "The export of all of Acme's data (147 KB) is ready ... deleted after 7 days." (147 vs 150 KB: bug 3)                                                                                                                         |
| 7   | **OK**              | The browser saved `data-export-2026-12-04.zip` (150,233 bytes)                                                                                                                                                                                                                     |
| 8   | **OK**              | README: the table of the 36 `data/` files with rows (`data/assets.csv` 210), the import order, what is not included                                                                                                                                                              |
| 9   | **OK**              | UTF-8 with BOM, 210 rows, 35 columns; `custom_data` like `{"ram_gb":16,"cost_center":"CC-100"}`; an asset named "Café-Projektor Ø 5 € – Größe №1" (made for this) read back exactly                                                                                              |
| 10  | **OK** (text fixed) | `users.csv`: the 4 logins with email, name, status, MFA; no `argon2`, `password_hash`, `token_hash`, `secret_encrypted` anywhere; "password" only in the README and as `"method":"password"` in the audit log                                                                     |
| 11  | **OK**              | A picture uploaded to that asset (ClamAV: Ready), exported again: `files/<id>/front-photo.jpg`, its `file` column points there                                                                                                                                                    |
| 12  | **OK**              | Data Return Test created, the invitation accepted in a private window, every guide step skipped                                                                                                                                                                                   |
| 13  | **OK**              | The 12 fields of `custom_fields.csv` with the same keys and categories (`cost_center` for all categories)                                                                                                                                                                         |
| 14  | **OK**              | locations (13 columns), departments (3), people (12), assets (28): every column matched, dry runs 0 errors, 18 / 6 / 16 / 198 created                                                                                                                                             |
| 15  | **OK**              | "Showing 1-50 of 198"; the new organisation's own export: locations and departments identical row for row, people too (plus its owner), assets identical except stored select values (see Observations)                                                                         |
| 16  | **OK**              | Two tabs at once: "An export is already being made. Wait for it to finish." in one ([screenshot](m4-checklist-run-2026-12-04/export-16-busy.png))                                                                                                                                |
| 17  | **OK**              | admin@acme: no **Data export** in Settings; `/settings/data-export`: "You do not have access to this page"                                                                                                                                                                       |

### Database roles and retention, steps 13-21

| #   | Result              | How it was checked                                                                                                                                                                                                       |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 13  | **OK**              | "nothing to drop (every month is within its retention period)", "audit_log keeps from 2023-12-01, asset_history from 2019-12-01"                                                                                       |
| 14  | **OK**              | Purge Test, Active                                                                                                                                                                                                       |
| 15  | **OK**              | "refused: purge-test is active. Suspend it in the operator console first; an active organisation is never purged."                                                                                                    |
| 16  | **OK**              | Suspended (`purge test`), then the rows per table (`app.tenant` 1, `app.user_account` 1, ..., `identity.tenant_directory` 1) and "purge-test: purged (0 stored file(s) removed)"                                     |
| 17  | **OK** (text fixed) | Purge Test gone; the audit log has `operator.organisation.purged` by `cli:node`, organisation `-` ([screenshot](m4-checklist-run-2026-12-04/db-17-audit.png))                                                           |
| 18  | **OK**              | owner@acme: Acme, 198 assets                                                                                                                                                                                             |
| 19  | **OK**              | erase-me@acme.example invited (Viewer) and accepted in a private window                                                                                                                                                  |
| 20  | **OK**              | Deleted `identity.credential` 1, `identity.session` 1, `identity.login_identity` 1, role assignment, invitation and Acme's 3 data exports (3 objects); "person ... of acme: erased"                                     |
| 21  | **OK** (text fixed) | The private window: the sign-in page. Users and roles lists the 4 demo users ([screenshot](m4-checklist-run-2026-12-04/db-21-users.png)); the database: login "Erased person", `erased-<id>@erased.invalid`, disabled, archived; person "Erased person", archived |

## What only a real phone can show

- Expo Go itself: the look of the Organisation row and the switch card, "Switching organisation" on screen, a real
  swipe-away and restart (switch 24), the phone's own clock for codes.
- Real airplane mode and Wi-Fi coming back (switch 16-17: here the proxy and the network event; the founder sees
  whether the queue empties by itself, as it did here).
- The camera reading the labels (switch 14, 21), on an iPhone and an Android phone.

## Wrap-up

- [x] Database roles and retention 1-21: **21 OK** (8-11 through the app's code; step 9 after the switch set-up).
- [ ] Operator console 1-24: **23 OK, 1 Not OK** (17: bugs 1 and 2); step 21 waited out for real (15 min 40 s).
- [x] Switch organisation A-E and 1-13 in a browser: **18 OK**; 14-24 through the app's code, both fetch variants:
      **11 OK**. On an iPhone / an Android phone: not yet (the founder).
- [x] Switch 13: the technician re-activated in Globex afterwards.
- [x] First-run set-up 1-19: **19 OK**.
- [x] Data export 1-17: **17 OK** (bug 3 minor, step 6).
- [x] Anything Not OK is written down: bugs 1-3 above, not fixed.

Screenshots: [m4-checklist-run-2026-12-04/](m4-checklist-run-2026-12-04/) (twelve, the rest kept out of the
repository).
