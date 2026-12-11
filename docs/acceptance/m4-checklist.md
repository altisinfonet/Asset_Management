# M4 checklist: Cloud beta

The founder's checks of the M4 Cloud beta stories, one section per release, in the style of
[the M3 phone checklist](m3-checklist.md). Mark every step **OK** or **Not OK** with a note.
An automated run of every section (what a browser and the app's own code can check): [2026-12-04](m4-checklist-run-2026-12-04.md).

- Words in **bold** are labels on the screen, exactly as written there.
- Demo users: password `Demo-Passw0rd-2026`; `owner@acme.example` and `owner@globex.example` need the 6-digit code
  (setup key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`); `technician@acme.example` has no second step.
- The local stack is the one of [getting started](../getting-started.md) (`docker compose up -d --build` in the
  repository folder), the web app at `http://localhost:3001` (or `http://192.168.1.101:3001` from another device),
  Mailpit at `http://localhost:8025`. The phone runs the app in **Expo Go** as in [guide 10](../guides/10-mobile-app-testing.md).

### Before you start (read once)

- **One update covers every section.** All of 0.4.0 is already in your folder (`main`), so `git pull` only says "Already
  up to date". Run `docker compose up -d --build` once: it creates the new database roles and applies migrations 0232,
  0233, 0240, 0241 and 0260 in one go. The sections below each say "update the stack": after this one update, skip
  that line. Restart Metro for the phone with `npx expo start -c` in `apps/mobile`.
- **Do the sections in this order**, because later ones use what earlier ones set up:
  1. **Database roles and retention**, steps 1-12 (the upgrade itself, and that everybody can still sign in; step 9 needs the
     technician's Globex login: do it after the Switch organisation set-up, steps A-E);
  2. **Operator console** (your operator account, needed by the next sections);
  3. **Switch organisation**;
  4. **First-run set-up**;
  5. **Data export**;
  6. **Database roles and retention**, steps 13-21 (purge a test organisation, erase a test person).
- **Your operator account:** you already made one (`operator@example.com`, signed in once on 2026-12-03). Skip the
  operator console's step 1 and use that account wherever a step says `you@example.com`; if you lost its password or
  key, run step 24's `operator:reset` command with that email instead.
- **Demo organisation names:** if you rename Acme in Settings (for example to "AT"), the screens show the new name where
  a step says "Acme"; its short name (slug) stays `acme`, so the commands with `--slug acme` work unchanged.

---

## 0.4.0 checklist: switch organisation

A person whose e-mail has logins in several organisations switches between them on the web and on the phone
(M4-TOPS-02, ED-59). About 20 minutes on the web and 15 on the phone.

- Written for **version 0.4.0** (unreleased). Before release (AUDIT B.55) the API was tested end to end, directly and
  through PgBouncer: only the person's own organisations are listed; a switch never reaches an organisation where the
  e-mail has no login, a disabled login, a login never taken up or a suspended organisation; the other login's own
  code is asked; the old session or phone sign-in ends; both organisations' audit logs record it. The web dialog and
  the phone's Me tab are covered by unit and browser tests, and the app's own code switched against a fresh stack in
  both fetch variants. **How it looks and feels on a real browser and phone** is this checklist.
- No migration of its own; the one update in "Before you start" is enough.

### Before you start: give one e-mail a login in two organisations

The demo has two organisations, **Acme** and **Globex**. Make `technician@acme.example` a member of Globex too:

| #   | Do                                                                                                                                                                         | You should see                                                                                                         | OK / Not OK, note |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------- |
| A   | In the web app sign in as `owner@globex.example` (password, then the 6-digit code)                                                                                         | The Globex dashboard (the sidebar says **Globex**)                                                                     |                   |
| B   | **Settings**, **Users**, **Invite user**: e-mail `technician@acme.example`, name "Tech (Globex)", role **Technician**; send. Then **Sign out**                              | The user is listed as invited                                                                                          |                   |
| C   | Open Mailpit (`http://localhost:8025`), open the newest mail to `technician@acme.example` ("Globex"), open its link                                                        | **Accept your invitation** for Globex                                                                                     |                   |
| D   | Choose a password that is **not** the demo password, for example `Globex-Tech-2026!`, and accept                                                                          | Signed in to Globex as the technician                                                                                  |                   |
| E   | Still there: open **Security** (user menu), **Two-step verification**: **Set up**; add the **Setup key** to your authenticator app as a new entry named "Globex technician", type its code, **Verify and turn on**; tick **I have saved these codes**, **Continue**. **Sign out** | Two-step verification is on; ten recovery codes are shown (write one down for step 10)                                 |                   |

The technician now has a login in Acme (demo password, no code) and one in Globex (its own password and code).

### On the web

| Phone / browser | Date | Tester |
| --------------- | ---- | ------ |
|                 |      |        |

| #   | Do                                                                                                                                         | You should see                                                                                                                                                                              | OK / Not OK, note |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | Sign in as `technician@acme.example` with the **demo** password                                                                            | The Acme dashboard, no question which organisation (the password only fits Acme)                                                                                                            |                   |
| 2   | Open the user menu (person icon, top right)                                                                                                | Name, e-mail, **Organisation: Acme**, and **Switch organisation**                                                                                                                           |                   |
| 3   | Open **Assets**, then in a **second tab** open **People**. Back in the first tab: user menu, **Switch organisation**                       | A dialog "You are signed in to Acme"; only **Globex** to choose, with "Asks for your authenticator code"                                                                                     |                   |
| 4   | **Switch**                                                                                                                                 | **Verify for Globex**, a code field                                                                                                                                                         |                   |
| 5   | Type `000000`, **Verify and switch**                                                                                                       | "That code is not right, or it was already used." You are still in Acme                                                                                                                     |                   |
| 6   | Type the current code of the "Globex technician" entry, **Verify and switch**                                                              | The dashboard of **Globex** (the sidebar says Globex); the second tab has reloaded and shows Globex too                                                                                     |                   |
| 7   | Press the browser's **Back** button                                                                                                        | You do not get Acme's asset list back                                                                                                                                                       |                   |
| 8   | **Ctrl K** (command palette)                                                                                                               | No recent Acme assets under **Recent**                                                                                                                                                      |                   |
| 9   | User menu, **Switch organisation**, **Acme**, **Switch**                                                                                   | Straight back to Acme's dashboard: no code (the Acme login has none)                                                                                                                        |                   |
| 10  | Switch to Globex again, this time with **Recovery code** and the code you wrote down in step E                                             | Globex; that recovery code no longer works afterwards                                                                                                                                       |                   |
| 11  | **Security** (user menu): **Signed-in devices**                                                                                            | Only the current browser session of the Globex login (the Acme one ended at the switch)                                                                                                     |                   |
| 12  | Sign out; sign in as `viewer@acme.example`; open the user menu                                                                             | **Organisation: Acme**, no **Switch organisation** (one organisation only)                                                                                                                  |                   |
| 13  | Optional: as `owner@globex.example`, **Settings**, **Users**: deactivate the technician. As the technician in Acme open the user menu      | No **Switch organisation** any more (re-activate the user afterwards)                                                                                                                       |                   |

### On the phone (Expo Go)

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

| #   | Do                                                                                                                                                  | You should see                                                                                                                                                              | OK / Not OK, note |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 14  | Start Metro and open the app (guide 10, steps 1-3); sign in as `technician@acme.example` with the demo password; scan one label                     | Acme's **Home**; **Me** shows a scan time under **Scan timings**                                                                                                            |                   |
| 15  | **Me**: the **Organisation** row; tap **Switch**, then tap the dimmed area above the sheet (Android: also try **Back**)                             | "Acme" with **Switch** at the end; **Switch** opens a sheet from the bottom over Me ("Switch organisation", a handle, **Close**); the dimmed area (and Back) closes it      |                   |
| 16  | Airplane mode on; check an asset in (it waits in the queue: "Saved, will retry", **Done**). **Still in airplane mode**: **Me**, **Switch** | In the sheet: "1 action is waiting to be sent" and **Open the queue**; no organisations to pick |                   |
| 17  | Airplane mode off; **Open the queue** (the sheet closes; **Retry now** until it is empty, though the app usually sends it by itself as soon as the connection is back, then the queue says **Nothing waiting**); back to **Me**, **Switch** | The queue is empty; afterwards the sheet offers **Globex**, "Asks for your authenticator code" |                   |
| 18  | Tap **Globex** in the sheet                                                                                                                         | In the sheet: what is cleared, **Verify for Globex with** (Authenticator code / Recovery code), the code field (never under the keyboard), **Switch to Globex**             |                   |
| 19  | Type `000000`, **Switch to Globex**                                                                                                                 | "That code is not right, or it was already used." The sheet stays open; still Acme                                                                                          |                   |
| 20  | Type the current Globex technician code, **Switch to Globex** (tap the dimmed area while it works)                                                  | The sheet stays while it switches; "Switching organisation", then Globex's **Home** (sheet gone); **Me** says Globex, **Scan timings** "No scans yet"                       |                   |
| 21  | **Assets** tab; scan a label of an Acme asset                                                                                                       | Globex's assets only; the Acme label reads "No asset with that label" (it is another organisation's)                                                                       |                   |
| 22  | **Me**, **Switch**, **Acme** in the sheet, **Switch to Acme**                                                                                       | Acme's **Home**, no code asked                                                                                                                                              |                   |
| 23  | In the web app as the technician in Acme: **Security**, **Signed-in devices**                                                                       | The phone is listed once (its Globex sign-in ended when it switched back)                                                                                                   |                   |
| 24  | Close Expo Go completely and open the app again                                                                                                     | Still signed in to Acme                                                                                                                                                     |                   |

### Wrap-up 0.4.0 switch organisation

- [ ] Steps A-E and 1-13 done in a browser
- [ ] Steps 14-24 done on an iPhone
- [ ] Steps 14-24 done on an Android phone
- [ ] Step 13: the technician re-activated in Globex afterwards
- [ ] Anything Not OK is written down for Claude

---

## 0.4.0 checklist: operator console

Story M4-TOPS-01, decision ED-58, runbook [engineering/operator-console.md](../engineering/operator-console.md). About
20 minutes. You need an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password...).

Before you start: update the stack (`git pull`, then `docker compose up -d --build`); unlike Switch organisation, this
release adds a migration (0232) and a database role. The one-shot **postgres-roles**
service adds the new database role to your existing database before the migration runs; `docker compose logs migrate`
should end with the migrations applied (0232 among them).

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do                                                                                                                                                                                         | You should see                                                                                                                                                       | OK / Not OK, note |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | In a terminal in the repo: `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:create --email you@example.com --name "Your Name"` (your own email)              | `operator:`, `password:`, `TOTP key:`, `TOTP URI:` lines and "Shown ONCE"                                                                                            |                   |
| 2   | Save the password in your password manager; in the authenticator app add an account by entering the **TOTP key** by hand                                                                  | The app shows a 6-digit code that changes every 30 seconds                                                                                                           |                   |
| 3   | Run `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:list`                                                                                                     | Your email, your name, `active`, last sign-in `never`                                                                                                                |                   |
| 4   | Open http://localhost:3001/operator                                                                                                                                                         | You land on the operator sign-in (**Operator console**), not on the normal sign-in                                                                                    |                   |
| 5   | Enter your email, the password and a **wrong** code (for example `000000`), sign in                                                                                                       | "Email, password or authenticator code is incorrect." (the screen never says which value was wrong)                                                                                  |                   |
| 6   | Enter the current code from the app, sign in                                                                                                                                              | **Organisations** with your name at the top; the demo organisations Acme and Globex, each with plan **Beta**, status **Active**, active assets, users, creation date |                   |
| 7   | Open http://localhost:3001/ in the same browser                                                                                                                                            | The normal app's sign-in: the operator sign-in does not sign you in to any organisation                                                                              |                   |
| 8   | Sign in there as `owner@acme.example` (demo password `Demo-Passw0rd-2026` and the demo code), then open http://localhost:3001/operator in another tab                                    | The operator console still shows your operator session (the two sign-ins are separate); signing out of one does not sign you out of the other                        |                   |
| 9   | In the console type `acme` in the search box                                                                                                                                               | Only Acme is listed                                                                                                                                                  |                   |
| 10  | **New organisation**: name `Beta Partner One`, owner email `partner@beta-one.example`, leave the slug empty, **Create organisation**                                                                    | The organisation appears: **Active**, **Beta**, 0 active assets, 1 user, owner `partner@beta-one.example` **Invitation pending**                                    |                   |
| 11  | Open Mailpit                                                                                                                                                                               | An invitation to `partner@beta-one.example` for "Beta Partner One" with an accept link                                                                              |                   |
| 12  | **New organisation** again with the same name `Beta Partner One` (same slug)                                                                                                              | An error on the **Slug** field: "This slug is already used by another organisation."; nothing is created (**Cancel**)                                                                    |                   |
| 13  | Open the **Actions** menu (⋯) on Beta Partner One's row > **Resend invitation**                                                                                                                                                 | A confirmation that it was sent; a second mail in Mailpit. The first mail's link now says the invitation is no longer valid                                          |                   |
| 14  | Open the second mail's link in a private window: **Your name**, **Password**, **Confirm password**, **Create account**                                                                                                     | The new owner is signed in to Beta Partner One (the normal app, on **Settings**, **Set-up guide**: a new organisation)                                                                                                       |                   |
| 15  | Back in the console, wait a minute and reload                                                                                                                                              | Beta Partner One's owner shows **Active**; **Resend invitation** is no longer offered                                                                                |                   |
| 16  | Open the **Actions** menu (⋯) on Beta Partner One's row > **Suspend...**, read the confirmation, type a reason (`checklist test`), confirm                                                                                         | Status **Suspended**                                                                                                                                                 |                   |
| 17  | In the private window (the partner's session), reload any page; then **Sign out** and sign in again | The reload shows a full page **This workspace is not active**, "Contact your administrator." and **Sign out** (never "We could not check your session"); **Sign out** goes to the sign-in page; signing in again is refused with "This workspace is not active. Contact your administrator." (no request id) | |
| 18  | In the console: the **Actions** menu (⋯) on Beta Partner One's row > **Reactivate...**, confirm | Status **Active**; in the private window the partner can sign in again and sees the same data as before (the session signed out in step 17 stays signed out) | |
| 19  | Open **Audit log**                                                                                                                                                                         | Newest first: reactivate, suspend (with your reason), resend, create, your failed and successful sign-ins; each with your email, the organisation, the time and the IP |                   |
| 20  | Open the **Actions** menu (⋯) on Beta Partner One's row > **Audit log**                                                                                                                                             | Only the events of Beta Partner One                                                                                                                                  |                   |
| 21  | Leave the console open 15 minutes without touching it, then click anything                                                                                                                | You are back on the operator sign-in (the session ended)                                                                                                             |                   |
| 22  | Sign in again (a new code), then **Sign out**                                                                                                                                             | The operator sign-in; going to http://localhost:3001/operator asks you to sign in again                                                                              |                   |
| 23  | `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:disable --email you@example.com`, then try to sign in                                                       | "Email, password or authenticator code is incorrect."                                                                                                                                |                   |
| 24  | `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:reset --email you@example.com`, replace the account in the authenticator app with the new key, sign in with the new password and code | Signed in again                                                                                                                                                      |                   |

Notes:

- Step 15: the counts and the owner's status are refreshed when they are older than a minute.
- Step 21 takes 15 minutes; skip it if you are short of time and say so in the note.
- If step 6 shows "The operator console is not enabled on this server", the api has no `OPERATOR_DATABASE_URL`: run
  `docker compose up -d --build api` after pulling.

### Wrap-up 0.4.0 operator console

- [ ] Steps 1-24 done in a browser on the local stack (step 21 may be skipped, with a note)
- [ ] Anything Not OK is written down for Claude

---

## 0.4.0 checklist: first-run set-up

Story M4-TOPS-03, decision ED-60, user guide [12](../guides/12-set-up-your-organisation.md). The owner of a new
organisation signs in for the first time and is guided through five short steps; the operator console shows how far
each organisation got. About 20 minutes. You need your operator account from the operator console checklist above.

- Written for **version 0.4.0** (unreleased). Before release (AUDIT B.56) the API was tested end to end, directly and
  through PgBouncer: a new organisation starts with the guide open, only Administrators of the whole organisation can
  read or change it, every step can be skipped, the guide completes once and opens again, the first asset, the 100th
  asset and the first label sheet are recorded once and only in their own organisation, and the operator console sees
  only the dates. The screens are covered by unit and browser tests against the mock API. **How it looks and feels
  with a real invitation mail** is this checklist.
- Before you start: update the stack (`git pull`, then `docker compose up -d --build`); this release adds migration
  0233. `docker compose logs migrate` should end with the migrations applied (0233 among them). The demo organisations
  Acme and Globex were already set up, so they never get the guide.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do | You should see | OK / Not OK, note |
| --- | -- | -------------- | ----------------- |
| 1   | Sign in to the operator console at http://localhost:3001/operator. **New organisation**: name `Riverside School`, owner email `owner@riverside.example`, **Base currency** `USD` (already filled in), **Create organisation** | Riverside School is listed: **Active**, **Beta**, owner **Invitation pending**; **Activation** says "Set-up: in progress" and "No activity yet" | |
| 2   | Open Mailpit at http://localhost:8025, open the invitation to `owner@riverside.example`, open its link in a **private window** | **Accept your invitation** for Riverside School, role Administrator | |
| 3   | Choose a password (for example `Riverside-Owner-2026`), accept | You land on **Settings**, **Set-up guide**: "0 of 5 steps finished" and five steps; **Organisation details** is open | |
| 4   | Change the name to `Riverside Primary School`, **Save and continue** | Step 1 shows **Done**; the sidebar shows the new name; **Currency** opens | |
| 5   | Choose **INR - Indian Rupee**, **Save and continue** | Step 2 **Done**; **Invite your team** opens | |
| 6   | **Skip this step** | Step 3 **Skipped**; "3 of 5 steps finished"; **Import your spreadsheet** opens | |
| 7   | Open the **Dashboard** (sidebar) | The dashboard (no jump back to the guide) with a card **Finish setting up Riverside Primary School**, "3 of 5 steps finished", **Continue set-up** and **Hide** | |
| 8   | **Hide** | "Guide hidden. You can open it again from Settings, Set-up guide."; the card is gone | |
| 9   | **Settings**, **Set-up guide** in the list on the left | "The set-up guide is hidden from your dashboard." with **Show it on the dashboard again**; steps 1-3 keep their state | |
| 10  | **Show it on the dashboard again** | **Hide the guide** appears; the dashboard card is back | |
| 11  | In the guide open **Invite your team** (click its title), **Put back on the list**, then **Invite a teammate**: name `Tom Teacher`, email `tom@riverside.example`, **Send invitation** | The invitation is sent and step 3 shows **Done**; Mailpit has an invitation to `tom@riverside.example` | |
| 12  | **Import your spreadsheet**: **Start an import** | The import wizard, with the template to download for assets. Import a few assets if you like (guide [01](../guides/01-import-your-spreadsheet.md)), or go back | |
| 13  | Back in **Settings**, **Set-up guide**: on **Import your spreadsheet** choose **Mark as done** (or **Skip this step**) | "4 of 5 steps finished"; **Print your first labels** opens | |
| 14  | **Choose assets to label**; if the organisation has no assets yet add one (**Assets**, **New asset**); tick an asset, **Print label (1)** (with several ticked: **Print labels (n)**), **Generate PDF**, **Download PDF** (or **Open PDF**) and print the sheet | A label PDF | |
| 15  | Back in the guide on **Print your first labels** | "Your first labels were printed on ..." with today's date; choose **Mark as done** | |
| 16  | (after step 15) | **Your organisation is set up**, "5 of 5 steps finished", **Go to the dashboard**; the dashboard has no card any more | |
| 17  | **Settings**, **Organisation** | The name and the currency can be changed here too (the Administrator); **Save** says "Organisation saved" | |
| 18  | Sign out; in the normal window sign in as `technician@acme.example` (demo password) and look at the dashboard and Settings | No set-up card and no **Set-up guide** entry (only Administrators see it). Acme's owner does not get the card either (Acme was already set up) | |
| 19  | Back in the operator console, wait a minute and reload | Riverside Primary School: **Activation** "Set-up: finished", "First asset ..." (if you added one) and "First labels ..." with today's date | |

Notes:

- Step 3: the guide opens by itself only the first time an Administrator of a new organisation reaches the dashboard.
  After that it waits on the dashboard card or in Settings.
- Step 19: the console refreshes an organisation's numbers and dates when they are older than a minute.
- "100 assets" appears in the console once the organisation has 100 assets that are not archived (an import of a
  spreadsheet with 100 rows does it).

### Wrap-up 0.4.0 first-run set-up

- [ ] Steps 1-19 done in a browser on the local stack
- [ ] Anything Not OK is written down for Claude

---

## 0.4.0 checklist: data export

Story M4-SHA-02, decision ED-63, user guide [13](../guides/13-export-all-your-data.md). An Administrator downloads
everything the organisation keeps as one zip file and brings the core records into a new organisation. About 25
minutes.

- Written for **version 0.4.0** (unreleased). Before release (AUDIT B.59) the API was tested end to end, directly and
  through PgBouncer: only an organisation-wide Administrator can export (every other role, a location administrator
  and an API key are refused); one export at a time; the archive has a CSV and JSON for every kind of record, the
  import files and the original files; it holds no password hash, session or other secret and never another
  organisation's rows; the import files of one organisation import into a fresh one and export again identically;
  archives are deleted after 7 days. The screen is covered by unit and browser tests against the mock API. **How it
  looks with the real worker, the real email and a real zip on your computer** is this checklist.
- Before you start: update the stack (`git pull`, then `docker compose up -d --build`); this release adds migration
  0260. `docker compose logs migrate` should end with the migrations applied (0260 among them). The worker must be
  running (`docker compose ps` shows `worker` up): it makes the file.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do | You should see | OK / Not OK, note |
| --- | -- | -------------- | ----------------- |
| 1   | Sign in at http://localhost:3001 as `owner@acme.example` (demo password and the 6-digit code), **Settings** | **Data export** in the list on the left | |
| 2   | **Data export** | **What is in the file** with **Show every part of the file** (README.md, manifest.json, data/, data.json, import/, files/), **Never in the file** (passwords, two-step verification secrets, recovery codes, sessions, API keys, invitations), "The file is kept for 7 days", **Export all data**, **History** "No exports yet." | |
| 3   | **Export all data** | "Export started. ..."; **Current export** shows **Waiting to start** with a progress bar, then **Making the file** (the demo data takes a fraction of a second: the screen may go straight from **Waiting to start** to the ready message); **Export all data** is greyed out meanwhile | |
| 4   | Wait (a few seconds for the demo data) | "Your data export is ready" with `data-export-<today>.zip` and its size (about 150 KB); in **History** a row **Ready**, requested by you, with rows and files and **Available until** a week from today | |
| 5   | The bell in the top bar | A notification **Your data export is ready**; its **View** leads to Settings, Data export | |
| 6   | Mailpit at http://localhost:8025 | A mail to `owner@acme.example` "Your data export is ready", naming Acme, the size and the 7 days | |
| 7   | **Download** | The browser saves `data-export-<today>.zip` | |
| 8   | Unzip it and open `README.md` | A table of every `data/` file with its number of rows (about 210 assets), the import order, what is not included | |
| 9   | Open `data/assets.csv` in Excel or Google Sheets | One row per asset with every field; `custom_data` holds the custom field values; accents and symbols read correctly | |
| 10  | Open `data/users.csv` and search the whole folder for `argon2` and `password` (your system's search, or `grep -ri`) | Users with email, name, status; no password or `argon2` hash anywhere. The word "password" appears only in the README's sentences that passwords are never exported and, in `data/audit_log.csv` and `data.json`, as the sign-in method of the audit entries (`"method":"password"`) | |
| 11  | Look at `files/` and `data/attachments.csv` | If Acme has pictures or files: each one under `files/<id>/<name>`, and the `file` column of its attachment row points there (the demo data may have none: upload a picture to an asset first and export again to see one) | |
| 12  | In the operator console (http://localhost:3001/operator), **New organisation** `Data Return Test`, owner `owner@returntest.example`; accept the invitation from Mailpit in a private window, skip the set-up guide | You are the Administrator of the empty organisation | |
| 13  | **Settings**, **Custom fields**: create the fields listed in Acme's `data/custom_fields.csv` that you want back (same key) | The fields exist | |
| 14  | **Import** (guide [1](../guides/01-import-your-spreadsheet.md)): `import/locations.csv`, then `import/departments.csv`, `import/people.csv`, `import/assets.csv`, each through the dry run and **Import** | Every column is matched by itself; the dry runs have no errors (a status name Acme has and the new organisation does not would be flagged: map it on the value step) | |
| 15  | **Assets** of the new organisation | Acme's live assets with the same tags, names, categories, models, locations and holders | |
| 16  | Back as Acme's owner: **Export all data** twice quickly (or from two tabs) | The second one says "An export is already being made. Wait for it to finish." | |
| 17  | Sign in as `admin@acme.example` (an Asset manager), **Settings** | No **Data export**; http://localhost:3001/settings/data-export shows that you do not have access | |

Notes:

- Step 4: a big organisation takes longer (a 10,000-asset organisation took about 2 seconds in the tests, without
  pictures; pictures add the time to copy them).
- Step 7: the link behind **Download** works for two minutes; choose **Download** again later.
- The archive is deleted after 7 days (the row then reads **Deleted**); `DATA_EXPORT_RETENTION_DAYS` changes that.

### Wrap-up 0.4.0 data export

- [ ] Steps 1-17 done in a browser on the local stack
- [ ] Anything Not OK is written down for Claude

---

## 0.4.0 checklist: database roles and retention

Two database roles arrive. The sign-in tables move to their own role, `app_identity` (M4-DB-01, ED-61): the role
every tenant query runs as can no longer read a password, a session or a token; nothing changes on screen. And a
retention role, `app_retention` (M4-DB-02, ED-62), does everything that removes data: the audit months past retention,
the purge of an organisation that leaves, the erasure of one person on request. Steps 1-12 prove that an existing
stack upgrades by itself and that everybody can still sign in; steps 13-21 purge a test organisation and erase a test
person. Runbook [engineering/database-roles.md](../engineering/database-roles.md). About 25 minutes.

- Written for **version 0.4.0** (unreleased). Before release (AUDIT B.57, B.58) the whole API suite ran directly and
  through PgBouncer with the new roles, a database created before the change was upgraded with
  `docker compose up -d --build`, the phone's own code signed in, refreshed and switched organisation against such a
  stack, and the purge and the erasure were tested with two organisations (the other one unchanged, row for row).
- Use your existing local stack (the one with Acme and Globex and your operator account): the point is the upgrade.

| Date | Tester | Browser | Phone |
| ---- | ------ | ------- | ----- |
|      |        |         |       |

| #   | Do                                                                                                                                         | You should see                                                                                                                                       | OK / Not OK, note |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | In the repository folder: `git pull`, then `docker compose up -d --build`                                                                  | It finishes without errors; `docker compose ps -a` shows **postgres-roles**, **pgbouncer-reload** and **migrate** `Exited (0)`, the api `healthy` |                   |
| 2   | `docker compose logs migrate`                                                                                                              | "migrations applied" with `0240_identity_role` and `0241_retention_role` in the list                                                             |                   |
| 3   | `docker exec assettracker-postgres-1 psql -U app_user -d app -c "select count(*) from identity.credential"`                               | `ERROR:  permission denied for table credential` (the tenant role cannot read passwords any more)                                                   |                   |
| 4   | `docker exec assettracker-postgres-1 psql -U app_identity -d app -c "select count(*) from app.asset"`                                     | `ERROR:  permission denied for schema app` (the sign-in role cannot read tenant data)                                                                |                   |
| 5   | `docker compose run --rm --entrypoint node migrate dist/cli/main.js schema:lint`                                                           | `schema lint OK (0 violations); role audit OK`                                                                                                      |                   |
| 6   | In the browser sign in at http://localhost:3001 as `owner@acme.example` (demo password and the 6-digit code)                             | The dashboard, as before                                                                                                                            |                   |
| 7   | Open **Security**                                                                                                                          | Your sessions are listed (this browser marked as the current one)                                                                                   |                   |
| 8   | On the phone (Expo Go) sign in as `technician@acme.example`                                                                               | Home, as before                                                                                                                                     |                   |
| 9   | If the technician has a login in Globex too (the switch organisation checklist set it up): **Me > Organisation > Switch** to Globex, then back | The switch works both ways                                                                                                                  |                   |
| 10  | In the browser, sign out, then sign in as `technician@acme.example`; open **Security**                                                    | The phone is listed under the sessions                                                                                                              |                   |
| 11  | **Sign out** the phone from that list, then touch anything on the phone                                                                   | The phone is signed out                                                                                                                             |                   |
| 12  | Sign in to the operator console at http://localhost:3001/operator                                                                         | The organisations list, as before                                                                                                                   |                   |
| 13  | `docker compose run --rm --entrypoint node scheduler dist/cli/main.js retention:run`                                                    | "nothing to drop", then the first months the audit log and the asset history keep (36 and 84 months back)                                        |                   |
| 14  | In the console: **New organisation**, name `Purge Test`, owner `purge@purge-test.example`, **Create**                                  | Purge Test is listed, **Active**                                                                                                                    |                   |
| 15  | `docker compose run --rm --entrypoint node scheduler dist/cli/main.js tenant:purge --slug purge-test --confirm purge-test`              | `refused: purge-test is active. Suspend it in the operator console first...` (nothing deleted)                                                     |                   |
| 16  | In the console: the **Actions** menu (⋯) on Purge Test's row > **Suspend...** (reason `purge test`), then run step 15's command again                                         | A list of deleted rows per table (`app.tenant`: 1, `app.user_account`: 1, ...) and `purge-test: purged`                                         |                   |
| 17  | Reload the console's organisation list, then open **Audit log**                                                                          | Purge Test is gone. The audit log has `operator.organisation.purged` by `cli:...` (`cli:node` on the local stack: the user name in the container), its organisation shown as `-` (the name went with the purge); it is the newest entry unless you signed in to the console again since |                   |
| 18  | Acme and Globex: sign in again as `owner@acme.example`                                                                                   | Everything as before (the purge touched only Purge Test)                                                                                           |                   |
| 19  | As Acme's owner, **Settings > Users > Invite** `erase-me@acme.example` (any role); in Mailpit open the invitation and accept it in a private window | The new person is signed in                                                                                                          |                   |
| 20  | `docker compose run --rm --entrypoint node scheduler dist/cli/main.js person:erase --slug acme --person erase-me@acme.example --confirm erase-me@acme.example` | A list of deleted rows (credential, session, ...) and `... erased`                                                     |                   |
| 21  | In the private window reload; as Acme's owner open **Settings > Users and roles** and **People**                                          | The private window is signed out (the sign-in page). The erased login and person are archived, so neither list shows them any more (there is no "show archived" on these two lists); everybody else unchanged. Where the person was named (custody, history, audit log) it reads **Erased person**; the login's address became `erased-<id>@erased.invalid` |                   |

Notes:

- Step 1: if the api stays `unhealthy` and its log says `IDENTITY_DATABASE_URL: required`, the compose file was not
  updated (pull again). If sign-in fails with "Something went wrong on our side", run `docker compose restart pgbouncer`
  and try again, and tell Claude (the one-shot reload should have done it).
- Steps 3 and 4 connect inside the database container (local trust, dev only) and change nothing.
- Steps 15-16 delete Purge Test for good; never run them on Acme or Globex. Step 20 refuses Acme's only administrator.
- The console's Audit log shows the three new kinds of entry by their code (`operator.organisation.purged`,
  `operator.person.erased`, `operator.retention.partitions_dropped`); plain-word labels come later.

### Wrap-up 0.4.0 database roles and retention

- [ ] Steps 1-21 done on the local stack, browser and phone
- [ ] Anything Not OK is written down for Claude
