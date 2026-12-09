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
[21](../guides/21-plans-and-billing.md) and [22](../guides/22-sign-up.md). About 45 minutes.

- Written for **version 0.6.1** (unreleased). Before release (AUDIT B.77, B.78) the whole API suite ran directly and
  through PgBouncer, with the parity matrix (a card plan and an invoiced plan give the same answers at the limit) and
  the sign-up suite.
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migrations 0510 and 0520 run by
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
| 9   | **Settings > Plan and billing**: **Choose Pro** | "You are now on the Pro plan."; **Paid by card**; the banner goes once Acme is under 90 % of 2,500 | |
| 10  | **Choose Starter** | Refused if Acme has more than 500 active assets ("Retire assets first or choose a bigger plan") | |
| 11  | Operator console, **Plan** on Acme: Plan **Pro**, **Invoiced by us**, Active-asset limit `4000`, tick **SAML single sign-on add-on**, Contract start today, Contract end in 5 days, Note `PO 4711`, **Save plan** | **Now in force: Pro, up to 4,000 active assets** | |
| 12  | As `owner@acme.example`: **Settings > Plan and billing** | **Your plan is managed by your account manager.**, no **Change plan** buttons; **Contract** with the dates; a banner "Your contract ends on ..." | |
| 13  | Run the daily contract job now: `docker compose run --rm --entrypoint node scheduler dist/cli/main.js plans:contract-check` (the scheduler does it once a day), then open Mailpit | One mail per operator "Contract of Acme ... ends in 5 days"; the console's audit log has `operator.organisation.contract_reminder` (by `scheduler`) | |
| 14  | Operator console, **Plan** on Acme: Contract end a month ago, **Save plan**; as the owner reload | "Your contract has ended. The Free limits apply until it is renewed."; adding assets refused; everything else works | |
| 15  | Operator console, **Plan** on Acme: Plan **Pro**, How it is paid **None**, no override, no dates, **Save plan** | Acme is back on Pro (2,500) as seeded | |
| 16  | Free licences: operator **Plan** on Globex: **Free**; as a Globex Administrator create licences until the 26th | The 26th is refused: "Your plan allows 25 software licences. ..." | |
| 17  | Globex on Free: **Settings > Users**, invite a user with a role **for one location** | The location choice is locked: **Available on Starter and higher** | |

### Sign-up (http://localhost:3001/signup)

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| 18  | Sign out. On the sign-in page | **Create an organisation** link | |
| 19  | **Create an organisation**: your name, an email of your own (e.g. `you+1@example.com`), a password, Organisation name `Test School`, **Create organisation** | **Check your email** with your address | |
| 20  | Mailpit: open "Confirm your email to create "Test School"", press the button | The organisation is created in seconds; you are signed in; the set-up guide opens | |
| 21  | **Settings > Plan and billing** | **Free plan**, 0 of 250 active assets | |
| 22  | Sign out; sign up again with the SAME email, Organisation name `Second School`; open the new mail's link | **You already have a Free organisation** with **Create on Starter**, **Create on Pro** and **Ask for approval** | |
| 23  | **Ask for approval** | "We have asked. You will get an email when it is approved." | |
| 24  | Operator console, **Sign-ups** | Your email, **Second School**, **Asked for approval**, the Free organisation **Test School** | |
| 25  | **Approve second Free organisation** | "Approved ... They got a link to finish by email."; Mailpit has "Your organisation "Second School" was approved" | |
| 26  | Open that link | **Second School** is created on Free; you are signed in; **Switch organisation** lists both | |
| 27  | Sign up a third time with the same email, `Third School`, open the link, **Create on Starter** | Created on **Starter**, **Paid by card** (the placeholder, no payment) | |
| 28  | Send the sign-up form again for a fresh email 6 times within a day | The 6th says too many sign-ups today | |
| 29  | Operator console, **Sign-ups**: the funnel card | Counts for sign-ups started, emails verified, organisations created, paid checkouts | |
| 30  | Optional: in `.env` set `SIGNUP_ENABLED=false`, `docker compose up -d api`, open `/signup` | "Sign-up is closed. Ask us to create your organisation."; no **Create an organisation** on the sign-in page. Set it back | |

### Founder decisions to take (ED-77, ED-78)

The recommendations are built; say yes or change them: which features are in which plan (ED-77 question 1), the plans of
the design partners and existing organisations (2), hard or soft limit on paid plans (3), audit retention per plan (4), grace and
reminders (5), the Pro trial (6), no prices shown until you decide them, F-23 (8); a CAPTCHA (ED-78 question 1), the daily limits (2), disposable domains (3), mail to
the operators about approvals (4), `SIGNUP_ENABLED` at the launch (5).
