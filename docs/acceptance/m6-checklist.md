# M6 checklist: Cloud launch

The founder's checks of the M6 stories, one section per release, in the style of [the M5 checklist](m5-checklist.md).
Mark every step **OK** or **Not OK** with a note.

- Words in **bold** are labels on the screen, exactly as written there.
- Demo users: password `Demo-Passw0rd-2026`; `owner@acme.example` (Administrator) needs the 6-digit code (setup key
  `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`); `admin@acme.example` is an Asset manager, `viewer@acme.example` a Viewer.
- The local stack is the one of [getting started](../getting-started.md) (`docker compose up -d --build`, the web app at
  http://localhost:3001, Mailpit at http://localhost:8025). The operator console needs an operator account:
  `docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:create --email you@example.com --name You`
  (it prints the password and the authenticator setup key; [operator console](../engineering/operator-console.md)).

## 0.6.1 checklist: plans and self-service sign-up

Plans and the active-asset meter (M6-BILL-02, M6-BILL-04), operator-managed plans (M6-BILL-05), public sign-up
(M6-TOPS-01) and its organisation limits (M6-TOPS-03); ED-77, ED-78; user guides
[21](../guides/21-plans-and-billing.md) and [22](../guides/22-sign-up.md). About 55 minutes.

- Written for **version 0.6.1** (unreleased). Before release (AUDIT B.77, B.78) the whole API suite ran directly and
  through PgBouncer, with the parity matrix (a card plan and an invoiced plan give the same answers at the limit) and
  the sign-up suite.
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migrations 0510, 0520 and 0540 run by
  themselves). The compose stack has sign-up **on** and the placeholder checkout (`PAYMENT_PROVIDER=fake`).
- **Every organisation starts on the Free plan; an operator sets another plan** (there is no exemption). The demo seed
  gives the demo organisations **Pro** through the normal plan table (their data shows limiting a person to a site, which
  Free does not include); an organisation of yours created before this version is on Free until you set its plan.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

