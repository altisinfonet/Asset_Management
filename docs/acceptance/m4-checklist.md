# M4 checklist: Cloud beta

The founder's checks of the M4 Cloud beta stories, one section per release, in the style of
[the M3 phone checklist](m3-checklist.md). Mark every step **OK** or **Not OK** with a note.

- Words in **bold** are labels on the screen, exactly as written there.
- Demo users: password `Demo-Passw0rd-2026`; `owner@acme.example` and `owner@globex.example` need the 6-digit code
  (setup key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`); `technician@acme.example` has no second step.
- The local stack is the one of [getting started](../getting-started.md) (`docker compose up -d --build` in the
  repository folder), the web app at `http://localhost:3001` (or `http://192.168.1.101:3001` from another device),
  Mailpit at `http://localhost:8025`. The phone runs the app in **Expo Go** as in [guide 10](../guides/10-mobile-app-testing.md).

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
- Rebuild the stack once after pulling the branch: `docker compose up -d --build` (no new migration).

### Before you start: give one e-mail a login in two organisations

The demo has two organisations, **Acme** and **Globex**. Make `technician@acme.example` a member of Globex too:

| #   | Do                                                                                                                                                                         | You should see                                                                                                         | OK / Not OK, note |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------- |
| A   | In the web app sign in as `owner@globex.example` (password, then the 6-digit code)                                                                                         | The Globex dashboard (the sidebar says **Globex**)                                                                     |                   |
| B   | **Settings**, **Users**, **Invite user**: e-mail `technician@acme.example`, name "Tech (Globex)", role **Technician**; send. Then **Sign out**                              | The user is listed as invited                                                                                          |                   |
| C   | Open Mailpit (`http://localhost:8025`), open the newest mail to `technician@acme.example` ("Globex"), open its link                                                        | **Accept your invitation** for Globex                                                                                     |                   |
| D   | Choose a password that is **not** the demo password, for example `Globex-Tech-2026!`, and accept                                                                          | Signed in to Globex as the technician                                                                                  |                   |
| E   | Still there: open **Security** (user menu) and turn on **two-step verification** with your authenticator app; save it as a new entry named "Globex technician". **Sign out** | Two-step verification is on; ten recovery codes are shown (write one down for step 9)                                 |                   |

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
| 15  | **Me**: the **Organisation** row                                                                                                                    | "Acme" with **Switch** at the end                                                                                                                                          |                   |
| 16  | Airplane mode on; check an asset in (it waits in the queue); airplane mode off but do **not** open the queue yet. **Me**, **Organisation**          | "1 action is waiting to be sent" and **Open the queue**; no organisations to pick                                                                                           |                   |
| 17  | **Open the queue**, **Retry now** until it is empty; back to **Me**, **Organisation**                                                               | **Globex** to pick, "Asks for your authenticator code"                                                                                                                      |                   |
| 18  | Tap **Globex**                                                                                                                                      | A note saying what is cleared, **Verify for Globex with** (Authenticator code / Recovery code), the code field and **Switch to Globex**                                     |                   |
| 19  | Type `000000`, **Switch to Globex**                                                                                                                 | "That code is not right, or it was already used." Still Acme                                                                                                                |                   |
| 20  | Type the current Globex technician code, **Switch to Globex**                                                                                       | "Switching organisation" for a moment, then Globex's **Home**; **Me** says Globex, **Scan timings** "No scans yet"                                                          |                   |
| 21  | **Assets** tab; scan a label of an Acme asset                                                                                                       | Globex's assets only; the Acme label reads "No asset with that label" (it is another organisation's)                                                                       |                   |
| 22  | **Me**, **Organisation**, **Acme**, **Switch to Acme**                                                                                              | Acme's **Home**, no code asked                                                                                                                                              |                   |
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
| 5   | Enter your email, the password and a **wrong** code (for example `000000`), sign in                                                                                                       | "The email or password is incorrect." (the screen never says which value was wrong)                                                                                  |                   |
| 6   | Enter the current code from the app, sign in                                                                                                                                              | **Organisations** with your name at the top; the demo organisations Acme and Globex, each with plan **Beta**, status **Active**, active assets, users, creation date |                   |
| 7   | Open http://localhost:3001/ in the same browser                                                                                                                                            | The normal app's sign-in: the operator sign-in does not sign you in to any organisation                                                                              |                   |
| 8   | Sign in there as `owner@acme.example` (demo password `Demo-Passw0rd-2026` and the demo code), then open http://localhost:3001/operator in another tab                                    | The operator console still shows your operator session (the two sign-ins are separate); signing out of one does not sign you out of the other                        |                   |
| 9   | In the console type `acme` in the search box                                                                                                                                               | Only Acme is listed                                                                                                                                                  |                   |
| 10  | **New organisation**: name `Beta Partner One`, owner email `partner@beta-one.example`, leave the slug empty, **Create**                                                                    | The organisation appears: **Active**, **Beta**, 0 active assets, 1 user, owner `partner@beta-one.example` **Invitation pending**                                    |                   |
| 11  | Open Mailpit                                                                                                                                                                               | An invitation to `partner@beta-one.example` for "Beta Partner One" with an accept link                                                                              |                   |
| 12  | **New organisation** again with the same name `Beta Partner One` (same slug)                                                                                                              | An error on the **Slug** field: an organisation with that slug already exists; nothing is created                                                                    |                   |
| 13  | On Beta Partner One: **Resend invitation**                                                                                                                                                 | A confirmation that it was sent; a second mail in Mailpit. The first mail's link now says the invitation is no longer valid                                          |                   |
| 14  | Open the second mail's link in a private window, choose a password and a name, accept                                                                                                     | The new owner is signed in to Beta Partner One (the normal app)                                                                                                       |                   |
| 15  | Back in the console, wait a minute and reload                                                                                                                                              | Beta Partner One's owner shows **Active**; **Resend invitation** is no longer offered                                                                                |                   |
| 16  | On Beta Partner One: **Suspend**, read the confirmation, type a reason (`checklist test`), confirm                                                                                         | Status **Suspended**                                                                                                                                                 |                   |
| 17  | In the private window (the partner's session), reload any page; then sign out and sign in again                                                                                           | The app no longer lets the partner in (the session is refused), and signing in again is refused with "This workspace is not active"                                                                               |                   |
| 18  | In the console: **Reactivate** Beta Partner One and confirm                                                                                                                                | Status **Active**; in the private window the partner can sign in again and sees the same data as before                                                              |                   |
| 19  | Open **Audit log**                                                                                                                                                                         | Newest first: reactivate, suspend (with your reason), resend, create, your failed and successful sign-ins; each with your email, the organisation, the time and the IP |                   |
| 20  | From Beta Partner One's row open its audit log                                                                                                                                             | Only the events of Beta Partner One                                                                                                                                  |                   |
| 21  | Leave the console open 15 minutes without touching it, then click anything                                                                                                                | You are back on the operator sign-in (the session ended)                                                                                                             |                   |
| 22  | Sign in again (a new code), then **Sign out**                                                                                                                                             | The operator sign-in; going to http://localhost:3001/operator asks you to sign in again                                                                              |                   |
| 23  | `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:disable --email you@example.com`, then try to sign in                                                       | "The email or password is incorrect."                                                                                                                                |                   |
| 24  | `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:reset --email you@example.com`, replace the account in the authenticator app with the new key, sign in with the new password and code | Signed in again                                                                                                                                                      |                   |

Notes:

- Step 15: the counts and the owner's status are refreshed when they are older than a minute.
- Step 21 takes 15 minutes; skip it if you are short of time and say so in the note.
- If step 6 shows "The operator console is not enabled on this server", the api has no `OPERATOR_DATABASE_URL`: run
  `docker compose up -d --build api` after pulling.

### Wrap-up 0.4.0 operator console

- [ ] Steps 1-24 done in a browser on the local stack (step 21 may be skipped, with a note)
- [ ] Anything Not OK is written down for Claude