### Plans (Settings > Plan and billing)

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| 1   | Sign in as `owner@acme.example`. Open **Settings > Plan and billing** | **Pro plan**, **Nothing to pay**; **Active assets** about 190 of 2,500; **What your plan includes**; **Change plan** with Free, Starter, Pro, Enterprise (no prices) and the placeholder notice | |
| 2   | Sign in as `viewer@acme.example` and look at the **Settings** menu | No **Plan and billing** (Administrators only) | |
| 3   | Open the operator console (http://localhost:3001/operator), sign in. In the list, the **Plan** column | Acme and Globex: **Pro**; an organisation you create there: **Free** | |
| 4   | **Plan** on Acme: Plan **Free**, How it is paid **None (nothing to pay)**, Active-asset limit `200`, **Save plan** | Saved; **Now in force: Free, up to 200 active assets**; the audit log of the console has `operator.organisation.plan_set` with before and after | |
| 5   | As `owner@acme.example` reload any page | A banner from 90 % (Acme has about 190 active assets): "You are using 190 of 200 active assets on the Free plan." with **See your plan**; add assets until 200 | At 200: "Your plan allows 200 active assets. Retire assets or upgrade." | |
| 6   | **Assets > New asset**, fill in, save | Refused: "Your plan allows 250 active assets. Retire assets or upgrade." with a link to the plans; nothing created | |
| 7   | Open any asset: **Check out** to a person, then **Check in**; **Export** the asset list (CSV); archive one asset | All work at the limit | |
| 8   | **Imports > New import** of a CSV with 3 new assets, dry run, **Import** | Refused before anything is imported, with the same sentence | |
| 9   | **Settings > Plan and billing**: **Upgrade to Pro** | "You are now on the Pro plan."; **Paid by card**; the banner goes once Acme is under 90 % of 2,500 | |
| 10  | **Move to Starter** | If Acme has more than 500 active assets the Starter card warns ("You have N active assets; Starter allows 500.") and the button is off | |
| 11  | Operator console, **Plan** on Acme: Plan **Pro**, **Invoiced by us**, Active-asset limit `4000`, tick **SAML single sign-on add-on**, Contract start today, Contract end in 5 days, Note `PO 4711`, **Save plan** | **Now in force: Pro, up to 4,000 active assets** | |
| 12  | As `owner@acme.example`: **Settings > Plan and billing** | **Your plan is managed by your account manager.**, no **Change plan** buttons; **Contract** with the dates; a banner "Your contract ends on ..." | |
| 13  | Run the daily contract job now: `docker compose run --rm --entrypoint node scheduler dist/cli/main.js plans:contract-check` (the scheduler does it once a day), then open Mailpit | One mail per operator "Contract of Acme ... ends in 5 days"; the console's audit log has `operator.organisation.contract_reminder` (by `scheduler`) | |
| 14  | Operator console, **Plan** on Acme: Contract end a month ago, **Save plan**; as the owner reload | "Your contract has ended. The Free limits apply until it is renewed."; adding assets refused; everything else works | |
| 15  | Operator console, **Plan** on Acme: Plan **Pro**, How it is paid **None**, no override, no dates, **Save plan** | Acme is back on Pro (2,500) as seeded | |
| 16  | Free licences: operator **Plan** on Globex: **Free**; as a Globex Administrator create licences until the 26th | The 26th is refused: "Your plan allows 25 software licences. ..." | |
| 17  | Globex on Free: **Settings > Users**, invite a user with a role **for one location** | The location choice is locked: **Available on Starter and higher** | |

### Sign-up in two steps (http://localhost:3001/signup; founder 2026-12-09)

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| 18  | Sign out. On the sign-in page | "Don't have an account? **Sign up**" under the form; no **Finish creating your organisation** and no **Create an organisation** link | |
| 19  | **Sign up**: your name, an email of your own (e.g. `you+1@example.com`), a password, **Sign up** | Only name, email and password are asked; **Check your email** with your address | |
| 20  | Mailpit: open "Confirm your email for Asset Tracker", press **Confirm your email**; on **Enter your password** type the password you chose, **Continue** | First **Enter your password** ("Your email ... is confirmed"); then **Create your organisation**: the date the link works until, **Organisation name** | |
| 21  | Close the tab; open the same link again | The same step (the link works 7 days once opened) | |
| 22  | **Organisation name** `Test School`, **Create organisation** | The organisation is created in seconds; you are signed in; the set-up guide opens | |
| 23  | **Settings > Plan and billing** | **Free plan**, 0 of 250 active assets | |
| 24  | As the Test School Administrator, **Settings > Users**: invite `you+2@example.com` as Viewer. Sign out; **Sign up** with `you+2@example.com`; open the new "Confirm your email" mail's link | **You have been invited**: **Test School**, "Invited as Viewer", **Join**; below it **Or create your own organisation** | |
| 25  | **Join** | You are signed in to **Test School** as a Viewer; no new organisation | |
| 26  | Sign out; **Sign up** with `you+3@example.com` and a password, do NOT open the link. On the sign-in page sign in with `you+3@example.com` and that password | **Confirm your email** with your address, **Send again** and **Use a different email**; nothing is signed in | |
| 26a | **Send again** | "We sent a new link. The earlier link no longer works."; Mailpit has a second mail; the first link now says **This link is not valid** | |
| 26b | Open the newest link, then close the tab without creating. On the sign-in page sign in again with `you+3@example.com` and the password | **Create your organisation** straight away ("Your email ... is confirmed", until when you can finish); create `Third Test School`: you are signed in, the set-up guide opens | |
| 26d | Takeover check: **Sign up** with `you+4@example.com` and password A. In a private window **Sign up** again with `you+4@example.com`, another name and password B. Open the newest link | **Enter your password**: B says "That is not the password you chose."; A continues (or **Forgot the password you chose? Set a new one** sets a new one). After creating the organisation, signing in with B says "Email or password is incorrect." | |
| 26c | Sign out; sign in with `you+3@example.com` and a WRONG password, then with an email nobody used | Both say the same "Email or password is incorrect." | |
| 27  | Sign in as `you+1@example.com` (Test School). User menu | **Create an organisation** next to **Switch organisation** (or alone) | |
| 28  | **Create an organisation**, name `Second School`, **Create organisation** | **You already have a Free organisation**: "To create Second School, choose a paid plan for it." with **Create on Starter**, **Create on Pro** and **Change the name**; no **Ask for approval** anywhere | |
| 29  | **Change the name** | Back to the form with `Second School` still in the box | |
| 30  | Operator console (a special case only), **Sign-ups**, **Approve an email in advance**: your email, a reason, **Approve** | "Approved for ..."; the page lists nothing waiting for a request made in the app (there is no request button any more) | |
| 31  | Back in the app: user menu, **Create an organisation**, `Second School`, **Create organisation** | "Switching to Second School..."; the app reloads in **Second School** (set-up guide open) on the Free plan | |
| 32  | **Switch organisation**; sign out and in | **Switch organisation** lists both; the same password opens both (choose the organisation) | |
| 33  | Sign out; **Sign up** again with `you+1@example.com`, open the link, name `Third School`, **Create organisation**, then **Create on Starter** | Created on **Starter**, **Paid by card** (the placeholder, no payment) | |
| 34  | Send the sign-up form for a fresh email 6 times within a day | The 6th says too many sign-ups today | |
| 35  | Operator console, **Sign-ups**: the funnel card | Counts for sign-ups started, emails verified, organisations created (the app's too), paid checkouts | |
| 36  | Optional: in `.env` set `SIGNUP_ENABLED=false`, `docker compose up -d api`, open `/signup`, then the user menu | "Sign-up is closed. Ask us to create your organisation."; no **Sign up** on the sign-in page and no **Create an organisation** in the user menu; signing in with an unfinished sign-up's email and password says "Email or password is incorrect.". Set it back | |

### Founder decisions to take (ED-77, ED-78)

The recommendations are built; say yes or change them: which features are in which plan (ED-77 question 1), the plans of
the design partners and existing organisations (2), hard or soft limit on paid plans (3), audit retention per plan (4), grace and
reminders (5), the Pro trial (6), no prices shown until you decide them, F-23 (8); a CAPTCHA (ED-78 question 1), the daily limits (2), disposable domains (3), mail to
the operators about approvals (4), `SIGNUP_ENABLED` at the launch (5).
